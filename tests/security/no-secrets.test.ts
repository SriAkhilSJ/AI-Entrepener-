/**
 * The secret scan (u2-voice, security-design §2, BR5.2).
 *
 * A token-shaped string is planted in every place a credential could travel: a
 * response body the platform echoes back, an error message, and the request the
 * client would make. The assertion is the whole point of the redaction boundary —
 * the marker appears, the token does not.
 *
 * It also asserts what is *stored*: the ciphertext only, and never the token.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { clearFacts, closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { accountLinks, queueItems } from '../../src/db/schema';
import { connect, markNeedsReauthorisation } from '../../src/foundation/voice/connection';
import { publishItem } from '../../src/foundation/voice/publish';
import { TOKEN_MARKER } from '../../src/foundation/voice/platform/credentials';
import { approvedItem, clearVoice, connectLink, jobPayload, voiceContext } from '../voice/helpers';
import { createStub, TEST_TOKEN, type Stub } from '../voice/platform/stub';

let db: Db;
let stub: Stub | null = null;
let captured: string[] = [];
const spies: { mockRestore: () => void }[] = [];

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  stub?.restore();
  for (const spy of spies) spy.mockRestore();
  await closeTestDb();
});

beforeEach(async () => {
  await freshDb(db);
  await clearFacts(db);
  await clearVoice(db);
  stub?.restore();
  stub = null;
  captured = [];
  for (const spy of spies.splice(0)) spy.mockRestore();
  for (const level of ['info', 'warn', 'error'] as const) {
    const spy = vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      captured.push(args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '));
    });
    spies.push(spy);
  }
});

function expectNoToken(haystack: string): void {
  expect(haystack).not.toContain(TEST_TOKEN);
}

describe('a planted token and the log', () => {
  it('is masked when the platform echoes it in a refused verification', async () => {
    const local = createStub(() => ({
      status: 401,
      body: { error: { message: `Invalid OAuth access token: ${TEST_TOKEN}`, type: 'OAuthException' } },
    }));
    stub = local;

    const result = await connect(voiceContext(db, local), { rawToken: TEST_TOKEN });
    expect(result.ok).toBe(false);

    const all = captured.join('\n');
    expectNoToken(all);
    // The refusal is one fixed sentence: the platform's echo never reaches a log.
    expect(all).toContain('platform.token.verify.failed');
    expect(all).toContain('Instagram refused this token');

    // Nothing was stored on a first connect that failed.
    expect(await db.select().from(accountLinks)).toHaveLength(0);
  });

  it('is masked when the platform echoes it in a refused post, on the card and in the log', async () => {
    await connectLink(db);
    const local = createStub((request) => {
      if (request.url.includes('/media')) {
        return { status: 403, body: { error: { message: `That token (${TEST_TOKEN}) cannot post here.` } } };
      }
      return undefined;
    });
    stub = local;
    const fixture = await approvedItem(db);

    await publishItem(voiceContext(db, local), jobPayload(fixture));

    expectNoToken(captured.join('\n'));

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, fixture.queueItemId));
    expect(item?.errorMessage).not.toContain(TEST_TOKEN);
    expect(item?.errorMessage).toContain(TOKEN_MARKER);
  });

  it('never writes the token to the connection row', async () => {
    await connectLink(db);
    const [row] = await db.select().from(accountLinks);
    expect(row?.tokenCiphertext).not.toContain(TEST_TOKEN);
    expect(row?.tokenCiphertext?.startsWith('v1.')).toBe(true);
  });

  it('masks an activity line written while raising needs re-authorisation', async () => {
    await connectLink(db);
    const local = createStub(() => undefined);
    stub = local;

    await markNeedsReauthorisation(voiceContext(db, local), {
      outcome: 'revoked',
      detail: `refused ${TEST_TOKEN}`,
    });

    expectNoToken(captured.join('\n'));
  });

  it('keeps the token out of every recorded request URL', async () => {
    await connectLink(db);
    const local = createStub((request) => {
      if (request.url.includes('/media_publish')) return { status: 200, body: { id: 'ig-post-1' } };
      if (request.url.includes('/media')) return { status: 200, body: { id: 'container-1' } };
      return undefined;
    });
    stub = local;
    const fixture = await approvedItem(db);

    await publishItem(voiceContext(db, local), jobPayload(fixture));

    for (const request of local.requests) {
      expect(request.url).not.toContain(TEST_TOKEN);
      expect(request.body ?? '').not.toContain(TEST_TOKEN);
    }
    expect(local.requests.length).toBeGreaterThan(0);
  });

  it('does not log the caption text', async () => {
    await connectLink(db);
    const local = createStub((request) => {
      if (request.url.includes('/media_publish')) return { status: 200, body: { id: 'ig-post-1' } };
      if (request.url.includes('/media')) return { status: 200, body: { id: 'container-1' } };
      return undefined;
    });
    stub = local;
    const secretiveBody = 'A caption that mentions a private number 9876543210.';
    const fixture = await approvedItem(db, { body: secretiveBody });

    await publishItem(voiceContext(db, local), jobPayload(fixture));

    // The activity line names the item and an excerpt; the log line carries ids only.
    const logLines = captured.join('\n');
    expect(logLines).not.toContain('9876543210');
  });
});
