/**
 * Shared helpers for /api/learning/* owner routes (U7).
 * Owner session + CSRF come from guard(); strict Zod bodies reject unknown
 * fields; refusals return only a closed code and log only closed fields.
 */

import type { ZodType } from 'zod';
import { guard, type Guarded } from '@/app/api/projects/shared';
import { failureResponse, readJson } from '@/foundation/auth/request';
import { scope, MissingProjectScope } from '@/foundation/db/tenancy';
import { requireOwnedProject, ProjectNotFound, InvalidProjectInput } from '@/foundation/project/repo';
import { ContentError } from '@/foundation/content/contentRepo';
import { logger } from '@/shared/logger';
import {
  LearningError,
  learningHttpStatus,
  mapCrossUnitCode,
  requestFailureLogFields,
  type LearningErrorCode,
} from '@/foundation/learning/errors';
import type { WeeklyAnalysisView } from '@/foundation/learning/repo';

export { guard };
export type { Guarded };

export async function readStrictBody<T>(
  request: Request,
  schema: ZodType<T>,
): Promise<{ ok: true; value: T } | { ok: false; response: Response }> {
  const parsed = await readJson(request);
  if (!parsed.ok) return { ok: false, response: failureResponse(parsed.error, 400) };
  const checked = schema.safeParse(parsed.value);
  if (!checked.success) {
    return {
      ok: false,
      response: failureResponse(
        { code: 'INVALID_INPUT', message: 'The request is not valid.', retryable: false },
        400,
      ),
    };
  }
  return { ok: true, value: checked.data };
}

export function invalidInputResponse(): Response {
  return failureResponse(
    { code: 'INVALID_INPUT', message: 'The request is not valid.', retryable: false },
    400,
  );
}

export async function ownedProjectId(
  db: Parameters<typeof requireOwnedProject>[0],
  ownerId: string,
  raw: unknown,
): Promise<string> {
  const projectId = await requireOwnedProject(db, ownerId, typeof raw === 'string' ? raw : '');
  return scope(projectId).projectId;
}

const SAFE_MESSAGES: Readonly<Record<LearningErrorCode, string>> = {
  INVALID_INPUT: 'The request is not valid.',
  NOT_FOUND: 'That record was not found.',
  CONFLICT: 'That action conflicts with the current state.',
  INVALID_STATE_TRANSITION: 'That state change is not allowed.',
  OWNER_INPUT_REQUIRED: 'The owner must answer the open question first.',
  APPROVAL_NOT_ACTIVE: 'There is no active approval for that item.',
  APPROVAL_STALE: 'The approval does not match the current version.',
  PROJECT_PAUSED: 'The project is paused.',
  TICK_UNAUTHORIZED: 'The tick token is not valid.',
};

export function learningRefusal(
  error: unknown,
  event: string,
): Response {
  void event;
  let code: LearningErrorCode;
  let message: string;
  const statusOverride: number | null = null;
  if (error instanceof LearningError) {
    code = error.code;
    message = error.message;
  } else if (
    error instanceof ProjectNotFound ||
    error instanceof ContentError ||
    error instanceof InvalidProjectInput ||
    error instanceof MissingProjectScope ||
    error instanceof TypeError ||
    (error !== null &&
      typeof error === 'object' &&
      'code' in error &&
      typeof (error as { code?: unknown }).code === 'string')
  ) {
    code = mapCrossUnitCode(error);
    message = SAFE_MESSAGES[code];
    if (error instanceof MissingProjectScope) code = 'INVALID_INPUT';
    if (error instanceof ProjectNotFound) code = 'NOT_FOUND';
  } else {
    logger.error('learning.request_failed', requestFailureLogFields('learning_owner_route', 'INVALID_INPUT'));
    return failureResponse(
      {
        code: 'INVALID_INPUT',
        message: 'The learning service is not available right now. Try again in a moment.',
        retryable: true,
      },
      503,
    );
  }
  logger.warn(
    'learning.request_failed',
    requestFailureLogFields('learning_owner_route', code),
  );
  const status = statusOverride ?? learningHttpStatus(code);
  return failureResponse({ code, message, retryable: false }, status);
}

export function sanitizeAnalysis(view: WeeklyAnalysisView): Omit<WeeklyAnalysisView, 'ownerAnswer'> {
  const safe: Partial<WeeklyAnalysisView> = { ...view };
  delete safe.ownerAnswer;
  return safe as Omit<WeeklyAnalysisView, 'ownerAnswer'>;
}
