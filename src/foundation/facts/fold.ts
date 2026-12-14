/**
 * Money folding (M1–M5), the reach fold (C14) and the counts the screens read.
 *
 * A sale, its delivery and its refund are three rows; the dashboard needs one
 * number. The rules, applied in this order:
 *
 *   M4  a refund subtracts, removes the sale from the count, and its delivery is ignored
 *   M1  revenue counts delivered sales only
 *   M3  a late delivery moves the sale into revenue — once
 *   M5  a click-out is never revenue and never a sale
 *   M2  a sale undelivered after 15 minutes is "PAID, NOT DELIVERED", never revenue
 *
 * Amounts are integer paise, so nothing here rounds.
 *
 * `reachSummary` is here rather than in u5-face because u5 renders numbers and
 * never makes them (functional-spec §3 of that unit): a total belongs to the
 * fold, and a fold that lives on a screen is a total that can disagree with the
 * ledger.
 */

import { and, eq, gte, lte } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { queueItems, reachSnapshots, salesFacts, usageFacts, type SalesFactRow } from '../../db/schema';
import { failWith, ok, type Result } from '../../shared/result';

export const UNDELIVERED_GRACE_MS = 15 * 60 * 1000;
/** CO4's recorded assumption: ₹0.25 per 1,000 tokens, in paise. */
export const PAISE_PER_1000_TOKENS = 25;
/** CO5: the lifetime cap the owner approved, in paise (₹500). */
export const LIFETIME_CAP_PAISE = 50_000;

export type MoneySummary = {
  /** Delivered revenue inside the window, in paise. */
  week: number;
  /** Delivered revenue, all time, in paise. */
  lifetime: number;
  salesCount: number;
  refundedCount: number;
  undeliveredCount: number;
  clicksCount: number;
};

type SaleState = {
  saleId: string;
  amount: number;
  at: Date;
  deliveredAt: Date | null;
  refunded: boolean;
};

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Folds raw money facts into the numbers the dashboard shows.
 * Exported separately from the query so the rules can be tested without a
 * database — which is how every branch gets a case.
 */
export function foldMoney(
  facts: readonly SalesFactRow[],
  now: Date,
  weekStart: Date = new Date(now.getTime() - WEEK_MS),
): MoneySummary {
  const sales = new Map<string, SaleState>();
  let clicksCount = 0;

  for (const fact of facts) {
    if (fact.kind === 'click_out') {
      clicksCount += 1;
      continue;
    }
    if (fact.kind === 'sale') {
      if (!fact.saleIdRef) continue;
      if (sales.has(fact.saleIdRef)) continue;
      sales.set(fact.saleIdRef, {
        saleId: fact.saleIdRef,
        amount: fact.amount,
        at: fact.at,
        deliveredAt: null,
        refunded: false,
      });
      continue;
    }
    if (fact.kind === 'delivery') {
      if (!fact.saleIdRef) continue;
      const sale = sales.get(fact.saleIdRef);
      if (!sale) continue;
      // A delivery that arrives after the money was returned is ignored (M4).
      if (sale.refunded) continue;
      if (fact.deliveryState !== 'delivered') continue;
      if (sale.deliveredAt === null) sale.deliveredAt = fact.at;
      continue;
    }
    if (fact.kind === 'refund') {
      if (!fact.saleIdRef) continue;
      const sale = sales.get(fact.saleIdRef);
      if (!sale) continue;
      sale.refunded = true;
    }
  }

  let week = 0;
  let lifetime = 0;
  let salesCount = 0;
  let refundedCount = 0;
  let undeliveredCount = 0;

  for (const sale of sales.values()) {
    if (sale.refunded) {
      refundedCount += 1;
      continue;
    }
    if (sale.deliveredAt !== null) {
      lifetime += sale.amount;
      if (sale.at.getTime() >= weekStart.getTime() && sale.at.getTime() <= now.getTime()) {
        week += sale.amount;
      }
      salesCount += 1;
      continue;
    }
    if (now.getTime() - sale.at.getTime() > UNDELIVERED_GRACE_MS) {
      undeliveredCount += 1;
    }
  }

  return { week, lifetime, salesCount, refundedCount, undeliveredCount, clicksCount };
}

/** C8: the money the dashboard shows. Reads the store; folds with `foldMoney`. */
export async function moneySummary(
  db: Db,
  options: { now: Date; weekStart?: Date },
): Promise<Result<MoneySummary>> {
  try {
    const facts = await db.select().from(salesFacts).orderBy(salesFacts.at);
    return ok(foldMoney(facts, options.now, options.weekStart));
  } catch {
    return failWith('DB_UNAVAILABLE', 'The money figures could not be read.', true);
  }
}

/** C8/C23: only `waiting` counts. Expired and rejected are excluded. */
export async function waitingCount(db: Db): Promise<Result<number>> {
  try {
    const rows = await db.select({ id: queueItems.queueItemId }).from(queueItems).where(eq(queueItems.state, 'waiting'));
    return ok(rows.length);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The waiting count could not be read.', true);
  }
}

/** C14: the window u5-face's reach block and u3's weekly read both use. */
export const REACH_WINDOW_DAYS = 7;

export type ReachSummary = {
  views: number;
  likes: number;
  comments: number;
  follows: number;
  /** Clicks on the app's own links, counted from u4's click-outs — never a platform metric. */
  clicks: number;
  saves: number;
  /** Posts that carried a snapshot inside the window. */
  posts: number;
  /** The newest snapshot instant in the window; `null` when nothing was captured. */
  capturedAt: Date | null;
};

/**
 * A snapshot is a running total per post, so the newest one inside the window
 * supersedes the earlier ones — the same rule u3's `summariseFacts` applies, so
 * the dashboard and the weekly read cannot disagree in method.
 */
export type ReachSnapshotInput = {
  postRef: string;
  capturedAt: Date;
  views: number;
  likes: number;
  commentsCount: number;
  follows: number;
  saves: number;
};

export function foldReach(
  snapshots: readonly ReachSnapshotInput[],
  clickOuts: number,
  since: Date,
  now: Date,
): ReachSummary {
  const latest = new Map<string, ReachSnapshotInput>();
  for (const snapshot of snapshots) {
    const at = snapshot.capturedAt.getTime();
    if (at < since.getTime() || at > now.getTime()) continue;
    const current = latest.get(snapshot.postRef);
    if (!current || snapshot.capturedAt.getTime() > current.capturedAt.getTime()) {
      latest.set(snapshot.postRef, snapshot);
    }
  }

  const summary: ReachSummary = {
    views: 0,
    likes: 0,
    comments: 0,
    follows: 0,
    clicks: clickOuts,
    saves: 0,
    posts: latest.size,
    capturedAt: null,
  };

  for (const snapshot of latest.values()) {
    summary.views += snapshot.views;
    summary.likes += snapshot.likes;
    summary.comments += snapshot.commentsCount;
    summary.follows += snapshot.follows;
    summary.saves += snapshot.saves;
    if (summary.capturedAt === null || snapshot.capturedAt.getTime() > summary.capturedAt.getTime()) {
      summary.capturedAt = snapshot.capturedAt;
    }
  }

  return summary;
}

/** C14: the dashboard's six reach figures, and the click-outs behind the clicks. */
export async function reachSummary(
  db: Db,
  options: { since: Date; now: Date },
): Promise<Result<ReachSummary>> {
  try {
    const snapshots = await db
      .select({
        postRef: reachSnapshots.postRef,
        capturedAt: reachSnapshots.capturedAt,
        views: reachSnapshots.views,
        likes: reachSnapshots.likes,
        commentsCount: reachSnapshots.commentsCount,
        follows: reachSnapshots.follows,
        saves: reachSnapshots.saves,
      })
      .from(reachSnapshots)
      .where(and(gte(reachSnapshots.capturedAt, options.since), lte(reachSnapshots.capturedAt, options.now)));

    const clicks = await db
      .select({ id: salesFacts.salesFactId })
      .from(salesFacts)
      .where(
        and(
          eq(salesFacts.kind, 'click_out'),
          gte(salesFacts.at, options.since),
          lte(salesFacts.at, options.now),
        ),
      );

    return ok(foldReach(snapshots, clicks.length, options.since, options.now));
  } catch {
    return failWith('DB_UNAVAILABLE', 'The reach figures could not be read.', true);
  }
}

export type UsageSummary = {
  month: string;
  tokensIn: number;
  tokensOut: number;
  /** Estimated spend for the month, in paise (CO4's assumption). */
  estimatedCost: number;
  /** All time, so CO5's ₹500 ceiling is visible rather than theoretical. */
  lifetimeTokens: number;
  lifetimeCost: number;
  capReached: boolean;
};

export function estimateCost(tokens: number): number {
  return Math.round((tokens * PAISE_PER_1000_TOKENS) / 1000);
}

/** `YYYY-MM` (or `YYYY-MM-DD`) in IST, so a "day" and a "month" end when the owner's do. */
export function dateKeyInIst(at: Date, precision: 'day' | 'month'): string {
  const ist = new Date(at.getTime() + 5.5 * 60 * 60 * 1000);
  const iso = ist.toISOString();
  return precision === 'month' ? iso.slice(0, 7) : iso.slice(0, 10);
}

export async function usageSummary(db: Db, month: string): Promise<Result<UsageSummary>> {
  try {
    const rows = await db.select().from(usageFacts);
    let tokensIn = 0;
    let tokensOut = 0;
    let lifetimeTokens = 0;
    for (const row of rows) {
      const total = row.tokensIn + row.tokensOut;
      lifetimeTokens += total;
      if (dateKeyInIst(row.at, 'month') === month) {
        tokensIn += row.tokensIn;
        tokensOut += row.tokensOut;
      }
    }
    const lifetimeCost = estimateCost(lifetimeTokens);
    return ok({
      month,
      tokensIn,
      tokensOut,
      estimatedCost: estimateCost(tokensIn + tokensOut),
      lifetimeTokens,
      lifetimeCost,
      capReached: lifetimeCost >= LIFETIME_CAP_PAISE,
    });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The usage figures could not be read.', true);
  }
}

/** CO3: the day's total, checked before a run starts. */
export async function tokensUsedOn(db: Db, day: string): Promise<Result<number>> {
  try {
    const start = new Date(`${day}T00:00:00.000+05:30`);
    const rows = await db
      .select()
      .from(usageFacts)
      .where(and(gte(usageFacts.at, start)));
    let used = 0;
    for (const row of rows) {
      if (dateKeyInIst(row.at, 'day') === day) used += row.tokensIn + row.tokensOut;
    }
    return ok(used);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The usage figures could not be read.', true);
  }
}
