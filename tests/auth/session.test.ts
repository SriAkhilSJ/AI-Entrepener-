/**
 * The door: rate limiting, expiry and the owner boundary.
 *
 * The last case is the one that matters: a handler has no session value, so the
 * compiler refuses the call and the runtime refuses it again.
 */

import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, DAY, freshDb, MINUTE, NOW, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { accounts, queueItems, rateLimits, sessions, type SessionRow } from '../../src/db/schema';
import { hashPassword, parseHash, TEST_ARGON2_PARAMS, verifyPassword } from '../../src/foundation/auth/password';
import { checkRateLimit, RATE_LIMIT_MAX } from '../../src/foundation/auth/rate-limit';
import {
  createSession,
  isExpired,
  readSession,
  sealCookieValue,
  sweepExpiredSessions,
  verifyCookieValue,
} from '../../src/foundation/auth/session';
import { isOwnerSession, requireOwner } from '../../src/foundation/auth/guard';
import { approve } from '../../src/foundation/queue/decide';
import { assertSameOrigin } from '../../src/foundation/auth/request';

let db: Db;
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

describe('the password', () => {
  it('stores a salted argon2id hash, never the password', async () => {
    const hash = await hashPassword('correct-horse-battery', TEST_ARGON2_PARAMS);
    expect(hash.startsWith('$argon2id$v=19$')).toBe(true);
    expect(hash).not.toContain('correct-horse-battery');

    const parsed = parseHash(hash);
    expect(parsed?.params.t).toBe(1);
    expect(parsed?.salt.length).toBe(16);
  });
  it('verifies the right password and refuses the wrong one', async () => {
    const hash = await hashPassword('correct-horse-battery', TEST_ARGON2_PARAMS);
    expect(await verifyPassword('correct-horse-battery', hash)).toBe(true);
    expect(await verifyPassword('wrong-password', hash)).toBe(false);
  });

  it('treats a malformed hash as a failed verification, not a crash', async () => {
    expect(await verifyPassword('anything', 'not-a-hash')).toBe(false);
  });

  it('the seed account signs in with the seed password', async () => {
    const [account] = await db.select().from(accounts).limit(1);
    expect(await verifyPassword('correct-horse-battery', account!.passwordHash)).toBe(true);
  });
});

describe('the session', () => {
  it('sets a hardened cookie with the attributes the design names', async () => {
    const created = await createSession(db, { secret: SECRET, now: NOW });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(created.value.cookie).toContain('HttpOnly');
    expect(created.value.cookie).toContain('Secure');
    expect(created.value.cookie).toContain('SameSite=Lax');
    expect(created.value.cookie).toContain('Path=/');
    expect(created.value.cookie).toContain('Max-Age=2592000');
    // The cookie carries an opaque id and a signature, never user data.
    expect(created.value.cookie).not.toContain('owner@example.com');
  });

  it('reads back a session it issued, and refuses a tampered cookie', async () => {
    const created = await createSession(db, { secret: SECRET, now: NOW });
    if (!created.ok) throw new Error('no session');

    const good = await readSession(db, created.value.cookieValue, { secret: SECRET, now: NOW });
    expect(good.ok && good.value?.sessionId).toBe(created.value.session.sessionId);

    const tampered = `${created.value.cookieValue.slice(0, -1)}x`;
    const bad = await readSession(db, tampered, { secret: SECRET, now: NOW });
    expect(bad.ok && bad.value).toBeNull();
  });

  it('refuses a cookie signed with another secret', async () => {
    const created = await createSession(db, { secret: SECRET, now: NOW });
    if (!created.ok) throw new Error('no session');
    expect(await verifyCookieValue(created.value.cookieValue, 'some-other-secret')).toBeNull();
  });

  it('asks for the password again after 30 idle days (A3)', async () => {
    const created = await createSession(db, { secret: SECRET, now: NOW });
    if (!created.ok) throw new Error('no session');

    const later = new Date(NOW.getTime() + 31 * DAY);
    expect(isExpired(created.value.session, later)).toBe(true);

    const read = await readSession(db, created.value.cookieValue, { secret: SECRET, now: later });
    expect(read.ok && read.value).toBeNull();
  });

  it('refreshes lastSeenAt at most once a minute', async () => {
    const created = await createSession(db, { secret: SECRET, now: NOW });
    if (!created.ok) throw new Error('no session');

    const within = new Date(NOW.getTime() + 30_000);
    const read = await readSession(db, created.value.cookieValue, { secret: SECRET, now: within });
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.value?.lastSeenAt.getTime()).toBe(NOW.getTime());

    const after = new Date(NOW.getTime() + 2 * MINUTE);
    const refreshed = await readSession(db, created.value.cookieValue, { secret: SECRET, now: after });
    expect(refreshed.ok).toBe(true);
    if (!refreshed.ok) return;
    expect(refreshed.value?.lastSeenAt.getTime()).toBe(after.getTime());
    expect(refreshed.value?.expiresAt.getTime()).toBe(after.getTime() + 30 * DAY);
  });

  it('sweeps expired rows rather than keeping them for ever', async () => {
    await db.insert(sessions).values({
      sessionId: 'old-one',
      issuedAt: new Date(NOW.getTime() - 40 * DAY),
      lastSeenAt: new Date(NOW.getTime() - 40 * DAY),
      expiresAt: new Date(NOW.getTime() - 10 * DAY),
    });
    const removed = await sweepExpiredSessions(db, NOW);
    expect(removed).toBe(1);
    const left = await db.select().from(sessions).where(eq(sessions.sessionId, 'old-one'));
    expect(left).toHaveLength(0);
  });
});

describe('the sign-in rate limit (A2)', () => {
  it('refuses the sixth attempt in a minute with the wait message', async () => {
    for (let attempt = 1; attempt <= RATE_LIMIT_MAX; attempt += 1) {
      const verdict = await checkRateLimit(db, { bucket: 'signin:1.2.3.4', now: NOW });
      expect(verdict.ok, `attempt ${attempt} should be allowed`).toBe(true);
    }

    const sixth = await checkRateLimit(db, { bucket: 'signin:1.2.3.4', now: NOW });
    expect(sixth.ok).toBe(false);
    if (!sixth.ok) {
      expect(sixth.error.code).toBe('RATE_LIMITED');
      expect(sixth.error.message).toBe('Too many attempts. Wait a minute and try again.');
    }
    expect(await db.select().from(rateLimits)).toHaveLength(1);
  });

  it('lets the address in again after the minute has passed', async () => {
    for (let attempt = 1; attempt <= RATE_LIMIT_MAX + 1; attempt += 1) {
      await checkRateLimit(db, { bucket: 'signin:5.6.7.8', now: NOW });
    }
    const later = await checkRateLimit(db, { bucket: 'signin:5.6.7.8', now: new Date(NOW.getTime() + 61_000) });
    expect(later.ok).toBe(true);
  });

  it('counts each address separately', async () => {
    for (let attempt = 1; attempt <= RATE_LIMIT_MAX; attempt += 1) {
      await checkRateLimit(db, { bucket: 'signin:a', now: NOW });
    }
    const other = await checkRateLimit(db, { bucket: 'signin:b', now: NOW });
    expect(other.ok).toBe(true);
  });
});

describe('the owner boundary (S6b)', () => {
  it('mints an owner session from a live row and refuses an expired one', async () => {
    const created = await createSession(db, { secret: SECRET, now: NOW });
    if (!created.ok) throw new Error('no session');

    const owner = requireOwner(created.value.session, NOW);
    expect(owner.ok).toBe(true);

    const expired = requireOwner(created.value.session, new Date(NOW.getTime() + 31 * DAY));
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.error.code).toBe('UNAUTHENTICATED');
  });

  it('refuses a plain session row at runtime, however it was cast', async () => {
    const created = await createSession(db, { secret: SECRET, now: NOW });
    if (!created.ok) throw new Error('no session');

    const plain: SessionRow = created.value.session;
    expect(isOwnerSession(plain)).toBe(false);

    const [row] = await db
      .insert(queueItems)
      .values({ kind: 'post', state: 'waiting', body: 'the draft', imageRef: 'r2://x.png' })
      .returning({ id: queueItems.queueItemId });

    // The compiler refuses a plain row: the type does not carry a session.
    const refused = await approve(db, {
      // @ts-expect-error a handler holds no OwnerSession, so it cannot call for one
      session: plain,
      queueItemId: row!.id,
      scheduledFor: new Date(NOW.getTime() + MINUTE),
      now: NOW,
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.code).toBe('FORBIDDEN');
  });

  it('lets the owner through the same call', async () => {
    const created = await createSession(db, { secret: SECRET, now: NOW });
    if (!created.ok) throw new Error('no session');
    const owner = requireOwner(created.value.session, NOW);
    if (!owner.ok) throw new Error('no owner');

    const [row] = await db
      .insert(queueItems)
      .values({ kind: 'post', state: 'waiting', body: 'the draft', imageRef: 'r2://x.png', claims: [] })
      .returning({ id: queueItems.queueItemId });

    const approved = await approve(db, {
      session: owner.value,
      queueItemId: row!.id,
      scheduledFor: new Date(NOW.getTime() + MINUTE),
      now: NOW,
    });
    expect(approved.ok).toBe(true);

    const [after] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, row!.id));
    expect(after?.state).toBe('approved');
  });
});

describe('the origin check (S11)', () => {
  it('accepts the app origin and refuses another one', () => {
    const good = new Request('http://127.0.0.1:3100/api/queue', {
      method: 'POST',
      headers: { origin: process.env.APP_ORIGIN ?? '' },
    });
    expect(assertSameOrigin(good).ok).toBe(true);

    const bad = new Request('http://127.0.0.1:3100/api/queue', {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    });
    const refused = assertSameOrigin(bad);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.code).toBe('FORBIDDEN');
  });

  it('refuses a state change with no origin at all, unless the route says otherwise', () => {
    const anonymous = new Request('http://127.0.0.1:3100/api/queue', { method: 'POST' });
    expect(assertSameOrigin(anonymous).ok).toBe(false);
    expect(assertSameOrigin(anonymous, { allowMissingOrigin: true }).ok).toBe(true);
  });

  it('keeps the cookie signature check and the origin check separate', async () => {
    const created = await createSession(db, { secret: SECRET, now: NOW });
    if (!created.ok) throw new Error('no session');
    expect(await sealCookieValue('abc', SECRET)).not.toBe(await sealCookieValue('abc', `${SECRET}x`));
  });
});

describe('a session row is one row per sign-in', () => {
  it('deletes the row when the session is expired on read', async () => {
    const created = await createSession(db, { secret: SECRET, now: NOW });
    if (!created.ok) throw new Error('no session');
    const later = new Date(NOW.getTime() + 31 * DAY);
    await readSession(db, created.value.cookieValue, { secret: SECRET, now: later });

    const rows = await db
      .select()
      .from(sessions)
      .where(and(eq(sessions.sessionId, created.value.session.sessionId)));
    expect(rows).toHaveLength(0);
  });
});
