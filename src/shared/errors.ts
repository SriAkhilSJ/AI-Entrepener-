/**
 * Error codes and the one plain sentence each one turns into (S15, O2, O3).
 *
 * The owner sees `message`. The code and the stack go to the log only, so a
 * screen never shows `ECONNREFUSED` or a stack frame.
 */

export const ERROR_CODES = {
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  RATE_LIMITED: 'RATE_LIMITED',
  INVALID_INPUT: 'INVALID_INPUT',
  NOT_FOUND: 'NOT_FOUND',
  REFUSED: 'REFUSED',
  QUEUE_FULL: 'QUEUE_FULL',
  SCHEDULE_MISSED: 'SCHEDULE_MISSED',
  ENGINE_ERROR: 'ENGINE_ERROR',
  NOT_READY: 'NOT_READY',
  DB_UNAVAILABLE: 'DB_UNAVAILABLE',
  SECRET_MISSING: 'SECRET_MISSING',
  UNKNOWN_OUTCOME: 'UNKNOWN_OUTCOME',
  /** u1 — a call that touches project data did not name a project (BR1.1). */
  MISSING_PROJECT_SCOPE: 'MISSING_PROJECT_SCOPE',
  /** u1 — one Instagram account, one project (BR1.9). */
  ACCOUNT_ALREADY_BOUND: 'ACCOUNT_ALREADY_BOUND',
  /** u1 — a backup file that does not match its checksum restores nothing (BR1.12). */
  SNAPSHOT_CORRUPT: 'SNAPSHOT_CORRUPT',
  /** u1 — a lifecycle move the closed set does not allow (BR1.4). */
  ILLEGAL_TRANSITION: 'ILLEGAL_TRANSITION',
  /** u1 — a stored credential that can no longer be decrypted (BR1.7). */
  SECRET_UNREADABLE: 'SECRET_UNREADABLE',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/** The sentences the owner reads. One sentence each, naming what happened. */
export const PLAIN_MESSAGES: Record<ErrorCode, string> = {
  UNAUTHENTICATED: 'Please sign in again to continue.',
  FORBIDDEN: 'That action needs the owner signed in.',
  RATE_LIMITED: 'Too many attempts. Wait a minute and try again.',
  INVALID_INPUT: 'Something in that form is missing or not quite right.',
  NOT_FOUND: 'That item is no longer here.',
  REFUSED: 'That action is not available for this item right now.',
  QUEUE_FULL: 'The queue is full — approve or reject something first.',
  SCHEDULE_MISSED: 'That time has passed. Pick a new one.',
  ENGINE_ERROR: 'The check could not run, so this cannot go out.',
  NOT_READY: "That part isn't ready yet.",
  DB_UNAVAILABLE: 'The database is not responding. Try again in a moment.',
  SECRET_MISSING: 'A setting is missing on the server. Check the environment.',
  UNKNOWN_OUTCOME: "We don't know whether that posted. Tell us below.",
  MISSING_PROJECT_SCOPE: 'That request did not name a project, so nothing was read.',
  ACCOUNT_ALREADY_BOUND: 'That Instagram account is already connected to another project.',
  SNAPSHOT_CORRUPT: 'That backup file is damaged, so nothing was restored.',
  ILLEGAL_TRANSITION: 'A project cannot move to that state from where it is now.',
  SECRET_UNREADABLE: 'That saved credential can no longer be read. Enter it again on Settings.',
};

export function plainMessage(code: ErrorCode): string {
  return PLAIN_MESSAGES[code];
}
