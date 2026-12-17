/**
 * The owner boundary for this unit (BR1.2, C1).
 *
 * Why this is a sibling of `session.ts` and `guard.ts` rather than an edit to
 * them: those two serve the AccessGate that shipped before this unit — a session
 * row with no owner and no `revokedAt`. Rewriting them would change that build's
 * behaviour for no gain here. What u1 needs is the same three ideas (a sealed
 * cookie, a live row, a branded owner) against **its own** session record, so the
 * HMAC helpers, the cookie name and the attributes are imported from `session.ts`
 * and only the parts that differ are written here.
 *
 * The brand is the point. `requireOwner` is the only function that can produce an
 * `OwnerSession`, and every owner-only repository call in this unit takes one.
 * A route that forgets to check its session does not get a quieter failure — it
 * has no value to pass.
 */

import type { Db } from '../../db/client';
import { PLAIN_MESSAGES } from '../../shared/errors';
import { fail, failWith, ok, type Result } from '../../shared/result';
import { sessionStore, type SessionRecord } from '../session/store';
import { readCookie } from './request';
import {
  COOKIE_ATTRIBUTES,
  SESSION_COOKIE,
  SESSION_MAX_AGE_MS,
  TOUCH_INTERVAL_MS,
  sealCookieValue,
  verifyCookieValue,
  isExpired,
} from './session';

const OWNER_BRAND: unique symbol = Symbol('u1.owner-session');

/** A live session that has been checked, with the owner's id on it. */
export type OwnerSession = SessionRecord & { readonly [OWNER_BRAND]: true };

/** Mints the branded session. Call it after a live row came back; there is no other way. */
export function requireOwner(
  session: SessionRecord | null | undefined,
  now: Date = new Date(),
): Result<OwnerSession> {
  if (!session) {
    return fail({ code: 'UNAUTHENTICATED', message: PLAIN_MESSAGES.UNAUTHENTICATED, retryable: false });
  }
  if (session.revokedAt !== null) {
    return fail({ code: 'UNAUTHENTICATED', message: PLAIN_MESSAGES.UNAUTHENTICATED, retryable: false });
  }
  if (isExpired(session, now)) {
    return fail({ code: 'UNAUTHENTICATED', message: PLAIN_MESSAGES.UNAUTHENTICATED, retryable: false });
  }
  return ok({ ...session, [OWNER_BRAND]: true } as OwnerSession);
}

/** Runtime proof, for a value cast past the compiler. */
export function isOwnerSession(value: unknown): value is OwnerSession {
  if (value === null || typeof value !== 'object') return false;
  return (value as Record<symbol, unknown>)[OWNER_BRAND] === true;
}

/** The cookie for a session id: the existing HMAC seal, unchanged. */
export async function ownerCookie(sessionId: string, secret: string): Promise<string> {
  const value = await sealCookieValue(sessionId, secret);
  return `${SESSION_COOKIE}=${value}; ${COOKIE_ATTRIBUTES}`;
}

/**
 * Mirrors one session row created by the AccessGate into `owner_session`, with the
 * owner's id and the same id and expiry — so one cookie answers both.
 */
export async function issueOwnerSession(
  db: Db,
  options: { sessionId: string; ownerId: string; now: Date },
): Promise<SessionRecord> {
  return sessionStore(db).issue(options.ownerId, { now: options.now, sessionId: options.sessionId });
}

/** Sign-out: the row stays for the record, but nothing authenticates through it again. */
export async function revokeOwnerSession(db: Db, sessionId: string, now: Date = new Date()): Promise<void> {
  await sessionStore(db).revoke(sessionId, now);
}

/**
 * The session a request carries, verified against its row.
 *
 * The signature check alone is not the answer: a valid seal on a revoked or
 * expired row is `null`. The expiry slides at most once a minute (`TOUCH_INTERVAL_MS`),
 * so an active owner is never signed out mid-use and a request is not a write
 * every time.
 */
export async function readOwnerSession(
  db: Db,
  cookieValue: string | null | undefined,
  options: { secret: string; now?: Date },
): Promise<Result<OwnerSession | null>> {
  if (!cookieValue) return ok(null);
  const now = options.now ?? new Date();

  const sessionId = await verifyCookieValue(cookieValue, options.secret);
  if (sessionId === null) return ok(null);

  const store = sessionStore(db);
  const session = await store.verify(sessionId, now);
  if (!session) return ok(null);

  const dueForSlide = session.expiresAt.getTime() - now.getTime() <= SESSION_MAX_AGE_MS - TOUCH_INTERVAL_MS;
  if (!dueForSlide) return requireOwner(session, now);

  const slid = await store.slide(sessionId, now);
  const owner = requireOwner(slid ?? session, now);
  return owner.ok ? ok(owner.value) : ok(null);
}

/**
 * The whole check, from a `Request`: cookie, seal, live row, brand.
 *
 * Absent or unreadable is `UNAUTHENTICATED` with no detail — a caller cannot tell
 * "no cookie" from "revoked", which is deliberate.
 */
export async function ownerFromRequest(
  db: Db,
  request: Request,
  options: { secret?: string; now?: Date } = {},
): Promise<Result<OwnerSession>> {
  const secret = options.secret ?? process.env.SESSION_SECRET;
  if (secret === undefined || secret.trim() === '') {
    return failWith('SECRET_MISSING', 'The server is missing SESSION_SECRET.');
  }
  const cookieValue = readCookie(request, SESSION_COOKIE);
  const session = await readOwnerSession(db, cookieValue, { secret, ...(options.now ? { now: options.now } : {}) });
  if (!session.ok) return session;
  return requireOwner(session.value, options.now ?? new Date());
}
