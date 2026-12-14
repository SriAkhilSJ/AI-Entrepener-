 /**
 * GET and POST /api/settings — the niche, the cap, pause and resume (C13, C18).
 * Both verbs are the owner's: A25 says `getSettings` refuses without a session.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, openTestDb, ownerSession } from '../setup';
import type { Db } from '../../src/db/client';
import { SESSION_COOKIE, createSession } from '../../src/foundation/auth/session';
import { getSettings } from '../../src/foundation/workspace/settings';
import { GET, POST } from '../../src/app/api/settings/route';

let db: Db;
const ORIGIN = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100';
const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret';

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
});

async function cookieFor(): Promise<string> {
  const created = await createSession(db, { secret: SECRET });
  if (!created.ok) throw new Error('no session');
  return `${SESSION_COOKIE}=${created.value.cookieValue}`;
}

function request(body: unknown, options: { cookie?: string; origin?: string } = {}): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json', origin: options.origin ?? ORIGIN };
  if (options.cookie) headers.cookie = options.cookie;
  return new Request('http://127.0.0.1:3100/api/settings', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

function readRequest(cookie?: string, url = 'http://127.0.0.1:3100/api/settings'): Request {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  return new Request(url, { method: 'GET', headers });
}

describe('reading the settings (A25)', () => {
  it('refuses without an owner session', async () => {
    const response = await GET(readRequest());
    expect(response.status).toBe(401);

    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('UNAUTHENTICATED');
  });

  it('refuses a cookie that was not signed by this app', async () => {
    const response = await GET(readRequest(`${SESSION_COOKIE}=not-a-real-cookie`));
    expect(response.status).toBe(401);
  });

  it('returns them with an owner session, and never the key', async () => {
    const cookie = await cookieFor();
    const response = await GET(readRequest(cookie));
    expect(response.status).toBe(200);

    const text = await response.text();
    expect(text).toContain('dailyTokenCap');
    expect(text).not.toContain('sk-');
    expect(text).not.toContain('owner@example.com');
  });

  it('gives the same answer to the same owner the POST path uses', async () => {
    const owner = await ownerSession(db);
    const settings = await getSettings(db, { session: owner });
    expect(settings.ok).toBe(true);
  });
});

describe('changing the niche', () => {
  it('saves it with a session, and says when it applies', async () => {
    const cookie = await cookieFor();
    const response = await POST(request({ action: 'setNiche', niche: 'invoices for designers' }, { cookie }));
    expect(response.status).toBe(200);

    const body = (await response.json()) as { ok: boolean; appliesFrom: string };
    expect(body.ok).toBe(true);
    expect(body.appliesFrom).toBe('the next run');

    const owner = await ownerSession(db);
    const settings = await getSettings(db, { session: owner });
    expect(settings.ok && settings.value.niche).toBe('invoices for designers');
  });

  it('refuses without a session', async () => {
    const response = await POST(request({ action: 'setNiche', niche: 'anything' }));
    expect(response.status).toBe(401);
  });
});

describe('changing the cap', () => {
  it('saves a sensible cap and refuses a silly one', async () => {
    const cookie = await cookieFor();

    const saved = await POST(request({ action: 'setDailyTokenCap', dailyTokenCap: 5000 }, { cookie }));
    expect(saved.status).toBe(200);

    const refused = await POST(request({ action: 'setDailyTokenCap', dailyTokenCap: 10 }, { cookie }));
    expect(refused.status).toBe(400);
  });
});

describe('pausing and resuming', () => {
  it('pauses, then resumes with the owner session', async () => {
    const cookie = await cookieFor();

    const paused = await POST(request({ action: 'pause', reason: 'away for a day' }, { cookie }));
    expect(paused.status).toBe(200);

    const owner = await ownerSession(db);
    const state = await getSettings(db, { session: owner });
    expect(state.ok && state.value.paused).toBe(true);

    const resumed = await POST(request({ action: 'resume' }, { cookie }));
    expect(resumed.status).toBe(200);

    const after = await getSettings(db, { session: owner });
    expect(after.ok && after.value.paused).toBe(false);
  });

  it('refuses a resume with no session (A11)', async () => {
    const cookie = await cookieFor();
    await POST(request({ action: 'pause', reason: 'stopped' }, { cookie }));

    const refused = await POST(request({ action: 'resume' }));
    expect(refused.status).toBe(401);

    const owner = await ownerSession(db);
    const state = await getSettings(db, { session: owner });
    expect(state.ok && state.value.paused).toBe(true);
  });

  it('refuses another origin before anything is read', async () => {
    const cookie = await cookieFor();
    const response = await POST(
      request({ action: 'pause', reason: 'x' }, { cookie, origin: 'https://evil.example' }),
    );
    expect(response.status).toBe(403);
  });

  it('refuses a body that is not a setting', async () => {
    const cookie = await cookieFor();
    const response = await POST(request({ action: 'explode' }, { cookie }));
    expect(response.status).toBe(400);
  });
});
