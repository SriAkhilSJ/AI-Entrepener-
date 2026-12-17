/** Shared guard, strict body reader, ownership check and refusal mapping for /api/console/*. */

import { z } from 'zod';
import { openDb, type Db } from '@/db/client';
import { ownerFromRequest, type OwnerSession } from '@/foundation/auth/owner-session';
import { assertSameOrigin } from '@/foundation/auth/request';
import { requireOwnedProject } from '@/foundation/project/repo';
import { consoleLogFields, errorCodeOf, plainError } from '@/foundation/console/errors';
import { firstValidationError } from '@/foundation/console/validation';

export type ConsoleGuard =
  | { ok: true; db: Db; owner: OwnerSession }
  | { ok: false; response: Response };

export function jsonOk(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify({ ok: true, ...body }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export function jsonError(
  code: string,
  message: string,
  status: number,
  extra: { field?: string; retryable?: boolean } = {},
): Response {
  return new Response(
    JSON.stringify({
      ok: false,
      error: {
        code,
        message,
        retryable: extra.retryable ?? false,
        ...(extra.field ? { field: extra.field } : {}),
      },
    }),
    {
      status,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    },
  );
}

/** Exact order: DB + owner session (401); same-origin for writes (403); then body (400). */
export async function consoleGuard(
  request: Request,
  options: { write?: boolean } = {},
): Promise<ConsoleGuard> {
  let db: Db;
  try {
    db = await openDb();
  } catch {
    return {
      ok: false,
      response: jsonError('DB_UNAVAILABLE', plainError({ code: 'DB_UNAVAILABLE' }), 503, {
        retryable: true,
      }),
    };
  }
  const owner = await ownerFromRequest(db, request);
  if (!owner.ok) {
    if (owner.error.code === 'SECRET_MISSING') {
      return {
        ok: false,
        response: jsonError('SECRET_MISSING', plainError({ code: 'SECRET_MISSING' }), 503),
      };
    }
    return {
      ok: false,
      response: jsonError('UNAUTHENTICATED', plainError({ code: 'UNAUTHENTICATED' }), 401),
    };
  }
  if (options.write === true) {
    const origin = assertSameOrigin(request, { allowMissingOrigin: false });
    if (!origin.ok) {
      const code = origin.error.code === 'SECRET_MISSING' ? 'SECRET_MISSING' : 'FORBIDDEN';
      return {
        ok: false,
        response: jsonError(code, plainError({ code }), code === 'SECRET_MISSING' ? 503 : 403),
      };
    }
  }
  return { ok: true, db, owner: owner.value };
}

export async function readStrictBody<T extends z.ZodTypeAny>(
  request: Request,
  schema: T,
): Promise<{ ok: true; data: z.infer<T> } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return {
      ok: false,
      response: jsonError('INVALID_INPUT', 'That input is not valid. Check the fields and try again.', 400),
    };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const failure = firstValidationError(parsed.error);
    return {
      ok: false,
      response: jsonError('INVALID_INPUT', failure.message, 400, { field: failure.field }),
    };
  }
  return { ok: true, data: parsed.data };
}

export async function ownedProject(
  db: Db,
  ownerId: string,
  rawProjectId: string,
): Promise<{ ok: true; projectId: string } | { ok: false; response: Response }> {
  try {
    const projectId = await requireOwnedProject(db, ownerId, rawProjectId);
    return { ok: true, projectId };
  } catch {
    return {
      ok: false,
      response: jsonError('NOT_FOUND', 'That project was not found.', 404),
    };
  }
}

const STATUS_BY_CODE: Record<string, number> = {
  INVALID_INPUT: 400,
  MISSING_PROJECT_SCOPE: 404,
  NOT_FOUND: 404,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  UNAUTHORIZED: 401,
  PROJECT_PAUSED: 409,
  CAP_REACHED: 409,
  OVER_CAP_NOT_AUTHORIZED: 409,
  ESTIMATE_STALE: 409,
  CONFIRMATION_INVALID: 409,
  CONFIRMATION_CONSUMED: 409,
  CONFIRMATION_EXPIRED: 409,
  CONFIRMATION_STALE: 409,
  RUN_IN_FLIGHT: 409,
  RATE_LIMITED: 429,
  NO_PROVIDER_CONFIGURED: 409,
  PROVIDER_NOT_CONFIGURED: 409,
  QUALITY_EVALUATION_REQUIRED: 409,
  QUALITY_BELOW_TARGET: 409,
  PROVIDER_UNAVAILABLE: 409,
  PROVIDER_REJECTED: 400,
  APPROVAL_STALE: 409,
  APPROVAL_NOT_ACTIVE: 409,
  APPROVAL_SCOPE_MISMATCH: 409,
  AUTHORIZATION_CONSUMED: 409,
  AUTHORIZATION_EXPIRED: 409,
  EVALUATION_REQUIRED: 409,
  EVALUATION_FAILED: 409,
  RENDER_FAILED: 409,
  INVALID_STATE: 409,
  INVALID_STATE_TRANSITION: 409,
  ILLEGAL_TRANSITION: 409,
  OWNER_INPUT_REQUIRED: 409,
  CONFLICT: 409,
  NO_PROPOSED_CHANGE: 409,
  REFUND_PROCESSING: 409,
  REFUND_EXCEEDS_AMOUNT: 409,
  ACCOUNT_ALREADY_BOUND: 409,
  CONNECTION_REQUIRED: 409,
  CONNECTION_MISSING: 409,
  SECRET_MISSING: 409,
  SECRET_UNREADABLE: 409,
  UNGROUNDED_ANSWER: 422,
  OVERAGE_UNACKNOWLEDGED: 409,
  MONEY_EXCEPTION_OPEN: 409,
  DATA_REQUEST_FAILED: 409,
  INVALID_STATUS: 409,
};

const KNOWN_CODES = new Set(Object.keys(STATUS_BY_CODE));

export function consoleRefusal(
  error: unknown,
  context: { route: string; action?: string; projectId?: string; fallbackStatus?: number },
): Response {
  const rawCode = errorCodeOf(error);
  const errorRecord = error as { field?: unknown; code?: unknown };
  const code =
    typeof errorRecord?.code === 'string' && KNOWN_CODES.has(errorRecord.code)
      ? errorRecord.code
      : KNOWN_CODES.has(rawCode)
        ? rawCode
        : 'INTERNAL';
  if (code === 'INTERNAL') {
    consoleLogFields({
      route: context.route,
      ...(context.action ? { action: context.action } : {}),
      ...(context.projectId ? { projectId: context.projectId } : {}),
      errorCode: rawCode === 'INTERNAL' ? 'INTERNAL' : rawCode,
    });
    return jsonError('INTERNAL', 'That did not work. Try again in a moment.', 500);
  }
  const status = context.fallbackStatus ?? STATUS_BY_CODE[code] ?? 400;
  const field =
    typeof errorRecord?.field === 'string' && /^[a-zA-Z0-9_.]{1,60}$/.test(errorRecord.field)
      ? errorRecord.field
      : undefined;
  consoleLogFields({
    route: context.route,
    ...(context.action ? { action: context.action } : {}),
    ...(context.projectId ? { projectId: context.projectId } : {}),
    errorCode: code,
  });
  return jsonError(code, plainError({ code }), status, field ? { field } : {});
}
