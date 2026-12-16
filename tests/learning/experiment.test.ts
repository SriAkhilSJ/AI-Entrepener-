/** Experiment: one per plan, 7-day due, Inconclusive/Succeeded/Failed, playbook outcome, closed events. */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { closeTestDb, openTestDb } from '../setup';
import { auditRows } from '../fixtures/u1';
import {
  configureLearningRuntime,
  resetLearningRuntime,
} from '../../src/foundation/learning/runtime';
import {
  createExperimentPlanned,
  evaluateDueExperiments,
  startExperiment,
} from '../../src/foundation/learning/experiment';
import { runWeeklyAnalysis } from '../../src/foundation/learning/weeklyAnalysis';
import { appendPlaybookEvidence, listPlaybookEntries, upsertPatternEntry } from '../../src/foundation/learning/playbook';
import * as repo from '../../src/foundation/learning/repo';
import { targetValue } from '../../src/foundation/learning/domain';
import type { LearningGate, LearningGateNumbers } from '../../src/foundation/db/u7-schema';
import {
  OWNER_ID,
  PROJECT_A,
  PROJECT_B,
  captureLogger,
  createDecisionRecord,
  makeProposedChange,
  seedLearning,
  type LearningFixture,
} from './helpers';

let db: Db;
let fx: LearningFixture;
let logs: ReturnType<typeof captureLogger>;
const FIXED = new Date('2026-12-10T03:30:00.000Z');
const DAY = 86400000;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  fx = await seedLearning(db);
  logs = captureLogger(() => FIXED);
  configureLearningRuntime({
    now: () => FIXED,
    logger: logs.logger,
    ownerIdForProject: async () => OWNER_ID,
  });
});
afterEach(() => {
  resetLearningRuntime();
});

function gateNumbers(input: {
  reach?: number;
  engagement?: number;
  clicks?: number;
  sales?: number;
  rates?: { engagement?: number; clicks?: number; sales?: number };
  factsUsed?: number;
}): LearningGateNumbers {
  const reach = input.reach ?? 10;
  const engagement = input.engagement ?? 5;
  const clicks = input.clicks ?? 2;
  const sales = input.sales ?? 0;
  return {
    reach,
    engagement,
    clicks,
    sales,
    rates: {
      engagement: input.rates?.engagement ?? (reach > 0 ? engagement / reach : 0),
      clicks: input.rates?.clicks ?? (engagement > 0 ? clicks / engagement : 0),
      sales: input.rates?.sales ?? (clicks > 0 ? sales / clicks : 0),
    },
    factsUsed: input.factsUsed ?? 5,
  };
}

async function setupRunningExperiment(input: {
  projectId?: string;
  scope?: 'offer' | 'format' | 'angle' | 'niche';
  gate: LearningGate;
  baseline: number;
  startedAt?: Date;
  weakestGate?: LearningGate;
}) {
  const projectId = input.projectId ?? PROJECT_A;
  const analysis = await repo.insertWeeklyAnalysis(db, {
    projectId,
    weekKey: '2026-W49',
    windowStart: new Date(FIXED.getTime() - 14 * DAY),
    windowEnd: new Date(FIXED.getTime() - 7 * DAY),
    state: 'Ready',
    weakestGate: input.weakestGate ?? input.gate,
    gateNumbers: { reach: 10, factsUsed: 5 },
    patternSummary: `Weakest gate is ${input.weakestGate ?? input.gate}.`,
    now: new Date(FIXED.getTime() - 8 * DAY),
  });
  const decisionId = randomUUID();
  const plan = await repo.insertPlanChange(db, {
    projectId,
    scope: input.scope ?? 'offer',
    decisionId,
    current: 'Current',
    proposed: 'Proposed',
    evidence: { decisionId, observed: 'obs', expected: 'exp' },
    attempt: 1,
    state: 'Applied',
    reviewItemId: randomUUID(),
    approvalId: randomUUID(),
    contentHash: 'hash',
    version: 1,
    now: new Date(FIXED.getTime() - 8 * DAY),
  });
  await db.execute(
    sql`UPDATE learning_plan_change SET applied_at = ${new Date(FIXED.getTime() - 8 * DAY)} WHERE plan_change_id = ${plan.planChangeId}`,
  );
  const experiment = await repo.insertExperiment(db, {
    projectId,
    planChangeId: plan.planChangeId,
    analysisId: analysis.analysisId,
    hypothesis: 'Hypothesis',
    gate: input.gate,
    baselineValue: input.baseline,
    targetValue: targetValue(input.gate, input.baseline),
    status: 'Running',
    startedAt: input.startedAt ?? new Date(FIXED.getTime() - 8 * DAY),
    now: new Date(FIXED.getTime() - 8 * DAY),
  });
  return { plan, experiment, analysis };
}

describe('Experiment lifecycle', () => {
  it('creates one Experiment per PlanChange (unique) and starts it Running when the plan is Applied', async () => {
    const decisionId = randomUUID();
    await createDecisionRecord(db, PROJECT_A, {
      strategyId: fx.strategyA,
      decisionId,
      proposedChange: makeProposedChange({
        decisionId,
        scope: 'offer',
        current: 'Current offer',
        proposed: 'New offer',
        evidence: { decisionId, observed: 'Observed', expected: 'Expected' },
      }),
    });
    const proposed = await (
      await import('../../src/foundation/learning/planChange')
    ).proposePlanChangeDetailed(
      db,
      {
        projectId: PROJECT_A,
        scope: 'offer',
        current: 'Current offer',
        proposed: 'New offer',
        evidence: { decisionId, observed: 'Observed', expected: 'Expected' },
        attempt: 1,
      },
      { now: () => FIXED, ownerId: OWNER_ID },
    );
    const { approveItem, getReviewItem } = await import('../../src/foundation/content/reviewDesk');
    const item = await getReviewItem(db, PROJECT_A, proposed.reviewItemId);
    await approveItem(db, OWNER_ID, PROJECT_A, item!.itemId, item!.version, item!.contentHash, null, {
      actor: 'owner',
      now: () => FIXED,
    });
    const synced = await (
      await import('../../src/foundation/learning/planChange')
    ).syncPlanChangeApproval(db, OWNER_ID, PROJECT_A, proposed.planChangeId, {
      now: () => FIXED,
    });
    expect(synced.experiment?.status).toBe('Running');
    expect(synced.experiment?.startedAt).toBe(FIXED.toISOString());
    const plannedAgain = await createExperimentPlanned(db, {
      projectId: PROJECT_A,
      planChangeId: proposed.planChangeId,
      analysisId: synced.experiment!.analysisId,
      hypothesis: 'other',
      gate: 'reach',
      baselineValue: 0,
      now: FIXED,
    });
    expect(plannedAgain.created).toBe(false);
    expect(plannedAgain.experiment.experimentId).toBe(synced.experiment?.experimentId);
    const startedAgain = await startExperiment(db, PROJECT_A, synced.experiment!.experimentId, FIXED);
    expect(startedAgain.status).toBe('Running');
    expect((await repo.listExperiments(db, PROJECT_A)).items).toHaveLength(1);
  });

  it('evaluates only when now >= startedAt + 7 days and never re-evaluates terminal states', async () => {
    const { plan, experiment, analysis } = await setupRunningExperiment({
      gate: 'reach',
      baseline: 10,
      startedAt: FIXED,
    });
    const numbers = gateNumbers({ reach: 15, rates: { engagement: 0.9, clicks: 0.9, sales: 0.9 } });
    const tooEarly = await evaluateDueExperiments(
      db,
      PROJECT_A,
      numbers,
      'reach',
      analysis.analysisId,
      new Date(FIXED.getTime() + 7 * DAY - 1),
    );
    expect(tooEarly).toHaveLength(0);
    expect((await repo.getExperiment(db, PROJECT_A, experiment.experimentId))?.status).toBe('Running');

    const due = await evaluateDueExperiments(
      db,
      PROJECT_A,
      numbers,
      'reach',
      analysis.analysisId,
      new Date(FIXED.getTime() + 7 * DAY),
    );
    expect(due).toHaveLength(1);
    expect(due[0]?.outcome).toBe('Succeeded');
    expect(due[0]?.resultValue).toBe(15);
    expect((await repo.getExperiment(db, PROJECT_A, experiment.experimentId))?.status).toBe('Succeeded');

    const again = await evaluateDueExperiments(
      db,
      PROJECT_A,
      numbers,
      'reach',
      analysis.analysisId,
      new Date(FIXED.getTime() + 8 * DAY),
    );
    expect(again).toHaveLength(0);
    await expect(
      repo.updateExperiment(db, PROJECT_A, experiment.experimentId, { status: 'Failed' }, FIXED),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    await expect(
      repo.updatePlanChange(db, PROJECT_A, plan.planChangeId, { state: 'Applied' }, FIXED),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });

  it('leaves a due Running experiment unchanged in a NotEnoughData weekly analysis', async () => {
    const { plan, experiment } = await setupRunningExperiment({ gate: 'reach', baseline: 10 });
    const analysis = await runWeeklyAnalysis(db, PROJECT_A, {
      now: FIXED,
      trigger: 'owner',
      ownerId: OWNER_ID,
    });
    expect(analysis?.state).toBe('NotEnoughData');
    expect((await repo.getExperiment(db, PROJECT_A, experiment.experimentId))?.status).toBe('Running');
    expect((await repo.getPlanChange(db, PROJECT_A, plan.planChangeId))?.state).toBe('Applied');
  });

  it('marks Experiment and PlanChange Inconclusive on no usable gate data, freeing the active guard with no streak/evidence/pivot', async () => {
    const { plan, experiment, analysis } = await setupRunningExperiment({
      gate: 'clicks',
      baseline: 0.2,
      weakestGate: 'clicks',
    });
    const numbers = gateNumbers({ reach: 10, engagement: 0, clicks: 0, rates: { clicks: 0 }, factsUsed: 1 });
    const results = await evaluateDueExperiments(
      db,
      PROJECT_A,
      numbers,
      'clicks',
      analysis.analysisId,
      FIXED,
    );
    expect(results[0]?.outcome).toBe('Inconclusive');
    expect(results[0]?.resultValue).toBeNull();
    const storedExp = await repo.getExperiment(db, PROJECT_A, experiment.experimentId);
    expect(storedExp?.status).toBe('Inconclusive');
    expect(storedExp?.failureReason).toBe('no usable gate data');
    expect(storedExp?.resultValue).toBeNull();
    const storedPlan = await repo.getPlanChange(db, PROJECT_A, plan.planChangeId);
    expect(storedPlan?.state).toBe('Inconclusive');
    expect(await repo.getActivePlanChange(db, PROJECT_A)).toBeNull();
    expect((await listPlaybookEntries(db, PROJECT_A)).items).toHaveLength(0);
    expect(await repo.listPlanChangeHistory(db, PROJECT_A)).toHaveLength(1);
    expect(
      (await auditRows(db, PROJECT_A)).filter((row) => row.action === 'learning.owner_question'),
    ).toHaveLength(0);
  });

  it('records Succeeded on both, appends improved evidence, recomputes confidence and resets the streak', async () => {
    // Prior failed plan (terminal) to show streak reset.
    const priorDecision = randomUUID();
    await repo.insertPlanChange(db, {
      projectId: PROJECT_A,
      scope: 'offer',
      decisionId: priorDecision,
      current: 'Old',
      proposed: 'Older',
      evidence: { decisionId: priorDecision, observed: 'o', expected: 'e' },
      attempt: 1,
      state: 'Failed',
      reviewItemId: randomUUID(),
      contentHash: 'old',
      version: 1,
      now: new Date(FIXED.getTime() - 20 * DAY),
    });
    const { plan, experiment, analysis } = await setupRunningExperiment({
      gate: 'clicks',
      baseline: 0.5,
      weakestGate: 'clicks',
    });
    const pattern = await upsertPatternEntry(db, {
      projectId: PROJECT_A,
      patternKey: 'weak-gate:clicks',
      kind: 'weak_gate',
      gate: 'clicks',
      pattern: 'Weakest gate is clicks; focus one change on improving it.',
      now: new Date(FIXED.getTime() - 9 * DAY),
    });
    expect(pattern.confidence).toBe('low');
    const numbers = gateNumbers({
      reach: 100,
      engagement: 50,
      clicks: 20,
      rates: { engagement: 0.5, clicks: 0.75, sales: 0 },
      factsUsed: 50,
    });
    const results = await evaluateDueExperiments(db, PROJECT_A, numbers, 'clicks', analysis.analysisId, FIXED);
    expect(results[0]).toMatchObject({ outcome: 'Succeeded', resultValue: 0.75 });
    expect((await repo.getExperiment(db, PROJECT_A, experiment.experimentId))?.status).toBe('Succeeded');
    expect((await repo.getPlanChange(db, PROJECT_A, plan.planChangeId))?.state).toBe('Succeeded');
    const entry = (await listPlaybookEntries(db, PROJECT_A)).items.find(
      (item) => item.patternKey === 'weak-gate:clicks',
    );
    expect(entry?.evidence).toHaveLength(1);
    expect(entry?.evidence[0]?.outcome).toBe('improved');
    expect(entry?.confidence).toBe('medium');
    const history = await repo.listPlanChangeHistory(db, PROJECT_A);
    expect(history.filter((row) => row.state === 'Failed')).toHaveLength(1);
    expect(history[history.length - 1]?.state).toBe('Succeeded');

    const expLogs = logs.lines.filter((line) => line.event === 'learning.experiment');
    const finalLog = expLogs[expLogs.length - 1];
    expect(finalLog?.fields).toMatchObject({
      projectId: PROJECT_A,
      experimentId: experiment.experimentId,
      planChangeId: plan.planChangeId,
      gate: 'clicks',
      status: 'Succeeded',
      resultValue: 0.75,
      targetValue: 0.6,
    });
    expect(Object.keys(finalLog!.fields).sort()).toEqual([
      'experimentId',
      'gate',
      'planChangeId',
      'projectId',
      'resultValue',
      'status',
      'targetValue',
    ]);
    const expAudit = (await auditRows(db, PROJECT_A))
      .filter(
        (row) => row.action === 'learning.experiment' && row.subjectId === experiment.experimentId,
      )
      .pop();
    expect(expAudit).toMatchObject({
      subjectKind: 'learning_experiment',
      details: {
        experimentId: experiment.experimentId,
        planChangeId: plan.planChangeId,
        gate: 'clicks',
        status: 'Succeeded',
        resultValue: 0.75,
        targetValue: 0.6,
      },
    });
  });

  it('records Failed with observed-vs-target reason, worse evidence, lowered confidence and streak +1', async () => {
    const { plan, experiment, analysis } = await setupRunningExperiment({
      gate: 'clicks',
      baseline: 0.5,
      weakestGate: 'clicks',
    });
    const pattern = await upsertPatternEntry(db, {
      projectId: PROJECT_A,
      patternKey: 'weak-gate:clicks',
      kind: 'weak_gate',
      gate: 'clicks',
      pattern: 'Weakest gate is clicks; focus one change on improving it.',
      now: new Date(FIXED.getTime() - 9 * DAY),
    });
    await appendPlaybookEvidence(db, {
      projectId: PROJECT_A,
      entryId: pattern.entryId,
      evidence: { observed: 'prior', expected: 'target', outcome: 'improved' },
      now: new Date(FIXED.getTime() - 8 * DAY),
    });
    const numbers = gateNumbers({
      reach: 100,
      engagement: 50,
      clicks: 5,
      rates: { engagement: 0.5, clicks: 0.25, sales: 0 },
      factsUsed: 50,
    });
    const results = await evaluateDueExperiments(db, PROJECT_A, numbers, 'clicks', analysis.analysisId, FIXED);
    expect(results[0]).toMatchObject({ outcome: 'Failed', resultValue: 0.25 });
    const storedExp = await repo.getExperiment(db, PROJECT_A, experiment.experimentId);
    expect(storedExp?.status).toBe('Failed');
    expect(storedExp?.failureReason).toBe('result 0.25 vs target 0.6');
    expect(storedExp?.resultValue).toBe(0.25);
    expect((await repo.getPlanChange(db, PROJECT_A, plan.planChangeId))?.state).toBe('Failed');
    const entry = (await listPlaybookEntries(db, PROJECT_A)).items[0];
    expect(entry?.evidence).toHaveLength(2);
    expect(entry?.evidence[1]?.outcome).toBe('worse');
    expect(entry?.confidence).toBe('low'); // S=1 N=1 net=0
    const streak = (await repo.listPlanChangeHistory(db, PROJECT_A)).filter(
      (row) => row.state === 'Failed',
    ).length;
    expect(streak).toBe(1);
  });

  it('never mixes reach count and conversion rate between baseline and result', async () => {
    const reachSetup = await setupRunningExperiment({
      projectId: PROJECT_A,
      gate: 'reach',
      baseline: 10,
      weakestGate: 'reach',
    });
    await upsertPatternEntry(db, {
      projectId: PROJECT_A,
      patternKey: 'weak-gate:reach',
      kind: 'weak_gate',
      gate: 'reach',
      pattern: 'Reach pattern',
      now: FIXED,
    });
    // Rates are huge but reach count is 11 < target 12 -> Failed, resultValue is count 11.
    const reachResults = await evaluateDueExperiments(
      db,
      PROJECT_A,
      gateNumbers({ reach: 11, rates: { engagement: 0.99, clicks: 0.99, sales: 0.99 }, factsUsed: 5 }),
      'reach',
      reachSetup.analysis.analysisId,
      FIXED,
    );
    expect(reachResults[0]).toMatchObject({ outcome: 'Failed', resultValue: 11 });

    const clickSetup = await setupRunningExperiment({
      projectId: PROJECT_B,
      gate: 'clicks',
      baseline: 0.2,
      weakestGate: 'clicks',
    });
    await upsertPatternEntry(db, {
      projectId: PROJECT_B,
      patternKey: 'weak-gate:clicks',
      kind: 'weak_gate',
      gate: 'clicks',
      pattern: 'Click pattern',
      now: FIXED,
    });
    // Reach is huge (counts type) but the gate is clicks, so resultValue is the rate 0.3.
    const clickResults = await evaluateDueExperiments(
      db,
      PROJECT_B,
      gateNumbers({ reach: 100000, engagement: 1000, clicks: 300, rates: { clicks: 0.3 }, factsUsed: 50 }),
      'clicks',
      clickSetup.analysis.analysisId,
      FIXED,
    );
    expect(clickResults[0]).toMatchObject({ outcome: 'Succeeded', resultValue: 0.3 });
  });
});
