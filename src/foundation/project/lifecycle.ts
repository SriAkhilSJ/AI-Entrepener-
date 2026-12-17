/**
 * The closed lifecycle set (BR1.4, functional-spec.md §W4).
 *
 * The table below is `W4` step 2 copied as data: every allowed move, and nothing
 * else. It is data rather than a chain of `if`s for one reason — a test can walk
 * the whole table, and a state the spec forgot shows up as an unreachable one
 * instead of a branch nobody wrote.
 *
 * Two properties the spec insists on and this table keeps:
 *
 * - `Paused` and `Error` are reversible. `Error` is never terminal: the owner
 *   acknowledges it (`Error → Paused`) or retries (`Error → Active`).
 * - No move deletes anything. A transition is one row's `state` and `reason`;
 *   `Paused` keeps every record and the Instagram connection (BR1.5) because
 *   nothing here touches any other table.
 */

import { projectLifecycle, type LifecycleStateValue } from '../db/schema';
import { PLAIN_MESSAGES } from '../../shared/errors';

/** The eight states, in the order the spec lists them. */
export const LIFECYCLE_STATES: readonly LifecycleStateValue[] = projectLifecycle.enumValues;

/**
 * `W4` §2, verbatim:
 *
 * - `Not Started → Initializing`, `Initializing → Active`, `Initializing → Error`
 * - `Active ⇄ Working`
 * - `Active|Working → Waiting for Approval`, `Waiting for Approval → Waiting for Trigger`,
 *   `Waiting for Trigger → Active`
 * - `Active|Working|Waiting for Approval|Waiting for Trigger → Paused`
 * - `Paused → Active`
 * - `Active|Working|Initializing|Paused → Error`
 *   (note: `Waiting for Approval` and `Waiting for Trigger` are **not** in that list —
 *   a waiting project is paused or moved on first)
 * - `Error → Paused` (owner acknowledges), `Error → Active` (owner retries)
 */
export const LIFECYCLE_TRANSITIONS: Record<LifecycleStateValue, readonly LifecycleStateValue[]> = {
  'Not Started': ['Initializing'],
  Initializing: ['Active', 'Error'],
  Active: ['Working', 'Waiting for Approval', 'Paused', 'Error'],
  Working: ['Active', 'Waiting for Approval', 'Paused', 'Error'],
  'Waiting for Approval': ['Waiting for Trigger', 'Paused'],
  'Waiting for Trigger': ['Active', 'Paused'],
  Paused: ['Active', 'Error'],
  Error: ['Paused', 'Active'],
};

/** A refused move. `from`/`to` travel with it so the caller can name both. */
export class IllegalTransition extends Error {
  readonly code = 'ILLEGAL_TRANSITION' as const;
  readonly retryable = false;
  readonly from: LifecycleStateValue;
  readonly to: LifecycleStateValue;

  constructor(from: LifecycleStateValue, to: LifecycleStateValue) {
    super(PLAIN_MESSAGES.ILLEGAL_TRANSITION);
    this.name = 'IllegalTransition';
    this.from = from;
    this.to = to;
  }
}

/** Whether `from → to` is one of the allowed moves. A move to itself is not. */
export function canTransition(from: LifecycleStateValue, to: LifecycleStateValue): boolean {
  return LIFECYCLE_TRANSITIONS[from]?.includes(to) === true;
}

/** Throws `IllegalTransition` unless the move is in the table. */
export function assertTransition(from: LifecycleStateValue, to: LifecycleStateValue): void {
  if (!canTransition(from, to)) throw new IllegalTransition(from, to);
}

/** The moves open from a state — for a console that offers only what will work. */
export function allowedNext(from: LifecycleStateValue): readonly LifecycleStateValue[] {
  return LIFECYCLE_TRANSITIONS[from] ?? [];
}

/** `W4` §3: a move to `Error` carries a reason; nothing else must. */
export function requiresReason(to: LifecycleStateValue): boolean {
  return to === 'Error';
}
