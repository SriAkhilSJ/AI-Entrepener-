/**
 * The records u7-learning owns (functional-design/entities.md + plan Assumptions).
 *
 * Seven additive project-scoped tables, all prefixed `learning_` so no retired
 * table (playbook_entry, weekly_analysis, plan_change, stop_loss_state) is
 * touched. The migration is `drizzle/0012_u7_learning.sql`. It also stores the
 * append-only trigger on `learning_playbook_evidence` (UPDATE/DELETE refused).
 *
 * Two additive storage columns are recorded as plan Assumptions:
 * - `learning_plan_change.decision_id` mirrors `evidence.decisionId` for the
 *   partial unique attempt-1 DecisionRecord guard and candidate query.
 * - `learning_playbook_evidence.outcome` is the closed nullable
 *   improved|worse|neutral enum behind the deterministic S/N/net confidence.
 */

import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/* -------------------------------------------------------------------------- *
 * Frozen vocabularies.
 * -------------------------------------------------------------------------- */

export const learningFactKindValue = pgEnum('learning_fact_kind', [
  'impression',
  'reach',
  'click',
  'sale',
  'spend',
  'comment',
  'dm',
]);

export const learningPatternKindValue = pgEnum('learning_pattern_kind', [
  'weak_gate',
  'hook',
  'format',
  'angle',
  'offer',
  'cta',
]);

export const learningGateValue = pgEnum('learning_gate', [
  'reach',
  'engagement',
  'clicks',
  'sales',
]);

export const learningConfidenceValue = pgEnum('learning_confidence', [
  'low',
  'medium',
  'high',
]);

export const learningPlaybookStateValue = pgEnum('learning_playbook_state', [
  'Active',
  'Retired',
]);

export const learningEvidenceOutcomeValue = pgEnum('learning_evidence_outcome', [
  'improved',
  'worse',
  'neutral',
]);

export const learningAnalysisStateValue = pgEnum('learning_analysis_state', [
  'NotEnoughData',
  'Ready',
]);

export const learningPlanScopeValue = pgEnum('learning_plan_scope', [
  'offer',
  'format',
  'angle',
  'niche',
]);

export const learningPlanStateValue = pgEnum('learning_plan_state', [
  'Proposed',
  'Approved',
  'Applied',
  'Succeeded',
  'Failed',
  'Inconclusive',
  'Rejected',
  'Superseded',
]);

export const learningExperimentStateValue = pgEnum('learning_experiment_state', [
  'Planned',
  'Running',
  'Succeeded',
  'Failed',
  'Inconclusive',
]);

export type LearningPlanEvidence = {
  decisionId: string;
  observed: string;
  expected: string;
};

export type LearningGateNumbers = {
  reach: number;
  engagement: number;
  clicks: number;
  sales: number;
  rates: { engagement: number; clicks: number; sales: number };
  factsUsed: number;
};

/* -------------------------------------------------------------------------- *
 * MetricFact / MetricDailyRollup — the C7 MetricsVault projection.
 * -------------------------------------------------------------------------- */

export const learningMetricFacts = pgTable(
  'learning_metric_fact',
  {
    projectId: uuid('project_id').notNull(),
    factId: text('fact_id').notNull(),
    kind: learningFactKindValue('kind').notNull(),
    occurredAt: ts('occurred_at').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    recordedAt: ts('recorded_at').notNull(),
  },
  (table) => [
    index('learning_metric_fact_project_occurred_idx').on(
      table.projectId,
      table.occurredAt,
      table.factId,
    ),
    index('learning_metric_fact_project_recorded_idx').on(table.projectId, table.recordedAt),
    check('learning_metric_fact_fact_id_check', sql`length(btrim(${table.factId})) between 1 and 200`),
    check('learning_metric_fact_payload_object_check', sql`jsonb_typeof(${table.payload}) = 'object'`),
  ],
);

export const learningMetricDaily = pgTable(
  'learning_metric_daily',
  {
    projectId: uuid('project_id').notNull(),
    date: text('date').notNull(),
    kind: learningFactKindValue('kind').notNull(),
    count: bigint('count', { mode: 'number' }).notNull().default(0),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull().default(0),
    updatedAt: ts('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('learning_metric_daily_project_date_kind_unique').on(
      table.projectId,
      table.date,
      table.kind,
    ),
    check('learning_metric_daily_date_check', sql`${table.date} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`),
    check(
      'learning_metric_daily_unsigned_safe_check',
      sql`${table.count} >= 0 AND ${table.count} <= 9007199254740991 AND ${table.amountMinor} >= 0 AND ${table.amountMinor} <= 9007199254740991`,
    ),
  ],
);

/* -------------------------------------------------------------------------- *
 * PlaybookEntry / PlaybookEvidence — bounded row + immutable child rows.
 * -------------------------------------------------------------------------- */

export const learningPlaybookEntries = pgTable(
  'learning_playbook_entry',
  {
    entryId: uuid('entry_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    patternKey: text('pattern_key').notNull(),
    kind: learningPatternKindValue('kind').notNull(),
    gate: learningGateValue('gate'),
    pattern: text('pattern').notNull(),
    confidence: learningConfidenceValue('confidence').notNull(),
    state: learningPlaybookStateValue('state').notNull(),
    retiredAt: ts('retired_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('learning_playbook_entry_project_pattern_unique').on(
      table.projectId,
      table.patternKey,
    ),
    index('learning_playbook_entry_project_state_idx').on(table.projectId, table.state),
    index('learning_playbook_entry_project_created_idx').on(
      table.projectId,
      table.createdAt,
      table.entryId,
    ),
    check(
      'learning_playbook_entry_nonblank_check',
      sql`length(btrim(${table.patternKey})) > 0 AND length(btrim(${table.pattern})) > 0`,
    ),
    check(
      'learning_playbook_entry_retired_at_check',
      sql`${table.state} <> 'Retired' OR ${table.retiredAt} IS NOT NULL`,
    ),
  ],
);

export const learningPlaybookEvidence = pgTable(
  'learning_playbook_evidence',
  {
    evidenceId: uuid('evidence_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    playbookEntryId: uuid('playbook_entry_id')
      .notNull()
      .references(() => learningPlaybookEntries.entryId),
    analysisId: uuid('analysis_id'),
    experimentId: uuid('experiment_id'),
    planChangeId: uuid('plan_change_id'),
    decisionId: uuid('decision_id'),
    observed: text('observed').notNull(),
    expected: text('expected').notNull(),
    outcome: learningEvidenceOutcomeValue('outcome'),
    recordedAt: ts('recorded_at').notNull(),
  },
  (table) => [
    index('learning_playbook_evidence_project_entry_recorded_idx').on(
      table.projectId,
      table.playbookEntryId,
      table.recordedAt,
      table.evidenceId,
    ),
    check(
      'learning_playbook_evidence_nonblank_check',
      sql`length(btrim(${table.observed})) > 0 AND length(btrim(${table.expected})) > 0`,
    ),
  ],
);

/* -------------------------------------------------------------------------- *
 * WeeklyAnalysis — one per project ISO week, rolling 7-day window.
 * -------------------------------------------------------------------------- */

export const learningWeeklyAnalyses = pgTable(
  'learning_weekly_analysis',
  {
    analysisId: uuid('analysis_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    weekKey: text('week_key').notNull(),
    windowStart: ts('window_start').notNull(),
    windowEnd: ts('window_end').notNull(),
    state: learningAnalysisStateValue('state').notNull(),
    weakestGate: learningGateValue('weakest_gate'),
    gateNumbers: jsonb('gate_numbers')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    patternSummary: text('pattern_summary'),
    proposedPlanChangeId: uuid('proposed_plan_change_id'),
    experimentId: uuid('experiment_id'),
    ownerInputRequired: boolean('owner_input_required').notNull().default(false),
    ownerQuestion: text('owner_question'),
    ownerAnswer: text('owner_answer'),
    answeredAt: ts('answered_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('learning_weekly_analysis_project_week_unique').on(table.projectId, table.weekKey),
    uniqueIndex('learning_weekly_analysis_proposed_plan_unique').on(table.proposedPlanChangeId),
    index('learning_weekly_analysis_project_created_idx').on(
      table.projectId,
      table.createdAt,
      table.analysisId,
    ),
    check('learning_weekly_analysis_week_key_check', sql`${table.weekKey} ~ '^[0-9]{4}-W[0-9]{2}$'`),
    check('learning_weekly_analysis_window_check', sql`${table.windowEnd} > ${table.windowStart}`),
    check(
      'learning_weekly_analysis_not_enough_data_check',
      sql`${table.state} <> 'NotEnoughData' OR (${table.weakestGate} IS NULL AND ${table.proposedPlanChangeId} IS NULL AND ${table.experimentId} IS NULL AND ${table.ownerInputRequired} = false)`,
    ),
    check(
      'learning_weekly_analysis_ready_check',
      sql`${table.state} <> 'Ready' OR (${table.weakestGate} IS NOT NULL AND ${table.gateNumbers} <> '{}'::jsonb)`,
    ),
    check(
      'learning_weekly_analysis_owner_question_check',
      sql`${table.ownerInputRequired} = false OR (${table.ownerQuestion} IS NOT NULL AND length(btrim(${table.ownerQuestion})) > 0)`,
    ),
    check(
      'learning_weekly_analysis_owner_answer_check',
      sql`${table.ownerAnswer} IS NULL OR (length(btrim(${table.ownerAnswer})) between 1 and 500 AND ${table.answeredAt} IS NOT NULL)`,
    ),
  ],
);

/* -------------------------------------------------------------------------- *
 * PlanChange / Experiment.
 * -------------------------------------------------------------------------- */

export const learningPlanChanges = pgTable(
  'learning_plan_change',
  {
    planChangeId: uuid('plan_change_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    scope: learningPlanScopeValue('scope').notNull(),
    decisionId: uuid('decision_id').notNull(),
    current: text('current').notNull(),
    proposed: text('proposed').notNull(),
    evidence: jsonb('evidence').$type<LearningPlanEvidence>().notNull(),
    attempt: integer('attempt').notNull(),
    state: learningPlanStateValue('state').notNull(),
    reviewItemId: uuid('review_item_id').notNull(),
    approvalId: uuid('approval_id'),
    contentHash: text('content_hash').notNull(),
    version: integer('version').notNull().default(1),
    appliedAt: ts('applied_at'),
    evaluatedAt: ts('evaluated_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('learning_plan_change_project_review_unique').on(
      table.projectId,
      table.reviewItemId,
    ),
    uniqueIndex('learning_plan_change_one_active_project_idx')
      .on(table.projectId)
      .where(sql`${table.state} IN ('Proposed', 'Approved', 'Applied')`),
    uniqueIndex('learning_plan_change_attempt_one_decision_idx')
      .on(table.projectId, table.decisionId)
      .where(sql`${table.attempt} = 1 AND ${table.decisionId} IS NOT NULL`),
    index('learning_plan_change_project_state_idx').on(table.projectId, table.state),
    index('learning_plan_change_project_created_idx').on(
      table.projectId,
      table.createdAt,
      table.planChangeId,
    ),
    check('learning_plan_change_attempt_check', sql`${table.attempt} between 1 and 3`),
    check('learning_plan_change_version_check', sql`${table.version} >= 1`),
    check(
      'learning_plan_change_nonblank_check',
      sql`length(btrim(${table.current})) > 0 AND length(btrim(${table.proposed})) > 0 AND length(btrim(${table.contentHash})) > 0`,
    ),
    check(
      'learning_plan_change_evidence_shape_check',
      sql`jsonb_typeof(${table.evidence}) = 'object' AND jsonb_typeof(${table.evidence}->'decisionId') = 'string' AND length(btrim(${table.evidence}->>'decisionId')) > 0 AND jsonb_typeof(${table.evidence}->'observed') = 'string' AND length(btrim(${table.evidence}->>'observed')) > 0 AND jsonb_typeof(${table.evidence}->'expected') = 'string' AND length(btrim(${table.evidence}->>'expected')) > 0`,
    ),
  ],
);

export const learningExperiments = pgTable(
  'learning_experiment',
  {
    experimentId: uuid('experiment_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    planChangeId: uuid('plan_change_id')
      .notNull()
      .references(() => learningPlanChanges.planChangeId),
    analysisId: uuid('analysis_id')
      .notNull()
      .references(() => learningWeeklyAnalyses.analysisId),
    hypothesis: text('hypothesis').notNull(),
    gate: learningGateValue('gate').notNull(),
    baselineValue: doublePrecision('baseline_value').notNull(),
    targetValue: doublePrecision('target_value').notNull(),
    status: learningExperimentStateValue('status').notNull(),
    startedAt: ts('started_at'),
    evaluatedAt: ts('evaluated_at'),
    resultValue: doublePrecision('result_value'),
    failureReason: text('failure_reason'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('learning_experiment_plan_change_unique').on(table.planChangeId),
    index('learning_experiment_project_created_idx').on(
      table.projectId,
      table.createdAt,
      table.experimentId,
    ),
    index('learning_experiment_project_status_idx').on(table.projectId, table.status),
    index('learning_experiment_project_started_idx').on(table.projectId, table.startedAt),
    check('learning_experiment_hypothesis_check', sql`length(btrim(${table.hypothesis})) > 0`),
    check('learning_experiment_baseline_check', sql`${table.baselineValue} >= 0`),
    check('learning_experiment_target_check', sql`${table.targetValue} >= 0`),
    check(
      'learning_experiment_result_check',
      sql`${table.resultValue} IS NULL OR ${table.resultValue} >= 0`,
    ),
    check(
      'learning_experiment_running_started_check',
      sql`${table.status} <> 'Running' OR ${table.startedAt} IS NOT NULL`,
    ),
    check(
      'learning_experiment_evaluated_result_check',
      sql`${table.status} NOT IN ('Succeeded', 'Failed') OR (${table.evaluatedAt} IS NOT NULL AND ${table.resultValue} IS NOT NULL)`,
    ),
    check(
      'learning_experiment_inconclusive_evaluated_check',
      sql`${table.status} <> 'Inconclusive' OR ${table.evaluatedAt} IS NOT NULL`,
    ),
  ],
);

/**
 * The `project` table belongs to u1. The FK is declared in SQL; in Drizzle we
 * keep the column as a plain uuid to stay additive and free of a cross-unit
 * module cycle. The migration carries REFERENCES "project"("project_id").
 */

export const u7Schema = {
  learningMetricFacts,
  learningMetricDaily,
  learningPlaybookEntries,
  learningPlaybookEvidence,
  learningWeeklyAnalyses,
  learningPlanChanges,
  learningExperiments,
  learningFactKindValue,
  learningPatternKindValue,
  learningGateValue,
  learningConfidenceValue,
  learningPlaybookStateValue,
  learningEvidenceOutcomeValue,
  learningAnalysisStateValue,
  learningPlanScopeValue,
  learningPlanStateValue,
  learningExperimentStateValue,
};

export type LearningMetricFactRow = typeof learningMetricFacts.$inferSelect;
export type LearningMetricDailyRow = typeof learningMetricDaily.$inferSelect;
export type LearningPlaybookEntryRow = typeof learningPlaybookEntries.$inferSelect;
export type LearningPlaybookEvidenceRow = typeof learningPlaybookEvidence.$inferSelect;
export type LearningWeeklyAnalysisRow = typeof learningWeeklyAnalyses.$inferSelect;
export type LearningPlanChangeRow = typeof learningPlanChanges.$inferSelect;
export type LearningExperimentRow = typeof learningExperiments.$inferSelect;

export type LearningFactKind = (typeof learningFactKindValue.enumValues)[number];
export type LearningPatternKind = (typeof learningPatternKindValue.enumValues)[number];
export type LearningGate = (typeof learningGateValue.enumValues)[number];
export type LearningConfidence = (typeof learningConfidenceValue.enumValues)[number];
export type LearningPlaybookState = (typeof learningPlaybookStateValue.enumValues)[number];
export type LearningEvidenceOutcome = (typeof learningEvidenceOutcomeValue.enumValues)[number];
export type LearningAnalysisState = (typeof learningAnalysisStateValue.enumValues)[number];
export type LearningPlanScope = (typeof learningPlanScopeValue.enumValues)[number];
export type LearningPlanState = (typeof learningPlanStateValue.enumValues)[number];
export type LearningExperimentState = (typeof learningExperimentStateValue.enumValues)[number];
