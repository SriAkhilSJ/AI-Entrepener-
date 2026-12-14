/**
 * The transition table from functional-spec.md §3 — as data, so a test can walk
 * every row and the code cannot drift from the table by accident.
 *
 * `transitionFor` is a pure lookup: given where an item is, what kind it is and
 * what happened, it says where it goes and which decisions that writes. It does
 * not touch the database; `decide.ts`, `take.ts` and `sweep.ts` apply it.
 */

import type { DecisionAction, QueueKindValue } from '../../db/schema';
import type { QueueEvent, State } from './states';

export type TransitionRow = {
  /** Named so a failing table test says which row broke. */
  id: string;
  /** `null` means "no item yet": only `enqueue`. */
  from: State | null;
  event: QueueEvent;
  to: State;
  /** Decisions this row writes, in order. */
  decisions: readonly DecisionAction[];
  /** Restricts the row to these kinds. */
  kinds?: readonly QueueKindValue[];
  /** Excludes these kinds. */
  exceptKinds?: readonly QueueKindValue[];
  /** For `publish_failed`: which retryability this row is about. */
  retryable?: boolean;
  clearsTime?: boolean;
  clearsConsumed?: boolean;
  consumesSchedule?: boolean;
  note: string;
};

export const TRANSITIONS: readonly TransitionRow[] = [
  {
    id: 'enqueue-to-waiting',
    from: null,
    event: 'enqueue',
    to: 'waiting',
    decisions: ['enqueue'],
    note: 'a draft arrives from the AI and waits; refused if ten are already waiting',
  },
  {
    id: 'waiting-approve-to-approved',
    from: 'waiting',
    event: 'approve',
    to: 'approved',
    decisions: ['approve'],
    clearsConsumed: true,
    note: 'the owner approves with a time; the approved body is stored on the decision',
  },
  {
    id: 'waiting-edit-stays-waiting',
    from: 'waiting',
    event: 'edit',
    to: 'waiting',
    decisions: ['edit'],
    note: 'an edit before approval just replaces the draft text',
  },
  {
    id: 'approved-edit-revokes',
    from: 'approved',
    event: 'edit',
    to: 'waiting',
    decisions: ['edit'],
    clearsTime: true,
    clearsConsumed: true,
    note: 'an edit after approval ends the approval and clears the time (Q5)',
  },
  {
    id: 'waiting-reject-to-rejected',
    from: 'waiting',
    event: 'reject',
    to: 'rejected',
    decisions: ['reject'],
    note: 'reject needs a non-empty reason (Q3)',
  },
  {
    id: 'approved-reject-to-rejected',
    from: 'approved',
    event: 'reject',
    to: 'rejected',
    decisions: ['reject'],
    clearsTime: true,
    clearsConsumed: true,
    note: 'reject applies to waiting and approved only (Q3)',
  },
  {
    id: 'waiting-expire',
    from: 'waiting',
    event: 'expire',
    to: 'expired',
    decisions: ['expire'],
    note: 'two days old, expired with one line — also while paused',
  },
  {
    id: 'rejected-edit-to-waiting',
    from: 'rejected',
    event: 'edit',
    to: 'waiting',
    decisions: ['edit'],
    clearsConsumed: true,
    note: 'a rejected draft can be reworked',
  },
  {
    id: 'expired-edit-to-waiting',
    from: 'expired',
    event: 'edit',
    to: 'waiting',
    decisions: ['edit'],
    clearsConsumed: true,
    note: 'an expired draft revives with createdAt reset',
  },
  {
    id: 'due-publishes',
    from: 'approved',
    event: 'due',
    to: 'publishing',
    decisions: [],
    exceptKinds: ['plan_change'],
    consumesSchedule: true,
    note: 'the clock takes it exactly once, atomically (Q6)',
  },
  {
    id: 'due-plan-change-applies',
    from: 'approved',
    event: 'due',
    to: 'applied',
    decisions: ['publish_ok'],
    kinds: ['plan_change'],
    note: 'a plan change becomes applied and never enters publishing (invariant 4)',
  },
  {
    id: 'late-becomes-missed',
    from: 'approved',
    event: 'late',
    to: 'missed',
    decisions: ['publish_missed'],
    exceptKinds: ['plan_change'],
    clearsConsumed: true,
    note: 'more than an hour past its time (Q7)',
  },
  {
    id: 'manufacture-refused-holds',
    from: 'approved',
    event: 'manufacture_refused',
    to: 'held',
    decisions: ['hold'],
    kinds: ['listing'],
    clearsConsumed: true,
    note: 'C6b: a refused manufacture holds the listing with the reason',
  },
  {
    id: 'guardrail-refused-holds',
    from: 'approved',
    event: 'guardrail_refused',
    to: 'held',
    decisions: ['hold'],
    clearsConsumed: true,
    note: 'refused at publish: "refused at publish: <rule>"',
  },
  {
    id: 'publish-ok',
    from: 'publishing',
    event: 'publish_ok',
    to: 'published',
    decisions: ['publish_ok'],
    note: 'the post exists; publication is recorded',
  },
  {
    id: 'publish-failed-retryable',
    from: 'publishing',
    event: 'publish_failed',
    to: 'reschedule_required',
    decisions: ['publish_failed'],
    retryable: true,
    clearsConsumed: true,
    note: 'retryable, both attempts failed: the owner must pick a new time',
  },
  {
    id: 'publish-failed-terminal',
    from: 'publishing',
    event: 'publish_failed',
    to: 'held',
    decisions: ['publish_failed'],
    retryable: false,
    clearsConsumed: true,
    note: 'not retryable: held, nothing retried',
  },
  {
    id: 'publish-unknown',
    from: 'publishing',
    event: 'publish_unknown',
    to: 'unknown',
    decisions: ['publish_unknown'],
    note: 'UNKNOWN_OUTCOME is never retried: a person answers "did it post?"',
  },
  {
    id: 'stranded-to-unknown',
    from: 'publishing',
    event: 'stranded',
    to: 'unknown',
    decisions: ['publish_unknown'],
    note: '15 minutes with no result (T5)',
  },
  {
    id: 'confirm-posted',
    from: 'unknown',
    event: 'confirm_posted',
    to: 'published',
    decisions: ['publish_ok'],
    note: 'the owner says it posted',
  },
  {
    id: 'confirm-not-posted',
    from: 'unknown',
    event: 'confirm_not_posted',
    to: 'approved',
    decisions: ['publish_unknown', 'reschedule'],
    clearsConsumed: true,
    note: 'both decisions are required, so the answer is on the record',
  },
  {
    id: 'reapprove-to-approved',
    from: 'reschedule_required',
    event: 'reapprove',
    to: 'approved',
    decisions: ['reschedule'],
    clearsConsumed: true,
    note: 'the owner sets a new time; on a held listing it re-fires manufacture',
  },
  {
    id: 'reapprove-from-held',
    from: 'held',
    event: 'reapprove',
    to: 'approved',
    decisions: ['reschedule'],
    clearsConsumed: true,
    note: 'held is recoverable by re-timing, not by publishing again',
  },
  {
    id: 'reapprove-from-missed',
    from: 'missed',
    event: 'reapprove',
    to: 'approved',
    decisions: ['reschedule'],
    clearsConsumed: true,
    note: 'a missed card can be re-timed',
  },
  {
    id: 'held-edit-to-waiting',
    from: 'held',
    event: 'edit',
    to: 'waiting',
    decisions: ['edit'],
    clearsTime: true,
    clearsConsumed: true,
    note: 'an edited card is a fresh draft',
  },
  {
    id: 'missed-edit-to-waiting',
    from: 'missed',
    event: 'edit',
    to: 'waiting',
    decisions: ['edit'],
    clearsTime: true,
    clearsConsumed: true,
    note: 'an edited card is a fresh draft',
  },
  {
    id: 'reschedule-required-edit-to-waiting',
    from: 'reschedule_required',
    event: 'edit',
    to: 'waiting',
    decisions: ['edit'],
    clearsTime: true,
    clearsConsumed: true,
    note: 'an edited card is a fresh draft',
  },
  {
    id: 'unknown-edit-to-waiting',
    from: 'unknown',
    event: 'edit',
    to: 'waiting',
    decisions: ['edit'],
    clearsTime: true,
    clearsConsumed: true,
    note: 'editing an unknown item drops the unresolved attempt state',
  },
];

export type TransitionContext = {
  kind: QueueKindValue;
  /** Only read for `publish_failed`. */
  retryable?: boolean;
};

export type TransitionOutcome = {
  row: TransitionRow;
  to: State;
  decisions: readonly DecisionAction[];
  clearsTime: boolean;
  clearsConsumed: boolean;
  consumesSchedule: boolean;
};

/**
 * The lookup. Returns `null` when the table has no row for this
 * (from, event, kind) — which is a refusal, not a no-op.
 */
export function transitionFor(
  from: State | null,
  context: TransitionContext,
  event: QueueEvent,
): TransitionOutcome | null {
  const row = TRANSITIONS.find((candidate) => {
    if (candidate.from !== from) return false;
    if (candidate.event !== event) return false;
    if (candidate.kinds && !candidate.kinds.includes(context.kind)) return false;
    if (candidate.exceptKinds && candidate.exceptKinds.includes(context.kind)) return false;
    if (candidate.event === 'publish_failed' && candidate.retryable !== true) {
      return context.retryable !== true;
    }
    if (candidate.event === 'publish_failed' && candidate.retryable === true) {
      return context.retryable === true;
    }
    return true;
  });

  if (!row) return null;
  return {
    row,
    to: row.to,
    decisions: row.decisions,
    clearsTime: row.clearsTime === true,
    clearsConsumed: row.clearsConsumed === true,
    consumesSchedule: row.consumesSchedule === true,
  };
}

/** Rows a test can drive without a database, for the readable failure message. */
export function transitionById(id: string): TransitionRow | undefined {
  return TRANSITIONS.find((row) => row.id === id);
}
