/**
 * POST /api/auth — sign in and sign out (S1–S5).
 *
 * Rate limited before the password is touched, so a wrong guess costs the same
 * thing a right one does — and the sixth attempt in a minute is refused with the
 * fixed wait message, not a hint about which half was wrong.
 */

import { eq } from 'drizzle-orm';
import { openDb } from '@/db/client';
import { accounts } from '@/db/schema';
import { verifyPassword } from '@/foundation/auth/password';
import { checkRateLimit, resetRateLimit } from '@/foundation/auth/rate-limit';
import {
  assertSameOrigin,
  clientAddress,
  failureResponse,
  jsonResponse,
  readCookie,
  readJson,
} from '@/foundation/auth/request';
import { SESSION_COOKIE, COOKIE_ATTRIBUTES, createSession, expireSession, verifyCookieValue } from '@/foundation/auth/session';
import { issueOwnerSession, revokeOwnerSession } from '@/foundation/auth/owner-session';
import { logger } from '@/shared/logger';
import { authActionSchema } from '@/shared/schemas';

export const dynamic = 'force-dynamic';

const WRONG_CREDENTIALS = 'That email or password is not right.';

function withCookie(response: Response, cookie: string): Response {
  const headers = new Headers(response.headers);
  headers.set('set-cookie', cookie);
  return new Response(response.body, { status: response.status, headers });
}

export async function POST(request: Request): Promise<Response> {
  const origin = assertSameOrigin(request, { allowMissingOrigin: false });
  if (!origin.ok) return failureResponse(origin.error, 403);

  const body = await readJson(request);
  if (!body.ok) return failureResponse(body.error, 400);

  const parsed = authActionSchema.safeParse(body.value);
  if (!parsed.success) {
    return failureResponse({ code: 'INVALID_INPUT', message: 'Something in that form is missing.', retryable: false }, 400);
  }

  const db = await openDb();
  const secret = process.env.SESSION_SECRET;
  if (secret === undefined || secret === '') {
    return failureResponse({ code: 'SECRET_MISSING', message: 'The server is missing SESSION_SECRET.', retryable: false }, 500);
  }

  if (parsed.data.action === 'signout') {
    const cookieValue = readCookie(request, SESSION_COOKIE);
    if (cookieValue) {
      const sessionId = await verifyCookieValue(cookieValue, secret);
      if (sessionId) {
        await expireSession(db, sessionId);
        // The u1 row stays for the record, revoked: nothing authenticates through it.
        await revokeOwnerSession(db, sessionId);
      }
    }
    return withCookie(jsonResponse({ ok: true }), `${SESSION_COOKIE}=; ${COOKIE_ATTRIBUTES}; Max-Age=0`);
  }

  const address = clientAddress(request);
  const limit = await checkRateLimit(db, { bucket: `signin:${address}` });
  if (!limit.ok) {
    logger.warn('signin.rate_limited', { address });
    return failureResponse(limit.error, 429);
  }

  const email = parsed.data.email.trim().toLowerCase();
  const [account] = await db.select().from(accounts).where(eq(accounts.email, email)).limit(1);
  const okPassword = account ? await verifyPassword(parsed.data.password, account.passwordHash) : false;

  if (!account || !okPassword) {
    logger.warn('signin.rejected', { email });
    return failureResponse({ code: 'UNAUTHENTICATED', message: WRONG_CREDENTIALS, retryable: false }, 401);
  }

  const now = new Date();
  const created = await createSession(db, { secret, now });
  if (!created.ok) return failureResponse(created.error, 503);

  /**
   * u1's own session row, mirroring this one: the same id, the same expiry, plus
   * the owner it belongs to (BR1.2). One cookie answers both — the AccessGate's row
   * for the earlier build's pages, this one for every u1 route, which needs an owner
   * id to scope a project to.
   */
  try {
    await issueOwnerSession(db, {
      sessionId: created.value.session.sessionId,
      ownerId: account.accountId,
      now,
    });
  } catch (error) {
    logger.error('signin.owner_session_failed', { error });
    await expireSession(db, created.value.session.sessionId);
    return failureResponse(
      { code: 'DB_UNAVAILABLE', message: 'The database is not responding. Try again in a moment.', retryable: true },
      503,
    );
  }

  await resetRateLimit(db, `signin:${address}`);

  return withCookie(jsonResponse({ ok: true }), created.value.cookie);
}
