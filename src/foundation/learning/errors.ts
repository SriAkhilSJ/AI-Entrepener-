/**
 * U7 Learning refusals and the closed 9-code refusal set (NFR39.4).
 *
 * Exactly nine codes; no other code may be thrown or logged by U7.
 */

export const LEARNING_ERROR_CODES = [
  'INVALID_INPUT',
  'NOT_FOUND',
  'CONFLICT',
  'INVALID_STATE_TRANSITION',
  'OWNER_INPUT_REQUIRED',
  'APPROVAL_NOT_ACTIVE',
  'APPROVAL_STALE',
  'PROJECT_PAUSED',
  'TICK_UNAUTHORIZED',
] as const;

export type LearningErrorCode = (typeof LEARNING_ERROR_CODES)[number];

export function isLearningErrorCode(value: unknown): value is LearningErrorCode {
  return typeof value === 'string' && (LEARNING_ERROR_CODES as readonly string[]).includes(value);
}

const STATUS_BY_CODE: Readonly<Record<LearningErrorCode, number>> = {
  INVALID_INPUT: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
  INVALID_STATE_TRANSITION: 409,
  OWNER_INPUT_REQUIRED: 409,
  APPROVAL_NOT_ACTIVE: 409,
  APPROVAL_STALE: 409,
  PROJECT_PAUSED: 409,
  TICK_UNAUTHORIZED: 401,
};

export function learningHttpStatus(code: LearningErrorCode): number {
  return STATUS_BY_CODE[code];
}

export class LearningError extends Error {
  readonly code: LearningErrorCode;
  readonly retryable: boolean;
  readonly field?: string;
  readonly details?: Record<string, unknown>;

  constructor(
    code: LearningErrorCode,
    message?: string,
    options: { retryable?: boolean; field?: string; details?: Record<string, unknown> } = {},
  ) {
    super(message ?? code);
    this.name = 'LearningError';
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.field = options.field;
    this.details = options.details;
  }
}

export function isLearningError(error: unknown, code?: LearningErrorCode): error is LearningError {
  return error instanceof LearningError && (code === undefined || error.code === code);
}

export const LEARNING_LOG_EVENTS = [
  'learning.metric_fact',
  'learning.weekly_analysis',
  'learning.playbook',
  'learning.plan_change',
  'learning.experiment',
  'learning.owner_question',
  'learning.owner_answered',
  'learning.job_failed',
  'learning.request_failed',
] as const;

export type LearningLogEvent = (typeof LEARNING_LOG_EVENTS)[number];

export const LEARNING_AUDIT_ACTIONS = [
  'learning.weekly_analysis',
  'learning.plan_change',
  'learning.experiment',
  'learning.playbook',
  'learning.owner_question',
  'learning.owner_answered',
  'learning.request_refused',
] as const;

export type LearningAuditAction = (typeof LEARNING_AUDIT_ACTIONS)[number];

export const LEARNING_AUDIT_SUBJECT_KINDS = [
  'learning_analysis',
  'learning_plan_change',
  'learning_experiment',
  'learning_playbook',
  'learning_request',
] as const;

export type LearningAuditSubjectKind = (typeof LEARNING_AUDIT_SUBJECT_KINDS)[number];

export const LEARNING_JOB_NAME = 'learning_weekly_analysis' as const;

export type LearningFailureRoute = 'learning_tick' | 'learning_owner_route';

export type LearningFailureLogFields =
  | { route: LearningFailureRoute; reasonCode: LearningErrorCode }
  | { job: typeof LEARNING_JOB_NAME; reasonCode: LearningErrorCode };

/**
 * Maps any cross-unit error (U4 ContentError, U1 ProjectNotFound /
 * InvalidProjectInput, U3 BrainError, MissingProjectScope) into the closed U7
 * code set without leaking free-text detail.
 */
export function mapCrossUnitCode(error: unknown): LearningErrorCode {
  if (error instanceof LearningError) return error.code;
  const code =
    error !== null && typeof error === 'object' && 'code' in error
      ? (error as { code?: unknown }).code
      : undefined;
  if (typeof code !== 'string') {
    if (error instanceof TypeError) return 'INVALID_INPUT';
    return 'INVALID_INPUT';
  }
  switch (code) {
    case 'PROJECT_PAUSED':
      return 'PROJECT_PAUSED';
    case 'APPROVAL_STALE':
    case 'AUTHORIZATION_EXPIRED':
      return 'APPROVAL_STALE';
    case 'APPROVAL_NOT_ACTIVE':
    case 'AUTHORIZATION_CONSUMED':
      return 'APPROVAL_NOT_ACTIVE';
    case 'NOT_FOUND':
      return 'NOT_FOUND';
    case 'CONFLICT':
      return 'CONFLICT';
    case 'OWNER_INPUT_REQUIRED':
      return 'OWNER_INPUT_REQUIRED';
    case 'INVALID_STATE_TRANSITION':
      return 'INVALID_STATE_TRANSITION';
    case 'TICK_UNAUTHORIZED':
      return 'TICK_UNAUTHORIZED';
    case 'APPROVAL_SCOPE_MISMATCH':
    case 'MISSING_PROJECT_SCOPE':
    case 'INVALID_INPUT':
    case 'INVALID_STATUS':
    default:
      return 'INVALID_INPUT';
  }
}

export function mapCrossUnitError(error: unknown, message?: string): LearningError {
  return new LearningError(mapCrossUnitCode(error), message ?? 'The request was refused.');
}

export function requestFailureLogFields(
  route: LearningFailureRoute,
  reasonCode: LearningErrorCode = 'INVALID_INPUT',
): { route: LearningFailureRoute; reasonCode: LearningErrorCode } {
  return { route, reasonCode };
}

export function jobFailureLogFields(
  reasonCodeOrError: LearningErrorCode | unknown = 'INVALID_INPUT',
): { job: typeof LEARNING_JOB_NAME; reasonCode: LearningErrorCode } {
  const reasonCode = isLearningErrorCode(reasonCodeOrError)
    ? reasonCodeOrError
    : errorReasonCode(reasonCodeOrError);
  return { job: LEARNING_JOB_NAME, reasonCode };
}

export function errorReasonCode(error: unknown): LearningErrorCode {
  return error instanceof LearningError ? error.code : mapCrossUnitCode(error);
}
