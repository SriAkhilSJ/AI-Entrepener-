/**
 * /api/connection (u2-voice, security-design §4).
 *
 * The owner boundary is the first thing tested, because a connection endpoint
 * that answers without a session is a credential endpoint that answers without a
 * session. Then: a good token stores, a refused token stores nothing, and no
 * response on any path carries the token.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearFacts, closeTestDb, freshDb, NOW, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { accountLinks } from '../../src/db/schema';
import { SESSION_COOKIE, createSession } from '../../src/foundation/auth/session';
import { setVoiceContextFactory } from '../../src/foundation/voice/publish';
import { DELETE, GET, POST } from '../../src/app/api/connection/route';
import { clearVoice, voiceContext } from '../voice/helpers';
import { createStub, platformError, TEST_TOKEN, tokenIdentity, type Stub } from '../voice/platform/stub';

let db: Db;
let stub: Stub | null = null;
/** Flipped by the refusal test; the stub reads it on every call. */
let localRefuse = false;
const ORIGIN = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100';
const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret';

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  stub?.restore();
  setVoiceContextFactory(null);
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearFacts(db);
  await clearVoice(db);
  stub?.restore();
  const local = createStub((request) => {
    if (request.url.includes('/me')) {
      // The fixture token is refused only when the test's route says so.
      return localRefuse ? platformError('Invalid OAuth access token', 401) : tokenIdentity('ig-account-1', 'the.owner');
    }
    return undefined;
  });
  stub = local;
  localRefuse = false;
  setVoiceContextFactory((handle, now) => voiceContext(handle, local, now));
});

async function cookieFor(): Promise<string> {
  const created = await createSession(db, { secret: SECRET });
  if (!created.ok) throw new Error('no session');
  return `${SESSION_COOKIE}=${created.value.cookieValue}`;
}

function request(method: 'GET' | 'POST' | 'DELETE', options: { cookie?: string; origin?: string | null; body?: unknown } = {}): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (options.cookie) headers.cookie = options.cookie;
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.origin = origin;
  return new Request('http://127.0.0.1:3100/api/connection', {
    method,
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

describe('the connection route', () => {
  it('refuses every verb without a session', async () => {
    expect((await GET(request('GET'))).status).toBe(401);
    expect((await POST(request('POST', { body: { token: TEST_TOKEN } }))).status).toBe(401);
    expect((await DELETE(request('DELETE'))).status).toBe(401);
  });

  it('refuses a state change from another origin', async () => {
    const cookie = await cookieFor();
    const response = await POST(
      request('POST', { cookie, origin: 'https://evil.example', body: { token: TEST_TOKEN } }),
    );
    expect(response.status).toBe(403);
    expect(await db.select().from(accountLinks)).toHaveLength(0);
  });

  it('reports not connected before anything is stored', async () => {
    const cookie = await cookieFor();
    const response = await GET(request('GET', { cookie }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; connection: { state: string; word: string } };
    expect(body.ok).toBe(true);
    expect(body.connection.state).toBe('not_connected');
    expect(body.connection.word).toBe('Not connected');
  });

  it('stores a verified token and returns the state, never the token', async () => {
    const cookie = await cookieFor();
    const response = await POST(request('POST', { cookie, body: { token: TEST_TOKEN } }));
    expect(response.status).toBe(200);

    const text = await response.text();
    expect(text).not.toContain(TEST_TOKEN);
    expect(text).not.toContain('tokenCiphertext');
    const body = JSON.parse(text) as { ok: boolean; connection: { state: string; displayName: string } };
    expect(body.connection.state).toBe('connected');
    expect(body.connection.displayName).toBe('the.owner');

    const [row] = await db.select().from(accountLinks);
    expect(row?.state).toBe('connected');
    expect(row?.tokenCiphertext).not.toContain(TEST_TOKEN);
  });

  it('stores nothing and shows the platform sentence when the token is refused', async () => {
    localRefuse = true;
    const cookie = await cookieFor();
    const response = await POST(request('POST', { cookie, body: { token: TEST_TOKEN } }));
    expect(response.status).toBe(400);

    const text = await response.text();
    expect(text).not.toContain(TEST_TOKEN);
    const body = JSON.parse(text) as { ok: boolean; error: { message: string } };
    expect(body.error.message).toContain('refused this token');
    expect(await db.select().from(accountLinks)).toHaveLength(0);
  });

  it('refuses a body that is not a token', async () => {
    const cookie = await cookieFor();
    const response = await POST(request('POST', { cookie, body: { nothing: true } }));
    expect(response.status).toBe(400);
  });

  it('destroys the token on disconnect', async () => {
    const cookie = await cookieFor();
    await POST(request('POST', { cookie, body: { token: TEST_TOKEN } }));

    const response = await DELETE(request('DELETE', { cookie }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { connection: { state: string } };
    expect(body.connection.state).toBe('not_connected');

    const [row] = await db.select().from(accountLinks);
    expect(row?.tokenCiphertext).toBeNull();
    expect(row?.tokenExpiresAt).toBeNull();
  });

  it('counts attempts per address and refuses the sixth in a minute', async () => {
    const cookie = await cookieFor();
    localRefuse = true;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const allowed = await POST(request('POST', { cookie, body: { token: TEST_TOKEN } }));
      expect(allowed.status).toBe(400);
    }
    const limited = await POST(request('POST', { cookie, body: { token: TEST_TOKEN } }));
    expect(limited.status).toBe(429);
  });

  it('returns the handle and the expiry after a successful connect', async () => {
    const cookie = await cookieFor();
    await POST(request('POST', { cookie, body: { token: TEST_TOKEN } }));

    const response = await GET(request('GET', { cookie }));
    const body = (await response.json()) as {
      connection: { displayName: string; tokenExpiresAt: string; sentence: string };
      history: { outcome: string }[];
    };
    expect(body.connection.displayName).toBe('the.owner');
    expect(new Date(body.connection.tokenExpiresAt).getTime()).toBeGreaterThan(NOW.getTime());
    expect(body.connection.sentence).toContain('Approved items will post');
    expect(body.history.map((check) => check.outcome)).toEqual(['ok']);
  });
});
