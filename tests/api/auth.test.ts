/**
 * POST /api/auth — the door on a real request (S1–S5).
 *
 * Right credentials set a hardened cookie; wrong ones say one plain line; the
 * sixth attempt in a minute is the wait message; sign-out removes the row.
 */

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { sessions } from '../../src/db/schema';
import { SESSION_COOKIE } from '../../src/foundation/auth/session';
import { POST } from '../../src/app/api/auth/route';

let db: Db;
const ORIGIN = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100';

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
});

function request(body: unknown, options: { origin?: string | null; ip?: string; cookie?: string } = {}): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.origin = origin;
  headers['x-forwarded-for'] = options.ip ?? '10.0.0.1';
  if (options.cookie) headers.cookie = options.cookie;
  return new Request('http://127.0.0.1:3100/api/auth', { method: 'POST', headers, body: JSON.stringify(body) });
}

describe('signing in', () => {
  it('sets a hardened cookie for the right password, and stores a session row', async () => {
    const response = await POST(
      request({ action: 'signin', email: 'owner@example.com', password: 'correct-horse-battery' }),
    );
    expect(response.status).toBe(200);

    const cookie = response.headers.get('set-cookie') ?? '';
    expect(cookie).toContain(`${SESSION_COOKIE}=`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).not.toContain('correct-horse-battery');
    expect(await db.select().from(sessions)).toHaveLength(1);
  });

  it('says one plain line for a wrong password, and never which half was wrong', async () => {
    const response = await POST(
      request({ action: 'signin', email: 'owner@example.com', password: 'nope' }),
    );
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('UNAUTHENTICATED');
    expect(body.error.message).toBe('That email or password is not right.');
    expect(await db.select().from(sessions)).toHaveLength(0);
  });

  it('refuses the sixth attempt in a minute with the wait message (A2)', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const allowed = await POST(request({ action: 'signin', email: 'owner@example.com', password: 'nope' }));
      expect(allowed.status).toBe(401);
    }
    const sixth = await POST(request({ action: 'signin', email: 'owner@example.com', password: 'nope' }));
    expect(sixth.status).toBe(429);
    const body = (await sixth.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('RATE_LIMITED');
    expect(body.error.message).toBe('Too many attempts. Wait a minute and try again.');
  });

  it('refuses a body that is not a valid request', async () => {
    const response = await POST(request({ action: 'signin', email: 'not-an-email', password: 'x' }));
    expect(response.status).toBe(400);
  });

  it('refuses a request from another origin before it reads the password (S11)', async () => {
    const response = await POST(
      request(
        { action: 'signin', email: 'owner@example.com', password: 'correct-horse-battery' },
        { origin: 'https://evil.example' },
      ),
    );
    expect(response.status).toBe(403);
    expect(await db.select().from(sessions)).toHaveLength(0);
  });

  it('refuses malformed JSON without throwing', async () => {
    const response = await POST(
      new Request('http://127.0.0.1:3100/api/auth', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: '{not json',
      }),
    );
    expect(response.status).toBe(400);
  });
});

describe('signing out', () => {
  it('removes the session it was given', async () => {
    const signedIn = await POST(
      request({ action: 'signin', email: 'owner@example.com', password: 'correct-horse-battery' }),
    );
    const cookie = (signedIn.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    expect(cookie).toContain(SESSION_COOKIE);

    const response = await POST(request({ action: 'signout' }, { cookie }));
    expect(response.status).toBe(200);
    expect(await db.select().from(sessions)).toHaveLength(0);
  });

  it('is harmless with no cookie at all', async () => {
    const response = await POST(request({ action: 'signout' }));
    expect(response.status).toBe(200);
  });

  it('leaves other sessions alone', async () => {
    const first = await POST(
      request({ action: 'signin', email: 'owner@example.com', password: 'correct-horse-battery' }),
    );
    await POST(request({ action: 'signin', email: 'owner@example.com', password: 'correct-horse-battery' }));
    const cookie = (first.headers.get('set-cookie') ?? '').split(';')[0] ?? '';

    await POST(request({ action: 'signout' }, { cookie }));
    const left = await db.select().from(sessions);
    expect(left).toHaveLength(1);
    expect(left[0]?.sessionId).toBeTruthy();
    expect(
      (await db.select().from(sessions).where(eq(sessions.sessionId, 'nope'))).length,
    ).toBe(0);
  });
});
