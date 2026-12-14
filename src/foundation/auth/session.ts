/**
 * Sessions (S4, S5).
 *
 * The cookie carries an opaque id plus an HMAC over that id — never user data.
 * Expiry is a `Session` row checked server-side, so a copied cookie cannot
 * outlive its row.
 *
 * Attributes, exactly as security-design.md states them:
 *   HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000
 *
 * The HMAC uses WebCrypto, so the same code verifies a cookie in middleware
 * (edge runtime) and in a route handler (node runtime).
 */

import { and, eq, gt, lt } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { sessions, type SessionRow } from '../../db/schema';
import { failWith, ok, type Result } from '../../shared/result';

export const SESSION_COOKIE = 'ai_founder_session';
export const SESSION_MAX_AGE_SECONDS = 2_592_000; // 30 days
export const SESSION_MAX_AGE_MS = SESSION_MAX_AGE_SECONDS * 1000;
/** `lastSeenAt` is refreshed at most once a minute, to avoid a write per request. */
export const TOUCH_INTERVAL_MS = 60_000;

export const COOKIE_ATTRIBUTES = 'HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000';

const encoder = new TextEncoder();

/**
 * WebCrypto and `btoa` only — no Node built-in — so the same code verifies a
 * cookie in middleware (edge runtime) and in a route handler (node runtime).
 */
function randomHex(bytes: number): string {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  let hex = '';
  for (const byte of buffer) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

async function sign(sessionId: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(sessionId));
  return toBase64Url(new Uint8Array(signature));
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return diff === 0;
}

export async function sealCookieValue(sessionId: string, secret: string): Promise<string> {
  const signature = await sign(sessionId, secret);
  return `${sessionId}.${signature}`;
}

/** Verifies the signature only; used by middleware, which has no database. */
export async function verifyCookieValue(cookieValue: string, secret: string): Promise<string | null> {
  const separator = cookieValue.lastIndexOf('.');
  if (separator <= 0) return null;
  const sessionId = cookieValue.slice(0, separator);
  const signature = cookieValue.slice(separator + 1);
  const expected = await sign(sessionId, secret);
  return constantTimeEquals(signature, expected) ? sessionId : null;
}

export function isExpired(session: Pick<SessionRow, 'expiresAt'>, now: Date): boolean {
  return session.expiresAt.getTime() <= now.getTime();
}

export type CreatedSession = {
  session: SessionRow;
  cookieValue: string;
  cookie: string;
};

export async function createSession(
  db: Db,
  options: { secret: string; now?: Date },
): Promise<Result<CreatedSession>> {
  const now = options.now ?? new Date();
  const sessionId = randomHex(32);
  const expiresAt = new Date(now.getTime() + SESSION_MAX_AGE_MS);
  try {
    const [session] = await db
      .insert(sessions)
      .values({ sessionId, issuedAt: now, lastSeenAt: now, expiresAt })
      .returning();
    if (!session) return failWith('DB_UNAVAILABLE', 'The session could not be stored.');
    const cookieValue = await sealCookieValue(sessionId, options.secret);
    return ok({
      session,
      cookieValue,
      cookie: `${SESSION_COOKIE}=${cookieValue}; ${COOKIE_ATTRIBUTES}`,
    });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The database is not responding. Try again in a moment.', true);
  }
}

/**
 * Reads the session a cookie names. Refreshes `lastSeenAt`/`expiresAt` at most
 * once a minute. An expired or missing row is simply "no session".
 */
export async function readSession(
  db: Db,
  cookieValue: string | null | undefined,
  options: { secret: string; now?: Date },
): Promise<Result<SessionRow | null>> {
  if (!cookieValue) return ok(null);
  const now = options.now ?? new Date();
  const sessionId = await verifyCookieValue(cookieValue, options.secret);
  if (sessionId === null) return ok(null);

  try {
    const [session] = await db.select().from(sessions).where(eq(sessions.sessionId, sessionId)).limit(1);
    if (!session) return ok(null);
    if (isExpired(session, now)) {
      await db.delete(sessions).where(eq(sessions.sessionId, sessionId));
      return ok(null);
    }
    const stale = now.getTime() - session.lastSeenAt.getTime() >= TOUCH_INTERVAL_MS;
    if (!stale) return ok(session);

    const [refreshed] = await db
      .update(sessions)
      .set({ lastSeenAt: now, expiresAt: new Date(now.getTime() + SESSION_MAX_AGE_MS) })
      .where(eq(sessions.sessionId, sessionId))
      .returning();
    return ok(refreshed ?? session);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The database is not responding. Try again in a moment.', true);
  }
}

export async function expireSession(db: Db, sessionId: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.sessionId, sessionId));
}

export async function sweepExpiredSessions(db: Db, now: Date): Promise<number> {
  const removed = await db.delete(sessions).where(lt(sessions.expiresAt, now)).returning({ id: sessions.sessionId });
  return removed.length;
}

/** Only used to keep the sign-in table honest: one session row per cookie. */
export async function sessionExists(db: Db, sessionId: string, now: Date): Promise<boolean> {
  const [row] = await db
    .select({ id: sessions.sessionId })
    .from(sessions)
    .where(and(eq(sessions.sessionId, sessionId), gt(sessions.expiresAt, now)))
    .limit(1);
  return row !== undefined;
}
