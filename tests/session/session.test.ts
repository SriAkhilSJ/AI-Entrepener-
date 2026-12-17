/**
 * Step 8 — sessions (S4, BR1.2).
 *
 * A session is a row: expiry and revocation are facts in the database, not a claim
 * in a cookie. These tests drive that row — an expired session authenticates
 * nothing, a revoked one authenticates nothing immediately, and a slide never
 * resurrects one that lapsed.
 *
 * The rate limit is the same rule from the other side: five a minute per address,
 * counted in Postgres, and the sixth is the wait message.
 */

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { checkRateLimit, resetRateLimit, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS } from '../../src/foundation/auth/rate-limit';
import { SESSION_LIFETIME_MS, sessionStore } from '../../src/foundation/session/store';
import { requireOwner, isOwnerSession, readOwnerSession, revokeOwnerSession, ownerCookie } from '../../src/foundation/auth/owner-session';
import { SESSION_COOKIE, sealCookieValue } from '../../src/foundation/auth/session';
import { NOW, anOwner, resetU1 } from '../fixtures/u1';

const DAY = 24 * 60 * 60 * 1000;
const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret-0123456789abcdef';

let db: Db;
let ownerId: string;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  await resetU1(db);
  await db.execute(sql`TRUNCATE TABLE rate_limit`);
  ownerId = anOwner();
});

describe('issuing and verifying', () => {
  it('issues a live session that verifies, with a thirty-day expiry', async () => {
    const store = sessionStore(db);
    const session = await store.issue(ownerId, { now: NOW });

    expect(session.ownerId).toBe(ownerId);
    expect(session.revokedAt).toBeNull();
    expect(session.expiresAt.getTime() - NOW.getTime()).toBe(SESSION_LIFETIME_MS);

    const live = await store.verify(session.sessionId, new Date(NOW.getTime() + DAY));
    expect(live?.sessionId).toBe(session.sessionId);
  });

  it('authenticates nothing once the expiry has passed', async () => {
    const store = sessionStore(db);
    const session = await store.issue(ownerId, { now: NOW });

    const justBefore = new Date(NOW.getTime() + SESSION_LIFETIME_MS - 1);
    const justAfter = new Date(NOW.getTime() + SESSION_LIFETIME_MS + 1);
    expect(await store.verify(session.sessionId, justBefore)).not.toBeNull();
    expect(await store.verify(session.sessionId, justAfter)).toBeNull();
  });

  it('answers null for an id that was never issued, and for a blank one', async () => {
    const store = sessionStore(db);
    expect(await store.verify('no-such-session', NOW)).toBeNull();
    expect(await store.verify('', NOW)).toBeNull();
    expect(await store.verify(undefined, NOW)).toBeNull();
    expect(await store.verify(null, NOW)).toBeNull();
  });

  it('refuses to issue a session with no owner', async () => {
    await expect(sessionStore(db).issue('   ', { now: NOW })).rejects.toThrow(/needs an owner/);
  });
});

describe('revocation is immediate', () => {
  it('stops a session authenticating the moment it is revoked', async () => {
    const store = sessionStore(db);
    const session = await store.issue(ownerId, { now: NOW });
    expect(await store.verify(session.sessionId, NOW)).not.toBeNull();

    await store.revoke(session.sessionId, new Date(NOW.getTime() + 1000));

    expect(await store.verify(session.sessionId, new Date(NOW.getTime() + 2000))).toBeNull();
  });

  it('leaves the other sessions of the same owner alone (edge case, §W1)', async () => {
    const store = sessionStore(db);
    const first = await store.issue(ownerId, { now: NOW });
    const second = await store.issue(ownerId, { now: NOW });

    await revokeOwnerSession(db, first.sessionId, NOW);

    expect(await store.verify(first.sessionId, NOW)).toBeNull();
    expect(await store.verify(second.sessionId, NOW)).not.toBeNull();
  });

  it('is idempotent and harmless for an unknown id', async () => {
    const store = sessionStore(db);
    const session = await store.issue(ownerId, { now: NOW });
    await store.revoke(session.sessionId, NOW);
    await expect(store.revoke(session.sessionId, NOW)).resolves.toBeUndefined();
    await expect(store.revoke('never-issued', NOW)).resolves.toBeUndefined();
  });
});

describe('sliding the expiry', () => {
  it('extends a live session from the moment it is slid', async () => {
    const store = sessionStore(db);
    const session = await store.issue(ownerId, { now: NOW });
    const later = new Date(NOW.getTime() + 10 * DAY);

    const slid = await store.slide(session.sessionId, later);
    expect(slid?.expiresAt.getTime()).toBe(later.getTime() + SESSION_LIFETIME_MS);
    expect(await store.verify(session.sessionId, new Date(later.getTime() + 20 * DAY))).not.toBeNull();
  });

  it('never resurrects an expired session, and refuses a revoked one', async () => {
    const store = sessionStore(db);
    const session = await store.issue(ownerId, { now: NOW });
    const afterExpiry = new Date(NOW.getTime() + SESSION_LIFETIME_MS + 1);

    expect(await store.slide(session.sessionId, afterExpiry)).toBeNull();

    const revoked = await store.issue(ownerId, { now: NOW });
    await store.revoke(revoked.sessionId, NOW);
    expect(await store.slide(revoked.sessionId, NOW)).toBeNull();
  });
});

describe('the owner boundary (BR1.2)', () => {
  it('mints an owner session only from a live row', async () => {
    const store = sessionStore(db);
    const session = await store.issue(ownerId, { now: NOW });

    const owner = requireOwner(session, NOW);
    expect(owner.ok).toBe(true);
    expect(owner.ok && owner.value.ownerId).toBe(ownerId);
    expect(owner.ok && isOwnerSession(owner.value)).toBe(true);

    expect(requireOwner(null).ok).toBe(false);
    expect(requireOwner({ ...session, revokedAt: NOW }, NOW).ok).toBe(false);
    expect(requireOwner(session, new Date(NOW.getTime() + SESSION_LIFETIME_MS + 1)).ok).toBe(false);
    expect(requireOwner(session, NOW).ok && isOwnerSession({ ...session })).toBe(false);
  });

  it('reads the session a request carries, and nothing from a forged cookie', async () => {
    const store = sessionStore(db);
    const session = await store.issue(ownerId, { now: NOW });
    const good = await sealCookieValue(session.sessionId, SECRET);

    const read = await readOwnerSession(db, good, { secret: SECRET, now: NOW });
    expect(read.ok && read.value?.sessionId).toBe(session.sessionId);

    const forged = `${session.sessionId}.not-the-signature`;
    const refused = await readOwnerSession(db, forged, { secret: SECRET, now: NOW });
    expect(refused.ok && refused.value).toBeNull();

    const absent = await readOwnerSession(db, null, { secret: SECRET, now: NOW });
    expect(absent.ok && absent.value).toBeNull();
  });

  it('refuses a cookie whose row was revoked, however valid the seal', async () => {
    const store = sessionStore(db);
    const session = await store.issue(ownerId, { now: NOW });
    const sealed = await sealCookieValue(session.sessionId, SECRET);
    await store.revoke(session.sessionId, NOW);

    const read = await readOwnerSession(db, sealed, { secret: SECRET, now: NOW });
    expect(read.ok && read.value).toBeNull();
  });

  it('slides once the expiry is more than a minute stale', async () => {
    const store = sessionStore(db);
    const session = await store.issue(ownerId, { now: NOW });
    const sealed = await sealCookieValue(session.sessionId, SECRET);
    const later = new Date(NOW.getTime() + DAY);

    const read = await readOwnerSession(db, sealed, { secret: SECRET, now: later });
    expect(read.ok).toBe(true);
    const slid = await store.verify(session.sessionId, later);
    expect(slid?.expiresAt.getTime()).toBe(later.getTime() + SESSION_LIFETIME_MS);
  });

  it('seals a cookie with the same attributes the AccessGate uses', async () => {
    const store = sessionStore(db);
    const session = await store.issue(ownerId, { now: NOW });
    const cookie = await ownerCookie(session.sessionId, SECRET);
    expect(cookie).toContain(`${SESSION_COOKIE}=`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Lax');
  });
});

describe('the sign-in rate limit (S3)', () => {
  it('allows five attempts a minute and refuses the sixth with the wait message', async () => {
    for (let attempt = 1; attempt <= RATE_LIMIT_MAX; attempt += 1) {
      const verdict = await checkRateLimit(db, { bucket: 'signin:10.0.0.1', now: NOW });
      expect(verdict.ok, `attempt ${attempt} should be allowed`).toBe(true);
    }

    const sixth = await checkRateLimit(db, { bucket: 'signin:10.0.0.1', now: NOW });
    expect(sixth.ok).toBe(false);
    expect(sixth.ok === false && sixth.error.code).toBe('RATE_LIMITED');
    expect(sixth.ok === false && sixth.error.message).toBe('Too many attempts. Wait a minute and try again.');
  });

  it('counts each address on its own, and resets when the window passes', async () => {
    for (let attempt = 0; attempt < RATE_LIMIT_MAX; attempt += 1) {
      await checkRateLimit(db, { bucket: 'signin:10.0.0.1', now: NOW });
    }
    expect((await checkRateLimit(db, { bucket: 'signin:10.0.0.2', now: NOW })).ok).toBe(true);

    const afterWindow = new Date(NOW.getTime() + RATE_LIMIT_WINDOW_MS + 1);
    expect((await checkRateLimit(db, { bucket: 'signin:10.0.0.1', now: afterWindow })).ok).toBe(true);
  });

  it('forgets the count after a successful sign-in', async () => {
    for (let attempt = 0; attempt < RATE_LIMIT_MAX; attempt += 1) {
      await checkRateLimit(db, { bucket: 'signin:10.0.0.3', now: NOW });
    }
    expect((await checkRateLimit(db, { bucket: 'signin:10.0.0.3', now: NOW })).ok).toBe(false);

    await resetRateLimit(db, 'signin:10.0.0.3');
    expect((await checkRateLimit(db, { bucket: 'signin:10.0.0.3', now: NOW })).ok).toBe(true);
  });
});
