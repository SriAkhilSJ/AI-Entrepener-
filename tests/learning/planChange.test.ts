/** PlanChange: evidence validation, atomic U4 submission, approval binding, niche U1 port. */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from '../../src/db/client';
import { closeTestDb, openTestDb } from '../setup';
import { auditRows } from '../fixtures/u1';
import { approvals, reviewItems } from '../../src/foundation/db/u4-schema';
import { learningPlanChanges, projects } from '../../src/foundation/db/schema';
import {
  approveItem,
  getReviewItem,
  rejectItem,
} from '../../src/foundation/content/reviewDesk';
import { reviewContentHash } from '../../src/shared/contracts/v1';
import {
  configureLearningRuntime,
  resetLearningRuntime,
} from '../../src/foundation/learning/runtime';
import {
  createPivotPlanChange,
  proposePlanChange,
  proposePlanChangeDetailed,
  recordOwnerAnswer,
  syncPlanChangeApproval,
} from '../../src/foundation/learning/planChange';
import * as repo from '../../src/foundation/learning/repo';
import { getExperimentByPlanChange } from '../../src/foundation/learning/repo';
import { runWeeklyAnalysis } from '../../src/foundation/learning/weeklyAnalysis';
import { LearningError } from '../../src/foundation/learning/errors';
import {
  createDecisionRecord,
  makeProposedChange,
  NICHE,
  OWNER_ID,
  OWNER_ID as OWNER,
  OTHER_OWNER_ID,
  PROJECT_A,
  PROJECT_B,
  PROJECT_OTHER,
  captureLogger,
  seedLearning,
  setProjectLifecycle,
  type LearningFixture,
} from './helpers';

let db: Db;
let fx: LearningFixture;
let logs: ReturnType<typeof captureLogger>;
const FIXED = new Date('2026-12-10T03:30:00.000Z');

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
  vi.restoreAllMocks();
  resetLearningRuntime();
});

function offerChange(decisionId: string, overrides: Record<string, unknown> = {}) {
  const proposedChange = makeProposedChange({
    decisionId,
    scope: 'offer',
    current: 'Current offer',
    proposed: 'New offer',
    evidence: { decisionId, observed: 'Observed', expected: 'Expected' },
  });
  return {
    proposedChange,
    change: {
      projectId: PROJECT_A,
      scope: 'offer' as const,
      current: 'Current offer',
      proposed: 'New offer',
      evidence: { decisionId, observed: 'Observed', expected: 'Expected' },
      attempt: 1,
      ...overrides,
    },
  };
}

async function setupDecisionAndChange(
  projectId = PROJECT_A,
  strategyId = fx.strategyA,
  overrides: Record<string, unknown> = {},
) {
  const decisionId = randomUUID();
  const { proposedChange, change } = offerChange(decisionId, overrides);
  const decision = await createDecisionRecord(db, projectId, {
    strategyId,
    decisionId,
    proposedChange,
  });
  return { decision, change: { ...change, projectId } };
}

async function setupNicheDecision(projectId = PROJECT_A, strategyId = fx.strategyA) {
  const decisionId = randomUUID();
  const proposedChange = makeProposedChange({
    decisionId,
    scope: 'niche',
    isNicheChange: true,
    current: NICHE,
    proposed: 'Budgeting for new parents',
    evidence: { decisionId, observed: 'Observed', expected: 'Expected' },
  });
  const decision = await createDecisionRecord(db, projectId, {
    strategyId,
    decisionId,
    proposedChange,
  });
  return {
    decision,
    change: {
      projectId,
      scope: 'niche' as const,
      current: NICHE,
      proposed: 'Budgeting for new parents',
      evidence: { decisionId, observed: 'Observed', expected: 'Expected' },
      attempt: 1,
    },
  };
}

describe('proposePlanChange C13 submission', () => {
  it('validates path (a) DecisionRecord match and returns exactly { reviewItemId } from the C13 wrapper', async () => {
    const missing = await proposePlanChange(
      db,
      {
        projectId: PROJECT_A,
        scope: 'offer',
        current: 'Current offer',
        proposed: 'New offer',
        evidence: { decisionId: randomUUID(), observed: 'Observed', expected: 'Expected' },
        attempt: 1,
      },
      { now: () => FIXED, ownerId: OWNER_ID },
    ).catch((error) => error);
    expect(missing).toBeInstanceOf(LearningError);
    expect((missing as LearningError).code).toBe('NOT_FOUND');

    // Foreign project's DecisionRecord is not found in this project.
    const foreignDecisionId = randomUUID();
    await createDecisionRecord(db, PROJECT_OTHER, {
      strategyId: fx.strategyOther,
      decisionId: foreignDecisionId,
      proposedChange: makeProposedChange({ decisionId: foreignDecisionId }),
    });
    await expect(
      proposePlanChange(
        db,
        {
          projectId: PROJECT_A,
          scope: 'offer',
          current: 'Current offer',
          proposed: 'New offer',
          evidence: { decisionId: foreignDecisionId, observed: 'Observed', expected: 'Expected' },
          attempt: 1,
        },
        { now: () => FIXED, ownerId: OWNER_ID },
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const { decision, change } = await setupDecisionAndChange();
    for (const bad of [
      { current: 'Other current' },
      { proposed: 'Other proposed' },
      { scope: 'format' as const },
      { evidence: { decisionId: decision.decisionId, observed: 'Other', expected: 'Expected' } },
    ]) {
      await expect(
        proposePlanChange(db, { ...change, ...bad }, { now: () => FIXED, ownerId: OWNER_ID }),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    }
    // DecisionRecord without proposedChange fails path (a).
    const noChangeDecision = await createDecisionRecord(db, PROJECT_A, {
      strategyId: fx.strategyA,
      proposedChange: null,
    });
    await expect(
      proposePlanChange(
        db,
        { ...change, evidence: { ...change.evidence, decisionId: noChangeDecision.decisionId } },
        { now: () => FIXED, ownerId: OWNER_ID },
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });

    const result = await proposePlanChange(db, change, { now: () => FIXED, ownerId: OWNER_ID });
    expect(Object.keys(result)).toEqual(['reviewItemId']);
    const plans = await repo.listPlanChangeHistory(db, PROJECT_A);
    expect(plans).toHaveLength(1);
    expect(plans[0]?.state).toBe('Proposed');
    expect(plans[0]?.reviewItemId).toBe(result.reviewItemId);

    const item = await getReviewItem(db, PROJECT_A, result.reviewItemId);
    expect(item?.kind).toBe('plan_change');
    expect(item?.state).toBe('Waiting');
    const preview = {
      proposed: change.proposed,
      current: change.current,
      scope: change.scope,
      evidence: change.evidence,
    };
    expect(item?.preview).toEqual(preview);
    expect(item?.contentHash).toBe(reviewContentHash('plan_change', preview));
    expect(plans[0]?.contentHash).toBe(reviewContentHash('plan_change', preview));
    expect(item?.subjectId).toBe(plans[0]?.planChangeId);

    // U7 never approves or mints an Authorization.
    expect(await db.select().from(approvals)).toHaveLength(0);
    const auditActions = (await auditRows(db, PROJECT_A)).map((row) => row.action);
    expect(auditActions).toContain('learning.plan_change');
    const planAudit = (await auditRows(db, PROJECT_A)).find(
      (row) => row.action === 'learning.plan_change',
    );
    expect(planAudit).toMatchObject({
      subjectKind: 'learning_plan_change',
      subjectId: plans[0]?.planChangeId,
      details: { planChangeId: plans[0]?.planChangeId, scope: 'offer', attempt: 1, state: 'Proposed' },
    });
    const planLog = logs.lines.find((line) => line.event === 'learning.plan_change');
    expect(planLog?.fields).toEqual({
      projectId: PROJECT_A,
      planChangeId: plans[0]?.planChangeId,
      scope: 'offer',
      state: 'Proposed',
      attempt: 1,
      reasonCode: null,
    });
  });

  it('refuses duplicate attempt-1 DecisionRecord, active plan, wrong attempt, owner question and paused project', async () => {
    const { decision, change } = await setupDecisionAndChange();
    const first = await proposePlanChangeDetailed(db, change, { now: () => FIXED, ownerId: OWNER_ID });
    // Active plan guard.
    const secondId = randomUUID();
    const second = await createDecisionRecord(db, PROJECT_A, {
      strategyId: fx.strategyA,
      decisionId: secondId,
      proposedChange: makeProposedChange({
        decisionId: secondId,
        scope: 'offer',
        current: 'Current offer',
        proposed: 'New offer',
        evidence: { decisionId: secondId, observed: 'Observed', expected: 'Expected' },
      }),
    });
    await expect(
      proposePlanChange(
        db,
        { ...change, evidence: { ...change.evidence, decisionId: second.decisionId } },
        { now: () => FIXED, ownerId: OWNER_ID },
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    // Mark the first plan Rejected terminal, then reuse its DecisionRecord -> duplicate initial CONFLICT.
    await repo.updatePlanChange(db, PROJECT_A, first.planChangeId, { state: 'Rejected' }, FIXED, {
      allowedFrom: ['Proposed'],
    });
    await expect(
      proposePlanChange(db, change, { now: () => FIXED, ownerId: OWNER_ID }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    // Wrong attempt (streak 0 expects attempt 1).
    await expect(
      proposePlanChange(db, { ...change, attempt: 2 }, { now: () => FIXED, ownerId: OWNER_ID }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      proposePlanChange(db, { ...change, attempt: 4 }, { now: () => FIXED, ownerId: OWNER_ID }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });

    // Owner input required blocks proposal.
    await repo.insertWeeklyAnalysis(db, {
      projectId: PROJECT_A,
      weekKey: '2026-W50',
      windowStart: new Date(FIXED.getTime() - 7 * 86400000),
      windowEnd: FIXED,
      state: 'Ready',
      weakestGate: 'reach',
      gateNumbers: { reach: 1, factsUsed: 1 },
      patternSummary: 'Weakest gate is reach.',
      ownerInputRequired: true,
      ownerQuestion: 'What next?',
      now: FIXED,
    });
    const freshId = randomUUID();
    const freshDecision = await createDecisionRecord(db, PROJECT_A, {
      strategyId: fx.strategyA,
      decisionId: freshId,
      proposedChange: makeProposedChange({
        decisionId: freshId,
        scope: 'offer',
        current: 'Current offer',
        proposed: 'New offer',
        evidence: { decisionId: freshId, observed: 'Observed', expected: 'Expected' },
      }),
    });
    await expect(
      proposePlanChange(
        db,
        { ...change, evidence: { ...change.evidence, decisionId: freshDecision.decisionId } },
        { now: () => FIXED, ownerId: OWNER_ID },
      ),
    ).rejects.toMatchObject({ code: 'OWNER_INPUT_REQUIRED' });

    await setProjectLifecycle(db, PROJECT_A, 'Paused');
    await expect(
      proposePlanChange(db, change, { now: () => FIXED, ownerId: OWNER_ID }),
    ).rejects.toMatchObject({ code: 'PROJECT_PAUSED' });
    void decision;
  });

  it('rolls back ReviewItem, PlanChange and audit atomically when a later write fails', async () => {
    const { change } = await setupDecisionAndChange();
    const spy = vi
      .spyOn(repo, 'insertPlanChange')
      .mockRejectedValueOnce(new Error('forced failure after U4 submit'));
    await expect(
      proposePlanChangeDetailed(db, change, { now: () => FIXED, ownerId: OWNER_ID }),
    ).rejects.toThrow('forced failure after U4 submit');
    spy.mockRestore();
    expect(await db.select().from(learningPlanChanges)).toHaveLength(0);
    expect(await db.select().from(reviewItems)).toHaveLength(0);
    const audits = await auditRows(db);
    expect(audits.some((row) => row.action === 'review.item_submitted')).toBe(false);
    expect(audits.some((row) => row.action === 'learning.plan_change')).toBe(false);
  });

  it('supports path (b) failure pivot reuse of the failed DecisionRecord (attempts 2..3, no proposedChange match)', async () => {
    const decisionId = randomUUID();
    // DecisionRecord exists with no proposedChange at all: path (b) only requires existence.
    await createDecisionRecord(db, PROJECT_A, {
      strategyId: fx.strategyA,
      decisionId,
      proposedChange: null,
    });
    const failedPlan = await repo.insertPlanChange(db, {
      projectId: PROJECT_A,
      scope: 'offer',
      decisionId,
      current: 'Current offer',
      proposed: 'New offer',
      evidence: { decisionId, observed: 'old observed', expected: 'old expected' },
      attempt: 1,
      state: 'Failed',
      reviewItemId: randomUUID(),
      contentHash: 'old-hash',
      version: 1,
      now: new Date(FIXED.getTime() - 86400000),
    });
    const analysis = await repo.insertWeeklyAnalysis(db, {
      projectId: PROJECT_A,
      weekKey: '2026-W50',
      windowStart: new Date(FIXED.getTime() - 7 * 86400000),
      windowEnd: FIXED,
      state: 'Ready',
      weakestGate: 'clicks',
      gateNumbers: { reach: 10, engagement: 5, clicks: 1, sales: 0, rates: { engagement: 0.5, clicks: 0.2, sales: 0 }, factsUsed: 16 },
      patternSummary: 'Weakest gate is clicks.',
      now: FIXED,
    });
    const gateNumbers = {
      reach: 10,
      engagement: 5,
      clicks: 1,
      sales: 0,
      rates: { engagement: 0.5, clicks: 0.2, sales: 0 },
      factsUsed: 16,
    };
    const pivot = await createPivotPlanChange(
      db,
      PROJECT_A,
      failedPlan,
      analysis,
      gateNumbers,
      { now: () => FIXED, ownerId: OWNER_ID, actor: 'system' },
    );
    expect(pivot.planChange.scope).toBe('format');
    expect(pivot.planChange.attempt).toBe(2);
    expect(pivot.planChange.current).toBe('New offer');
    expect(pivot.planChange.proposed).toContain('format');
    expect(pivot.planChange.proposed).toContain('offer');
    expect(pivot.planChange.proposed).toContain('clicks');
    expect(pivot.planChange.decisionId).toBe(decisionId);
    expect(pivot.planChange.evidence.decisionId).toBe(decisionId);
    const review = await getReviewItem(db, PROJECT_A, pivot.reviewItemId);
    expect(review?.kind).toBe('plan_change');
    const audit = (await auditRows(db, PROJECT_A)).find(
      (row) =>
        row.action === 'learning.plan_change' &&
        (row.details as Record<string, unknown>)['state'] === 'Proposed',
    );
    expect((audit?.details as Record<string, unknown>)['reason']).toBe('pivot_after_failure');

    // Third attempt after a second Failed plan with the same decision.
    await repo.updatePlanChange(db, PROJECT_A, pivot.planChangeId, { state: 'Failed' }, FIXED, {
      allowedFrom: ['Proposed'],
    });
    const failedSecond = (await repo.getPlanChange(db, PROJECT_A, pivot.planChangeId))!;
    const third = await createPivotPlanChange(db, PROJECT_A, failedSecond, analysis, gateNumbers, {
      now: () => FIXED,
      ownerId: OWNER_ID,
      actor: 'system',
    });
    expect(third.planChange.scope).toBe('angle');
    expect(third.planChange.attempt).toBe(3);
  });

  it('never auto-proposes a niche change on pivot: niche failed -> offer, kind plan_change', async () => {
    const decisionId = randomUUID();
    await createDecisionRecord(db, PROJECT_A, {
      strategyId: fx.strategyA,
      decisionId,
      proposedChange: makeProposedChange({
        decisionId,
        scope: 'niche',
        isNicheChange: true,
        current: NICHE,
        proposed: 'New niche',
        evidence: { decisionId, observed: 'obs', expected: 'exp' },
      }),
    });
    const failedPlan = await repo.insertPlanChange(db, {
      projectId: PROJECT_A,
      scope: 'niche',
      decisionId,
      current: NICHE,
      proposed: 'New niche',
      evidence: { decisionId, observed: 'obs', expected: 'exp' },
      attempt: 1,
      state: 'Failed',
      reviewItemId: randomUUID(),
      contentHash: 'hash',
      version: 1,
      now: FIXED,
    });
    const analysis = await repo.insertWeeklyAnalysis(db, {
      projectId: PROJECT_A,
      weekKey: '2026-W50',
      windowStart: new Date(FIXED.getTime() - 7 * 86400000),
      windowEnd: FIXED,
      state: 'Ready',
      weakestGate: 'reach',
      gateNumbers: { reach: 5, factsUsed: 5 },
      patternSummary: 'Weakest gate is reach.',
      now: FIXED,
    });
    const pivot = await createPivotPlanChange(
      db,
      PROJECT_A,
      failedPlan,
      analysis,
      { reach: 5, engagement: 0, clicks: 0, sales: 0, rates: { engagement: 0, clicks: 0, sales: 0 }, factsUsed: 5 },
      { now: () => FIXED, ownerId: OWNER_ID },
    );
    expect(pivot.planChange.scope).toBe('offer');
    const item = await getReviewItem(db, PROJECT_A, pivot.reviewItemId);
    expect(item?.kind).toBe('plan_change');
  });
});

describe('syncPlanChangeApproval binding', () => {
  async function proposeAndGet(projectId = PROJECT_A, strategyId = fx.strategyA) {
    const { change } = await setupDecisionAndChange(projectId, strategyId);
    return proposePlanChangeDetailed(db, change, { now: () => FIXED, ownerId: OWNER_ID });
  }

  it('refuses sync before approval and applies a non-niche plan with exact U4 binding + one Running Experiment', async () => {
    const proposed = await proposeAndGet();
    await expect(
      syncPlanChangeApproval(db, OWNER_ID, PROJECT_A, proposed.planChangeId, { now: () => FIXED }),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_ACTIVE' });
    expect((await repo.getPlanChange(db, PROJECT_A, proposed.planChangeId))?.state).toBe('Proposed');

    const item = await getReviewItem(db, PROJECT_A, proposed.reviewItemId);
    await approveItem(db, OWNER_ID, PROJECT_A, item!.itemId, item!.version, item!.contentHash, null, {
      actor: 'owner',
      now: () => FIXED,
    });
    const result = await syncPlanChangeApproval(db, OWNER_ID, PROJECT_A, proposed.planChangeId, {
      now: () => FIXED,
    });
    expect(result.planChange.state).toBe('Applied');
    expect(result.planChange.appliedAt).toBe(FIXED.toISOString());
    expect(result.planChange.approvalId).toBeTruthy();
    expect(result.experiment?.status).toBe('Running');
    expect(result.experiment?.startedAt).toBe(FIXED.toISOString());
    expect(await getExperimentByPlanChange(db, PROJECT_A, proposed.planChangeId)).not.toBeNull();
    // Non-niche does not touch the project niche.
    const [project] = await db.select().from(projects).where(eq(projects.projectId, PROJECT_A));
    expect(project?.niche).toBe(NICHE);

    const auditsAfter = (await auditRows(db, PROJECT_A)).length;
    const logsAfter = logs.lines.filter((line) => line.event === 'learning.plan_change').length;
    const repeated = await syncPlanChangeApproval(db, OWNER_ID, PROJECT_A, proposed.planChangeId, {
      now: () => new Date(FIXED.getTime() + 60_000),
    });
    expect(repeated.planChange.state).toBe('Applied');
    expect(repeated.experiment?.experimentId).toBe(result.experiment?.experimentId);
    expect(await getExperimentByPlanChange(db, PROJECT_A, proposed.planChangeId)).not.toBeNull();
    // Experiment count still one.
    const experiments = await repo.listExperiments(db, PROJECT_A);
    expect(experiments.items).toHaveLength(1);
    expect((await auditRows(db, PROJECT_A)).length).toBeGreaterThanOrEqual(auditsAfter);
    expect(logs.lines.filter((line) => line.event === 'learning.plan_change').length).toBeGreaterThanOrEqual(
      logsAfter,
    );
  });

  it('syncs an approved plan when the latest analysis is NotEnoughData via a Ready provenance row', async () => {
    const notEnough = await runWeeklyAnalysis(db, PROJECT_A, {
      now: FIXED,
      trigger: 'owner',
      ownerId: OWNER_ID,
    });
    expect(notEnough?.state).toBe('NotEnoughData');
    const proposed = await proposeAndGet();
    const item = await getReviewItem(db, PROJECT_A, proposed.reviewItemId);
    await approveItem(db, OWNER_ID, PROJECT_A, item!.itemId, item!.version, item!.contentHash, null, {
      actor: 'owner',
      now: () => FIXED,
    });
    const result = await syncPlanChangeApproval(db, OWNER_ID, PROJECT_A, proposed.planChangeId, {
      now: () => FIXED,
    });
    expect(result.planChange.state).toBe('Applied');
    expect(result.experiment?.status).toBe('Running');
    const notEnoughAfter = await repo.getWeeklyAnalysis(db, PROJECT_A, notEnough!.analysisId);
    expect(notEnoughAfter?.state).toBe('NotEnoughData');
    expect(notEnoughAfter?.experimentId).toBeNull();
    const analyses = await repo.listWeeklyAnalyses(db, PROJECT_A, { limit: 50 });
    const provenance = analyses.items.find((row) => row.analysisId === result.experiment?.analysisId);
    expect(provenance?.state).toBe('Ready');
    expect(provenance?.experimentId).toBe(result.experiment?.experimentId);
    expect(provenance?.weekKey).not.toBe(notEnough!.weekKey);
  });

  it('keeps a provenance conflict from aborting the transaction via onConflictDoNothing', async () => {
    const existing = await repo.insertWeeklyAnalysis(db, {
      projectId: PROJECT_A,
      weekKey: '2026-W50',
      windowStart: new Date(FIXED.getTime() - 7 * 86400000),
      windowEnd: FIXED,
      state: 'NotEnoughData',
      patternSummary: 'not enough data',
      now: FIXED,
    });
    const result = await db.transaction(async (tx) => {
      const duplicate = await repo.insertWeeklyAnalysisIfAbsent(tx, {
        projectId: PROJECT_A,
        weekKey: '2026-W50',
        windowStart: new Date(FIXED.getTime() - 7 * 86400000),
        windowEnd: FIXED,
        state: 'Ready',
        weakestGate: 'reach',
        gateNumbers: { reach: 0, factsUsed: 0 },
        patternSummary: 'Weakest gate is reach.',
        now: FIXED,
      });
      const queried = await repo.getWeeklyAnalysisByWeek(tx, PROJECT_A, '2026-W50');
      return { duplicate, queried };
    });
    expect(result.duplicate).toBeNull();
    expect(result.queried?.analysisId).toBe(existing.analysisId);
    expect(result.queried?.state).toBe('NotEnoughData');
  });

  it('marks a Rejected ReviewItem as terminal Rejected without approval', async () => {
    const proposed = await proposeAndGet();
    const item = await getReviewItem(db, PROJECT_A, proposed.reviewItemId);
    await rejectItem(
      db,
      OWNER_ID,
      PROJECT_A,
      item!.itemId,
      item!.version,
      item!.contentHash,
      'No thanks',
      { actor: 'owner', now: () => FIXED },
    );
    const result = await syncPlanChangeApproval(db, OWNER_ID, PROJECT_A, proposed.planChangeId, {
      now: () => FIXED,
    });
    expect(result.planChange.state).toBe('Rejected');
    expect(result.experiment).toBeNull();
    const repeated = await syncPlanChangeApproval(db, OWNER_ID, PROJECT_A, proposed.planChangeId, {
      now: () => FIXED,
    });
    expect(repeated.planChange.state).toBe('Rejected');
    // Rejected terminal frees active guard.
    expect(await repo.getActivePlanChange(db, PROJECT_A)).toBeNull();
  });

  it('refuses stale hash/version mismatches and Invalidated approvals with no state change', async () => {
    // Hash mismatch on the plan row.
    const p1 = await proposeAndGet();
    const item1 = await getReviewItem(db, PROJECT_A, p1.reviewItemId);
    await approveItem(db, OWNER_ID, PROJECT_A, item1!.itemId, item1!.version, item1!.contentHash, null, {
      actor: 'owner',
      now: () => FIXED,
    });
    await db.execute(
      sql`UPDATE learning_plan_change SET content_hash = 'different-hash' WHERE plan_change_id = ${p1.planChangeId}`,
    );
    await expect(
      syncPlanChangeApproval(db, OWNER_ID, PROJECT_A, p1.planChangeId, { now: () => FIXED }),
    ).rejects.toMatchObject({ code: 'APPROVAL_STALE' });
    expect((await repo.getPlanChange(db, PROJECT_A, p1.planChangeId))?.state).toBe('Proposed');

    // Cleanup active plan by rejecting termporarily via repo state Rejected.
    await repo.updatePlanChange(db, PROJECT_A, p1.planChangeId, { state: 'Rejected' }, FIXED, {
      allowedFrom: ['Proposed'],
    });

    // Review item version mismatch (resubmitted version 2 while plan version 1).
    const p2 = await proposeAndGet();
    const item2 = await getReviewItem(db, PROJECT_A, p2.reviewItemId);
    const plan2 = (await repo.getPlanChange(db, PROJECT_A, p2.planChangeId))!;
    await approveItem(db, OWNER_ID, PROJECT_A, item2!.itemId, item2!.version, item2!.contentHash, null, {
      actor: 'owner',
      now: () => FIXED,
    });
    await db.execute(
      sql`UPDATE review_item SET version = 2 WHERE item_id = ${item2!.itemId}`,
    );
    await expect(
      syncPlanChangeApproval(db, OWNER_ID, PROJECT_A, plan2.planChangeId, { now: () => FIXED }),
    ).rejects.toMatchObject({ code: 'APPROVAL_STALE' });
  });

  it('refuses an Invalidated approval as APPROVAL_STALE when an Approval is bound to the plan', async () => {
    const p = await proposeAndGet();
    const item = await getReviewItem(db, PROJECT_A, p.reviewItemId);
    const approval = await approveItem(
      db,
      OWNER_ID,
      PROJECT_A,
      item!.itemId,
      item!.version,
      item!.contentHash,
      null,
      { actor: 'owner', now: () => FIXED },
    );
    // Bind the approval to the plan in Approved state, then invalidate it.
    await db.execute(
      sql`UPDATE learning_plan_change SET state = 'Approved', approval_id = ${approval.approvalId} WHERE plan_change_id = ${p.planChangeId}`,
    );
    await db
      .update(approvals)
      .set({ state: 'Invalidated', invalidatedAt: FIXED })
      .where(eq(approvals.approvalId, approval.approvalId));
    await expect(
      syncPlanChangeApproval(db, OWNER_ID, PROJECT_A, p.planChangeId, { now: () => FIXED }),
    ).rejects.toMatchObject({ code: 'APPROVAL_STALE' });
  });

  it('applies an approved niche change only through U1 applyApprovedNicheChange and is idempotent', async () => {
    const { change } = await setupNicheDecision();
    const proposed = await proposePlanChangeDetailed(db, change, { now: () => FIXED, ownerId: OWNER_ID });
    const item = await getReviewItem(db, PROJECT_A, proposed.reviewItemId);
    expect(item?.kind).toBe('niche_change');
    await approveItem(db, OWNER_ID, PROJECT_A, item!.itemId, item!.version, item!.contentHash, null, {
      actor: 'owner',
      now: () => FIXED,
    });
    const before = (await auditRows(db, PROJECT_A)).filter(
      (row) => row.action === 'project.niche_changed',
    ).length;
    const result = await syncPlanChangeApproval(db, OWNER_ID, PROJECT_A, proposed.planChangeId, {
      now: () => FIXED,
    });
    expect(result.planChange.state).toBe('Applied');
    expect(result.planChange.appliedAt).toBe(FIXED.toISOString());
    const [project] = await db.select().from(projects).where(eq(projects.projectId, PROJECT_A));
    expect(project?.niche).toBe('Budgeting for new parents');
    const nicheAudits = (await auditRows(db, PROJECT_A)).filter(
      (row) => row.action === 'project.niche_changed',
    );
    expect(nicheAudits.length).toBe(before + 1);
    expect(nicheAudits[nicheAudits.length - 1]?.details).toMatchObject({
      from: NICHE,
      to: 'Budgeting for new parents',
      planChangeId: proposed.planChangeId,
      contentHash: item!.contentHash,
    });
    // Repeated sync is idempotent: no second audit, experiment or plan state change.
    const auditCount = nicheAudits.length;
    const repeated = await syncPlanChangeApproval(db, OWNER_ID, PROJECT_A, proposed.planChangeId, {
      now: () => new Date(FIXED.getTime() + 60_000),
    });
    expect(repeated.planChange.state).toBe('Applied');
    expect(
      (await auditRows(db, PROJECT_A)).filter((row) => row.action === 'project.niche_changed').length,
    ).toBe(auditCount);
    expect((await repo.listExperiments(db, PROJECT_A)).items).toHaveLength(1);
  });

  it('handles same-niche idempotent apply (changed false) and refuses paused/foreign sync calls', async () => {
    const { change } = await setupNicheDecision();
    await db
      .update(projects)
      .set({ niche: 'Budgeting for new parents' })
      .where(eq(projects.projectId, PROJECT_A));
    const proposed = await proposePlanChangeDetailed(db, change, { now: () => FIXED, ownerId: OWNER_ID });
    const item = await getReviewItem(db, PROJECT_A, proposed.reviewItemId);
    await approveItem(db, OWNER_ID, PROJECT_A, item!.itemId, item!.version, item!.contentHash, null, {
      actor: 'owner',
      now: () => FIXED,
    });
    const before = (await auditRows(db, PROJECT_A)).filter(
      (row) => row.action === 'project.niche_changed',
    ).length;
    const result = await syncPlanChangeApproval(db, OWNER_ID, PROJECT_A, proposed.planChangeId, {
      now: () => FIXED,
    });
    expect(result.planChange.state).toBe('Applied');
    expect(
      (await auditRows(db, PROJECT_A)).filter((row) => row.action === 'project.niche_changed').length,
    ).toBe(before);

    await setProjectLifecycle(db, PROJECT_A, 'Paused');
    await expect(
      syncPlanChangeApproval(db, OWNER_ID, PROJECT_A, proposed.planChangeId, { now: () => FIXED }),
    ).rejects.toMatchObject({ code: 'PROJECT_PAUSED' });
    await expect(
      syncPlanChangeApproval(db, OTHER_OWNER_ID, PROJECT_A, proposed.planChangeId, { now: () => FIXED }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await setProjectLifecycle(db, PROJECT_A, 'Active');
    await expect(
      syncPlanChangeApproval(db, OWNER_ID, PROJECT_A, randomUUID(), { now: () => FIXED }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('owner answer and production boundary scan', () => {
  it('validates answer bounds and only allows it on a Ready analysis awaiting owner input', async () => {
    const analysis = await repo.insertWeeklyAnalysis(db, {
      projectId: PROJECT_A,
      weekKey: '2026-W50',
      windowStart: new Date(FIXED.getTime() - 7 * 86400000),
      windowEnd: FIXED,
      state: 'Ready',
      weakestGate: 'sales',
      gateNumbers: { sales: 0, factsUsed: 1 },
      patternSummary: 'Weakest gate is sales.',
      ownerInputRequired: true,
      ownerQuestion: 'What should change?',
      now: FIXED,
    });
    const planted = 'Answer with a private email x@y.com and token sk_live_secret';
    const updated = await recordOwnerAnswer(
      db,
      OWNER_ID,
      PROJECT_A,
      analysis.analysisId,
      planted,
      { now: () => FIXED },
    );
    expect(updated.ownerAnswer).toBe(planted);
    expect(updated.ownerInputRequired).toBe(false);
    expect(updated.answeredAt).toBe(FIXED.toISOString());
    const log = logs.lines.find((line) => line.event === 'learning.owner_answered');
    expect(log?.fields).toEqual({ projectId: PROJECT_A, analysisId: analysis.analysisId });
    expect(JSON.stringify(log)).not.toContain(planted);
    const audit = (await auditRows(db, PROJECT_A)).find(
      (row) => row.action === 'learning.owner_answered',
    );
    expect(audit?.details).toEqual({});
    expect(JSON.stringify(audit)).not.toContain(planted);

    // Answering again when no question is open is refused.
    await expect(
      recordOwnerAnswer(db, OWNER_ID, PROJECT_A, analysis.analysisId, 'again', { now: () => FIXED }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    // Blank and overlong answers are refused with INVALID_INPUT.
    await expect(
      recordOwnerAnswer(db, OWNER_ID, PROJECT_A, analysis.analysisId, '   ', { now: () => FIXED }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      recordOwnerAnswer(db, OWNER_ID, PROJECT_A, analysis.analysisId, 'x'.repeat(501), {
        now: () => FIXED,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      recordOwnerAnswer(db, OTHER_OWNER_ID, PROJECT_A, analysis.analysisId, 'answer', {
        now: () => FIXED,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      recordOwnerAnswer(db, OWNER_ID, PROJECT_A, randomUUID(), 'answer', { now: () => FIXED }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('learning production modules never call approveItem or mint Authorization', () => {
    const files = [
      'planChange.ts',
      'weeklyAnalysis.ts',
      'experiment.ts',
      'playbook.ts',
      'tick.ts',
      'repo.ts',
    ];
    for (const file of files) {
      const source = readFileSync(join(process.cwd(), 'src/foundation/learning', file), 'utf8');
      expect(source).not.toContain('approveItem');
      expect(source).not.toContain('authorize(');
      expect(source).not.toContain('authorizations');
      expect(source).not.toMatch(/insert\(approvals\)/);
      expect(source).not.toMatch(/update\(approvals\)/);
      expect(source).not.toContain('fetch(');
    }
    void OWNER;
    void PROJECT_B;
  });
});
