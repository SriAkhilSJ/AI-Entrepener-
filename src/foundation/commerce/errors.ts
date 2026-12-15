/**
 * U6 Commerce refusals and the closed v1 code set (NFR33.4).
 *
 * Exactly nineteen codes; no other code may be thrown or logged by U6.
 */

export const COMMERCE_ERROR_CODES = [
  'APPROVAL_STALE',
  'APPROVAL_NOT_ACTIVE',
  'APPROVAL_SCOPE_MISMATCH',
  'PROJECT_PAUSED',
  'INVALID_INPUT',
  'NOT_FOUND',
  'LISTING_NOT_APPROVED',
  'INVALID_STATE_TRANSITION',
  'BAD_SIGNATURE',
  'INVALID_WEBHOOK_BODY',
  'UNKNOWN_REF',
  'AMOUNT_MISMATCH',
  'DELIVERY_EXPIRED',
  'DOWNLOAD_LIMIT',
  'DELIVERY_REVOKED',
  'DELIVERY_UNAVAILABLE',
  'REFUND_PROCESSING',
  'REFUND_EXCEEDS_AMOUNT',
  'DATA_REQUEST_FAILED',
] as const;

export type CommerceErrorCode = (typeof COMMERCE_ERROR_CODES)[number];

export function isCommerceErrorCode(value: unknown): value is CommerceErrorCode {
  return typeof value === 'string' && (COMMERCE_ERROR_CODES as readonly string[]).includes(value);
}

const STATUS_BY_CODE: Readonly<Record<CommerceErrorCode, number>> = {
  APPROVAL_STALE: 409,
  APPROVAL_NOT_ACTIVE: 409,
  APPROVAL_SCOPE_MISMATCH: 409,
  PROJECT_PAUSED: 409,
  INVALID_INPUT: 400,
  NOT_FOUND: 404,
  LISTING_NOT_APPROVED: 409,
  INVALID_STATE_TRANSITION: 409,
  BAD_SIGNATURE: 401,
  INVALID_WEBHOOK_BODY: 400,
  UNKNOWN_REF: 404,
  AMOUNT_MISMATCH: 409,
  DELIVERY_EXPIRED: 410,
  DOWNLOAD_LIMIT: 410,
  DELIVERY_REVOKED: 410,
  DELIVERY_UNAVAILABLE: 503,
  REFUND_PROCESSING: 409,
  REFUND_EXCEEDS_AMOUNT: 409,
  DATA_REQUEST_FAILED: 500,
};

export function commerceHttpStatus(code: CommerceErrorCode): number {
  return STATUS_BY_CODE[code];
}

export class CommerceError extends Error {
  readonly code: CommerceErrorCode;
  readonly retryable: boolean;
  readonly field?: string;
  readonly details?: Record<string, unknown>;

  constructor(
    code: CommerceErrorCode,
    message?: string,
    options: { retryable?: boolean; field?: string; details?: Record<string, unknown> } = {},
  ) {
    super(message ?? code);
    this.name = 'CommerceError';
    this.code = code;
    this.retryable = options.retryable ?? code === 'DELIVERY_UNAVAILABLE';
    this.field = options.field;
    this.details = options.details;
  }
}

export function isCommerceError(error: unknown, code?: CommerceErrorCode): error is CommerceError {
  return error instanceof CommerceError && (code === undefined || error.code === code);
}

export type FailureLogRoute =
  | 'buy_checkout'
  | 'delivery_download'
  | 'commerce_tick'
  | 'commerce_owner_route'
  | 'payment_webhook'
  | 'go_redirect';

export type TickJobName =
  | 'checkout_expiry'
  | 'refund_reconcile'
  | 'fact_drain'
  | 'retention_sweep';

/** Closed failure reason for log events: CommerceError code or generic unavailable. */
export function failureLogReason(error: unknown): CommerceErrorCode {
  return error instanceof CommerceError ? error.code : 'DELIVERY_UNAVAILABLE';
}

export function jobFailureLogFields(
  job: TickJobName,
  error: unknown,
): { job: TickJobName; reasonCode: CommerceErrorCode } {
  return { job, reasonCode: failureLogReason(error) };
}

export function requestFailureLogFields(
  route: FailureLogRoute,
): { route: FailureLogRoute; reasonCode: 'DELIVERY_UNAVAILABLE' } {
  return { route, reasonCode: 'DELIVERY_UNAVAILABLE' };
}

/** Maps a U4 / content-gate refusal code into the closed U6 set. */
export function mapApprovalCode(code: unknown): CommerceErrorCode {
  if (code === 'APPROVAL_STALE' || code === 'AUTHORIZATION_EXPIRED') return 'APPROVAL_STALE';
  if (code === 'APPROVAL_NOT_ACTIVE' || code === 'AUTHORIZATION_CONSUMED') {
    return 'APPROVAL_NOT_ACTIVE';
  }
  if (code === 'APPROVAL_SCOPE_MISMATCH') return 'APPROVAL_SCOPE_MISMATCH';
  if (code === 'PROJECT_PAUSED') return 'PROJECT_PAUSED';
  if (code === 'NOT_FOUND') return 'NOT_FOUND';
  if (code === 'REFUND_EXCEEDS_AMOUNT') return 'REFUND_EXCEEDS_AMOUNT';
  return 'INVALID_INPUT';
}
