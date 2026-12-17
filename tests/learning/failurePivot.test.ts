/** Failure pivot: one change per failure, deterministic scope/gate/why, owner question after 3, answer reset. */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Db } from '../../src/db/client';
import { closeTestDb, openTestDb } from '../setup';
import { auditRows } from '../fixtures/u1';
import { learningMetricFacts } from '../../src/foundation/db/schema';
import { approvals, reviewItems } from '../../src/foundation/db/u4-schema';
import {
  configureLearningRuntime,
  resetLearningRuntime,
} from '../../src/foundation/learning/runtime';
import { runWeeklyAnalysis } from '../../src/foundation/learning/weeklyAnalysis';
import { recordOwnerAnswer } from '../../src/foundation/learning/planChange';
import { nextPivotScope } from '../../src/foundation/learning/domain';
import * as repo from '../../src/foundation/learning/repo';
import { getReviewItem } from '../../src/foundation/content/reviewDesk';
import {
  OWNER_ID,
  OTHER_OWNER_ID,
  PROJECT_A,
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

async function insertWeekFacts(at: Date) {
  const rows = [
    { factId: `${at.getTime()}-reach`, kind: 'reach' as const, payload: { value: 100 } },
    { factId: `${at.getTime()}-comment`, kind: 'comment' as const, payload: { value: 50 } },
    { factId: `${at.getTime()}-click`, kind: 'click' as const, payload: { value: 5 } },
    { factId: `${at.getTime()}-sale`, kind: 'sale' as const, payload: {} },
  ];
  await db.insert(learningMetricFacts).values(
    rows.map((row) => ({
      projectId: PROJECT_A,
      factId: row.factId,
      kind: row.kind,
      occurredAt: at,
      payload: row.payload,
      recordedAt: at,
    })),
  );
}

async function setupCycle(input: {
  decisionId: string;
  plans: Array<{ state: 'Failed' | 'Applied'; attempt: number; scope: 'offer' | 'format' | 'angle' | 'niche'; createdAt: Date }>;
  activePlanIndex: number;
}) {
  const analysis = await repo.insertWeeklyAnalysis(db, {
    projectId: PROJECT_A,
    weekKey: '2026-W49',
    windowStart: new Date(FIXED.getTime() - 14 * DAY),
    windowEnd: new Date(FIXED.getTime() - 7 * DAY),
    state: 'Ready',
    weakestGate: 'clicks',
    gateNumbers: { reach: 100, engagement: 50, clicks: 5, sales: 1, rates: { engagement: 0.5, clicks: 0.1, sales: 0.2 }, factsUsed: 4 },
    patternSummary: 'Weakest gate is clicks.',
    now: new Date(FIXED.getTime() - 8 * DAY),
  });
  const created = [] as Array<Awaited<ReturnType<typeof repo.insertPlanChange>>>;
  for (const plan of input.plans) {
    const row = await repo.insertPlanChange(db, {
      projectId: PROJECT_A,
      scope: plan.scope,
      decisionId: input.decisionId,
      current: `Current ${plan.scope}`,
      proposed: `Proposed ${plan.scope}`,
      evidence: { decisionId: input.decisionId, observed: 'obs', expected: 'exp' },
      attempt: plan.attempt,
      state: plan.state,
      reviewItemId: randomUUID(),
      contentHash: `hash-${plan.attempt}`,
      version: 1,
      now: plan.createdAt,
    });
    created.push(row);
  }
  const active = created[input.activePlanIndex]!;
  await repo.insertExperiment(db, {
    projectId: PROJECT_A,
    planChangeId: active.planChangeId,
    analysisId: analysis.analysisId,
    hypothesis: 'Hypothesis',
    gate: 'clicks',
    baselineValue: 0.5,
    targetValue: 0.6,
    status: 'Running',
    startedAt: new Date(FIXED.getTime() - 8 * DAY),
    now: new Date(FIXED.getTime() - 8 * DAY),
  });
  return { analysis, plans: created, active };
}

async function insertWeeklyFactsFor(now: Date) {
  await insertWeekFacts(new Date(now.getTime() - 2 * DAY));
}

describe('failure pivot and owner question', () => {
  it('creates exactly one next PlanChange after a failure with next scope, reason and reused DecisionRecord', async () => {
    const decisionId = randomUUID();
    await createDecisionRecord(db, PROJECT_A, {
      strategyId: fx.strategyA,
      decisionId,
      proposedChange: makeProposedChange({
        decisionId,
        scope: 'offer',
        current: 'Current offer',
        proposed: 'Proposed offer',
        evidence: { decisionId, observed: 'obs', expected: 'exp' },
      }),
    });
    const setup = await setupCycle({
      decisionId,
      plans: [{ state: 'Applied', attempt: 1, scope: 'offer', createdAt: new Date(FIXED.getTime() - 8 * DAY) }],
      activePlanIndex: 0,
    });
    await insertWeeklyFactsFor(FIXED);

    const analysis = await runWeeklyAnalysis(db, PROJECT_A, {
      now: FIXED,
      trigger: 'owner',
      ownerId: OWNER_ID,
    });
    expect(analysis?.weakestGate).toBe('clicks');
    const history = await repo.listPlanChangeHistory(db, PROJECT_A);
    expect(history).toHaveLength(2);
    const failed = history.find((row) => row.planChangeId === setup.active.planChangeId)!;
    expect(failed.state).toBe('Failed');
    const pivot = history.find((row) => row.planChangeId !== setup.active.planChangeId)!;
    expect(pivot.state).toBe('Proposed');
    expect(pivot.attempt).toBe(2);
    expect(pivot.scope).toBe('format');
    expect(pivot.current).toBe(failed.proposed);
    expect(pivot.proposed).toContain('format');
    expect(pivot.proposed).toContain('offer');
    expect(pivot.proposed).toContain('clicks');
    expect(pivot.proposed.toLowerCase()).toContain('missed');
    expect(pivot.evidence.decisionId).toBe(decisionId);
    expect(pivot.decisionId).toBe(decisionId);
    expect(analysis?.proposedPlanChangeId).toBe(pivot.planChangeId);

    const review = await getReviewItem(db, PROJECT_A, pivot.reviewItemId);
    expect(review?.kind).toBe('plan_change');
    expect(review?.state).toBe('Waiting');
    expect(await db.select().from(approvals)).toHaveLength(0);
    expect(await db.select().from(reviewItems)).toHaveLength(1);

    const pivotAudit = (await auditRows(db, PROJECT_A)).find(
      (row) =>
        row.action === 'learning.plan_change' &&
        row.subjectId === pivot.planChangeId &&
        (row.details as Record<string, unknown>)['reason'] === 'pivot_after_failure',
    );
    expect(pivotAudit).toBeTruthy();
    expect(nextPivotScope('angle')).toBe('offer');
  });

  it('stops after three failed changes: sets ownerInputRequired + question and creates no fourth plan or experiment', async () => {
    const decisionId = randomUUID();
    await createDecisionRecord(db, PROJECT_A, {
      strategyId: fx.strategyA,
      decisionId,
      proposedChange: null,
    });
    await setupCycle({
      decisionId,
      plans: [
        { state: 'Failed', attempt: 1, scope: 'offer', createdAt: new Date(FIXED.getTime() - 30 * DAY) },
        { state: 'Failed', attempt: 2, scope: 'format', createdAt: new Date(FIXED.getTime() - 20 * DAY) },
        { state: 'Applied', attempt: 3, scope: 'angle', createdAt: new Date(FIXED.getTime() - 8 * DAY) },
      ],
      activePlanIndex: 2,
    });
    await insertWeeklyFactsFor(FIXED);
    const analysis = await runWeeklyAnalysis(db, PROJECT_A, {
      now: FIXED,
      trigger: 'owner',
      ownerId: OWNER_ID,
    });
    expect(analysis?.ownerInputRequired).toBe(true);
    expect(analysis?.ownerQuestion).toContain('clicks');
    expect(analysis?.ownerQuestion?.toLowerCase()).toContain('three');
    expect(analysis?.proposedPlanChangeId).toBeNull();
    const history = await repo.listPlanChangeHistory(db, PROJECT_A);
    expect(history).toHaveLength(3); // no fourth PlanChange
    expect(history.every((row) => row.state === 'Failed')).toBe(true);
    expect((await repo.listExperiments(db, PROJECT_A)).items).toHaveLength(1); // no new experiment
    const questionAudit = (await auditRows(db, PROJECT_A)).find(
      (row) => row.action === 'learning.owner_question',
    );
    expect(questionAudit).toMatchObject({
      subjectKind: 'learning_analysis',
      subjectId: analysis!.analysisId,
      details: { weakestGate: 'clicks' },
    });
    const questionLog = logs.lines.find((line) => line.event === 'learning.owner_question');
    expect(questionLog?.fields).toEqual({
      projectId: PROJECT_A,
      analysisId: analysis!.analysisId,
      weakestGate: 'clicks',
    });

    // Owner answer clears the flag, audits/logs without answer text and resets the streak.
    const planted = 'Please try a clearer offer for first-time buyers (private@example.com)';
    const answered = await recordOwnerAnswer(
      db,
      OWNER_ID,
      PROJECT_A,
      analysis!.analysisId,
      planted,
      { now: () => FIXED },
    );
    expect(answered.ownerAnswer).toBe(planted);
    expect(answered.ownerInputRequired).toBe(false);
    expect(answered.answeredAt).toBe(FIXED.toISOString());
    const answerAudit = (await auditRows(db, PROJECT_A)).find(
      (row) => row.action === 'learning.owner_answered',
    );
    expect(answerAudit?.details).toEqual({});
    expect(JSON.stringify(answerAudit)).not.toContain(planted);
    const answerLog = logs.lines.find((line) => line.event === 'learning.owner_answered');
    expect(answerLog?.fields).toEqual({ projectId: PROJECT_A, analysisId: analysis!.analysisId });
    expect(JSON.stringify(answerLog)).not.toContain(planted);

    // Next week: a fresh unused DecisionRecord can propose attempt 1 again.
    const nextDecisionId = randomUUID();
    await createDecisionRecord(db, PROJECT_A, {
      strategyId: fx.strategyA,
      decisionId: nextDecisionId,
      proposedChange: makeProposedChange({
        decisionId: nextDecisionId,
        scope: 'offer',
        current: 'Current offer',
        proposed: 'New offer',
        evidence: { decisionId: nextDecisionId, observed: 'Observed', expected: 'Expected' },
      }),
    });
    const nextWeek = new Date(FIXED.getTime() + 7 * DAY);
    await insertWeeklyFactsFor(nextWeek);
    const nextAnalysis = await runWeeklyAnalysis(db, PROJECT_A, {
      now: nextWeek,
      trigger: 'owner',
      ownerId: OWNER_ID,
    });
    expect(nextAnalysis?.state).toBe('Ready');
    expect(nextAnalysis?.ownerInputRequired).toBe(false);
    const nextHistory = await repo.listPlanChangeHistory(db, PROJECT_A);
    expect(nextHistory).toHaveLength(4);
    const attemptOne = nextHistory.filter((row) => row.attempt === 1);
    expect(attemptOne).toHaveLength(2); // original + post-answer new decision
    const newest = nextHistory[nextHistory.length - 1]!;
    expect(newest.attempt).toBe(1);
    expect(newest.decisionId).toBe(nextDecisionId);
  });

  it('carries an unanswered owner question into a later Ready week without creating a fourth plan', async () => {
    const decisionId = randomUUID();
    await createDecisionRecord(db, PROJECT_A, {
      strategyId: fx.strategyA,
      decisionId,
      proposedChange: null,
    });
    await setupCycle({
      decisionId,
      plans: [
        { state: 'Failed', attempt: 1, scope: 'offer', createdAt: new Date(FIXED.getTime() - 30 * DAY) },
        { state: 'Failed', attempt: 2, scope: 'format', createdAt: new Date(FIXED.getTime() - 20 * DAY) },
        { state: 'Applied', attempt: 3, scope: 'angle', createdAt: new Date(FIXED.getTime() - 8 * DAY) },
      ],
      activePlanIndex: 2,
    });
    await insertWeeklyFactsFor(FIXED);
    const first = await runWeeklyAnalysis(db, PROJECT_A, {
      now: FIXED,
      trigger: 'owner',
      ownerId: OWNER_ID,
    });
    expect(first?.ownerInputRequired).toBe(true);
    expect(first?.ownerQuestion).toBeTruthy();
    expect(await repo.listPlanChangeHistory(db, PROJECT_A)).toHaveLength(3);

    const nextWeek = new Date(FIXED.getTime() + 7 * DAY);
    await insertWeeklyFactsFor(nextWeek);
    const next = await runWeeklyAnalysis(db, PROJECT_A, {
      now: nextWeek,
      trigger: 'owner',
      ownerId: OWNER_ID,
    });
    expect(next?.state).toBe('Ready');
    expect(next?.ownerInputRequired).toBe(true);
    expect(next?.ownerQuestion).toBe(first?.ownerQuestion);
    expect(next?.proposedPlanChangeId).toBeNull();
    expect(await repo.listPlanChangeHistory(db, PROJECT_A)).toHaveLength(3);
    expect((await repo.listExperiments(db, PROJECT_A)).items).toHaveLength(1);

    // Answering the carried-forward row clears earlier carried rows too, so a
    // later Ready week can propose attempt 1 again instead of reviving the question.
    await recordOwnerAnswer(db, OWNER_ID, PROJECT_A, next!.analysisId, 'Try a clearer offer.', {
      now: () => nextWeek,
    });
    expect((await repo.getWeeklyAnalysis(db, PROJECT_A, first!.analysisId))?.ownerInputRequired).toBe(false);
    const nextDecisionId = randomUUID();
    await createDecisionRecord(db, PROJECT_A, {
      strategyId: fx.strategyA,
      decisionId: nextDecisionId,
      proposedChange: makeProposedChange({
        decisionId: nextDecisionId,
        scope: 'offer',
        current: 'Current offer',
        proposed: 'New offer',
        evidence: { decisionId: nextDecisionId, observed: 'Observed', expected: 'Expected' },
      }),
    });
    const week3 = new Date(FIXED.getTime() + 14 * DAY);
    await insertWeeklyFactsFor(week3);
    const third = await runWeeklyAnalysis(db, PROJECT_A, {
      now: week3,
      trigger: 'owner',
      ownerId: OWNER_ID,
    });
    expect(third?.ownerInputRequired).toBe(false);
    expect(third?.proposedPlanChangeId).toBeTruthy();
    const historyAfterAnswer = await repo.listPlanChangeHistory(db, PROJECT_A);
    expect(historyAfterAnswer).toHaveLength(4);
    const newest = historyAfterAnswer[historyAfterAnswer.length - 1]!;
    expect(newest.attempt).toBe(1);
    expect(newest.decisionId).toBe(nextDecisionId);
  });

  it('refuses owner answers that are blank, over 500 chars, non-applicable, missing or foreign', async () => {
    const readyWaiting = await repo.insertWeeklyAnalysis(db, {
      projectId: PROJECT_A,
      weekKey: '2026-W50',
      windowStart: new Date(FIXED.getTime() - 7 * DAY),
      windowEnd: FIXED,
      state: 'Ready',
      weakestGate: 'clicks',
      gateNumbers: { clicks: 1, factsUsed: 1 },
      patternSummary: 'Weakest gate is clicks.',
      ownerInputRequired: true,
      ownerQuestion: 'What next?',
      now: FIXED,
    });
    const notEnough = await repo.insertWeeklyAnalysis(db, {
      projectId: PROJECT_A,
      weekKey: '2026-W49',
      windowStart: new Date(FIXED.getTime() - 14 * DAY),
      windowEnd: new Date(FIXED.getTime() - 7 * DAY),
      state: 'NotEnoughData',
      patternSummary: 'not enough data',
      now: new Date(FIXED.getTime() - 8 * DAY),
    });
    const readyNoQuestion = await repo.insertWeeklyAnalysis(db, {
      projectId: PROJECT_A,
      weekKey: '2026-W48',
      windowStart: new Date(FIXED.getTime() - 21 * DAY),
      windowEnd: new Date(FIXED.getTime() - 14 * DAY),
      state: 'Ready',
      weakestGate: 'clicks',
      gateNumbers: { clicks: 1, factsUsed: 1 },
      patternSummary: 'Weakest gate is clicks.',
      ownerInputRequired: false,
      now: new Date(FIXED.getTime() - 15 * DAY),
    });

    await expect(
      recordOwnerAnswer(db, OWNER_ID, PROJECT_A, readyWaiting.analysisId, '   ', { now: () => FIXED }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      recordOwnerAnswer(db, OWNER_ID, PROJECT_A, readyWaiting.analysisId, 'x'.repeat(501), {
        now: () => FIXED,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      recordOwnerAnswer(db, OWNER_ID, PROJECT_A, notEnough.analysisId, 'answer', { now: () => FIXED }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    await expect(
      recordOwnerAnswer(db, OWNER_ID, PROJECT_A, readyNoQuestion.analysisId, 'answer', {
        now: () => FIXED,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    await expect(
      recordOwnerAnswer(db, OTHER_OWNER_ID, PROJECT_A, readyWaiting.analysisId, 'answer', {
        now: () => FIXED,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      recordOwnerAnswer(db, OWNER_ID, PROJECT_A, randomUUID(), 'answer', { now: () => FIXED }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const stored = await repo.getWeeklyAnalysis(db, PROJECT_A, readyWaiting.analysisId);
    expect(stored?.ownerAnswer).toBeNull();
    expect(stored?.ownerInputRequired).toBe(true);
  });
});
