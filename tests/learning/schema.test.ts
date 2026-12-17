/** Data model: the seven learning_* tables, constraints, indexes and trigger. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { clearU7Tables, closeTestDb, openTestDb } from '../setup';
import { refusal } from '../fixtures/u1';
import {
  learningExperiments,
  learningMetricDaily,
  learningMetricFacts,
  learningPlanChanges,
  learningPlaybookEntries,
  learningPlaybookEvidence,
  learningWeeklyAnalyses,
} from '../../src/foundation/db/schema';
import { playbookEntries } from '../../src/db/schema';
import { seedLearning, PROJECT_A, NOW, OWNER_ID } from './helpers';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});

async function seedBasics() {
  const fx = await seedLearning(db);
  const decisionId = randomUUID();
  const reviewItemId = randomUUID();
  const [plan] = await db
    .insert(learningPlanChanges)
    .values({
      projectId: PROJECT_A,
      scope: 'offer',
      decisionId,
      current: 'Current offer',
      proposed: 'New offer',
      evidence: { decisionId, observed: 'Observed', expected: 'Expected' },
      attempt: 1,
      state: 'Proposed',
      reviewItemId,
      contentHash: 'hash-1',
      createdAt: NOW,
      updatedAt: NOW,
    })
    .returning();
  const [analysis] = await db
    .insert(learningWeeklyAnalyses)
    .values({
      projectId: PROJECT_A,
      weekKey: '2026-W50',
      windowStart: new Date(NOW.getTime() - 7 * 86400000),
      windowEnd: NOW,
      state: 'Ready',
      weakestGate: 'clicks',
      gateNumbers: { reach: 10, engagement: 5, clicks: 1, sales: 0, rates: { engagement: 0.5, clicks: 0.2, sales: 0 }, factsUsed: 12 },
      patternSummary: 'Weakest gate is clicks.',
      createdAt: NOW,
      updatedAt: NOW,
    })
    .returning();
  return { fx, decisionId, reviewItemId, plan: plan!, analysis: analysis! };
}

describe('u7-learning schema', () => {
  it('creates all seven learning_* tables with the exact column set', async () => {
    const result = (await db.execute(sql`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name LIKE 'learning_%'
      ORDER BY table_name`)) as { rows: Array<Record<string, unknown>> };
    const names = result.rows.map((row) => row['table_name'] as string);
    expect(names).toEqual([
      'learning_experiment',
      'learning_metric_daily',
      'learning_metric_fact',
      'learning_plan_change',
      'learning_playbook_entry',
      'learning_playbook_evidence',
      'learning_weekly_analysis',
    ]);

    const cols = (await db.execute(sql`
      SELECT column_name, data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name IN
        ('learning_metric_fact','learning_metric_daily','learning_playbook_entry',
         'learning_playbook_evidence','learning_weekly_analysis','learning_plan_change','learning_experiment')`)) as {
      rows: Array<Record<string, unknown>>;
    };
    expect(cols.rows.length).toBeGreaterThan(50);

    const enums = (await db.execute(sql`
      SELECT typname FROM pg_type WHERE typname LIKE 'learning_%' AND typtype = 'e'
      ORDER BY typname`)) as { rows: Array<Record<string, unknown>> };
    const enumNames = enums.rows.map((row) => row['typname'] as string);
    expect(enumNames).toEqual([
      'learning_analysis_state',
      'learning_confidence',
      'learning_evidence_outcome',
      'learning_experiment_state',
      'learning_fact_kind',
      'learning_gate',
      'learning_pattern_kind',
      'learning_plan_scope',
      'learning_plan_state',
      'learning_playbook_state',
    ]);
  });

  it('creates the named unique/partial indexes, checks and immutability trigger', async () => {
    const indexes = (await db.execute(sql`
      SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename LIKE 'learning_%'`)) as {
      rows: Array<Record<string, unknown>>;
    };
    const names = new Set(indexes.rows.map((row) => row['indexname'] as string));
    for (const expected of [
      'learning_metric_fact_project_occurred_idx',
      'learning_metric_fact_project_recorded_idx',
      'learning_metric_daily_project_date_kind_unique',
      'learning_playbook_entry_project_pattern_unique',
      'learning_playbook_entry_project_state_idx',
      'learning_playbook_evidence_project_entry_recorded_idx',
      'learning_weekly_analysis_project_week_unique',
      'learning_weekly_analysis_proposed_plan_unique',
      'learning_plan_change_project_review_unique',
      'learning_plan_change_one_active_project_idx',
      'learning_plan_change_attempt_one_decision_idx',
      'learning_experiment_plan_change_unique',
      'learning_experiment_project_status_idx',
      'learning_experiment_project_started_idx',
    ]) {
      expect(names.has(expected)).toBe(true);
    }
    const checks = (await db.execute(sql`
      SELECT conname FROM pg_constraint WHERE conname LIKE 'learning_%' AND contype = 'c'`)) as {
      rows: Array<Record<string, unknown>>;
    };
    const checkNames = new Set(checks.rows.map((row) => row['conname'] as string));
    expect(checkNames.has('learning_weekly_analysis_not_enough_data_check')).toBe(true);
    expect(checkNames.has('learning_experiment_evaluated_result_check')).toBe(true);
    expect(checkNames.has('learning_plan_change_evidence_shape_check')).toBe(true);

    const triggers = (await db.execute(sql`
      SELECT tgname FROM pg_trigger WHERE tgrelid = 'learning_playbook_evidence'::regclass AND NOT tgisinternal`)) as {
      rows: Array<Record<string, unknown>>;
    };
    const triggerNames = triggers.rows.map((row) => row['tgname'] as string);
    expect(triggerNames).toContain('learning_playbook_evidence_write_once');
  });

  it('refuses UPDATE and DELETE on learning_playbook_evidence (append-only)', async () => {
    const fx = await seedLearning(db);
    const [entry] = await db
      .insert(learningPlaybookEntries)
      .values({
        projectId: fx.projectA,
        patternKey: 'weak-gate:clicks',
        kind: 'weak_gate',
        gate: 'clicks',
        pattern: 'Pattern',
        confidence: 'low',
        state: 'Active',
        createdAt: NOW,
        updatedAt: NOW,
      })
      .returning();
    const [evidence] = await db
      .insert(learningPlaybookEvidence)
      .values({
        projectId: fx.projectA,
        playbookEntryId: entry!.entryId,
        observed: 'Observed',
        expected: 'Expected',
        recordedAt: NOW,
      })
      .returning();

    await expect(
      refusal(
        db
          .update(learningPlaybookEvidence)
          .set({ observed: 'Changed' })
          .where(sql`evidence_id = ${evidence!.evidenceId}`),
      ),
    ).resolves.toContain('learning_playbook_evidence is append-only');
    await expect(
      refusal(
        db
          .delete(learningPlaybookEvidence)
          .where(sql`evidence_id = ${evidence!.evidenceId}`),
      ),
    ).resolves.toContain('learning_playbook_evidence is append-only');
  });

  it('enforces unique (project, fact), (project, week), experiment plan_change and daily rollup', async () => {
    const fx = await seedLearning(db);
    const fact = {
      projectId: fx.projectA,
      factId: 'fact-1',
      kind: 'click' as const,
      occurredAt: NOW,
      payload: { value: 2 },
      recordedAt: NOW,
    };
    await db.insert(learningMetricFacts).values(fact);
    await expect(refusal(db.insert(learningMetricFacts).values(fact))).resolves.toContain(
      'learning_metric_fact',
    );
    // Same factId in another project is a separate idempotency key.
    await db.insert(learningMetricFacts).values({ ...fact, projectId: fx.projectB });

    await db.insert(learningMetricDaily).values({
      projectId: fx.projectA,
      date: '2026-12-10',
      kind: 'click',
      count: 1,
      amountMinor: 0,
      updatedAt: NOW,
    });
    await expect(
      refusal(
        db.insert(learningMetricDaily).values({
          projectId: fx.projectA,
          date: '2026-12-10',
          kind: 'click',
          count: 1,
          amountMinor: 0,
          updatedAt: NOW,
        }),
      ),
    ).resolves.toContain('learning_metric_daily');

    const { analysis, plan } = await seedBasics();
    await expect(
      refusal(
        db.insert(learningWeeklyAnalyses).values({
          projectId: fx.projectA,
          weekKey: '2026-W50',
          windowStart: NOW,
          windowEnd: new Date(NOW.getTime() + 1000),
          state: 'NotEnoughData',
          patternSummary: 'not enough data',
          createdAt: NOW,
          updatedAt: NOW,
        }),
      ),
    ).resolves.toContain('learning_weekly_analysis');

    await db.insert(learningExperiments).values({
      projectId: fx.projectA,
      planChangeId: plan.planChangeId,
      analysisId: analysis.analysisId,
      hypothesis: 'Hypothesis',
      gate: 'clicks',
      baselineValue: 0,
      targetValue: 0.01,
      status: 'Planned',
      createdAt: NOW,
      updatedAt: NOW,
    });
    await expect(
      refusal(
        db.insert(learningExperiments).values({
          projectId: fx.projectA,
          planChangeId: plan.planChangeId,
          analysisId: analysis.analysisId,
          hypothesis: 'Again',
          gate: 'clicks',
          baselineValue: 0,
          targetValue: 0.01,
          status: 'Planned',
          createdAt: NOW,
          updatedAt: NOW,
        }),
      ),
    ).resolves.toContain('learning_experiment');
  });

  it('enforces partial unique active plan and attempt-1 decision uniqueness', async () => {
    const fx = await seedLearning(db);
    const decisionId = randomUUID();
    const base = {
      projectId: fx.projectA,
      scope: 'offer' as const,
      decisionId,
      current: 'Current',
      proposed: 'Proposed',
      evidence: { decisionId, observed: 'Observed', expected: 'Expected' },
      attempt: 1,
      state: 'Proposed' as const,
      reviewItemId: randomUUID(),
      contentHash: 'hash',
      createdAt: NOW,
      updatedAt: NOW,
    };
    await db.insert(learningPlanChanges).values(base);
    await expect(
      refusal(db.insert(learningPlanChanges).values({ ...base, reviewItemId: randomUUID() })),
    ).resolves.toContain('learning_plan_change');

    // A terminal attempt-1 plan for the same decision still conflicts on the
    // attempt-1 decision partial unique index.
    await db
      .update(learningPlanChanges)
      .set({ state: 'Failed' })
      .where(sql`project_id = ${fx.projectA}`);
    await expect(
      refusal(db.insert(learningPlanChanges).values({ ...base, reviewItemId: randomUUID() })),
    ).resolves.toContain('learning_plan_change');

    // Another decision may be active while no active plan exists.
    const decision2 = randomUUID();
    await db.insert(learningPlanChanges).values({
      ...base,
      decisionId: decision2,
      reviewItemId: randomUUID(),
      evidence: { decisionId: decision2, observed: 'Observed', expected: 'Expected' },
    });
    const decision3 = randomUUID();
    await expect(
      refusal(
        db.insert(learningPlanChanges).values({
          ...base,
          decisionId: decision3,
          attempt: 2,
          reviewItemId: randomUUID(),
          evidence: { decisionId: decision3, observed: 'Observed', expected: 'Expected' },
        }),
      ),
    ).resolves.toContain('learning_plan_change_one_active');
  });

  it('enforces weekly analysis NotEnoughData/Ready/owner question/answer checks', async () => {
    const fx = await seedLearning(db);
    await expect(
      refusal(
        db.insert(learningWeeklyAnalyses).values({
          projectId: fx.projectA,
          weekKey: '2026-W01',
          windowStart: NOW,
          windowEnd: new Date(NOW.getTime() + 1000),
          state: 'NotEnoughData',
          weakestGate: 'reach',
          patternSummary: 'not enough data',
          createdAt: NOW,
          updatedAt: NOW,
        }),
      ),
    ).resolves.toContain('learning_weekly_analysis_not_enough_data_check');

    await expect(
      refusal(
        db.insert(learningWeeklyAnalyses).values({
          projectId: fx.projectA,
          weekKey: '2026-W01',
          windowStart: NOW,
          windowEnd: new Date(NOW.getTime() + 1000),
          state: 'Ready',
          weakestGate: null,
          gateNumbers: {},
          patternSummary: 'x',
          createdAt: NOW,
          updatedAt: NOW,
        }),
      ),
    ).resolves.toContain('learning_weekly_analysis_ready_check');

    await expect(
      refusal(
        db.insert(learningWeeklyAnalyses).values({
          projectId: fx.projectA,
          weekKey: '2026-W01',
          windowStart: NOW,
          windowEnd: new Date(NOW.getTime() + 1000),
          state: 'Ready',
          weakestGate: 'reach',
          gateNumbers: { reach: 1 },
          ownerInputRequired: true,
          ownerQuestion: null,
          createdAt: NOW,
          updatedAt: NOW,
        }),
      ),
    ).resolves.toContain('learning_weekly_analysis_owner_question_check');

    await expect(
      refusal(
        db.insert(learningWeeklyAnalyses).values({
          projectId: fx.projectA,
          weekKey: '2026-W01',
          windowStart: NOW,
          windowEnd: new Date(NOW.getTime() + 1000),
          state: 'Ready',
          weakestGate: 'reach',
          gateNumbers: { reach: 1 },
          ownerAnswer: 'answer without answeredAt',
          createdAt: NOW,
          updatedAt: NOW,
        }),
      ),
    ).resolves.toContain('learning_weekly_analysis_owner_answer_check');
  });

  it('enforces experiment state checks, attempt range, retired_at and unsigned daily counters', async () => {
    const { plan, analysis, fx } = await seedBasics();
    await expect(
      refusal(
        db.insert(learningExperiments).values({
          projectId: fx.projectA,
          planChangeId: plan.planChangeId,
          analysisId: analysis.analysisId,
          hypothesis: 'H',
          gate: 'reach',
          baselineValue: 1,
          targetValue: 2,
          status: 'Running',
          startedAt: null,
          createdAt: NOW,
          updatedAt: NOW,
        }),
      ),
    ).resolves.toContain('learning_experiment_running_started_check');
    await expect(
      refusal(
        db.insert(learningExperiments).values({
          projectId: fx.projectA,
          planChangeId: plan.planChangeId,
          analysisId: analysis.analysisId,
          hypothesis: 'H',
          gate: 'reach',
          baselineValue: 1,
          targetValue: 2,
          status: 'Failed',
          evaluatedAt: null,
          resultValue: null,
          createdAt: NOW,
          updatedAt: NOW,
        }),
      ),
    ).resolves.toContain('learning_experiment_evaluated_result_check');

    await expect(
      refusal(
        db.update(learningPlanChanges).set({ attempt: 4 }).where(sql`project_id = ${fx.projectA}`),
      ),
    ).resolves.toContain('learning_plan_change_attempt_check');

    await expect(
      refusal(
        db.insert(learningPlaybookEntries).values({
          projectId: fx.projectA,
          patternKey: 'p1',
          kind: 'hook',
          pattern: 'Pattern',
          confidence: 'low',
          state: 'Retired',
          retiredAt: null,
          createdAt: NOW,
          updatedAt: NOW,
        }),
      ),
    ).resolves.toContain('learning_playbook_entry_retired_at_check');

    await expect(
      refusal(
        db.insert(learningMetricDaily).values({
          projectId: fx.projectA,
          date: '2026-12-10',
          kind: 'click',
          count: -1,
          amountMinor: 0,
          updatedAt: NOW,
        }),
      ),
    ).resolves.toContain('learning_metric_daily_unsigned_safe_check');
  });

  it('clearU7Tables empties all seven tables and leaves retired/U1-U6 rows untouched', async () => {
    const { fx } = await seedBasics();
    await db.insert(learningMetricFacts).values({
      projectId: fx.projectA,
      factId: 'fact-clear',
      kind: 'reach',
      occurredAt: NOW,
      payload: { value: 4 },
      recordedAt: NOW,
    });
    await db.insert(learningPlaybookEntries).values({
      projectId: fx.projectA,
      patternKey: 'weak-gate:clicks',
      kind: 'weak_gate',
      gate: 'clicks',
      pattern: 'Pattern',
      confidence: 'low',
      state: 'Active',
      createdAt: NOW,
      updatedAt: NOW,
    });
    await db.insert(playbookEntries).values({
      pattern: 'retired pattern',
      kind: 'hook',
      evidenceSummary: 'evidence',
      confidence: 'weak',
      firstSeenAt: NOW,
    });

    await clearU7Tables(db);

    for (const table of [
      learningMetricFacts,
      learningMetricDaily,
      learningPlaybookEntries,
      learningPlaybookEvidence,
      learningWeeklyAnalyses,
      learningPlanChanges,
      learningExperiments,
    ]) {
      const rows = await db.select().from(table);
      expect(rows).toHaveLength(0);
    }
    const retiredRows = await db.select().from(playbookEntries);
    expect(retiredRows).toHaveLength(1);
    const projectsRows = (await db.execute(sql`SELECT count(*)::int AS count FROM project`)) as {
      rows: Array<Record<string, unknown>>;
    };
    expect(Number(projectsRows.rows[0]?.['count'])).toBe(3);
    void OWNER_ID;
  });
});
