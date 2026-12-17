/**
 * The suggested posting time (functional-spec §4).
 *
 * The spec's rule, in three parts:
 *
 *   1. computed from `VisitFact` and `SalesFact` — the hours at which this account
 *      drew the most engagement per view;
 *   2. with fewer than five posts of history, fall back to 18:00–20:00 IST;
 *   3. the owner may override, and the choice is recorded so the suggestion
 *      improves.
 *
 * How each part is done here:
 *
 *   - A post's hour is the IST hour of its first reach snapshot — the closest
 *     thing the store has to "when this went out". Its score is
 *     `(clicks + visits) / views`: clicks come from the `click_out` money facts,
 *     visits from `VisitFact`, reach from `ReachSnapshot`. Both fact tables the
 *     spec names are read.
 *   - Fewer than five posts with a reach reading means there is nothing to learn
 *     from, so the fallback is 18:00 IST — the start of the window the spec names.
 *   - The owner's overrides need no new store: every `approve` and every
 *     `reschedule` decision already carries the `scheduledFor` the owner picked.
 *     Once the owner has chosen twice, that choice is the strongest signal there
 *     is (they know their own week), so the most frequently chosen hour wins; a
 *     tie goes to the most recent choice.
 *
 * The result says which rule produced it (`basis`), so a screen can be honest
 * about why it suggests what it suggests.
 */

import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { decisions, reachSnapshots, salesFacts, visitFacts } from '../../db/schema';
import { failWith, ok, type Result } from '../../shared/result';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Under this many posts of history there is nothing to learn from (§4). */
export const HISTORY_MIN_POSTS = 5;
/** The fallback hour, the start of the window the spec names. */
export const FALLBACK_HOUR = 18;
/** Two owner choices are enough to prefer their hour over the account's data. */
export const OWNER_CHOICES_TO_TRUST = 2;

export type SuggestionBasis = 'history' | 'owner' | 'fallback';

export type Suggestion = {
  /** The next occurrence of the chosen hour, as an absolute instant. */
  at: Date;
  hour: number;
  basis: SuggestionBasis;
  /** Posts with a reach reading — the size of the history the rule saw. */
  posts: number;
};

export function istHourOf(at: Date): number {
  return new Date(at.getTime() + IST_OFFSET_MS).getUTCHours();
}

/** That hour on the owner's clock, today if it is still ahead, else tomorrow. */
export function nextOccurrenceOfHour(hour: number, now: Date): Date {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const candidate = new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate(), hour, 0, 0, 0) - IST_OFFSET_MS,
  );
  if (candidate.getTime() > now.getTime()) return candidate;
  return new Date(candidate.getTime() + 24 * 60 * 60 * 1000);
}

type PostPerformance = { hour: number; score: number };

/**
 * The fold, separated from the queries so every branch has a case:
 * hours with the best mean engagement per view.
 */
export function bestHistoryHour(posts: readonly PostPerformance[]): number | null {
  if (posts.length === 0) return null;
  const byHour = new Map<number, { total: number; count: number }>();
  for (const post of posts) {
    const current = byHour.get(post.hour) ?? { total: 0, count: 0 };
    current.total += post.score;
    current.count += 1;
    byHour.set(post.hour, current);
  }

  let best: { hour: number; mean: number } | null = null;
  for (const [hour, value] of [...byHour.entries()].sort((a, b) => a[0] - b[0])) {
    const mean = value.total / value.count;
    if (best === null || mean > best.mean) best = { hour, mean };
  }
  return best?.hour ?? null;
}

/** The hour the owner has chosen most often; a tie goes to the latest choice. */
export function mostChosenHour(chosen: readonly Date[]): { hour: number; count: number } | null {
  if (chosen.length === 0) return null;
  const counts = new Map<number, number>();
  for (const at of chosen) {
    const hour = istHourOf(at);
    counts.set(hour, (counts.get(hour) ?? 0) + 1);
  }
  let best: { hour: number; count: number } | null = null;
  // Oldest first, so `>=` lets a later choice win a tie.
  for (const at of chosen) {
    const hour = istHourOf(at);
    const count = counts.get(hour) ?? 0;
    if (best === null || count >= best.count) best = { hour, count };
  }
  return best;
}

/** The history the account has: one row per post with a reach reading. */
async function postHistory(db: Db): Promise<PostPerformance[]> {
  const snapshots = await db
    .select({
      postRef: reachSnapshots.postRef,
      capturedAt: reachSnapshots.capturedAt,
      views: reachSnapshots.views,
      clicks: reachSnapshots.clicks,
    })
    .from(reachSnapshots)
    .orderBy(asc(reachSnapshots.capturedAt));

  // The first snapshot per post is the closest thing to its posting hour.
  const first = new Map<string, { hour: number; views: number; clicks: number }>();
  for (const row of snapshots) {
    if (first.has(row.postRef)) continue;
    first.set(row.postRef, { hour: istHourOf(row.capturedAt), views: row.views, clicks: row.clicks });
  }
  if (first.size === 0) return [];

  const clickRows = await db
    .select({ postRef: salesFacts.postRef })
    .from(salesFacts)
    .where(eq(salesFacts.kind, 'click_out'));
  const clickOuts = new Map<string, number>();
  for (const row of clickRows) {
    if (!row.postRef) continue;
    clickOuts.set(row.postRef, (clickOuts.get(row.postRef) ?? 0) + 1);
  }

  const visitRows = await db
    .select({ postRef: visitFacts.postRef, visits: visitFacts.visits })
    .from(visitFacts);
  const visits = new Map<string, number>();
  for (const row of visitRows) {
    visits.set(row.postRef, (visits.get(row.postRef) ?? 0) + row.visits);
  }

  return [...first.entries()].map(([postRef, reading]) => {
    const engagement = (clickOuts.get(postRef) ?? 0) + (visits.get(postRef) ?? 0);
    return { hour: reading.hour, score: engagement / Math.max(reading.views, 1) };
  });
}

/** The owner's recorded choices: the times they actually picked, oldest first. */
async function ownerChoices(db: Db, now: Date): Promise<Date[]> {
  const rows = await db
    .select({ scheduledFor: decisions.scheduledFor, decidedAt: decisions.decidedAt })
    .from(decisions)
    .where(
      and(
        inArray(decisions.action, ['approve', 'reschedule']),
        gt(decisions.decidedAt, new Date(now.getTime() - 120 * 24 * 60 * 60 * 1000)),
      ),
    )
    .orderBy(asc(decisions.decidedAt))
    .limit(200);
  return rows
    .map((row) => row.scheduledFor)
    .filter((value): value is Date => value instanceof Date);
}

/**
 * The suggestion, with the rule that produced it. A failing read is a Failure,
 * never a silent fallback — a screen that guessed would hide a broken database.
 */
export async function suggestedSlot(db: Db, now: Date): Promise<Result<Suggestion>> {
  try {
    const [history, chosen] = await Promise.all([postHistory(db), ownerChoices(db, now)]);

    const choice = mostChosenHour(chosen);
    if (choice !== null && choice.count >= OWNER_CHOICES_TO_TRUST) {
      return ok({ at: nextOccurrenceOfHour(choice.hour, now), hour: choice.hour, basis: 'owner', posts: history.length });
    }

    if (history.length >= HISTORY_MIN_POSTS) {
      const hour = bestHistoryHour(history);
      if (hour !== null) {
        return ok({ at: nextOccurrenceOfHour(hour, now), hour, basis: 'history', posts: history.length });
      }
    }

    return ok({
      at: nextOccurrenceOfHour(FALLBACK_HOUR, now),
      hour: FALLBACK_HOUR,
      basis: 'fallback',
      posts: history.length,
    });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The suggested time could not be worked out.', true);
  }
}
