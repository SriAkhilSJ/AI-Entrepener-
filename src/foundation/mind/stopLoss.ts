/**
 * The stop-loss (u3-mind, functional-spec §4, BR5.1/BR5.2).
 *
 * The counter reads exactly one thing: a week with at least one **delivered,
 * non-refunded** sale. No model output reaches it, so a comment cannot switch the
 * unit off and neither can a prompt.
 *
 * This module calls u1's `pause()` (C18) and **never** `resume()`: `resume` is
 * not imported here at all, so there is no code path in which the AI restarts
 * itself. Only the owner's session can resume, through `run.ts`-free route code.
 *
 * A week counts once, keyed by `lastCountedWeekStart`, so a re-run analysis
 * cannot count it twice.
 */

import type { Db } from '../../db/client';
import { failWith, ok, type Result } from '../../shared/result';
import { append } from '../chronicle/append';
import { pause } from '../workspace/settings';
import { ensureStopLoss, saveStopLoss } from './store';

export const STOP_LOSS_WEEKS = 4;

export const STOP_LOSS_SENTENCES = {
  warning: 'Three weeks with no sale. One more and I’ll pause and ask you what to do.',
  paused:
    'Four weeks with no sale means this isn’t working as it is, so I’ve paused. Change the niche or stop — both are on the Weekly read.',
  resumed: 'You’ve restarted with a new niche. The counter is back to zero.',
} as const;

export function nextCounter(previous: number, hasDeliveredSale: boolean): number {
  return hasDeliveredSale ? 0 : previous + 1;
}

export type WeekCountInput = {
  weekStart: string;
  /** A delivered sale that was not refunded, anywhere in the week. */
  hasDeliveredSale: boolean;
  now: Date;
};

export type WeekCountResult = {
  counter: number;
  counted: boolean;
  fired: boolean;
};

/**
 * Count one week. Returns `counted: false` when the week was already counted —
 * the only guard against a double-count, and it is a stored key, not a flag in
 * memory.
 */
export async function countWeek(db: Db, input: WeekCountInput): Promise<Result<WeekCountResult>> {
  const state = await ensureStopLoss(db, input.now);
  if (!state.ok) return state;

  if (state.value.lastCountedWeekStart === input.weekStart) {
    return ok({ counter: state.value.consecutiveZeroSaleWeeks, counted: false, fired: false });
  }

  const counter = nextCounter(state.value.consecutiveZeroSaleWeeks, input.hasDeliveredSale);
  const fired = counter >= STOP_LOSS_WEEKS;

  const saved = await saveStopLoss(db, {
    consecutiveZeroSaleWeeks: counter,
    firedAt: fired ? input.now : state.value.firedAt,
    reason: fired ? STOP_LOSS_SENTENCES.paused : state.value.reason,
    lastCountedWeekStart: input.weekStart,
    updatedAt: input.now,
  });
  if (!saved.ok) return saved;

  if (fired) {
    // The one write this unit may make to the pause: set it. Never clear it.
    const paused = await pause(db, { by: 'ai', reason: STOP_LOSS_SENTENCES.paused, now: input.now });
    if (!paused.ok) return paused;
    await append(db, {
      at: input.now,
      actor: 'ai',
      action: 'paused',
      reason: STOP_LOSS_SENTENCES.paused,
    });
  } else if (counter === STOP_LOSS_WEEKS - 1) {
    await append(db, {
      at: input.now,
      actor: 'ai',
      action: 'stop_loss_warning',
      reason: STOP_LOSS_SENTENCES.warning,
    });
  }

  return ok({ counter, counted: true, fired });
}

/**
 * The owner's resume has already cleared u1's pause (through C18, with an owner
 * session in the route). This resets the count and writes the one line. It is
 * called by owner-only route code, never by the AI's run.
 */
export async function resetOnOwnerResume(db: Db, now: Date): Promise<Result<{ counter: number }>> {
  const state = await ensureStopLoss(db, now);
  if (!state.ok) return state;

  const saved = await saveStopLoss(db, {
    consecutiveZeroSaleWeeks: 0,
    firedAt: null,
    reason: null,
    lastCountedWeekStart: state.value.lastCountedWeekStart,
    updatedAt: now,
  });
  if (!saved.ok) return saved;

  await append(db, { at: now, actor: 'owner', action: 'resumed', reason: STOP_LOSS_SENTENCES.resumed });
  return ok({ counter: 0 });
}

export async function stopLossState(db: Db, now: Date) {
  return ensureStopLoss(db, now);
}

/** A missing read is a failure, never "carry on" (the pause fails closed). */
export const STOP_LOSS_READ_FAILED = failWith('DB_UNAVAILABLE', 'The stop-loss could not be read.', true);
