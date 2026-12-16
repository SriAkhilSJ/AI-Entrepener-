/** Weekly analysis: ISO week/rolling window, honest empty week, deterministic gates, pattern, proposal, modes. */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Db } from '../../src/db/client';
import { closeTestDb, openTestDb } from '../setup';
import { auditRows } from '../fixtures/u1';
import { learningMetricFacts, learningPlaybookEntries, learningPlanChanges } from '../../src/foundation/db/schema';
import {
  configureLearningRuntime,
  resetLearningRuntime,
} from '../../src/foundation/learning/runtime';
import { runWeeklyAnalysis } from '../../src/foundation/learning/weeklyAnalysis';
import {
  gateNumbersFromFacts,
  weekKeyFor,
  rollingWindow,
  weakestGate,
  nextPivotScope,
  targetValue,
  consecutiveFailedStreak,
} from '../../src/foundation/learning/domain';
import { listPlanChangeHistory, getWeeklyAnalysisByWeek } from '../../src/foundation/learning/repo';
import { listPlaybookEntries } from '../../src/foundation/learning/playbook';
import {
  NOW,
  OWNER_ID,
  PROJECT_A,
  PROJECT_B,
  captureLogger,
  createDecisionRecord,
  makeProposedChange,
  seedLearning,
  setProjectAutonomy,
  setProjectLifecycle,
  stubNoFetch,
  type LearningFixture,
} from './helpers';

let db: Db;
let fx: LearningFixture;
let logs: ReturnType<typeof captureLogger>;

const FIXED = new Date('2026-12-10T03:30:00.000Z'); // 2026-12-10 09:00 IST, ISO 2026-W50

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  fx = await seedLearning(db);
  logs = captureLogger(() => FIXED);
  configureLearningRuntime({ now: () => FIXED, logger: logs.logger, ownerIdForProject: async (projectId) => (projectId === PROJECT_B ? OWNER_ID : OWNER_ID) });
});
afterEach(() => {
  resetLearningRuntime();
});

async function insertFact(input: {
  projectId?: string;
  factId: string;
  kind: 'impression' | 'reach' | 'click' | 'sale' | 'spend' | 'comment' | 'dm';
  occurredAt: Date;
  payload: Record<string, unknown>;
}) {
  await db.insert(learningMetricFacts).values({
    projectId: input.projectId ?? PROJECT_A,
    factId: input.factId,
    kind: input.kind,
    occurredAt: input.occurredAt,
    payload: input.payload,
    recordedAt: input.occurredAt,
  });
}

async function insertDecision(projectId = PROJECT_A, strategyId = fx.strategyA) {
  const decisionId = randomUUID();
  return createDecisionRecord(db, projectId, {
    strategyId,
    decisionId,
    proposedChange: makeProposedChange({
      decisionId,
      scope: 'offer',
      current: 'Current offer',
      proposed: 'New offer',
      evidence: { decisionId, observed: 'Observed', expected: 'Expected' },
    }),
  });
}

describe('deterministic domain helpers', () => {
  it('computes the ISO week in IST and the rolling 7-day window', () => {
    expect(weekKeyFor(FIXED)).toBe('2026-W50');
    // 2026-12-13T20:00Z is Monday 2026-12-14 01:30 IST -> ISO week 51.
    expect(weekKeyFor(new Date('2026-12-13T20:00:00.000Z'))).toBe('2026-W51');
    const window = rollingWindow(FIXED);
    expect(window.windowEnd.toISOString()).toBe(FIXED.toISOString());
    expect(window.windowStart.toISOString()).toBe(
      new Date(FIXED.getTime() - 7 * 86400000).toISOString(),
    );
  });

  it('computes gate numbers, rates, weakest-gate tie order and reach fallback', () => {
    const numbers = gateNumbersFromFacts([
      { kind: 'reach', payload: { value: 100 } },
      { kind: 'comment', payload: { value: 10 } },
      { kind: 'dm', payload: { value: 10 } },
      { kind: 'click', payload: { value: 5 } },
      { kind: 'sale', payload: {} },
      { kind: 'impression', payload: { value: 50 } },
    ]);
    expect(numbers).toEqual({
      reach: 100,
      engagement: 20,
      clicks: 5,
      sales: 1,
      rates: { engagement: 0.2, clicks: 0.25, sales: 0.2 },
      factsUsed: 6,
    });
    // engagement and sales tie at 0.2; tie order engagement -> clicks -> sales.
    expect(weakestGate(numbers)).toBe('engagement');
    // facts without payload.value count as 1.
    const counted = gateNumbersFromFacts([
      { kind: 'reach', payload: {} },
      { kind: 'comment', payload: {} },
      { kind: 'dm', payload: {} },
      { kind: 'click', payload: {} },
      { kind: 'sale', payload: {} },
    ]);
    expect(counted).toMatchObject({ reach: 1, engagement: 2, clicks: 1, sales: 1, factsUsed: 5 });
    // no reach fact: engagement has denominator 0, clicks has denominator engagement=1 -> clicks.
    expect(weakestGate(gateNumbersFromFacts([{ kind: 'comment', payload: {} }]))).toBe('clicks');
    // no conversion denominator > 0 -> reach.
    expect(weakestGate(gateNumbersFromFacts([{ kind: 'impression', payload: {} }]))).toBe('reach');
    expect(weakestGate(gateNumbersFromFacts([]))).toBe('reach');
    expect(nextPivotScope('offer')).toBe('format');
    expect(nextPivotScope('format')).toBe('angle');
    expect(nextPivotScope('angle')).toBe('offer');
    expect(nextPivotScope('niche')).toBe('offer');
    expect(targetValue('reach', 0)).toBe(1);
    expect(targetValue('clicks', 0)).toBe(0.01);
    expect(targetValue('sales', 0.5)).toBeCloseTo(0.6);
    expect(
      consecutiveFailedStreak(
        [
          { state: 'Failed', createdAt: '2026-12-01T00:00:00.000Z' },
          { state: 'Failed', createdAt: '2026-12-02T00:00:00.000Z' },
          { state: 'Succeeded', createdAt: '2026-12-03T00:00:00.000Z' },
          { state: 'Failed', createdAt: '2026-12-04T00:00:00.000Z' },
        ],
        null,
      ),
    ).toBe(1);
  });
});

describe('runWeeklyAnalysis', () => {
  it('records NotEnoughData with no plan/experiment/playbook mutation and returns the same week unchanged', async () => {
    await insertDecision();
    const spy = stubNoFetch();
    try {
      const analysis = await runWeeklyAnalysis(db, PROJECT_A, {
        now: FIXED,
        trigger: 'owner',
        ownerId: OWNER_ID,
      });
      expect(analysis).not.toBeNull();
      expect(analysis?.state).toBe('NotEnoughData');
      expect(analysis?.weakestGate).toBeNull();
      expect(analysis?.gateNumbers).toEqual({});
      expect(analysis?.patternSummary).toBe('not enough data');
      expect(analysis?.proposedPlanChangeId).toBeNull();
      expect(analysis?.experimentId).toBeNull();
      expect(analysis?.ownerInputRequired).toBe(false);
      expect(analysis?.weekKey).toBe('2026-W50');
      expect(analysis?.windowEnd).toBe(FIXED.toISOString());
      expect(analysis?.windowStart).toBe(new Date(FIXED.getTime() - 7 * 86400000).toISOString());

      expect(await db.select().from(learningPlaybookEntries)).toHaveLength(0);
      expect(await db.select().from(learningPlanChanges)).toHaveLength(0);

      const weeklyLog = logs.lines.find((line) => line.event === 'learning.weekly_analysis');
      expect(weeklyLog?.fields).toEqual({
        projectId: PROJECT_A,
        analysisId: analysis!.analysisId,
        weekKey: '2026-W50',
        state: 'NotEnoughData',
        weakestGate: null,
        factsUsed: 0,
        proposed: false,
      });
      const audits = (await auditRows(db, PROJECT_A)).filter(
        (row) => row.action === 'learning.weekly_analysis',
      );
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        subjectKind: 'learning_analysis',
        subjectId: analysis!.analysisId,
        details: {
          weekKey: '2026-W50',
          state: 'NotEnoughData',
          weakestGate: null,
          factsUsed: 0,
          proposed: false,
        },
      });

      // Re-running the same weekKey days later returns the stored analysis unchanged.
      const rerun = await runWeeklyAnalysis(db, PROJECT_A, {
        now: new Date(FIXED.getTime() + 2 * 86400000),
        trigger: 'owner',
        ownerId: OWNER_ID,
      });
      expect(rerun?.analysisId).toBe(analysis?.analysisId);
      expect(rerun?.windowEnd).toBe(analysis?.windowEnd);
      expect(rerun?.state).toBe('NotEnoughData');
      expect((await auditRows(db, PROJECT_A)).filter((row) => row.action === 'learning.weekly_analysis')).toHaveLength(1);
      expect(await db.select().from(learningMetricFacts)).toHaveLength(0);
    } finally {
      spy.restore();
    }
    expect(spy.calls).toHaveLength(0);
  });

  it('computes Ready gate numbers, deterministic pattern summary, playbook evidence and proposes an unused DecisionRecord', async () => {
    const decision = await insertDecision();
    await insertFact({ factId: 'w-reach', kind: 'reach', occurredAt: new Date('2026-12-08T10:00:00.000Z'), payload: { value: 100 } });
    await insertFact({ factId: 'w-comment', kind: 'comment', occurredAt: new Date('2026-12-08T11:00:00.000Z'), payload: { value: 10 } });
    await insertFact({ factId: 'w-click', kind: 'click', occurredAt: new Date('2026-12-09T10:00:00.000Z'), payload: { value: 2 } });
    // Outside the window (before windowStart or at/after windowEnd) is not counted.
    await insertFact({ factId: 'w-old', kind: 'sale', occurredAt: new Date(FIXED.getTime() - 7 * 86400000 - 1), payload: {} });
    await insertFact({ factId: 'w-end', kind: 'sale', occurredAt: FIXED, payload: {} });

    const analysis = await runWeeklyAnalysis(db, PROJECT_A, {
      now: FIXED,
      trigger: 'owner',
      ownerId: OWNER_ID,
    });
    expect(analysis?.state).toBe('Ready');
    expect(analysis?.weakestGate).toBe('sales');
    expect(analysis?.gateNumbers).toEqual({
      reach: 100,
      engagement: 10,
      clicks: 2,
      sales: 0,
      rates: { engagement: 0.1, clicks: 0.2, sales: 0 },
      factsUsed: 3,
    });
    expect(analysis?.patternSummary).toContain('sales');
    expect(analysis?.patternSummary).toContain('weak-gate:sales');
    expect(analysis?.proposedPlanChangeId).not.toBeNull();

    const playbook = await listPlaybookEntries(db, PROJECT_A);
    expect(playbook.items).toHaveLength(1);
    expect(playbook.items[0]).toMatchObject({
      patternKey: 'weak-gate:sales',
      kind: 'weak_gate',
      gate: 'sales',
      state: 'Active',
      confidence: 'low',
    });
    expect(playbook.items[0]?.evidence).toHaveLength(1);
    expect(playbook.items[0]?.evidence[0]?.analysisId).toBe(analysis?.analysisId);

    const history = await listPlanChangeHistory(db, PROJECT_A);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      scope: 'offer',
      attempt: 1,
      state: 'Proposed',
      decisionId: decision.decisionId,
    });
    expect(history[0]?.reviewItemId).toBeTruthy();
    const weeklyLog = logs.lines.find((line) => line.event === 'learning.weekly_analysis');
    expect(weeklyLog?.fields).toMatchObject({
      projectId: PROJECT_A,
      weekKey: '2026-W50',
      state: 'Ready',
      weakestGate: 'sales',
      factsUsed: 3,
      proposed: true,
    });
  });

  it('proposes no change when there is no unused candidate DecisionRecord', async () => {
    await insertFact({
      projectId: PROJECT_B,
      factId: 'r1',
      kind: 'reach',
      occurredAt: new Date('2026-12-08T10:00:00.000Z'),
      payload: { value: 10 },
    });
    const analysis = await runWeeklyAnalysis(db, PROJECT_B, {
      now: FIXED,
      trigger: 'owner',
      ownerId: OWNER_ID,
    });
    expect(analysis?.state).toBe('Ready');
    expect(analysis?.proposedPlanChangeId).toBeNull();
    expect(await listPlanChangeHistory(db, PROJECT_B)).toHaveLength(0);
  });

  it('leaves a due Running experiment untouched in a NotEnoughData week and handles a Ready week', async () => {
    const decision = await insertDecision();
    await insertFact({ factId: 'f1', kind: 'reach', occurredAt: new Date('2026-12-08T10:00:00.000Z'), payload: { value: 10 } });
    const first = await runWeeklyAnalysis(db, PROJECT_A, {
      now: FIXED,
      trigger: 'owner',
      ownerId: OWNER_ID,
    });
    const planId = first!.proposedPlanChangeId!;
    // Approve through real U4, then sync -> Applied + Experiment Running.
    const { approveItem, submitReviewItem: _s } = await import('../../src/foundation/content/reviewDesk');
    void _s;
    const { getReviewItem } = await import('../../src/foundation/content/reviewDesk');
    const plan = (await listPlanChangeHistory(db, PROJECT_A)).find((p) => p.planChangeId === planId)!;
    const item = await getReviewItem(db, PROJECT_A, plan.reviewItemId);
    await approveItem(db, OWNER_ID, PROJECT_A, item!.itemId, item!.version, item!.contentHash, null, {
      actor: 'owner',
      now: () => FIXED,
    });
    const { syncPlanChangeApproval } = await import('../../src/foundation/learning/planChange');
    const synced = await syncPlanChangeApproval(db, OWNER_ID, PROJECT_A, planId, {
      now: () => FIXED,
    });
    expect(synced.experiment?.status).toBe('Running');
    expect(synced.planChange.decisionId).toBe(decision.decisionId);

    // Not enough data week at 7 days later (week W51): due experiment stays Running.
    const emptyWeek = await runWeeklyAnalysis(db, PROJECT_A, {
      now: new Date(FIXED.getTime() + 7 * 86400000),
      trigger: 'owner',
      ownerId: OWNER_ID,
    });
    expect(emptyWeek?.state).toBe('NotEnoughData');
    const { getExperimentByPlanChange } = await import('../../src/foundation/learning/repo');
    expect((await getExperimentByPlanChange(db, PROJECT_A, planId))?.status).toBe('Running');

    // Ready week W52 with enough facts evaluates it. Week1 weakest gate was
    // engagement (reach>0, engagement=0 -> rate 0; baseline 0, target 0.01).
    const week2 = new Date(FIXED.getTime() + 14 * 86400000);
    await insertFact({
      factId: 'f2',
      kind: 'reach',
      occurredAt: new Date(week2.getTime() - 86400000),
      payload: { value: 100 },
    });
    await insertFact({
      factId: 'f2-comment',
      kind: 'comment',
      occurredAt: new Date(week2.getTime() - 86400000),
      payload: { value: 10 },
    });
    const readyWeek = await runWeeklyAnalysis(db, PROJECT_A, {
      now: week2,
      trigger: 'owner',
      ownerId: OWNER_ID,
    });
    expect(readyWeek?.state).toBe('Ready');
    const experiment = await getExperimentByPlanChange(db, PROJECT_A, planId);
    expect(experiment?.status).toBe('Succeeded');
  });

  it('returns the same single analysis for concurrent same-week runs', async () => {
    await insertFact({ factId: 'c1', kind: 'reach', occurredAt: new Date('2026-12-08T10:00:00.000Z'), payload: { value: 10 } });
    const [a, b] = await Promise.all([
      runWeeklyAnalysis(db, PROJECT_A, { now: FIXED, trigger: 'owner', ownerId: OWNER_ID }),
      runWeeklyAnalysis(db, PROJECT_A, { now: FIXED, trigger: 'owner', ownerId: OWNER_ID }),
    ]);
    expect(a?.analysisId).toBe(b?.analysisId);
    const rows = await db.select().from(learningPlanChanges);
    expect(rows.length).toBeLessThanOrEqual(1);
    const stored = await getWeeklyAnalysisByWeek(db, PROJECT_A, '2026-W50');
    expect(stored?.analysisId).toBe(a?.analysisId);
  });

  it('respects Advisory owner-only vs tick skip and refuses a Paused project', async () => {
    await setProjectAutonomy(db, PROJECT_B, 'Advisory');
    await insertFact({
      projectId: PROJECT_B,
      factId: 'adv-1',
      kind: 'reach',
      occurredAt: new Date('2026-12-08T10:00:00.000Z'),
      payload: { value: 5 },
    });
    const tickSkipped = await runWeeklyAnalysis(db, PROJECT_B, {
      now: FIXED,
      trigger: 'tick',
      ownerId: OWNER_ID,
    });
    expect(tickSkipped).toBeNull();
    expect(await getWeeklyAnalysisByWeek(db, PROJECT_B, '2026-W50')).toBeNull();

    const ownerRun = await runWeeklyAnalysis(db, PROJECT_B, {
      now: FIXED,
      trigger: 'owner',
      ownerId: OWNER_ID,
    });
    expect(ownerRun?.state).toBe('Ready');

    await setProjectLifecycle(db, PROJECT_A, 'Paused');
    await expect(
      runWeeklyAnalysis(db, PROJECT_A, { now: FIXED, trigger: 'owner', ownerId: OWNER_ID }),
    ).rejects.toMatchObject({ code: 'PROJECT_PAUSED' });
    await expect(
      runWeeklyAnalysis(db, PROJECT_A, { now: FIXED, trigger: 'tick', ownerId: OWNER_ID }),
    ).rejects.toMatchObject({ code: 'PROJECT_PAUSED' });
  });

  it('appends analysis evidence to the existing active playbook pattern on a later Ready week', async () => {
    await insertFact({ factId: 'p1', kind: 'reach', occurredAt: new Date('2026-12-08T10:00:00.000Z'), payload: { value: 10 } });
    await runWeeklyAnalysis(db, PROJECT_A, { now: FIXED, trigger: 'owner', ownerId: OWNER_ID });
    const nextWeek = new Date(FIXED.getTime() + 7 * 86400000);
    await insertFact({ factId: 'p2', kind: 'reach', occurredAt: new Date(nextWeek.getTime() - 86400000), payload: { value: 20 } });
    await runWeeklyAnalysis(db, PROJECT_A, { now: nextWeek, trigger: 'owner', ownerId: OWNER_ID });
    const playbook = await listPlaybookEntries(db, PROJECT_A);
    expect(playbook.items).toHaveLength(1);
    expect(playbook.items[0]?.evidence.length).toBe(2);
    expect(playbook.items[0]?.confidence).toBe('low');
    void fx;
    void NOW;
  });
});
