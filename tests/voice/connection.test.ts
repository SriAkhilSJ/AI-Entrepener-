/**
 * The connection (u2-voice, functional-spec §4, §6).
 *
 * Three words, a token that is verified before it is stored, an expiry that reads
 * as `needs re-authorisation`, and a disconnect that leaves nothing behind. The
 * token itself is asserted absent from every surface this unit can return.
 */

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, NOW, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { accountLinks, activityEntries, connectionChecks, queueItems } from '../../src/db/schema';
import {
  STATE_WORDS,
  connect,
  disconnect,
  readConnection,
  stateOf,
  tokenFor,
} from '../../src/foundation/voice/connection';
import { decryptToken, encryptToken } from '../../src/foundation/voice/platform/credentials';
import { clearVoice, DAY, HOUR, connectLink, voiceContext } from './helpers';
import { createStub, json, platformError, TEST_KEY, TEST_TOKEN, tokenIdentity, type Stub } from './platform/stub';

let db: Db;
let stub: Stub | null = null;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  stub?.restore();
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearVoice(db);
  stub?.restore();
  stub = null;
});

describe('the token round trip', () => {
  it('encrypts and decrypts to the same value, and the stored text does not contain it', () => {
    const encrypted = encryptToken(TEST_TOKEN, TEST_KEY);
    expect(encrypted.ok).toBe(true);
    if (!encrypted.ok) return;

    expect(encrypted.value).not.toContain(TEST_TOKEN);
    expect(encrypted.value.startsWith('v1.')).toBe(true);

    const decrypted = decryptToken(encrypted.value, TEST_KEY);
    expect(decrypted.ok && decrypted.value).toBe(TEST_TOKEN);
  });

  it('fails to decrypt with a different key, and never returns a wrong token', () => {
    const encrypted = encryptToken(TEST_TOKEN, TEST_KEY);
    if (!encrypted.ok) throw new Error('fixture');

    const wrongKey = decryptToken(encrypted.value, 'a-completely-different-key');
    expect(wrongKey.ok).toBe(false);
    if (!wrongKey.ok) expect(wrongKey.error.code).toBe('CREDENTIAL_UNREADABLE');
  });

  it('refuses a tampered ciphertext', () => {
    const encrypted = encryptToken(TEST_TOKEN, TEST_KEY);
    if (!encrypted.ok) throw new Error('fixture');
    const parts = encrypted.value.split('.');
    const tampered = [parts[0], parts[1], parts[2], `${parts[3]?.slice(0, -4)}AAAA`].join('.');

    const result = decryptToken(tampered, TEST_KEY);
    expect(result.ok).toBe(false);
  });
});

describe('the three words', () => {
  it('says not connected when there is no row', async () => {
    const view = await readConnection(voiceContext(db, createStub(() => undefined)));
    expect(view.ok && view.value.state).toBe('not_connected');
    expect(view.ok && view.value.word).toBe('Not connected');
    expect(view.ok && view.value.sentence).toContain('Nothing will post');
  });

  it('says connected with the handle and the expiry date', async () => {
    await connectLink(db);
    const view = await readConnection(voiceContext(db, createStub(() => undefined)));
    expect(view.ok && view.value.word).toBe('Connected');
    expect(view.ok && view.value.displayName).toBe('the.owner');
    expect(view.ok && view.value.tokenExpiresAt).toBeInstanceOf(Date);
  });

  it('says needs re-authorisation when the token has expired', async () => {
    await connectLink(db, { expiresAt: new Date(NOW.getTime() - HOUR) });
    const view = await readConnection(voiceContext(db, createStub(() => undefined)));
    expect(view.ok && view.value.state).toBe('needs_reauthorisation');
    expect(view.ok && view.value.word).toBe(STATE_WORDS.needs_reauthorisation);
    expect(view.ok && view.value.tokenExpiresAt).toBeNull();
  });

  it('never treats an unknown state as connected', async () => {
    const [row] = await db
      .insert(accountLinks)
      .values({
        accountRef: 'ig-account-1',
        tokenCiphertext: 'v1.a.b.c',
        tokenExpiresAt: new Date(NOW.getTime() + DAY),
        state: 'needs_reauthorisation',
        createdAt: NOW,
        updatedAt: NOW,
      })
      .returning();
    expect(stateOf(row!, NOW)).toBe('needs_reauthorisation');
  });
});

describe('connecting', () => {
  it('verifies a good token, stores it encrypted, and records the handle', async () => {
    const local = createStub(() => tokenIdentity('ig-account-9', 'fresh.handle'));
    stub = local;
    const ctx = voiceContext(db, local);

    const result = await connect(ctx, { rawToken: `Bearer ${TEST_TOKEN}` });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.word).toBe('Connected');
    expect(result.value.displayName).toBe('fresh.handle');

    const [row] = await db.select().from(accountLinks);
    expect(row?.state).toBe('connected');
    expect(row?.accountRef).toBe('ig-account-9');
    expect(row?.tokenCiphertext).not.toContain(TEST_TOKEN);
    expect(row?.tokenExpiresAt).toBeInstanceOf(Date);

    const checks = await db.select().from(connectionChecks);
    expect(checks.map((check) => check.outcome)).toEqual(['ok']);

    const lines = await db.select().from(activityEntries).where(eq(activityEntries.action, 'connection_connected'));
    expect(lines).toHaveLength(1);
    expect(lines[0]?.reason).toContain('fresh.handle');

    // The token travelled in a header, never a query string (S20).
    expect(local.requests[0]?.headers.authorization).toBe(`Bearer ${TEST_TOKEN}`);
    expect(local.requests[0]?.url).not.toContain(TEST_TOKEN);
  });

  it('stores nothing when the platform refuses the token', async () => {
    const local = createStub(() => platformError('Session has expired', 401));
    stub = local;
    const ctx = voiceContext(db, local);

    const result = await connect(ctx, { rawToken: TEST_TOKEN });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toContain('refused this token');

    expect(await db.select().from(accountLinks)).toHaveLength(0);
    expect(await db.select().from(connectionChecks)).toHaveLength(0);
  });

  it('stores nothing when the platform does not answer', async () => {
    const local = createStub(() => ({ throwName: 'TypeError', throwCode: 'ENOTFOUND' }));
    stub = local;

    const result = await connect(voiceContext(db, local), { rawToken: TEST_TOKEN });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toContain('did not answer');
    expect(await db.select().from(accountLinks)).toHaveLength(0);
  });

  it('refuses a token that does not look like one, before any call', async () => {
    const local = createStub(() => tokenIdentity());
    stub = local;

    const result = await connect(voiceContext(db, local), { rawToken: 'too short' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toContain("doesn't look like an access token");
    expect(local.requests).toHaveLength(0);
  });

  it('re-authorises an expired connection and returns it to connected', async () => {
    await connectLink(db, { state: 'needs_reauthorisation' });
    const local = createStub(() => tokenIdentity('ig-account-1', 'the.owner'));
    stub = local;

    const result = await connect(voiceContext(db, local), { rawToken: TEST_TOKEN });
    expect(result.ok).toBe(true);

    const view = await readConnection(voiceContext(db, local));
    expect(view.ok && view.value.state).toBe('connected');
  });

  it('raises needs re-authorisation when a re-authorise is refused', async () => {
    await connectLink(db);
    const local = createStub(() => platformError('Invalid OAuth access token', 401));
    stub = local;

    const result = await connect(voiceContext(db, local), { rawToken: TEST_TOKEN });
    expect(result.ok).toBe(false);

    const [row] = await db.select().from(accountLinks);
    expect(row?.state).toBe('needs_reauthorisation');
    const checks = await db.select().from(connectionChecks);
    expect(checks.map((check) => check.outcome)).toEqual(['revoked']);
  });
});

describe('disconnecting', () => {
  it('destroys the token and the expiry, and leaves the queue exactly as it was', async () => {
    await connectLink(db);
    const [item] = await db
      .insert(queueItems)
      .values({ kind: 'post', state: 'approved', body: 'approved but not sent' })
      .returning({ queueItemId: queueItems.queueItemId });
    const local = createStub(() => undefined);
    stub = local;

    const result = await disconnect(voiceContext(db, local));
    expect(result.ok && result.value.state).toBe('not_connected');
    expect(local.requests).toHaveLength(0);

    const [row] = await db.select().from(accountLinks);
    expect(row?.tokenCiphertext).toBeNull();
    expect(row?.tokenExpiresAt).toBeNull();
    expect(row?.state).toBe('not_connected');

    const [after] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, item!.queueItemId));
    expect(after?.state).toBe('approved');
    expect(after?.body).toBe('approved but not sent');

    const lines = await db.select().from(activityEntries).where(eq(activityEntries.action, 'connection_disconnected'));
    expect(lines).toHaveLength(1);
    expect(lines[0]?.reason).toContain('Nothing will post');
  });

  it('is a no-op when nothing is connected', async () => {
    const local = createStub(() => undefined);
    const result = await disconnect(voiceContext(db, local));
    expect(result.ok && result.value.state).toBe('not_connected');
    expect(await db.select().from(accountLinks)).toHaveLength(0);
  });
});

describe('a token that cannot be read', () => {
  it('becomes needs re-authorisation with the designed sentence, never a retry', async () => {
    await connectLink(db);
    const local = createStub(() => undefined);
    stub = local;
    // A different key is exactly what a rotated TOKEN_ENCRYPTION_KEY looks like.
    const ctx = voiceContext(db, local, NOW, { key: 'a-rotated-key' });

    const [row] = await db.select().from(accountLinks);
    const token = await tokenFor(ctx, row!);
    expect(token.ok).toBe(false);

    const [after] = await db.select().from(accountLinks);
    expect(after?.state).toBe('needs_reauthorisation');
    const checks = await db.select().from(connectionChecks);
    expect(checks[0]?.outcome).toBe('expired');
    expect(checks[0]?.detail).toBe('The saved connection could not be read.');

    const view = await readConnection(ctx);
    expect(view.ok && view.value.state).toBe('needs_reauthorisation');
  });
});

/** The JSON the API returns must never carry the token; this is the shape check. */
describe('nothing returns the token', () => {
  it('serialises the view without a ciphertext or a token', async () => {
    await connectLink(db);
    const view = await readConnection(voiceContext(db, createStub(() => json({}))));
    expect(view.ok).toBe(true);
    if (!view.ok) return;
    const serialised = JSON.stringify(view.value);
    expect(serialised).not.toContain(TEST_TOKEN);
    expect(serialised).not.toContain('v1.');
    expect(serialised).not.toContain('tokenCiphertext');
  });
});
