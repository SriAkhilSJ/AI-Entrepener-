/**
 * Closed operations errors and retry classification.
 *
 * Factory messages are fixed sentences. Unknown errors never leak their raw
 * message (SQL, connection strings, tokens, row values) into an OpsError.
 */

import {
  OPS_ERROR_CODES,
  OPS_ERROR_MESSAGES,
  OpsError,
  type OpsErrorCode,
} from './types';

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function opsError(code: OpsErrorCode, field?: string): OpsError {
  return new OpsError(code, OPS_ERROR_MESSAGES[code], field);
}

export function closedErrorCode(value: unknown): value is OpsErrorCode {
  return typeof value === 'string' && (OPS_ERROR_CODES as readonly string[]).includes(value);
}

export function toOpsError(error: unknown, fallback: OpsErrorCode): OpsError {
  if (error instanceof OpsError) return error;
  return opsError(fallback);
}

export function assertUuid(value: unknown, code: OpsErrorCode = 'INVALID_INPUT'): string {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw opsError(code, 'snapshotId');
  }
  return value;
}

export const requireUuid = assertUuid;

const NEVER_RETRY_CODES = new Set<OpsErrorCode>([
  'INVALID_INPUT',
  'EXPORT_FAILED',
  'ENCRYPT_FAILED',
  'INTEGRITY_FAILED',
  'DECRYPT_FAILED',
  'OVERSIZE',
  'STORAGE_QUOTA_EXCEEDED',
  'SNAPSHOT_EXISTS',
  'AUDIT_FAILED',
  'LOCKED',
  'UNAUTHORIZED',
  'INVALID_SNAPSHOT',
  'TARGET_REFUSED',
  'RESTORE_FAILED',
  'SCHEMA_MISMATCH',
  'ROW_COUNT_MISMATCH',
  'CHECKSUM_MISMATCH',
]);

/**
 * True only for transient database/network/timeout/5xx artifact transport
 * failures. Validation, integrity, encryption, oversize, quota,
 * authorization and audit failures are never retried.
 */
export function isRetryableTransient(error: unknown): boolean {
  if (error instanceof OpsError) {
    if (NEVER_RETRY_CODES.has(error.code)) return false;
    if (error.code === 'DB_UNAVAILABLE' || error.code === 'TIMEOUT') return true;
    if (error.code === 'STORAGE_FAILED') return error.retryable;
    return false;
  }
  if (error === null || typeof error !== 'object') return false;
  const candidate = error as { code?: unknown; status?: unknown; message?: unknown };
  if (typeof candidate.status === 'number' && candidate.status >= 500 && candidate.status <= 599) {
    return true;
  }
  const code = typeof candidate.code === 'string' ? candidate.code : '';
  if (
    ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN', 'ENOTFOUND'].includes(code)
  ) {
    return true;
  }
  const message = typeof candidate.message === 'string' ? candidate.message : '';
  return /(connection reset|socket hang up|timed out|timeout|ETIMEDOUT|ECONNRESET)/i.test(message);
}
