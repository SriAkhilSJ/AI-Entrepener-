/**
 * What every u1 route does first (BR1.2), and how a refusal becomes a response.
 *
 * BR1.2 is "refused before any read or write". That makes the order of a handler
 * the rule, not a detail: `guard()` runs before the body is parsed and before the
 * project is touched, and it returns either an owner session and a database handle
 * or the response to send. A handler that forgets it cannot reach a repository —
 * there is no owner and no handle to pass.
 *
 * The origin check (S11) rides here too, for the write methods only. The middleware
 * already refuses a cross-origin write, but a route handler must not depend on
 * another file having run: that is the line that gets forgotten once.
 */

import { openDb, type Db } from '@/db/client';
import { ownerFromRequest, type OwnerSession } from '@/foundation/auth/owner-session';
import { assertSameOrigin, failureResponse } from '@/foundation/auth/request';
import { logger } from '@/shared/logger';
import { PLAIN_MESSAGES } from '@/shared/errors';
import { MissingProjectScope } from '@/foundation/db/tenancy';
import { IllegalTransition } from '@/foundation/project/lifecycle';
import { InvalidProjectInput, ProjectNotFound } from '@/foundation/project/repo';
import { AccountAlreadyBound, ConnectionMissing } from '@/foundation/connection/store';
import { SecretMissing } from '@/foundation/secret/store';
import { SecretUnreadable } from '@/foundation/secret/crypto-box';
import { SnapshotCorrupt } from '@/foundation/recovery/snapshot';

export type Guarded = { ok: true; db: Db; owner: OwnerSession } | { ok: false; response: Response };

/** The session, or the response that refuses the call before anything else runs. */
export async function guard(request: Request, options: { write?: boolean } = {}): Promise<Guarded> {
  if (options.write === true) {
    const origin = assertSameOrigin(request, { allowMissingOrigin: false });
    if (!origin.ok) return { ok: false, response: failureResponse(origin.error, 403) };
  }

  let db: Db;
  try {
    db = await openDb();
  } catch {
    return {
      ok: false,
      response: failureResponse(
        { code: 'DB_UNAVAILABLE', message: PLAIN_MESSAGES.DB_UNAVAILABLE, retryable: true },
        503,
      ),
    };
  }

  const owner = await ownerFromRequest(db, request);
  if (!owner.ok) {
    const status = owner.error.code === 'SECRET_MISSING' ? 500 : 401;
    return { ok: false, response: failureResponse(owner.error, status) };
  }
  return { ok: true, db, owner: owner.value };
}

const STATUS_BY_CODE: Record<string, number> = {
  MISSING_PROJECT_SCOPE: 400,
  INVALID_INPUT: 400,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  UNAUTHENTICATED: 401,
  ILLEGAL_TRANSITION: 409,
  ACCOUNT_ALREADY_BOUND: 409,
  SECRET_MISSING: 409,
  SECRET_UNREADABLE: 409,
  SNAPSHOT_CORRUPT: 400,
};

/** Everything this unit refuses with, so a caller reads one sentence, not a stack. */
const KNOWN_REFUSALS = [
  MissingProjectScope,
  InvalidProjectInput,
  ProjectNotFound,
  IllegalTransition,
  AccountAlreadyBound,
  ConnectionMissing,
  SecretMissing,
  SecretUnreadable,
  SnapshotCorrupt,
] as const;

/**
 * One refusal shape for every u1 handler. A known error keeps its own code and
 * sentence; anything else is logged and answered as an outage, never as a stack.
 */
export function refusalFor(error: unknown, event: string): Response {
  if (error instanceof TypeError) {
    return failureResponse(
      { code: 'INVALID_INPUT', message: PLAIN_MESSAGES.INVALID_INPUT, retryable: false },
      400,
    );
  }

  if (error instanceof Error && KNOWN_REFUSALS.some((type) => error instanceof type)) {
    const code = (error as Error & { code: string }).code;
    return failureResponse({ code, message: error.message, retryable: false }, STATUS_BY_CODE[code] ?? 400);
  }

  logger.error(event, { error });
  return failureResponse(
    { code: 'DB_UNAVAILABLE', message: PLAIN_MESSAGES.DB_UNAVAILABLE, retryable: true },
    503,
  );
}
