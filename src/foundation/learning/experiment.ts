/**
 * The experiment service (BR7.8, NFR37.6): one Experiment per PlanChange,
 * Planned -> Running on Applied, evaluated in a later Ready WeeklyAnalysis at
 * least 7 days after startedAt with the SAME gate value type as baseline
 * (reach count vs conversion rate, never mixed).
 */

import type { Db, Tx } from '../db/client';
import type { LearningGate, LearningGateNumbers } from '../db/u7-schema';
import {
  appendLearningAudit,
  getExperiment,
  getExperimentByPlanChange,
  getPlanChange,
  insertExperiment,
  listExperimentsByStatus,
  updateExperiment,
  updatePlanChange,
  type ExperimentView,
  type PlanChangeView,
} from './repo';
import { ensureWeakGatePattern, appendPlaybookEvidence } from './playbook';
import { getPlaybookEntryByPatternKey } from './repo';
import {
  DAY_MS,
  experimentGateValue,
  isGateUsable,
  targetValue,
  weakGatePatternKey,
} from './domain';
import { LearningError } from './errors';
import { resolveLearningRuntime } from './runtime';
import { scope } from '../db/tenancy';

type Handle = Db | Tx;

function loggerFor(handle: Handle) {
  return resolveLearningRuntime(handle as Db).logger;
}

export async function createExperimentPlanned(
  tx: Handle,
  input: {
    projectId: string;
    planChangeId: string;
    analysisId: string;
    hypothesis: string;
    gate: LearningGate;
    baselineValue: number;
    now: Date;
  },
): Promise<{ experiment: ExperimentView; created: boolean }> {
  const projectId = scope(input.projectId).projectId;
  if (typeof input.hypothesis !== 'string' || input.hypothesis.trim() === '') {
    throw new LearningError('INVALID_INPUT', 'hypothesis is required.', { field: 'hypothesis' });
  }
  if (!Number.isFinite(input.baselineValue) || input.baselineValue < 0) {
    throw new LearningError('INVALID_INPUT', 'baselineValue must be non-negative.', {
      field: 'baselineValue',
    });
  }
  const existing = await getExperimentByPlanChange(tx, projectId, input.planChangeId);
  if (existing) return { experiment: existing, created: false };
  const experiment = await insertExperiment(tx, {
    projectId,
    planChangeId: input.planChangeId,
    analysisId: input.analysisId,
    hypothesis: input.hypothesis.trim(),
    gate: input.gate,
    baselineValue: input.baselineValue,
    targetValue: targetValue(input.gate, input.baselineValue),
    status: 'Planned',
    startedAt: null,
    now: input.now,
  });
  return { experiment, created: true };
}

export async function startExperiment(
  tx: Handle,
  rawProjectId: string,
  experimentId: string,
  now: Date,
): Promise<ExperimentView> {
  const projectId = scope(rawProjectId).projectId;
  const current = await getExperiment(tx, projectId, experimentId);
  if (!current) throw new LearningError('NOT_FOUND', 'That experiment was not found.');
  if (current.status === 'Running') return current;
  if (current.status !== 'Planned') {
    throw new LearningError(
      'INVALID_STATE_TRANSITION',
      'Only a Planned experiment can start.',
    );
  }
  const updated = await updateExperiment(
    tx,
    projectId,
    experimentId,
    { status: 'Running', startedAt: now },
    now,
    { allowedFrom: ['Planned'] },
  );
  const plan = await getPlanChange(tx, projectId, updated.planChangeId);
  await appendLearningAudit(tx, {
    projectId,
    actor: 'system',
    action: 'learning.experiment',
    subjectKind: 'learning_experiment',
    subjectId: updated.experimentId,
    details: {
      experimentId: updated.experimentId,
      planChangeId: updated.planChangeId,
      gate: updated.gate,
      status: updated.status,
      resultValue: null,
      targetValue: updated.targetValue,
      ...(plan ? { planScope: plan.scope } : {}),
    },
    occurredAt: now,
  });
  loggerFor(tx).info('learning.experiment', {
    projectId,
    experimentId: updated.experimentId,
    planChangeId: updated.planChangeId,
    gate: updated.gate,
    status: updated.status,
    resultValue: null,
    targetValue: updated.targetValue,
  });
  return updated;
}

export type ExperimentEvaluation =
  | { outcome: 'Succeeded'; experiment: ExperimentView; planChange: PlanChangeView; resultValue: number }
  | { outcome: 'Failed'; experiment: ExperimentView; planChange: PlanChangeView; resultValue: number }
  | { outcome: 'Inconclusive'; experiment: ExperimentView; planChange: PlanChangeView; resultValue: null };

async function recordPatternOutcome(
  tx: Handle,
  input: {
    projectId: string;
    gate: LearningGate;
    weakestGate: LearningGate;
    analysisId: string;
    experimentId: string;
    planChangeId: string;
    decisionId: string;
    outcome: 'improved' | 'worse';
    observed: string;
    expected: string;
    now: Date;
  },
): Promise<void> {
  const primaryKey = weakGatePatternKey(input.gate);
  const secondaryKey = weakGatePatternKey(input.weakestGate);
  const candidates = secondaryKey === primaryKey ? [primaryKey] : [primaryKey, secondaryKey];
  for (const key of candidates) {
    const row = await getPlaybookEntryByPatternKey(tx, input.projectId, key);
    if (row && row.state === 'Active') {
      await appendPlaybookEvidence(tx, {
        projectId: input.projectId,
        entryId: row.entryId,
        evidence: {
          analysisId: input.analysisId,
          experimentId: input.experimentId,
          planChangeId: input.planChangeId,
          decisionId: input.decisionId,
          observed: input.observed,
          expected: input.expected,
          outcome: input.outcome,
        },
        now: input.now,
      });
      return;
    }
  }
  const primaryRow = await getPlaybookEntryByPatternKey(tx, input.projectId, primaryKey);
  if (primaryRow === null) {
    const created = await ensureWeakGatePattern(tx, {
      projectId: input.projectId,
      gate: input.gate,
      patternKey: primaryKey,
      analysisId: input.analysisId,
      decisionId: input.decisionId,
      observed: input.observed,
      expected: input.expected,
      now: input.now,
    });
    if (created.state === 'Active') {
      await appendPlaybookEvidence(tx, {
        projectId: input.projectId,
        entryId: created.entryId,
        evidence: {
          analysisId: input.analysisId,
          experimentId: input.experimentId,
          planChangeId: input.planChangeId,
          decisionId: input.decisionId,
          observed: input.observed,
          expected: input.expected,
          outcome: input.outcome,
        },
        now: input.now,
      });
    }
  }
}

/**
 * Evaluates every due Running experiment (startedAt <= now - 7 days) in a Ready
 * analysis. Updates Experiment + PlanChange terminally, appends playbook
 * evidence for Succeeded/Failed, and leaves pivot/owner-question to the caller.
 */
export async function evaluateDueExperiments(
  tx: Handle,
  rawProjectId: string,
  gateNumbers: LearningGateNumbers,
  weakestGate: LearningGate,
  analysisId: string,
  now: Date,
): Promise<ExperimentEvaluation[]> {
  const projectId = scope(rawProjectId).projectId;
  const running = await listExperimentsByStatus(tx, projectId, 'Running');
  const results: ExperimentEvaluation[] = [];
  for (const experiment of running) {
    if (experiment.startedAt === null) continue;
    const startedMs = Date.parse(experiment.startedAt);
    if (Number.isNaN(startedMs) || now.getTime() < startedMs + 7 * DAY_MS) continue;
    const plan = await getPlanChange(tx, projectId, experiment.planChangeId);
    if (!plan) continue;
    if (plan.state !== 'Applied') continue;
    const usable = isGateUsable(experiment.gate, gateNumbers);
    if (!usable) {
      const evaluated = await updateExperiment(
        tx,
        projectId,
        experiment.experimentId,
        {
          status: 'Inconclusive',
          evaluatedAt: now,
          resultValue: null,
          failureReason: 'no usable gate data',
        },
        now,
        { allowedFrom: ['Running'] },
      );
      const updatedPlan = await updatePlanChange(
        tx,
        projectId,
        plan.planChangeId,
        { state: 'Inconclusive', evaluatedAt: now },
        now,
        { allowedFrom: ['Applied'] },
      );
      await auditOutcome(tx, projectId, evaluated, updatedPlan, now);
      logOutcome(tx, projectId, evaluated);
      results.push({
        outcome: 'Inconclusive',
        experiment: evaluated,
        planChange: updatedPlan,
        resultValue: null,
      });
      continue;
    }

    const resultValue = experimentGateValue(experiment.gate, gateNumbers);
    if (resultValue >= experiment.targetValue) {
      const evaluated = await updateExperiment(
        tx,
        projectId,
        experiment.experimentId,
        {
          status: 'Succeeded',
          evaluatedAt: now,
          resultValue,
          failureReason: null,
        },
        now,
        { allowedFrom: ['Running'] },
      );
      const updatedPlan = await updatePlanChange(
        tx,
        projectId,
        plan.planChangeId,
        { state: 'Succeeded', evaluatedAt: now },
        now,
        { allowedFrom: ['Applied'] },
      );
      await recordPatternOutcome(tx, {
        projectId,
        gate: experiment.gate,
        weakestGate,
        analysisId,
        experimentId: evaluated.experimentId,
        planChangeId: plan.planChangeId,
        decisionId: plan.decisionId,
        outcome: 'improved',
        observed: `result ${resultValue} reached target ${experiment.targetValue}`,
        expected: `target ${experiment.targetValue}`,
        now,
      });
      await auditOutcome(tx, projectId, evaluated, updatedPlan, now);
      logOutcome(tx, projectId, evaluated);
      results.push({
        outcome: 'Succeeded',
        experiment: evaluated,
        planChange: updatedPlan,
        resultValue,
      });
    } else {
      const reason = `result ${resultValue} vs target ${experiment.targetValue}`;
      const evaluated = await updateExperiment(
        tx,
        projectId,
        experiment.experimentId,
        {
          status: 'Failed',
          evaluatedAt: now,
          resultValue,
          failureReason: reason,
        },
        now,
        { allowedFrom: ['Running'] },
      );
      const updatedPlan = await updatePlanChange(
        tx,
        projectId,
        plan.planChangeId,
        { state: 'Failed', evaluatedAt: now },
        now,
        { allowedFrom: ['Applied'] },
      );
      await recordPatternOutcome(tx, {
        projectId,
        gate: experiment.gate,
        weakestGate,
        analysisId,
        experimentId: evaluated.experimentId,
        planChangeId: plan.planChangeId,
        decisionId: plan.decisionId,
        outcome: 'worse',
        observed: reason,
        expected: `target ${experiment.targetValue}`,
        now,
      });
      await auditOutcome(tx, projectId, evaluated, updatedPlan, now);
      logOutcome(tx, projectId, evaluated);
      results.push({
        outcome: 'Failed',
        experiment: evaluated,
        planChange: updatedPlan,
        resultValue,
      });
    }
  }
  return results;
}

async function auditOutcome(
  tx: Handle,
  projectId: string,
  experiment: ExperimentView,
  planChange: PlanChangeView,
  now: Date,
): Promise<void> {
  await appendLearningAudit(tx, {
    projectId,
    actor: 'system',
    action: 'learning.experiment',
    subjectKind: 'learning_experiment',
    subjectId: experiment.experimentId,
    details: {
      experimentId: experiment.experimentId,
      planChangeId: experiment.planChangeId,
      gate: experiment.gate,
      status: experiment.status,
      resultValue: experiment.resultValue,
      targetValue: experiment.targetValue,
    },
    occurredAt: now,
  });
  await appendLearningAudit(tx, {
    projectId,
    actor: 'system',
    action: 'learning.plan_change',
    subjectKind: 'learning_plan_change',
    subjectId: planChange.planChangeId,
    details: {
      planChangeId: planChange.planChangeId,
      scope: planChange.scope,
      attempt: planChange.attempt,
      state: planChange.state,
      reasonCode: null,
    },
    occurredAt: now,
  });
}

function logOutcome(tx: Handle, projectId: string, experiment: ExperimentView): void {
  loggerFor(tx).info('learning.experiment', {
    projectId,
    experimentId: experiment.experimentId,
    planChangeId: experiment.planChangeId,
    gate: experiment.gate,
    status: experiment.status,
    resultValue: experiment.resultValue,
    targetValue: experiment.targetValue,
  });
}

export { getExperimentByPlanChange };
