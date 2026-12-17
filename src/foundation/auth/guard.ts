/**
 * The owner boundary (S6, S6b).
 *
 * This is the mechanism, not a convention. The owner-only functions take an
 * `OwnerSession` — a value only `requireOwner` can mint, because the brand key
 * is a module-private symbol. A registered handler (the AI's own code) holds no
 * owner session and therefore cannot pass one: it does not have the type, and
 * it cannot fabricate the value at runtime either.
 *
 * Compare `hasOwnerSession()`: a boolean is a check a caller can skip. A
 * required parameter is one the compiler will not let them skip.
 */

import type { SessionRow } from '../../db/schema';
import { PLAIN_MESSAGES } from '../../shared/errors';
import { fail, ok, type Result } from '../../shared/result';

const OWNER_BRAND: unique symbol = Symbol('ai-founder.owner-session');

export type OwnerSession = SessionRow & { readonly [OWNER_BRAND]: true };

/**
 * Mints the branded session. Call it once, after `readSession` returned a live
 * row; pass the result down. There is no other way to make an `OwnerSession`.
 */
export function requireOwner(session: SessionRow | null | undefined, now: Date = new Date()): Result<OwnerSession> {
  if (!session) {
    return fail({ code: 'UNAUTHENTICATED', message: PLAIN_MESSAGES.UNAUTHENTICATED, retryable: false });
  }
  if (session.expiresAt.getTime() <= now.getTime()) {
    return fail({ code: 'UNAUTHENTICATED', message: PLAIN_MESSAGES.UNAUTHENTICATED, retryable: false });
  }
  return ok({ ...session, [OWNER_BRAND]: true } as OwnerSession);
}

/**
 * Defence in depth for the runtime: a plain `SessionRow` cast past the compiler
 * (`as any`) still fails here, because it has no brand.
 */
export function isOwnerSession(value: unknown): value is OwnerSession {
  if (value === null || typeof value !== 'object') return false;
  const candidate = value as Record<symbol, unknown>;
  return candidate[OWNER_BRAND] === true;
}

/** Used at the top of every owner-only function. */
export function assertOwner(value: unknown, now: Date = new Date()): Result<OwnerSession> {
  if (!isOwnerSession(value)) {
    return fail({ code: 'FORBIDDEN', message: PLAIN_MESSAGES.FORBIDDEN, retryable: false });
  }
  if (value.expiresAt.getTime() <= now.getTime()) {
    return fail({ code: 'UNAUTHENTICATED', message: PLAIN_MESSAGES.UNAUTHENTICATED, retryable: false });
  }
  return ok(value);
}
