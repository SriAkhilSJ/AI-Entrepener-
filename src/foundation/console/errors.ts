/** Closed plain-error mapping and closed log fields for U8 Console. */

import { logger } from '../../shared/logger';

const PLAIN_BY_CODE: Record<string, string> = {
  NOT_FOUND: 'That project or record was not found.',
  MISSING_PROJECT_SCOPE: 'A project is required.',
  INVALID_INPUT: 'That input is not valid. Check the fields and try again.',
  FORBIDDEN: 'That action needs the owner signed in.',
  UNAUTHENTICATED: 'Please sign in again to continue.',
  ILLEGAL_TRANSITION: 'That lifecycle change is not allowed right now.',
  ACCOUNT_ALREADY_BOUND: 'That Instagram account is already connected to another project.',
  CONNECTION_REQUIRED: 'Connect an Instagram account first.',
  CONNECTION_MISSING: 'No Instagram connection exists for this project.',
  SECRET_MISSING: 'A required credential is missing. Add it in Settings.',
  SECRET_UNREADABLE: 'A stored credential could not be read. Re-enter it in Settings.',
  PROJECT_PAUSED: 'The project is paused. Resume it before continuing.',
  CAP_REACHED: 'A spending cap is reached. Wait for the reset, authorize one operation, or raise the cap.',
  OVER_CAP_NOT_AUTHORIZED: 'That one-operation authorization is not valid for this operation and amount.',
  OVERAGE_UNACKNOWLEDGED: 'An unacknowledged overage blocks new work until you acknowledge it.',
  MONEY_EXCEPTION_OPEN: 'An open money exception blocks new work until you resolve it.',
  ESTIMATE_STALE: 'The estimate changed. Review the updated preview before confirming.',
  CONFIRMATION_INVALID: 'That confirmation is not valid for this operation.',
  CONFIRMATION_CONSUMED: 'That confirmation was already used. Confirm the operation again.',
  CONFIRMATION_EXPIRED: 'That confirmation expired. Review the preview and confirm again.',
  CONFIRMATION_STALE: 'The provider, model, quality or estimate changed. Review the updated preview before confirming.',
  RUN_IN_FLIGHT: 'A manual run is already queued or running for this project.',
  RATE_LIMITED: 'Too many attempts. Wait a minute and try again.',
  NO_PROVIDER_CONFIGURED: 'No provider is configured for this operation.',
  PROVIDER_NOT_CONFIGURED: 'That provider is not configured for this capability.',
  QUALITY_EVALUATION_REQUIRED: 'That provider has no fresh quality evaluation. Evaluate it before switching.',
  QUALITY_BELOW_TARGET: 'That provider does not meet the quality target. The current provider stays in place.',
  PROVIDER_UNAVAILABLE: 'The provider preview could not be prepared. Try again in a moment.',
  APPROVAL_STALE: 'This item changed while you were deciding. Review the latest version.',
  APPROVAL_NOT_ACTIVE: 'That approval is not active. Review the latest version.',
  APPROVAL_SCOPE_MISMATCH: 'That authorization does not match this item.',
  AUTHORIZATION_CONSUMED: 'That authorization was already used.',
  AUTHORIZATION_EXPIRED: 'That authorization expired. Try again.',
  EVALUATION_REQUIRED: 'The content needs a passed quality evaluation first.',
  EVALUATION_FAILED: 'The quality evaluation did not pass.',
  RENDER_FAILED: 'The render failed. Review the reason and retry.',
  INVALID_STATE: 'That action is not available in the current state.',
  INVALID_STATE_TRANSITION: 'That state change is not allowed right now.',
  OWNER_INPUT_REQUIRED: 'The owner must answer the open question before another change is proposed.',
  CONFLICT: 'An active plan change already exists for this project.',
  NO_PROPOSED_CHANGE: 'No change waiting.',
  TICK_UNAUTHORIZED: 'That action is not authorized.',
  REFUND_PROCESSING: 'This sale already has an unresolved refund in progress.',
  REFUND_EXCEEDS_AMOUNT: 'The refund amount exceeds the remaining refundable amount.',
  DATA_REQUEST_FAILED: 'The data request failed. Try again in a moment.',
  UNGROUNDED_ANSWER: 'The Brain could not ground an answer in your records, so it gave no answer.',
  PROVIDER_REJECTED: 'The provider request was refused.',
  COST_UNREADABLE: 'The provider returned no readable cost.',
  DB_UNAVAILABLE: 'The database is not responding. Try again in a moment.',
  INVALID_PAYLOAD: 'That request payload is not valid.',
  INVALID_STATUS: 'That record is not in a state that allows this action.',
  PROVIDER_IMMUTABLE: 'That record cannot be changed.',
  FORBIDDEN_ACTION: 'That action is not allowed.',
};

export function plainError(error: unknown, fallback = 'That did not work. Try again in a moment.'): string {
  if (error === null || error === undefined) return fallback;
  let code: string | undefined;
  if (error instanceof Error) {
    const candidate = (error as Error & { code?: unknown; cause?: unknown }).code;
    if (typeof candidate === 'string') code = candidate;
    if (!code && error.cause && typeof error.cause === 'object') {
      const causeCode = (error.cause as { code?: unknown }).code;
      if (typeof causeCode === 'string') code = causeCode;
    }
  } else if (typeof error === 'object') {
    const candidate = (error as { code?: unknown }).code;
    if (typeof candidate === 'string') code = candidate;
  }
  if (code) {
    const plain = PLAIN_BY_CODE[code];
    if (plain) return plain;
  }
  if (code === '23505') return 'That record already exists.';
  if (code === '23503' || code === '23514') return 'That request is not valid.';
  return fallback;
}

export function errorCodeOf(error: unknown): string {
  if (error === null || error === undefined) return 'UNKNOWN';
  let code: unknown;
  if (error instanceof Error) {
    code = (error as Error & { code?: unknown }).code;
    if (typeof code !== 'string' && error.cause && typeof error.cause === 'object') {
      code = (error.cause as { code?: unknown }).code;
    }
  } else if (typeof error === 'object') {
    code = (error as { code?: unknown }).code;
  }
  if (typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code)) return code;
  if (code === '23505' || code === '23503' || code === '23514') return `PG_${code}`;
  return 'INTERNAL';
}

export type ConsoleLogFields = {
  route: string;
  action?: string;
  projectId?: string;
  errorCode?: string;
};

/** Closed log helper: only the four allow-listed fields are ever emitted. */
export function consoleLogFields(input: ConsoleLogFields): void {
  const fields: Record<string, string> = { route: input.route.slice(0, 120) };
  if (input.action && /^[a-zA-Z0-9_.:-]{1,80}$/.test(input.action)) fields['action'] = input.action;
  if (input.projectId && /^[0-9a-f-]{36}$/i.test(input.projectId)) fields['projectId'] = input.projectId;
  if (input.errorCode && /^[A-Z0-9_]{1,64}$/.test(input.errorCode)) {
    fields['errorCode'] = input.errorCode;
  }
  logger.warn('console.request_failed', fields);
}
