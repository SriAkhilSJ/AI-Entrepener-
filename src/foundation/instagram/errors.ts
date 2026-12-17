/**
 * U5 Instagram refusals. Every refusal has a stable code; routes map it to HTTP.
 */

export type InstagramErrorCode =
  | 'NOT_FOUND'
  | 'INVALID_INPUT'
  | 'INVALID_STATE'
  | 'MISSING_PROJECT_SCOPE'
  | 'APPROVAL_STALE'
  | 'APPROVAL_NOT_ACTIVE'
  | 'APPROVAL_SCOPE_MISMATCH'
  | 'PROJECT_PAUSED'
  | 'AUTHORIZATION_CONSUMED'
  | 'AUTHORIZATION_EXPIRED'
  | 'CONNECTION_REQUIRED'
  | 'ACCOUNT_ALREADY_BOUND'
  | 'TOKEN_REVOKED'
  | 'WINDOW_EXPIRED'
  | 'RATE_LIMITED'
  | 'RECONCILIATION_UNAVAILABLE'
  | 'RECONCILIATION_AMBIGUOUS'
  | 'OUTCOME_UNKNOWN'
  | 'PLATFORM_POST_ALREADY_CLAIMED'
  | 'MANUAL_REVIEW_ALREADY_RESOLVED'
  | 'NOT_CONNECTED'
  | 'BAD_SIGNATURE'
  | 'UNKNOWN_ACCOUNT';

export class InstagramError extends Error {
  readonly code: InstagramErrorCode;
  readonly retryable: boolean;
  readonly field?: string;
  readonly details?: Record<string, unknown>;

  constructor(
    code: InstagramErrorCode,
    message?: string,
    options: { retryable?: boolean; field?: string; details?: Record<string, unknown> } = {},
  ) {
    super(message ?? code);
    this.name = 'InstagramError';
    this.code = code;
    this.retryable = options.retryable ?? (code === 'RATE_LIMITED' || code === 'CONNECTION_REQUIRED');
    this.field = options.field;
    this.details = options.details;
  }
}

export function isInstagramError(error: unknown, code?: InstagramErrorCode): error is InstagramError {
  return error instanceof InstagramError && (code === undefined || error.code === code);
}
