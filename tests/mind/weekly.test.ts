/**
 * The weekly read (u3-mind, plan Step 8; BR4.1–BR4.3, functional-spec §3).
 *
 * Sales first. One gate named, with three numbers beside it, chosen
 * deterministically when two gates are equally weak. A model sentence is a
 * nicety: the numbers and the reading never depend on it. A change measured as
 * worse is a loss, and a loss proposes a revert — never an applied one.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { clearFacts, clearQueue, closeTestDb, HOUR, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import {
  activityEntries,
  planChanges,
  queueItems,
  weeklyAnalyses,
  type FunnelGate,
  type PlanChangeRow,
} from '../../src/db/schema';
import {
  FUNNEL,
  assembleSentence,
  gateValues,
  measureOutcome,
  produceWeeklyAnalysis,
  summariseFacts,
  weekBounds,
  weeklyView,
  weakestGateOf,
  type WeekCounts,
} from '../../src/foundation/mind/weekly';
import { analysesBefore, insertPlanChange, saveAnalysis, setPlanChangeState } from '../../src/foundation/mind/store';
import { factsSince } from '../../src/foundation/facts/read';
import { NOW, addClickOut, addReach, addSale, addVisit, analysisWrite, clearMind } from './helpers';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearFacts(db);
  await clearQueue(db);
  await clearMind(db);
});

/** A moment inside the last completed week (2026-11-30 .. 2026-12-06). */
function inWeek(day: number, hour = 10): Date {
  return new Date(`2026-12-0${day}T${String(hour).padStart(2, '0')}:00:00.000+05:30`);
}

async function weekCounts(): Promise<WeekCounts> {
  const bounds = weekBounds(NOW);
  const facts = await factsSince(db, new Date(bounds.weekStartInstant.getTime() - 1));
  if (!facts.ok) throw new Error('the facts could not be read');
  return summariseFacts(facts.value, bounds);
}

function counts(overrides: Partial<WeekCounts> = {}): WeekCounts {
  return {
    reach: 100,
    engagement: 10,
    clicks: 1,
    visits: 10,
    salesCount: 1,
    revenuePaise: 9_900,
    perPost: [],
    ...overrides,
  };
}

function previousRow(values: { reach: number; engagement: number; clicks: number; visits: number; salesCount: number }, gate: FunnelGate = 'clicks') {
  return [{ weakestGate: gate, ...values }];
}

describe('the week’s bounds', () => {
  it('reads the last completed Monday to Sunday, whatever day it runs on', () => {
    const bounds = weekBounds(NOW);
    expect(bounds.weekStart).toBe('2026-11-30');
    expect(bounds.weekEnd).toBe('2026-12-06');
    expect(bounds.weekStartInstant.toISOString()).toBe('2026-11-29T18:30:00.000Z');
  });

  it('gives the same window on the Monday it runs', () => {
    const monday = new Date('2026-12-07T04:00:00.000+05:30');
    expect(weekBounds(monday).weekStart).toBe('2026-11-30');
  });
});

describe('the week’s five numbers', () => {
  it('folds reach, engagement, clicks, visits and sales from the facts in the window', async () => {
    await addReach(db, { postRef: 'post-a', views: 1_000, likes: 50, comments: 5, saves: 10, follows: 5, at: inWeek(2) });
    await addClickOut(db, { postRef: 'post-a', at: inWeek(2) });
    await addClickOut(db, { postRef: 'post-a', at: inWeek(3) });
    await addVisit(db, { postRef: 'post-a', visits: 30, at: inWeek(2) });
    await addSale(db, { saleId: 'sale-1', amount: 9_900, at: inWeek(2), postRef: 'post-a', delivered: true });

    const week = await weekCounts();
    expect(week.reach).toBe(1_000);
    expect(week.engagement).toBe(70);
    expect(week.clicks).toBe(2);
    expect(week.visits).toBe(30);
    expect(week.salesCount).toBe(1);
    expect(week.revenuePaise).toBe(9_900);
    expect(week.perPost).toEqual([{ postRef: 'post-a', views: 1_000, clicks: 2 }]);
  });

  it('keeps the latest reading for a post, not the sum of its snapshots', async () => {
    await addReach(db, { postRef: 'post-a', views: 400, at: inWeek(1) });
    await addReach(db, { postRef: 'post-a', views: 1_200, at: inWeek(3) });

    expect((await weekCounts()).reach).toBe(1_200);
  });

  it('does not count a refunded sale, an undelivered one, or anything outside the week', async () => {
    await addSale(db, { saleId: 'sale-refunded', amount: 9_900, at: inWeek(2), delivered: true, refunded: true });
    await addSale(db, { saleId: 'sale-pending', amount: 9_900, at: inWeek(2), delivered: false });
    await addSale(db, { saleId: 'sale-last-week', amount: 9_900, at: inWeek(8), delivered: true });
    await addReach(db, { postRef: 'post-a', views: 500, at: inWeek(8) });

    const week = await weekCounts();
    expect(week.salesCount).toBe(0);
    expect(week.revenuePaise).toBe(0);
    expect(week.reach).toBe(0);
  });

  it('turns the numbers into rates against the stage before', () => {
    const rates = gateValues({ reach: 1_000, engagement: 50, clicks: 5, visits: 5, salesCount: 1 });
    expect(rates.impressions).toBe(1_000);
    expect(rates.engagement).toBeCloseTo(0.05);
    expect(rates.clicks).toBeCloseTo(0.1);
    expect(rates.visits).toBeCloseTo(1);
    expect(rates.sales).toBeCloseTo(0.2);
  });
});

describe('one gate, named', () => {
  it('names the gate furthest below its own best previous week, with three numbers', () => {
    const weakest = weakestGateOf(
      counts({ reach: 1_000, engagement: 50, clicks: 5, visits: 5, salesCount: 1 }),
      previousRow({ reach: 1_000, engagement: 60, clicks: 20, visits: 10, salesCount: 1 }),
    );

    expect(weakest.gate).toBe('clicks');
    expect(weakest.firstReading).toBe(false);
    expect(weakest.previousStage).toBe(50);
    expect(weakest.numbers).toContain('clicks out');
    expect(weakest.numbers).toContain('this week');
    expect(weakest.numbers).toContain('best week');
  });

  it('names exactly one gate when two are equally weak — the earlier in the funnel', () => {
    const weakest = weakestGateOf(
      counts({ reach: 100, engagement: 10, clicks: 1, visits: 10, salesCount: 1 }),
      previousRow({ reach: 100, engagement: 20, clicks: 4, visits: 10, salesCount: 1 }),
    );

    expect(weakest.gate).toBe('engagement');
    expect(FUNNEL.indexOf('engagement')).toBeLessThan(FUNNEL.indexOf('clicks'));
  });

  it('names the earliest gate when every gate is equally untouched by a prior week', () => {
    const same = counts();
    const weakest = weakestGateOf(same, previousRow({ reach: 100, engagement: 10, clicks: 1, visits: 10, salesCount: 1 }));
    expect(weakest.gate).toBe('impressions');
  });

  it('says it is the first reading when there is no earlier week', () => {
    const weakest = weakestGateOf(counts(), []);
    expect(weakest.firstReading).toBe(true);
    expect(weakest.bestWeek).toBeNull();
    expect(weakest.numbers).toContain('first reading');
    expect(assembleSentence(weakest)).toContain('This is the first reading');
  });

  it('assembles a plain sentence for every gate, with no model involved', () => {
    for (const gate of FUNNEL) {
      const weakest = weakestGateOf(counts({ reach: 100, engagement: 10, clicks: 1, visits: 5, salesCount: 0 }), previousRow(
        { reach: 200, engagement: 40, clicks: 8, visits: 40, salesCount: 4 },
        gate,
      ));
      const sentence = assembleSentence(weakest);
      expect(sentence.length).toBeGreaterThan(20);
      expect(sentence).not.toContain('undefined');
    }
  });
});

describe('measuring a change, sales first', () => {
  function change(overrides: Partial<PlanChangeRow> = {}): PlanChangeRow {
    return {
      planChangeId: '00000000-0000-4000-8000-000000000001',
      analysisId: '00000000-0000-4000-8000-000000000002',
      queueItemId: null,
      weakestGate: 'clicks',
      options: [],
      chosen: 'Put the link’s promise in the first line',
      expectedEffect: 'clicks above 20 in 100',
      baselineSalesCount: 4,
      baselineGateValue: 0.2,
      state: 'applied',
      appliedAt: NOW,
      outcomeMeasuredAt: null,
      outcome: null,
      ...overrides,
    } as PlanChangeRow;
  }

  it('calls sales falling against the baseline worse, even when the gate improved', () => {
    const outcome = measureOutcome(change(), counts({ salesCount: 0, reach: 1_000, engagement: 100, clicks: 40, visits: 20 }));
    expect(outcome).toBe('worse');
  });

  it('calls a gate below its baseline worse when sales merely held', () => {
    const outcome = measureOutcome(change({ baselineSalesCount: 0 }), counts({ salesCount: 0, engagement: 100, clicks: 1 }));
    expect(outcome).toBe('worse');
  });

  it('calls a change that lifted both improved, and one that lifted neither flat', () => {
    expect(measureOutcome(change(), counts({ salesCount: 2, engagement: 10, clicks: 5 }))).toBe('improved');
    expect(measureOutcome(change({ baselineSalesCount: 0 }), counts({ salesCount: 0, engagement: 10, clicks: 2 }))).toBe('flat');
  });
});

describe('producing the reading', () => {
  it('writes the reading with an assembled sentence when the model gives none', async () => {
    // An earlier week, so this is a comparison rather than a first reading.
    await saveAnalysis(db, analysisWrite({ weekStart: '2026-11-23', weekEnd: '2026-11-29', salesCount: 3, reach: 900, engagement: 90, clicks: 9, visits: 30 }));
    await addReach(db, { postRef: 'post-a', views: 1_000, likes: 50, at: inWeek(2) });

    const result = await produceWeeklyAnalysis({ db, now: NOW, requestSentence: async () => null });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.analysis.weekStart).toBe('2026-11-30');
    expect(result.value.analysis.sentence.length).toBeGreaterThan(20);
    expect(result.value.analysis.sentence).not.toContain('This is the first reading');
    expect(await db.select().from(weeklyAnalyses)).toHaveLength(2);
    expect(await db.select().from(activityEntries).where(eq(activityEntries.action, 'analysis_ready'))).toHaveLength(1);
  });

  it('uses the model’s sentence when it has one, and never for the numbers', async () => {
    await addReach(db, { postRef: 'post-a', views: 900, at: inWeek(2) });

    const result = await produceWeeklyAnalysis({
      db,
      now: NOW,
      requestSentence: async () => 'Fewer people saw the posts than last week.',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.analysis.sentence).toBe('Fewer people saw the posts than last week.');
    expect(result.value.analysis.reach).toBe(900);
  });

  it('counts the week in the stop-loss exactly once, however often it is read', async () => {
    await produceWeeklyAnalysis({ db, now: NOW });
    const first = await produceWeeklyAnalysis({ db, now: NOW });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    // No sale in the week, so the counter is at one — and stays at one.
    expect(first.value.stopLoss.counter).toBe(1);
    expect(await db.select().from(weeklyAnalyses)).toHaveLength(1);
  });

  it('updates the week rather than duplicating it, and proposes at most one change', async () => {
    await addReach(db, { postRef: 'post-a', views: 1_000, likes: 50, at: inWeek(2) });

    await produceWeeklyAnalysis({ db, now: NOW });
    await produceWeeklyAnalysis({ db, now: NOW });

    expect(await db.select().from(weeklyAnalyses)).toHaveLength(1);
    expect(await db.select().from(planChanges)).toHaveLength(1);
    expect(await db.select().from(queueItems).where(eq(queueItems.kind, 'plan_change'))).toHaveLength(1);
  });

  it('measures an applied change against its baseline and proposes a revert when sales fell', async () => {
    // The four weeks before the change averaged one sale a week.
    await saveAnalysis(db, analysisWrite({ weekStart: '2026-11-23', weekEnd: '2026-11-29', salesCount: 4 }));
    const previous = await analysesBefore(db, '2026-12-07');
    if (!previous.ok || previous.value.length === 0) throw new Error('the earlier week is missing');

    const change = await insertPlanChange(db, {
      analysisId: previous.value[0]!.analysisId,
      queueItemId: null,
      weakestGate: 'clicks',
      options: [{ option: 'Put the link’s promise in the first line', why: 'the first line earns the tap' }],
      chosen: 'Put the link’s promise in the first line',
      expectedEffect: 'clicks above 20 in 100',
      baselineSalesCount: 4,
      baselineGateValue: 0.2,
    });
    if (!change.ok) throw new Error('the change could not be inserted');
    await setPlanChangeState(db, { planChangeId: change.value.planChangeId, state: 'applied', appliedAt: inWeek(1) });

    // Clicks rose; sales did not happen at all.
    await addReach(db, { postRef: 'post-a', views: 2_000, likes: 400, at: inWeek(2) });
    for (let index = 0; index < 30; index += 1) {
      await addClickOut(db, { postRef: 'post-a', at: inWeek(2) });
    }

    const result = await produceWeeklyAnalysis({ db, now: NOW });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.measured?.outcome).toBe('worse');
    expect(result.value.proposal?.revertOf?.planChangeId).toBe(change.value.planChangeId);
    expect(result.value.planChangeRow?.chosen).toBe('Put the previous approach back');

    const queue = await db.select().from(queueItems).where(eq(queueItems.kind, 'plan_change'));
    expect(queue).toHaveLength(1);
    expect(queue[0]?.state).toBe('waiting');
  });

  it('measures a change once, so the next reading does not measure it again', async () => {
    const analysis = await saveAnalysis(db, analysisWrite());
    if (!analysis.ok) throw new Error('the reading could not be saved');
    const change = await insertPlanChange(db, {
      analysisId: analysis.value.analysisId,
      queueItemId: null,
      weakestGate: 'clicks',
      options: [],
      chosen: 'Add one clear call to action',
      expectedEffect: 'clicks above 20 in 100',
      baselineSalesCount: 0,
      baselineGateValue: 0.1,
    });
    if (!change.ok) throw new Error('the change could not be inserted');
    await setPlanChangeState(db, { planChangeId: change.value.planChangeId, state: 'applied', appliedAt: inWeek(1) });

    const first = await produceWeeklyAnalysis({ db, now: NOW });
    expect(first.ok).toBe(true);

    const [row] = await db.select().from(planChanges).where(eq(planChanges.planChangeId, change.value.planChangeId));
    expect(row?.outcome).not.toBeNull();
    expect(row?.outcomeMeasuredAt).not.toBeNull();

    // A second read of the same week leaves the measurement alone.
    const measuredAt = row?.outcomeMeasuredAt?.toISOString();
    await produceWeeklyAnalysis({ db, now: new Date(NOW.getTime() + HOUR) });
    const [again] = await db.select().from(planChanges).where(eq(planChanges.planChangeId, change.value.planChangeId));
    expect(again?.outcomeMeasuredAt?.toISOString()).toBe(measuredAt);
  });
});

describe('the screen’s view', () => {
  it('reads the stored reading, never a computation', async () => {
    const saved = await saveAnalysis(db, analysisWrite());
    expect(saved.ok).toBe(true);

    const view = await weeklyView(db, async () => ({ ok: true, value: { paused: false, reason: null } }));

    expect(view.analysis?.weekStart).toBe('2026-11-30');
    expect(view.paused).toBe(false);
    expect(view.change).toBeNull();
    expect(view.lastMeasured).toBeNull();
  });

  it('reports the pause and the count the screen reads while paused', async () => {
    await saveAnalysis(db, analysisWrite());
    const view = await weeklyView(db, async () => ({ ok: true, value: { paused: true, reason: 'Four weeks with no sale.' } }));

    expect(view.paused).toBe(true);
    expect(view.pausedReason).toBe('Four weeks with no sale.');
    expect(view.stopLossCount).toBe(0);
  });
});
