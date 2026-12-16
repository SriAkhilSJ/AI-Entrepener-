/** Repository: project scope, keyset pagination, guards, append-only evidence, audit shape. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { closeTestDb, openTestDb } from '../setup';
import { auditRows, refusal } from '../fixtures/u1';
import { learningMetricFacts, learningPlaybookEvidence } from '../../src/foundation/db/schema';
import * as repo from '../../src/foundation/learning/repo';
import {
  NOW,
  PROJECT_A,
  PROJECT_B,
  PROJECT_OTHER,
  OWNER_ID,
  seedLearning,
  type LearningFixture,
} from './helpers';

let db: Db;
let fx: LearningFixture;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  fx = await seedLearning(db);
});

async function nextWeekKey(n: number): Promise<string> {
  return `2026-W${String(10 + n).padStart(2, '0')}`;
}

describe('learning repository', () => {
  it('records idempotent metric facts and daily increments project-scoped with <= 50 keyset pages', async () => {
    const first = await repo.insertMetricFactIfAbsent(db, {
      projectId: PROJECT_A,
      factId: 'f-1',
      kind: 'click',
      occurredAt: NOW,
      payload: { value: 1 },
      recordedAt: NOW,
    });
    const replay = await repo.insertMetricFactIfAbsent(db, {
      projectId: PROJECT_A,
      factId: 'f-1',
      kind: 'click',
      occurredAt: NOW,
      payload: { value: 1 },
      recordedAt: NOW,
    });
    expect(first).toBe(true);
    expect(replay).toBe(false);
    const sameIdOtherProject = await repo.insertMetricFactIfAbsent(db, {
      projectId: PROJECT_B,
      factId: 'f-1',
      kind: 'click',
      occurredAt: NOW,
      payload: { value: 1 },
      recordedAt: NOW,
    });
    expect(sameIdOtherProject).toBe(true);

    const row = await repo.incrementMetricDaily(db, {
      projectId: PROJECT_A,
      date: '2026-12-10',
      kind: 'sale',
      amountMinor: 500,
      updatedAt: NOW,
    });
    expect(Number(row.count)).toBe(1);
    expect(Number(row.amountMinor)).toBe(500);
    const again = await repo.incrementMetricDaily(db, {
      projectId: PROJECT_A,
      date: '2026-12-10',
      kind: 'sale',
      amountMinor: 700,
      updatedAt: NOW,
    });
    expect(Number(again.count)).toBe(2);
    expect(Number(again.amountMinor)).toBe(1200);
    expect((await repo.getMetricFact(db, PROJECT_B, 'f-1'))?.projectId).toBe(PROJECT_B);

    const bulk = Array.from({ length: 52 }, (_, i) => ({
      projectId: PROJECT_A,
      factId: `bulk-${String(i).padStart(2, '0')}`,
      kind: 'impression' as const,
      occurredAt: new Date(NOW.getTime() + (i + 1) * 1000),
      payload: { value: i },
      recordedAt: NOW,
    }));
    await db.insert(learningMetricFacts).values(bulk);
    const page1 = await repo.listMetricFacts(db, PROJECT_A, { limit: 999 });
    expect(page1.items).toHaveLength(50);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await repo.listMetricFacts(db, PROJECT_A, {
      cursor: page1.nextCursor!,
      limit: 50,
    });
    expect(page2.items).toHaveLength(3);
    expect(page2.nextCursor).toBeNull();
    await expect(
      repo.listMetricFacts(db, PROJECT_A, { cursor: 'not-a-cursor' }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });

    const range = await repo.listMetricFactsInRange(
      db,
      PROJECT_A,
      new Date(NOW.getTime() - 1000),
      new Date(NOW.getTime() + 3000),
    );
    expect(range.map((fact) => fact.factId)).toContain('f-1');
  });

  it('stores playbook entries/evidence project-scoped, retires state-conditionally and exposes no delete method', async () => {
    const exported = Object.keys(repo);
    expect(exported.some((name) => /delete|remove/i.test(name))).toBe(false);

    const entry = await repo.insertPlaybookEntry(db, {
      projectId: PROJECT_A,
      patternKey: 'weak-gate:clicks',
      kind: 'weak_gate',
      gate: 'clicks',
      pattern: 'Weakest gate is clicks; focus one change.',
      confidence: 'low',
      now: NOW,
    });
    const evidence = await repo.insertPlaybookEvidenceRow(db, {
      projectId: PROJECT_A,
      playbookEntryId: entry.entryId,
      analysisId: randomUUID(),
      observed: 'Observed',
      expected: 'Expected',
      outcome: 'improved',
      recordedAt: NOW,
    });
    expect(evidence.observed).toBe('Observed');
    expect(await repo.getPlaybookEntry(db, PROJECT_B, entry.entryId)).toBeNull();
    expect(await repo.listPlaybookEvidence(db, PROJECT_B, entry.entryId)).toEqual([]);
    expect((await repo.listPlaybookEntries(db, PROJECT_B)).items).toHaveLength(0);
    const view = await repo.getPlaybookEntryView(db, PROJECT_A, entry.entryId);
    expect(view?.evidence).toHaveLength(1);

    await expect(
      refusal(
        db
          .update(learningPlaybookEvidence)
          .set({ observed: 'edit' })
          .where(eq(learningPlaybookEvidence.evidenceId, evidence.evidenceId)),
      ),
    ).resolves.toContain('append-only');

    const retired = await repo.retirePlaybookEntryRow(db, PROJECT_A, entry.entryId, NOW);
    expect(retired.state).toBe('Retired');
    const repeated = await repo.retirePlaybookEntryRow(db, PROJECT_A, entry.entryId, NOW);
    expect(repeated.state).toBe('Retired');
    await expect(
      repo.updatePlaybookEntryConfidence(db, PROJECT_A, entry.entryId, 'high', NOW),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    await expect(repo.retirePlaybookEntryRow(db, PROJECT_A, randomUUID(), NOW)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    const foreignUpdate = await repo.updatePlaybookEntryConfidence(
      db,
      PROJECT_B,
      entry.entryId,
      'high',
      NOW,
    ).catch((error) => error);
    expect(foreignUpdate.code).toBe('NOT_FOUND');
  });

  it('scopes weekly analyses, paginates, and guards NotEnoughData from transitioning', async () => {
    const notEnough = await repo.insertWeeklyAnalysis(db, {
      projectId: PROJECT_A,
      weekKey: await nextWeekKey(0),
      windowStart: new Date(NOW.getTime() - 7 * 86400000),
      windowEnd: NOW,
      state: 'NotEnoughData',
      patternSummary: 'not enough data',
      now: NOW,
    });
    expect(await repo.getWeeklyAnalysis(db, PROJECT_B, notEnough.analysisId)).toBeNull();
    expect(await repo.getWeeklyAnalysisByWeek(db, PROJECT_B, notEnough.weekKey)).toBeNull();
    await expect(
      repo.updateWeeklyAnalysis(db, PROJECT_A, notEnough.analysisId, { state: 'Ready' }, NOW),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });

    const ready = await repo.insertWeeklyAnalysis(db, {
      projectId: PROJECT_A,
      weekKey: await nextWeekKey(1),
      windowStart: new Date(NOW.getTime() - 7 * 86400000),
      windowEnd: NOW,
      state: 'Ready',
      weakestGate: 'clicks',
      gateNumbers: { reach: 10, factsUsed: 10 },
      patternSummary: 'Weakest gate is clicks.',
      now: NOW,
    });
    const updated = await repo.updateWeeklyAnalysis(
      db,
      PROJECT_A,
      ready.analysisId,
      { patternSummary: 'Updated' },
      NOW,
    );
    expect(updated.patternSummary).toBe('Updated');
    expect(await repo.getWeeklyAnalysis(db, PROJECT_A, 'not-a-uuid')).toBeNull();

    const page1 = await repo.listWeeklyAnalyses(db, PROJECT_A, { limit: 1 });
    expect(page1.items).toHaveLength(1);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await repo.listWeeklyAnalyses(db, PROJECT_A, {
      cursor: page1.nextCursor!,
      limit: 1,
    });
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0]?.analysisId).not.toBe(page1.items[0]?.analysisId);
    expect((await repo.listWeeklyAnalyses(db, PROJECT_B)).items).toHaveLength(0);
  });

  it('guards plan change transitions and enforces attempt-1/active/foreign rules', async () => {
    const decisionId = randomUUID();
    const plan = await repo.insertPlanChange(db, {
      projectId: PROJECT_A,
      scope: 'offer',
      decisionId,
      current: 'Current',
      proposed: 'Proposed',
      evidence: { decisionId, observed: 'Observed', expected: 'Expected' },
      attempt: 1,
      state: 'Proposed',
      reviewItemId: randomUUID(),
      contentHash: 'hash',
      version: 1,
      now: NOW,
    });
    expect(await repo.getPlanChange(db, PROJECT_B, plan.planChangeId)).toBeNull();
    expect((await repo.getActivePlanChange(db, PROJECT_A))?.planChangeId).toBe(plan.planChangeId);
    expect((await repo.getAttemptOnePlanChangeForDecision(db, PROJECT_A, decisionId))?.planChangeId).toBe(
      plan.planChangeId,
    );
    expect((await repo.listPlanChangeDecisionIds(db, PROJECT_A)).has(decisionId)).toBe(true);

    await expect(
      repo.updatePlanChange(db, PROJECT_A, plan.planChangeId, { state: 'Applied' }, NOW, {
        allowedFrom: ['Approved'],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });

    const approved = await repo.updatePlanChange(
      db,
      PROJECT_A,
      plan.planChangeId,
      { state: 'Approved', approvalId: randomUUID() },
      NOW,
      { allowedFrom: ['Proposed'] },
    );
    expect(approved.state).toBe('Approved');
    const applied = await repo.updatePlanChange(
      db,
      PROJECT_A,
      plan.planChangeId,
      { state: 'Applied', appliedAt: NOW },
      NOW,
      { allowedFrom: ['Approved'] },
    );
    expect(applied.state).toBe('Applied');
    const failed = await repo.updatePlanChange(db, PROJECT_A, plan.planChangeId, { state: 'Failed' }, NOW);
    expect(failed.state).toBe('Failed');
    await expect(
      repo.updatePlanChange(db, PROJECT_A, plan.planChangeId, { state: 'Succeeded' }, NOW),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    expect(await repo.getActivePlanChange(db, PROJECT_A)).toBeNull();

    const page = await repo.listPlanChanges(db, PROJECT_A, { limit: 1 });
    expect(page.items).toHaveLength(1);
    expect((await repo.listPlanChanges(db, PROJECT_B)).items).toHaveLength(0);
  });

  it('stores experiments project-scoped with terminal guards', async () => {
    const decisionId = randomUUID();
    const plan = await repo.insertPlanChange(db, {
      projectId: PROJECT_A,
      scope: 'angle',
      decisionId,
      current: 'Current',
      proposed: 'Proposed',
      evidence: { decisionId, observed: 'Observed', expected: 'Expected' },
      attempt: 1,
      state: 'Applied',
      reviewItemId: randomUUID(),
      contentHash: 'hash',
      version: 1,
      now: NOW,
    });
    const analysis = await repo.insertWeeklyAnalysis(db, {
      projectId: PROJECT_A,
      weekKey: await nextWeekKey(2),
      windowStart: new Date(NOW.getTime() - 7 * 86400000),
      windowEnd: NOW,
      state: 'Ready',
      weakestGate: 'reach',
      gateNumbers: { reach: 5, factsUsed: 5 },
      patternSummary: 'Weakest gate is reach.',
      now: NOW,
    });
    const experiment = await repo.insertExperiment(db, {
      projectId: PROJECT_A,
      planChangeId: plan.planChangeId,
      analysisId: analysis.analysisId,
      hypothesis: 'Hypothesis',
      gate: 'reach',
      baselineValue: 5,
      targetValue: 6,
      status: 'Planned',
      now: NOW,
    });
    expect(await repo.getExperiment(db, PROJECT_B, experiment.experimentId)).toBeNull();
    expect(await repo.getExperimentByPlanChange(db, PROJECT_B, plan.planChangeId)).toBeNull();
    const running = await repo.updateExperiment(
      db,
      PROJECT_A,
      experiment.experimentId,
      { status: 'Running', startedAt: NOW },
      NOW,
      { allowedFrom: ['Planned'] },
    );
    expect(running.status).toBe('Running');
    const succeeded = await repo.updateExperiment(
      db,
      PROJECT_A,
      experiment.experimentId,
      { status: 'Succeeded', evaluatedAt: NOW, resultValue: 7 },
      NOW,
      { allowedFrom: ['Running'] },
    );
    expect(succeeded.resultValue).toBe(7);
    await expect(
      repo.updateExperiment(db, PROJECT_A, experiment.experimentId, { status: 'Failed' }, NOW),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    expect((await repo.listExperimentsByStatus(db, PROJECT_A, 'Succeeded')).length).toBe(1);
    expect((await repo.listExperiments(db, PROJECT_B)).items).toHaveLength(0);
    expect((await repo.countRunningExperiments(db, PROJECT_A))).toBe(0);
  });

  it('appends C2 audit entries with reasonCode inside details and no secret/PII leakage', async () => {
    const entryId = await repo.appendLearningAudit(db, {
      projectId: PROJECT_A,
      actor: 'system',
      action: 'learning.plan_change',
      subjectKind: 'learning_plan_change',
      subjectId: randomUUID(),
      details: { reasonCode: 'CONFLICT', planChangeId: 'pc-1' },
      occurredAt: NOW,
    });
    expect(entryId).toBeTruthy();
    const rows = (await auditRows(db, PROJECT_A)).filter(
      (row) => row.action === 'learning.plan_change',
    );
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.actor).toBe('system');
    expect(row.subjectKind).toBe('learning_plan_change');
    expect(row.details).toEqual({ reasonCode: 'CONFLICT', planChangeId: 'pc-1' });
    expect(Object.prototype.hasOwnProperty.call(row, 'reasonCode')).toBe(false);
    expect((row.details as Record<string, unknown>)['reasonCode']).toBe('CONFLICT');

    // Portfolio-level refusal audit has null project.
    await repo.appendLearningAudit(db, {
      projectId: null,
      actor: 'system',
      action: 'learning.request_refused',
      subjectKind: 'learning_request',
      subjectId: 'learning_tick',
      details: { reasonCode: 'TICK_UNAUTHORIZED' },
      occurredAt: NOW,
    });
    const all = await auditRows(db);
    const portfolio = all.find((row) => row.action === 'learning.request_refused');
    expect(portfolio?.projectId).toBeNull();
    expect(portfolio?.details).toEqual({ reasonCode: 'TICK_UNAUTHORIZED' });
    void OWNER_ID;
    void PROJECT_OTHER;
    void fx;
  });
});
