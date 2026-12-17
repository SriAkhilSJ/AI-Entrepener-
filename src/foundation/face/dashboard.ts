/**
 * The dashboard's four reads, in parallel, into one view model
 * (u5-face, logical-components.md; functional-spec §4).
 *
 *   1. u1's `moneySummary`   — this week, lifetime, sales, refunded
 *   2. u1's `reachSummary`   — the six reach figures for the last seven days
 *   3. u1's `waitingCount`   — the queue's own count, never a second query
 *   4. u1's `readActivity`   — today's chronicle, in IST
 *
 * Four reads and no waterfall: no read depends on another's result, so they are
 * issued together and awaited once. A fifth, single-row read (`pauseState`) is
 * issued beside them because the Run now button has to know whether the machine
 * is paused before it invites a press.
 *
 * **This module computes no number.** Every figure is a value u1 returned; the
 * page formats it and renders it. A total invented here is a total that can
 * disagree with the queue, the Sales screen and the weekly read.
 */

import type { Db } from '../../db/client';
import { queueItems, runs } from '../../db/schema';
import { readActivity } from '../chronicle/append';
import { moneySummary, reachSummary, waitingCount, type MoneySummary, type ReachSummary } from '../facts/fold';
import { pauseState } from '../workspace/settings';
import { failWith, ok, type Result } from '../../shared/result';
import { istDayStart } from './format';

/** C14's window, stated once here and used by the read below. */
export const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/** Today's list shows one line per action, newest last; 100 is the chronicle's own page. */
export const TODAY_LIMIT = 100;

export type TodayLine = {
  entryId: string;
  at: Date;
  actor: string;
  action: string;
  /** The chronicle's own sentence; the action's words when it carries none. */
  sentence: string;
};

export type DashboardView = {
  money: MoneySummary;
  reach: ReachSummary;
  waiting: number;
  /** Newest last, in the order a person reads a day. */
  today: TodayLine[];
  paused: boolean;
  pausedReason: string | null;
  /** The fold is empty: a fresh install, or one where nothing has happened yet. */
  empty: boolean;
  /** The four reads' own bounds, so a screen can label its window honestly. */
  window: { since: Date; dayStart: Date; now: Date };
};

export type DashboardOptions = {
  now: Date;
  /** The fold's week, when a caller wants it pinned (tests and the weekly read). */
  weekStart?: Date;
};

function lineOf(row: { entryId: string; at: Date; actor: string; action: string; reason: string | null }): TodayLine {
  return {
    entryId: row.entryId,
    at: row.at,
    actor: row.actor,
    action: row.action,
    sentence: row.reason ?? row.action.replaceAll('_', ' '),
  };
}

/**
 * Has this install ever done anything? Two bounded reads — one queue item, one
 * run — and nothing more.
 *
 * It exists because a review found the fresh-install sentence keyed only to the
 * money being zero: a live install that had drafted three posts and sold nothing
 * yet was told "nothing has happened yet", over a queue with items in it. Money
 * is not the whole record. A read that fails answers `false`, so an unreadable
 * install shows its numbers rather than claiming it is empty.
 */
export async function isFreshInstall(db: Db): Promise<boolean> {
  try {
    const [queue, run] = await Promise.all([
      db.select({ id: queueItems.queueItemId }).from(queueItems).limit(1),
      db.select({ id: runs.runId }).from(runs).limit(1),
    ]);
    return queue.length === 0 && run.length === 0;
  } catch {
    return false;
  }
}

/**
 * The one pass. A failed read is a failure, never a zero: a dashboard that shows
 * `₹0` because the database is unreachable is a dashboard that lies about the
 * week, and the owner would believe it (performance-design §4).
 */
export async function dashboardView(db: Db, options: DashboardOptions): Promise<Result<DashboardView>> {
  const now = options.now;
  const since = new Date(now.getTime() - SEVEN_DAYS_MS);
  const dayStart = istDayStart(now);

  try {
    const [money, reach, waiting, activity, pause, fresh] = await Promise.all([
      moneySummary(db, options.weekStart === undefined ? { now } : { now, weekStart: options.weekStart }),
      reachSummary(db, { since, now }),
      waitingCount(db),
      readActivity(db, { since: dayStart, limit: TODAY_LIMIT }),
      pauseState(db),
      isFreshInstall(db),
    ]);

    if (!money.ok) return money;
    if (!reach.ok) return reach;
    if (!waiting.ok) return waiting;

    // A chronicle that cannot be read is the same failure as the fold: the page
    // says so once rather than showing an empty day as a quiet one.
    if (!activity.ok) {
      return failWith(activity.error.code, 'The day’s activity could not be read, so no numbers are shown.', true);
    }

    const moneyValue = money.value;
    const today = [...activity.value].reverse().map(lineOf);
    const noMoney =
      moneyValue.week === 0 &&
      moneyValue.lifetime === 0 &&
      moneyValue.salesCount === 0 &&
      moneyValue.refundedCount === 0;

    return ok({
      money: moneyValue,
      reach: reach.value,
      waiting: waiting.value,
      today,
      // An unreadable pause is treated as paused: a button that cannot start a
      // run must not invite a press.
      paused: pause.ok ? pause.value.paused : true,
      pausedReason: pause.ok ? pause.value.reason : 'the pause state could not be read',
      // "Nothing has happened yet" is a claim about the whole install, so it needs
      // the whole install to be empty: no money, no reach, no lines today, no
      // queue item and no run. A live install with a waiting draft is not empty,
      // even on its first day with no sale (review finding 2).
      empty: noMoney && reach.value.posts === 0 && today.length === 0 && fresh,
      window: { since, dayStart, now },
    });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The database is not responding, so no numbers are shown.', true);
  }
}

/** The one sentence a dead install shows, and the one a fresh one shows. */
export const DASHBOARD_SENTENCES = {
  unavailable: 'The database is not responding, so no numbers are shown. Reload in a moment.',
  nothingYet: 'Nothing has happened yet — approve something in the queue and today starts here.',
  noActionsToday: 'Nothing yet today. The run writes its first line here.',
  /** The reason the Run now button is disabled when the pause carries none. */
  pausedFallback: 'see this week’s reading, then resume in Settings.',
} as const;
