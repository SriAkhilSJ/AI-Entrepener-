/**
 * The weekly read (u3-mind, functional-spec §3, BR4.1–BR4.3).
 *
 * Sales first. Then the funnel, each gate as a rate against the stage before it.
 * Then **exactly one** weakest gate — the one furthest below its own best previous
 * week — with three numbers beside it. Then last week's change, measured on sales
 * first. Then at most one proposal, with three options and a measurable
 * expectation.
 *
 * **The numbers never depend on the model.** A model failure degrades the prose,
 * never the reading (performance-design §2).
 *
 * One analysis a week: `weekStart` is unique, so a re-run updates rather than
 * duplicates.
 */

import { eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { planChanges, type FunnelGate, type PlanChangeRow, type WeeklyAnalysisRow } from '../../db/schema';
import { ok, type Result } from '../../shared/result';
import { append } from '../chronicle/append';
import { approvedPlanChangesSince, factsSince, type Facts } from '../facts/read';
import { countWeek, stopLossState } from './stopLoss';
import { advancePlaybook } from './playbook';
import {
  analysesBefore,
  attachQueueItem,
  insertPlanChange,
  latestAnalysisRow,
  latestPlanChanges,
  measurePlanChange,
  openPlanChange,
  planChangeForAnalysis,
  saveAnalysis,
  setPlanChangeState,
  unmeasuredAppliedChange,
  type AnalysisWrite,
} from './store';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const WEEKLY_SENTENCES = {
  ready: 'This week’s reading is ready. Sales first, then the weakest step.',
  firstReading: 'This is the first reading, so it has no earlier week to compare with.',
  firstReadingGate: 'The weakest step is',
  worse: 'The change made sales worse, so I’ve proposed putting it back.',
};

/** The gate order is the funnel order; a tie names the earlier gate (BR4.1). */
export const FUNNEL: readonly FunnelGate[] = ['impressions', 'engagement', 'clicks', 'visits', 'sales'];

export const GATE_LABEL: Record<FunnelGate, string> = {
  impressions: 'views',
  engagement: 'likes, comments and saves',
  clicks: 'clicks out',
  visits: 'visits',
  sales: 'sales',
};

function istDateKey(at: Date): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export type WeekBounds = {
  /** Monday 00:00 IST, as an instant. */
  weekStartInstant: Date;
  /** The next Monday 00:00 IST, exclusive. */
  weekEndInstant: Date;
  /** `YYYY-MM-DD` of the Monday. */
  weekStart: string;
  /** `YYYY-MM-DD` of the Sunday, inclusive. */
  weekEnd: string;
};

/** The last completed Monday–Sunday, whichever day this runs on. */
export function weekBounds(now: Date): WeekBounds {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const daysSinceMonday = (shifted.getUTCDay() + 6) % 7;
  const shiftedMidnight = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  const thisMonday = shiftedMidnight - daysSinceMonday * DAY_MS - IST_OFFSET_MS;
  const weekStartInstant = new Date(thisMonday - 7 * DAY_MS);
  const weekEndInstant = new Date(thisMonday);
  return {
    weekStartInstant,
    weekEndInstant,
    weekStart: istDateKey(weekStartInstant),
    weekEnd: istDateKey(new Date(weekEndInstant.getTime() - DAY_MS)),
  };
}

export type WeekCounts = {
  reach: number;
  engagement: number;
  clicks: number;
  visits: number;
  salesCount: number;
  revenuePaise: number;
  perPost: { postRef: string; views: number; clicks: number }[];
};

function inWindow(at: Date, bounds: WeekBounds): boolean {
  return at.getTime() >= bounds.weekStartInstant.getTime() && at.getTime() < bounds.weekEndInstant.getTime();
}

/** Turns C3's facts into the week's five numbers, per post and in total. */
export function summariseFacts(facts: Facts, bounds: WeekBounds): WeekCounts {
  const latestSnapshot = new Map<string, Facts['reach'][number]>();
  for (const snapshot of facts.reach) {
    if (!inWindow(snapshot.capturedAt, bounds)) continue;
    const current = latestSnapshot.get(snapshot.postRef);
    if (!current || snapshot.capturedAt.getTime() > current.capturedAt.getTime()) {
      latestSnapshot.set(snapshot.postRef, snapshot);
    }
  }

  let reach = 0;
  let engagement = 0;
  for (const snapshot of latestSnapshot.values()) {
    reach += snapshot.views;
    engagement += snapshot.likes + snapshot.comments + snapshot.saves + snapshot.follows;
  }

  const clicksByPost = new Map<string, number>();
  for (const fact of facts.money) {
    if (fact.kind !== 'click_out' || fact.postRef === undefined) continue;
    if (!inWindow(fact.at, bounds)) continue;
    clicksByPost.set(fact.postRef, (clicksByPost.get(fact.postRef) ?? 0) + 1);
  }
  const clicks = [...clicksByPost.values()].reduce((sum, count) => sum + count, 0);

  const latestVisits = new Map<string, number>();
  for (const visit of facts.visits) {
    if (!inWindow(visit.at, bounds)) continue;
    latestVisits.set(visit.postRef, visit.visits);
  }
  const visits = [...latestVisits.values()].reduce((sum, count) => sum + count, 0);

  // Money: a sale is delivered when its delivery fact says so, and a refund
  // removes it. The sale's own `at` decides which week it belongs to.
  const sales = new Map<string, { postRef?: string; amount: number; at: Date; delivered: boolean; refunded: boolean }>();
  for (const fact of facts.money) {
    if (fact.kind === 'sale' && fact.saleId !== undefined && !sales.has(fact.saleId)) {
      sales.set(fact.saleId, {
        amount: fact.amount,
        at: fact.at,
        delivered: false,
        refunded: false,
        ...(fact.postRef === undefined ? {} : { postRef: fact.postRef }),
      });
      continue;
    }
    if (fact.saleId === undefined) continue;
    const sale = sales.get(fact.saleId);
    if (!sale) continue;
    if (fact.kind === 'delivery' && fact.deliveryState === 'delivered') sale.delivered = true;
    if (fact.kind === 'refund') sale.refunded = true;
  }

  let salesCount = 0;
  let revenuePaise = 0;
  for (const sale of sales.values()) {
    if (!sale.delivered || sale.refunded) continue;
    if (!inWindow(sale.at, bounds)) continue;
    salesCount += 1;
    revenuePaise += sale.amount;
  }

  const perPost = [...latestSnapshot.values()].map((snapshot) => ({
    postRef: snapshot.postRef,
    views: snapshot.views,
    clicks: clicksByPost.get(snapshot.postRef) ?? 0,
  }));

  return { reach, engagement, clicks, visits, salesCount, revenuePaise, perPost };
}

/** Every gate's value: a rate against the stage before it, except views. */
export function gateValues(counts: {
  reach: number;
  engagement: number;
  clicks: number;
  visits: number;
  salesCount: number;
}): Record<FunnelGate, number> {
  return {
    impressions: counts.reach,
    engagement: counts.reach > 0 ? counts.engagement / counts.reach : 0,
    clicks: counts.engagement > 0 ? counts.clicks / counts.engagement : 0,
    visits: counts.clicks > 0 ? counts.visits / counts.clicks : 0,
    sales: counts.visits > 0 ? counts.salesCount / counts.visits : 0,
  };
}

/** The stage-before number the three-number line carries. */
export function stageBefore(gate: FunnelGate, counts: WeekCounts): number {
  switch (gate) {
    case 'impressions':
      return 0;
    case 'engagement':
      return counts.reach;
    case 'clicks':
      return counts.engagement;
    case 'visits':
      return counts.clicks;
    case 'sales':
      return counts.visits;
  }
}

function formatRate(value: number): string {
  if (value >= 1) return `${Math.round(value)}`;
  if (value === 0) return '0';
  if (value >= 0.01) return `${(value * 100).toFixed(1)} in 100`;
  return `${(value * 1000).toFixed(1)} in 1,000`;
}

export type WeakestGate = {
  gate: FunnelGate;
  thisWeek: number;
  previousStage: number;
  bestWeek: number | null;
  /** True when there is no prior week: the reading says so. */
  firstReading: boolean;
  numbers: string;
};

/**
 * Exactly one gate: the one furthest below its own best previous week. A tie goes
 * to the earlier gate in the funnel. With no prior week, the earliest gate whose
 * rate is below one is named, and the line says it is the first reading.
 */
export function weakestGateOf(
  counts: WeekCounts,
  previous: readonly { weakestGate: FunnelGate; reach: number; engagement: number; clicks: number; visits: number; salesCount: number }[],
): WeakestGate {
  const current = gateValues(counts);

  if (previous.length === 0) {
    const gate = FUNNEL.find((candidate) => current[candidate] < 1) ?? 'impressions';
    const value = current[gate];
    return {
      gate,
      thisWeek: value,
      previousStage: stageBefore(gate, counts),
      bestWeek: null,
      firstReading: true,
      numbers: `${GATE_LABEL[gate]}: ${formatRate(value)} this week, and this is the first reading`,
    };
  }

  let best: { gate: FunnelGate; deficit: number; value: number; bestValue: number } | null = null;
  for (const gate of FUNNEL) {
    const bestValue = Math.max(...previous.map((week) => gateValues(week)[gate]));
    const value = current[gate];
    const deficit = bestValue > 0 ? (bestValue - value) / bestValue : value > 0 ? 0 : 1;
    if (best === null || deficit > best.deficit) {
      best = { gate, deficit, value, bestValue };
    }
  }

  const chosen = best ?? { gate: 'impressions' as FunnelGate, value: current.impressions, bestValue: current.impressions };
  const previousStageValue = stageBefore(chosen.gate, counts);
  const numbers =
    chosen.gate === 'impressions'
      ? `${GATE_LABEL.impressions}: ${Math.round(chosen.value)} this week, best week ${Math.round(chosen.bestValue)}`
      : `${GATE_LABEL[chosen.gate]}: ${formatRate(chosen.value)} this week, from ${Math.round(previousStageValue)} the stage before, best week ${formatRate(chosen.bestValue)}`;

  return {
    gate: chosen.gate,
    thisWeek: chosen.value,
    previousStage: previousStageValue,
    bestWeek: chosen.bestValue,
    firstReading: false,
    numbers,
  };
}

/** The plain sentence: the model's if it gave one, assembled from numbers if not. */
export function assembleSentence(weakest: WeakestGate): string {
  if (weakest.firstReading) {
    return `${WEEKLY_SENTENCES.firstReading} ${WEEKLY_SENTENCES.firstReadingGate} ${GATE_LABEL[weakest.gate]}: ${formatRate(weakest.thisWeek)}.`;
  }
  switch (weakest.gate) {
    case 'impressions':
      return `Fewer people saw your posts this week than in your best week: ${Math.round(weakest.thisWeek)} views against ${Math.round(weakest.bestWeek ?? 0)}.`;
    case 'engagement':
      return `People saw the posts but did less with them: ${formatRate(weakest.thisWeek)} likes, comments or saves per view, against ${formatRate(weakest.bestWeek ?? 0)} in your best week.`;
    case 'clicks':
      return `More people saw the post than clicked through: ${formatRate(weakest.thisWeek)} clicks per like, comment or save, against ${formatRate(weakest.bestWeek ?? 0)} in your best week.`;
    case 'visits':
      return `People clicked but did not visit: ${formatRate(weakest.thisWeek)} visits per click, against ${formatRate(weakest.bestWeek ?? 0)} in your best week.`;
    case 'sales':
      return `People visited but did not buy: ${formatRate(weakest.thisWeek)} sales per visit, against ${formatRate(weakest.bestWeek ?? 0)} in your best week.`;
  }
}

export type Proposal = {
  weakestGate: FunnelGate;
  options: { option: string; why: string }[];
  chosen: string;
  expectedEffect: string;
  /** The four lines C4's `planChange` carries. */
  planChange: { moreOf: string; stopDoing: string; tryInstead: string; evidence: string };
  /** A revert is the one proposal a losing change produces (BR4.3). */
  revertOf: PlanChangeRow | null;
};

const OPTIONS: Record<FunnelGate, { option: string; why: string }[]> = {
  impressions: [
    { option: 'Post at the time your followers are most awake', why: 'the week’s views are the fewest you have had' },
    { option: 'Ask one question in the first line', why: 'a question tends to hold a reader for the second line' },
    { option: 'Use a clearer cover image', why: 'the image is what a reader decides on first' },
  ],
  engagement: [
    { option: 'End each post with one question', why: 'a question is what turns a view into a reply' },
    { option: 'Reply to every comment within the hour', why: 'early replies lift the comments a post collects' },
    { option: 'Try a carousel with the steps laid out', why: 'a carousel gives a reader a reason to swipe and save' },
  ],
  clicks: [
    { option: 'Put the link’s promise in the first line', why: 'the first line is what earns the tap' },
    { option: 'Add one clear call to action', why: 'a post without an ask is read and left' },
    { option: 'Show the result before the method', why: 'a visible result is the strongest reason to click' },
  ],
  visits: [
    { option: 'Make the bio link match the post', why: 'a mismatched page is where a visit stops' },
    { option: 'Name the price earlier on the page', why: 'a hidden price is a reason to leave' },
    { option: 'Put one button above the fold', why: 'a reader should not have to hunt for the next step' },
  ],
  sales: [
    { option: 'Sell one thing, not three', why: 'a single offer is easier to say yes to' },
    { option: 'Add one testimonial beside the buy button', why: 'proof next to the price does the persuading' },
    { option: 'Put the price in the post itself', why: 'a known price removes the last hesitation' },
  ],
};

function firstLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim().split(' ').slice(0, 12).join(' ');
}

export function buildProposal(input: {
  weakest: WeakestGate;
  counts: WeekCounts;
  baselineSalesCount: number;
  baselineGateValue: number;
}): Proposal {
  const options = OPTIONS[input.weakest.gate];
  const chosen = options[0]!;
  const target = input.weakest.bestWeek === null ? 'more' : formatRate(input.weakest.bestWeek);
  const expectedEffect =
    input.weakest.gate === 'impressions'
      ? `Views above ${Math.max(Math.round(input.weakest.thisWeek * 1.2), Math.round(input.weakest.bestWeek ?? input.weakest.thisWeek * 1.2))} next week.`
      : `${GATE_LABEL[input.weakest.gate]} above ${target} next week.`;

  return {
    weakestGate: input.weakest.gate,
    options,
    chosen: chosen.option,
    expectedEffect,
    planChange: {
      moreOf: chosen.option,
      stopDoing: 'the post style that lost this week’s readers',
      tryInstead: chosen.option,
      evidence: `${input.weakest.numbers}. ${expectedEffect}`,
    },
    revertOf: null,
  };
}

export function buildRevert(change: PlanChangeRow): Proposal {
  return {
    weakestGate: change.weakestGate,
    options: [
      { option: 'Put the previous approach back', why: 'the change made sales worse than its own baseline' },
      { option: 'Keep one piece of the change and revert the rest', why: 'part of it may still be worth keeping' },
      { option: 'Leave it one more week', why: 'a single week is thin evidence, but the loss is real' },
    ],
    chosen: 'Put the previous approach back',
    expectedEffect: `Sales back at ${change.baselineSalesCount} or more over the next four weeks.`,
    planChange: {
      moreOf: 'the approach that was in place before the change',
      stopDoing: change.chosen,
      tryInstead: 'revert to the previous approach',
      evidence: `The change was measured as worse: sales fell against its baseline of ${change.baselineSalesCount}.`,
    },
    revertOf: change,
  };
}

export function measureOutcome(
  change: PlanChangeRow,
  counts: WeekCounts,
): 'improved' | 'flat' | 'worse' {
  // A week against a four-week total would mislabel almost every change, so the
  // baseline is the per-week average of those four weeks.
  const baselineWeekly = change.baselineSalesCount / 4;
  const salesWorse = counts.salesCount < baselineWeekly;
  if (salesWorse) return 'worse';

  const gate = gateValues(counts)[change.weakestGate];
  if (gate < change.baselineGateValue) return 'worse';
  if (counts.salesCount >= baselineWeekly && gate > change.baselineGateValue) return 'improved';
  return 'flat';
}

/**
 * Mark our own proposals as applied once u1 has applied their queue item (C15).
 * u1 is the only writer of a queue item's state.
 */
async function syncAppliedChanges(db: Db, since: Date, now: Date): Promise<void> {
  const approved = await approvedPlanChangesSince(db, since);
  if (!approved.ok) return;
  for (const change of approved.value.changes) {
    const forAnalysis = await planChangeForQueueItem(db, change.queueItemId);
    if (!forAnalysis) continue;
    if (forAnalysis.state === 'proposed' || forAnalysis.state === 'approved') {
      await setPlanChangeState(db, { planChangeId: forAnalysis.planChangeId, state: 'applied', appliedAt: change.approvedAt ?? now });
    }
  }
}

async function planChangeForQueueItem(db: Db, queueItemId: string): Promise<PlanChangeRow | null> {
  const [row] = await db.select().from(planChanges).where(eq(planChanges.queueItemId, queueItemId)).limit(1);
  return row ?? null;
}

export type SentenceInput = {
  salesCount: number;
  revenuePaise: number;
  weakestGate: FunnelGate;
  numbers: string;
};

export type WeeklyDeps = {
  db: Db;
  now: Date;
  /** Optional: one plain sentence. Its absence never stops the reading. */
  requestSentence?: (input: SentenceInput) => Promise<string | null>;
};

export type WeeklyResult = {
  analysis: WeeklyAnalysisRow;
  proposal: Proposal | null;
  planChangeRow: PlanChangeRow | null;
  stopLoss: { counter: number; fired: boolean };
  measured: { change: PlanChangeRow; outcome: 'improved' | 'flat' | 'worse' } | null;
};

export async function produceWeeklyAnalysis(deps: WeeklyDeps): Promise<Result<WeeklyResult>> {
  const { db, now } = deps;
  const bounds = weekBounds(now);

  const facts = await factsSince(db, new Date(bounds.weekStartInstant.getTime() - 1));
  if (!facts.ok) return facts;
  const counts = summariseFacts(facts.value, bounds);

  const previous = await analysesBefore(db, bounds.weekStart);
  if (!previous.ok) return previous;
  const previousRows = previous.value.map((row) => ({
    weakestGate: row.weakestGate,
    reach: row.reach,
    engagement: row.engagement,
    clicks: row.clicks,
    visits: row.visits,
    salesCount: row.salesCount,
  }));

  await syncAppliedChanges(db, new Date(bounds.weekStartInstant.getTime() - 30 * DAY_MS), now);

  const weakest = weakestGateOf(counts, previousRows);
  const previousRow = previous.value.length === 0 ? null : previous.value[previous.value.length - 1]!;

  // Measure the applied change first: a loss becomes this week's proposal.
  const applied = await unmeasuredAppliedChange(db);
  let measured: WeeklyResult['measured'] = null;
  let proposal: Proposal | null = null;

  if (applied.ok && applied.value !== null) {
    const outcome = measureOutcome(applied.value, counts);
    await measurePlanChange(db, { planChangeId: applied.value.planChangeId, outcome, measuredAt: now });
    measured = { change: applied.value, outcome };
    if (outcome === 'worse') proposal = buildRevert(applied.value);
  }

  if (proposal === null) {
    const fourWeekBaseline = previous.value.slice(-4).reduce((sum, row) => sum + row.salesCount, 0);
    const baselineGateValue = previousRow === null ? 0 : gateValues(previousRow)[weakest.gate];
    proposal = buildProposal({ weakest, counts, baselineSalesCount: fourWeekBaseline, baselineGateValue });
  }

  let sentence = assembleSentence(weakest);
  if (deps.requestSentence !== undefined) {
    const asked = await deps.requestSentence({
      salesCount: counts.salesCount,
      revenuePaise: counts.revenuePaise,
      weakestGate: weakest.gate,
      numbers: weakest.numbers,
    });
    if (asked !== null && asked.trim() !== '') sentence = asked.trim();
  }

  const write: AnalysisWrite = {
    weekStart: bounds.weekStart,
    weekEnd: bounds.weekEnd,
    salesCount: counts.salesCount,
    revenuePaise: counts.revenuePaise,
    clicks: counts.clicks,
    visits: counts.visits,
    reach: counts.reach,
    engagement: counts.engagement,
    weakestGate: weakest.gate,
    gateNumbers: weakest.numbers,
    perPost: counts.perPost,
    sentence,
    comparedToAnalysisId: previousRow?.analysisId ?? null,
    createdAt: now,
  };
  const analysis = await saveAnalysis(db, write);
  if (!analysis.ok) return analysis;

  // At most one proposal per analysis; a re-run updates rather than duplicates.
  let planChangeRow = await planChangeForAnalysis(db, analysis.value.analysisId);
  if (!planChangeRow.ok) return planChangeRow;
  if (planChangeRow.value === null && proposal !== null) {
    const chosen = proposal;
    const inserted = await insertPlanChange(db, {
      analysisId: analysis.value.analysisId,
      queueItemId: null,
      weakestGate: chosen.weakestGate,
      options: chosen.options,
      chosen: chosen.chosen,
      expectedEffect: chosen.expectedEffect,
      baselineSalesCount: previous.value.slice(-4).reduce((sum, row) => sum + row.salesCount, 0),
      baselineGateValue:
        chosen.revertOf !== null
          ? gateValues(counts)[chosen.weakestGate]
          : previousRow === null
            ? 0
            : gateValues(previousRow)[chosen.weakestGate],
    });
    if (!inserted.ok) return inserted;
    planChangeRow = inserted;

    const { enqueue } = await import('../queue/decide');
    const queued = await enqueue(
      db,
      {
        kind: 'plan_change',
        body: chosen.chosen,
        reason: `This week’s weakest step is ${GATE_LABEL[chosen.weakestGate]}. ${chosen.planChange.evidence}`,
        claims: [],
        planChange: chosen.planChange,
      },
      now,
    );
    if (queued.ok) {
      await attachQueueItem(db, { planChangeId: inserted.value.planChangeId, queueItemId: queued.value.queueItemId });
    }
  }

  const playbook = await advancePlaybook(db, {
    weekStart: bounds.weekStartInstant,
    weekEnd: bounds.weekEndInstant,
    now,
  });
  if (!playbook.ok) return playbook;

  const stopLoss = await countWeek(db, {
    weekStart: bounds.weekStart,
    hasDeliveredSale: counts.salesCount > 0,
    now,
  });
  if (!stopLoss.ok) return stopLoss;

  await append(db, {
    at: now,
    actor: 'ai',
    action: 'analysis_ready',
    reason: WEEKLY_SENTENCES.ready,
  });

  return ok({
    analysis: analysis.value,
    proposal,
    planChangeRow: planChangeRow.value,
    stopLoss: { counter: stopLoss.value.counter, fired: stopLoss.value.fired },
    measured,
  });
}

export type WeeklyView = {
  analysis: WeeklyAnalysisRow | null;
  change: PlanChangeRow | null;
  lastMeasured: PlanChangeRow | null;
  paused: boolean;
  pausedReason: string | null;
  stopLossCount: number;
};

/** What `/weekly` reads: the stored reading, the proposal, and how to read it. */
export async function weeklyView(
  db: Db,
  pauseReader: () => Promise<Result<{ paused: boolean; reason: string | null }>>,
): Promise<WeeklyView> {
  const [analysis, change, pauseState] = await Promise.all([latestAnalysisRow(db), openPlanChange(db), pauseReader()]);
  const analysisRow = analysis.ok ? analysis.value : null;
  const changeRow = change.ok ? change.value : null;

  // The last change that was measured is the one whose outcome the screen shows.
  const recent = await latestPlanChanges(db, 5);
  const lastMeasured =
    recent.ok ? (recent.value.find((row) => row.outcome !== null && row.outcomeMeasuredAt !== null) ?? null) : null;
  const state = await stopLossState(db, new Date());

  return {
    analysis: analysisRow,
    change: changeRow,
    lastMeasured,
    paused: pauseState.ok ? pauseState.value.paused : true,
    pausedReason: pauseState.ok ? pauseState.value.reason : null,
    stopLossCount: state.ok ? state.value.consecutiveZeroSaleWeeks : 0,
  };
}

/** C8's `latestAnalysis()`: a read, never a computation. */
export async function latestAnalysis(db: Db): Promise<Result<WeeklyAnalysisRow | null>> {
  return latestAnalysisRow(db);
}

export { firstLine };
