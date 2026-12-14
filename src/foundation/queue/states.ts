/**
 * The queue's vocabulary, exactly as functional-spec.md §2 and §3 name it.
 * Nothing in the codebase spells a state or an action as a string literal.
 */

import type { DecisionAction, QueueState } from '../../db/schema';

export const QUEUE_STATES = [
  'waiting',
  'approved',
  'rejected',
  'expired',
  'publishing',
  'published',
  'applied',
  'held',
  'missed',
  'reschedule_required',
  'unknown',
] as const satisfies readonly QueueState[];

export type State = (typeof QUEUE_STATES)[number];

/** `published` and `applied` are terminal (invariant 2). Nothing leaves them. */
export const TERMINAL_STATES: readonly State[] = ['published', 'applied'];

/** States from which the clock may hand the item out. */
export const PUBLISHABLE_STATES: readonly State[] = ['approved'];

/** States the owner can re-time with `reapprove` (invariant 3). */
export const REAPPROVABLE_STATES: readonly State[] = ['reschedule_required', 'held', 'missed'];

/** States an edit can rescue back to `waiting`. */
export const EDITABLE_STATES: readonly State[] = ['waiting', 'approved', 'rejected', 'expired', 'held', 'missed', 'reschedule_required', 'unknown'];

/** Kinds that never cross C1 and never enter `publishing`. */
export const NON_PUBLISHING_KINDS = ['plan_change'] as const;

export const DECISIONS = [
  'enqueue',
  'approve',
  'edit',
  'reject',
  'reschedule',
  'expire',
  'hold',
  'publish_ok',
  'publish_failed',
  'publish_unknown',
  'publish_missed',
] as const satisfies readonly DecisionAction[];

/** Decisions that do not revoke an approval (functional-spec §2). */
export const NON_REVOKING_DECISIONS: readonly DecisionAction[] = [
  'reschedule',
  'publish_missed',
  'publish_failed',
  'publish_unknown',
  'hold',
];

/** Decisions the approval rule reads: the latest of these decides. */
export const REVOKING_DECISIONS: readonly DecisionAction[] = ['approve', 'edit', 'reject'];

/**
 * The events the state machine consumes. They are the spec's words, not the
 * decision names: `due` is the clock reaching a time, `late` is an hour later.
 */
export const QUEUE_EVENTS = [
  'enqueue',
  'approve',
  'edit',
  'reject',
  'expire',
  'due',
  'late',
  'manufacture_refused',
  'guardrail_refused',
  'publish_ok',
  'publish_failed',
  'publish_unknown',
  'stranded',
  'confirm_posted',
  'confirm_not_posted',
  'reapprove',
] as const;

export type QueueEvent = (typeof QUEUE_EVENTS)[number];

export function isTerminal(state: State): boolean {
  return TERMINAL_STATES.includes(state);
}

/** A plan change is the one kind that becomes `applied` instead of publishing. */
export function isPlanChange(kind: string): boolean {
  return kind === 'plan_change';
}
