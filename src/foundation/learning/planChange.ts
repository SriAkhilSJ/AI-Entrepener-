/**
 * PlanChange proposal, approval binding, niche application, experiment start
 * and owner answer (BR7.6, BR7.7, BR7.9, C13).
 *
 * U7 validates against a same-project U3 DecisionRecord through decisionStore,
 * submits exactly one U4 ReviewItem through reviewDesk.submitReviewItem, and
 * never approves, authorizes or writes another unit's tables directly. A
 * niche change is applied only through U1 `applyApprovedNicheChange`.
 */

import { randomUUID } from 'node:crypto';
import type { Db, Tx } from '../db/client';
import { asProjectId, scope } from '../db/tenancy';
import type { AuditActor } from '../db/schema';
import type {
  LearningGate,
  LearningGateNumbers,
  LearningPlanScope,
  LearningPlanEvidence,
  LearningPlanState,
} from '../db/u7-schema';
import { getDecision } from '../brain/decisionStore';
import {
  getApproval,
  getApprovalForItem,
  getReviewItem,
  submitReviewItem,
} from '../content/reviewDesk';
import { applyApprovedNicheChange, projectRepo } from '../project/repo';
import { reviewContentHash } from '../../shared/contracts/v1';
import type { Logger } from '../../shared/logger';
import {
  appendLearningAudit,
  getActivePlanChange,
  getAttemptOnePlanChangeForDecision,
  getPlanChange,
  getPlanChangeRow,
  getWeeklyAnalysisByProposedPlan,
  clearOpenOwnerQuestions,
  getWeeklyAnalysisByWeek,
  getWeeklyAnalysisRow,
  insertPlanChange,
  insertWeeklyAnalysisIfAbsent,
  latestOwnerAnswerAt,
  latestReadyWeeklyAnalysisRow,
  latestWeeklyAnalysisRow,
  listPlanChangeHistory,
  updatePlanChange,
  updateWeeklyAnalysis,
  insertWeeklyAnalysis,
  getExperimentByPlanChange,
  type PlanChangeView,
  type WeeklyAnalysisView,
} from './repo';
import {
  createExperimentPlanned,
  startExperiment,
} from './experiment';
import {
  buildGateNumbers,
  consecutiveFailedStreak,
  extractGateNumbers,
  nextPivotScope,
  ownerQuestionText,
  pivotProposalText,
  targetValue,
  weekKeyFor,
  rollingWindow,
  weakestGate,
} from './domain';
import { LearningError, mapCrossUnitError } from './errors';
import { resolveLearningRuntime } from './runtime';

type Handle = Db | Tx;

export type PlanChangeInput = {
  projectId: string;
  scope: LearningPlanScope;
  current: string;
  proposed: string;
  evidence: { decisionId: string; observed: string; expected: string };
  attempt: number;
};

export type ProposeOptions = {
  now?: () => Date;
  logger?: Logger;
  actor?: AuditActor;
  ownerId?: string;
};

export type ProposeInternalOptions = ProposeOptions & {
  path?: 'initial' | 'pivot';
  reason?: string;
};

export type ProposeInternalResult = {
  reviewItemId: string;
  planChangeId: string;
  planChange: PlanChangeView;
};

const SCOPES: readonly LearningPlanScope[] = ['offer', 'format', 'angle', 'niche'];

function requireNonBlank(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new LearningError('INVALID_INPUT', `${field} is required.`, { field });
  }
  return value.trim();
}

function validateInput(change: PlanChangeInput): {
  projectId: string;
  scope: LearningPlanScope;
  current: string;
  proposed: string;
  evidence: LearningPlanEvidence;
  attempt: number;
} {
  if (change === null || typeof change !== 'object') {
    throw new LearningError('INVALID_INPUT', 'A plan change is required.');
  }
  let projectId: string;
  try {
    projectId = scope(change.projectId).projectId;
  } catch {
    throw new LearningError('INVALID_INPUT', 'projectId is required.', { field: 'projectId' });
  }
  if (!SCOPES.includes(change.scope)) {
    throw new LearningError('INVALID_INPUT', 'scope is not offer, format, angle or niche.', {
      field: 'scope',
    });
  }
  const current = requireNonBlank(change.current, 'current');
  const proposed = requireNonBlank(change.proposed, 'proposed');
  if (change.evidence === null || typeof change.evidence !== 'object') {
    throw new LearningError('INVALID_INPUT', 'evidence is required.', { field: 'evidence' });
  }
  const decisionId = requireNonBlank(change.evidence.decisionId, 'evidence.decisionId');
  const observed = requireNonBlank(change.evidence.observed, 'evidence.observed');
  const expected = requireNonBlank(change.evidence.expected, 'evidence.expected');
  if (!Number.isInteger(change.attempt) || change.attempt < 1 || change.attempt > 3) {
    throw new LearningError('INVALID_INPUT', 'attempt must be 1, 2 or 3.', { field: 'attempt' });
  }
  return {
    projectId,
    scope: change.scope,
    current,
    proposed,
    evidence: { decisionId, observed, expected },
    attempt: change.attempt,
  };
}

async function assertProjectNotPaused(
  handle: Handle,
  ownerId: string,
  projectId: string,
  now: () => Date,
): Promise<void> {
  let owner: string;
  if (typeof ownerId === 'string' && ownerId.trim() !== '') {
    owner = ownerId.trim();
  } else {
    const runtime = resolveLearningRuntime(handle as Db);
    owner = await runtime.ownerIdForProject(projectId);
  }
  const project = await projectRepo(owner, { db: handle as Db, now }).get(asProjectId(projectId));
  if (!project) throw new LearningError('NOT_FOUND', 'That project was not found.');
  if (project.lifecycle === 'Paused') {
    throw new LearningError(
      'PROJECT_PAUSED',
      'The project is paused; plan changes are refused until it is resumed.',
    );
  }
}

async function currentStreak(
  handle: Handle,
  projectId: string,
): Promise<number> {
  const [history, lastAnswer] = await Promise.all([
    listPlanChangeHistory(handle, projectId),
    latestOwnerAnswerAt(handle, projectId),
  ]);
  return consecutiveFailedStreak(
    history.map((plan) => ({ state: plan.state, createdAt: plan.createdAt })),
    lastAnswer,
  );
}

async function proposeInternal(
  db: Handle,
  change: PlanChangeInput,
  options: ProposeInternalOptions = {},
): Promise<ProposeInternalResult> {
  const clean = validateInput(change);
  const runtime = resolveLearningRuntime(db as Db);
  const log = options.logger ?? runtime.logger;
  const actor: AuditActor = options.actor ?? 'owner';
  const now = options.now ?? runtime.now;

  const at = now();
  await assertProjectNotPaused(db, options.ownerId ?? '', clean.projectId, () => at);

  // U3 DecisionRecord read through the typed store only (same project).
  const decision = await getDecision(db as Db, clean.projectId, clean.evidence.decisionId);
  if (!decision) {
    throw new LearningError('NOT_FOUND', 'That decision record was not found.');
  }
  if (decision.projectId !== clean.projectId) {
    throw new LearningError('NOT_FOUND', 'That decision record was not found.');
  }

  const path = options.path ?? 'initial';
  if (path === 'pivot') {
    if (clean.attempt !== 2 && clean.attempt !== 3) {
      throw new LearningError('INVALID_INPUT', 'A failure pivot must be attempt 2 or 3.', {
        field: 'attempt',
      });
    }
    const history = await listPlanChangeHistory(db, clean.projectId);
    const previousFailed = history.find(
      (plan) =>
        plan.state === 'Failed' && plan.evidence.decisionId === clean.evidence.decisionId,
    );
    if (!previousFailed) {
      throw new LearningError(
        'INVALID_INPUT',
        'A failure pivot needs a Failed plan with the same DecisionRecord.',
      );
    }
  } else {
    const proposedChange = decision.proposedChange;
    if (
      proposedChange === null ||
      proposedChange.scope !== clean.scope ||
      proposedChange.isNicheChange !== (clean.scope === 'niche') ||
      proposedChange.current !== clean.current ||
      proposedChange.proposed !== clean.proposed ||
      proposedChange.evidence.decisionId !== clean.evidence.decisionId ||
      proposedChange.evidence.observed !== clean.evidence.observed ||
      proposedChange.evidence.expected !== clean.evidence.expected
    ) {
      throw new LearningError(
        'INVALID_INPUT',
        'The plan change does not match the DecisionRecord proposed change.',
      );
    }
  }

  const preview = {
    proposed: clean.proposed,
    current: clean.current,
    scope: clean.scope,
    evidence: {
      decisionId: clean.evidence.decisionId,
      observed: clean.evidence.observed,
      expected: clean.evidence.expected,
    },
  };
  const kind = clean.scope === 'niche' ? 'niche_change' : 'plan_change';
  const contentHash = reviewContentHash(kind, preview);

  const outcome = await db.transaction(async (tx) => {
    const streak = await currentStreak(tx, clean.projectId);
    if (clean.attempt !== 1 + streak) {
      throw new LearningError(
        'INVALID_INPUT',
        'attempt must equal 1 + consecutive Failed plan changes.',
        { field: 'attempt' },
      );
    }
    if (streak >= 3) {
      throw new LearningError(
        'OWNER_INPUT_REQUIRED',
        'Three consecutive changes failed; the owner question must be answered first.',
      );
    }
    const latestAnalysis = await latestWeeklyAnalysisRow(tx, clean.projectId);
    if (latestAnalysis?.ownerInputRequired === true) {
      throw new LearningError(
        'OWNER_INPUT_REQUIRED',
        'The owner must answer the open question before another change is proposed.',
      );
    }
    const active = await getActivePlanChange(tx, clean.projectId);
    if (active) {
      throw new LearningError('CONFLICT', 'An active plan change already exists for this project.');
    }
    if (path === 'initial') {
      const existingAttemptOne = await getAttemptOnePlanChangeForDecision(
        tx,
        clean.projectId,
        clean.evidence.decisionId,
      );
      if (existingAttemptOne) {
        throw new LearningError(
          'CONFLICT',
          'That DecisionRecord already produced its attempt-1 plan change.',
        );
      }
    }

    const planChangeId = randomUUID();
    let reviewItem;
    try {
      reviewItem = await submitReviewItem(
        tx as unknown as Db,
        clean.projectId,
        {
          kind,
          subjectId: planChangeId,
          preview,
          version: 1,
        },
        { actor, now: () => at },
      );
    } catch (error) {
      if (
        error !== null &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code?: unknown }).code === 'PROJECT_PAUSED'
      ) {
        throw new LearningError('PROJECT_PAUSED', 'The project is paused.');
      }
      throw mapCrossUnitError(error, 'The review item could not be submitted.');
    }
    if (reviewItem.contentHash !== contentHash) {
      throw new LearningError('INVALID_INPUT', 'The ReviewItem hash did not match the preview.');
    }
    const planChange = await insertPlanChange(tx, {
      planChangeId,
      projectId: clean.projectId,
      scope: clean.scope,
      decisionId: clean.evidence.decisionId,
      current: clean.current,
      proposed: clean.proposed,
      evidence: clean.evidence,
      attempt: clean.attempt,
      state: 'Proposed',
      reviewItemId: reviewItem.itemId,
      approvalId: null,
      contentHash,
      version: 1,
      now: at,
    });
    await appendLearningAudit(tx, {
      projectId: clean.projectId,
      actor,
      action: 'learning.plan_change',
      subjectKind: 'learning_plan_change',
      subjectId: planChange.planChangeId,
      details: {
        planChangeId: planChange.planChangeId,
        scope: planChange.scope,
        attempt: planChange.attempt,
        state: planChange.state,
        ...(options.reason !== undefined ? { reason: options.reason } : {}),
      },
      occurredAt: at,
    });
    return { reviewItemId: reviewItem.itemId, planChangeId, planChange };
  });

  log.info('learning.plan_change', {
    projectId: clean.projectId,
    planChangeId: outcome.planChangeId,
    scope: clean.scope,
    state: 'Proposed',
    attempt: clean.attempt,
    reasonCode: null,
  });
  return outcome;
}

/** C13 LearningLoop.propose: returns exactly `{ reviewItemId }`. */
export async function proposePlanChange(
  db: Db,
  change: PlanChangeInput,
  options: ProposeOptions = {},
): Promise<{ reviewItemId: string }> {
  const result = await proposeInternal(db, change, options);
  return { reviewItemId: result.reviewItemId };
}

/** Internal/owner-route helper: also exposes the planChangeId it created. */
export async function proposePlanChangeDetailed(
  db: Db,
  change: PlanChangeInput,
  options: ProposeOptions = {},
): Promise<ProposeInternalResult> {
  return proposeInternal(db, change, options);
}

export type SyncPlanChangeResult = {
  planChange: PlanChangeView;
  experiment: Awaited<ReturnType<typeof getExperimentByPlanChange>>;
};

function baselineForAnalysis(
  analysis: WeeklyAnalysisView | null,
  gate: LearningGate,
): number {
  if (!analysis) return 0;
  const numbers = extractGateNumbers(analysis.gateNumbers);
  if (gate === 'reach') return numbers.reach;
  return numbers.rates[gate];
}

function hypothesisFor(plan: PlanChangeView, gate: LearningGate): string {
  return `Test whether the ${plan.scope} change improves ${gate}: ${plan.proposed}`;
}

function weeklyAnalysisRowToView(row: {
  analysisId: string;
  projectId: string;
  weekKey: string;
  windowStart: Date;
  windowEnd: Date;
  state: 'NotEnoughData' | 'Ready';
  weakestGate: LearningGate | null;
  gateNumbers: Record<string, unknown> | null;
  patternSummary: string | null;
  proposedPlanChangeId: string | null;
  experimentId: string | null;
  ownerInputRequired: boolean;
  ownerQuestion: string | null;
  ownerAnswer: string | null;
  answeredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): WeeklyAnalysisView {
  return {
    analysisId: row.analysisId,
    projectId: row.projectId,
    weekKey: row.weekKey,
    windowStart: row.windowStart.toISOString(),
    windowEnd: row.windowEnd.toISOString(),
    state: row.state,
    weakestGate: row.weakestGate,
    gateNumbers: row.gateNumbers ?? {},
    patternSummary: row.patternSummary,
    proposedPlanChangeId: row.proposedPlanChangeId,
    experimentId: row.experimentId,
    ownerInputRequired: row.ownerInputRequired,
    ownerQuestion: row.ownerQuestion,
    ownerAnswer: row.ownerAnswer,
    answeredAt: row.answeredAt ? row.answeredAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function resolveAnalysisForExperiment(
  tx: Handle,
  projectId: string,
  planChangeId: string,
  at: Date,
): Promise<{ analysis: WeeklyAnalysisView; gate: LearningGate; baseline: number }> {
  const linked = await getWeeklyAnalysisByProposedPlan(tx, projectId, planChangeId);
  if (linked && linked.state === 'Ready') {
    const gate = linked.weakestGate ?? 'reach';
    return { analysis: linked, gate, baseline: baselineForAnalysis(linked, gate) };
  }
  const latest = await latestWeeklyAnalysisRow(tx, projectId);
  if (latest && latest.state === 'Ready') {
    const view = weeklyAnalysisRowToView(latest);
    const gate = view.weakestGate ?? 'reach';
    return { analysis: view, gate, baseline: baselineForAnalysis(view, gate) };
  }
  // No Ready analysis exists yet (or the latest is NotEnoughData). Never attach
  // an experiment to a NotEnoughData row: provenance is a Ready analysis with a
  // free past weekKey so it cannot collide with a current/future weekly run.
  let cursor = at;
  let weekKey = weekKeyFor(cursor);
  let free = false;
  for (let attempts = 0; attempts < 520; attempts += 1) {
    const existingWeek = await getWeeklyAnalysisByWeek(tx, projectId, weekKey);
    if (!existingWeek) {
      free = true;
      break;
    }
    cursor = new Date(cursor.getTime() - 7 * 86400000);
    weekKey = weekKeyFor(cursor);
  }
  if (!free) throw new LearningError('CONFLICT', 'Could not record the analysis provenance.');
  const window = rollingWindow(cursor);
  const defaultNumbers = buildGateNumbers(0, 0, 0, 0, 0);
  const created = await insertWeeklyAnalysisIfAbsent(tx, {
    projectId,
    weekKey,
    windowStart: window.windowStart,
    windowEnd: window.windowEnd,
    state: 'Ready',
    weakestGate: 'reach',
    gateNumbers: { ...defaultNumbers },
    patternSummary: 'Weakest gate is reach. Pattern weak-gate:reach: baseline pending.',
    now: at,
  });
  if (!created) {
    const latestAgain = await latestReadyWeeklyAnalysisRow(tx, projectId);
    if (!latestAgain) throw new LearningError('CONFLICT', 'Could not record the analysis provenance.');
    const view = weeklyAnalysisRowToView(latestAgain);
    const gate = view.weakestGate ?? 'reach';
    return { analysis: view, gate, baseline: baselineForAnalysis(view, gate) };
  }
  const gate = created.weakestGate ?? 'reach';
  return { analysis: created, gate, baseline: baselineForAnalysis(created, gate) };
}

/**
 * Syncs PlanChange approval from U4 by exact ReviewItem/Approval binding.
 * Rejected -> Rejected terminal; Approved + Active Approval exact tuple ->
 * Approved; niche applied only through U1 applyApprovedNicheChange; Applied
 * starts one Experiment Running. Repeated sync is idempotent.
 */
export async function syncPlanChangeApproval(
  db: Db,
  ownerId: string,
  rawProjectId: string,
  planChangeId: string,
  options: { now?: () => Date; logger?: Logger } = {},
): Promise<SyncPlanChangeResult> {
  const projectId = scope(rawProjectId).projectId;
  const runtime = resolveLearningRuntime(db);
  const now = options.now ?? runtime.now;
  const log = options.logger ?? runtime.logger;
  const at = now();

  if (typeof ownerId !== 'string' || ownerId.trim() === '') {
    throw new LearningError('NOT_FOUND', 'That project was not found.');
  }
  const owner = ownerId.trim();
  const project = await projectRepo(owner, { db, now }).get(asProjectId(projectId));
  if (!project) throw new LearningError('NOT_FOUND', 'That project was not found.');
  if (project.lifecycle === 'Paused') {
    throw new LearningError(
      'PROJECT_PAUSED',
      'The project is paused; approval sync is refused until it is resumed.',
    );
  }

  const result = await db.transaction(async (tx) => {
    const plan = await getPlanChangeRow(tx, projectId, planChangeId);
    if (!plan) throw new LearningError('NOT_FOUND', 'That plan change was not found.');
    const planView = await getPlanChange(tx, projectId, planChangeId);
    if (!planView) throw new LearningError('NOT_FOUND', 'That plan change was not found.');

    const terminalOrApplied: readonly LearningPlanState[] = [
      'Applied',
      'Succeeded',
      'Failed',
      'Inconclusive',
      'Rejected',
      'Superseded',
    ];
    if (terminalOrApplied.includes(plan.state)) {
      const existingExperiment = await getExperimentByPlanChange(tx, projectId, planChangeId);
      return { planChange: planView, experiment: existingExperiment, changed: false as const };
    }

    let reviewItem;
    try {
      reviewItem = await getReviewItem(tx, projectId, plan.reviewItemId);
    } catch (error) {
      throw mapCrossUnitError(error, 'The review item could not be read.');
    }
    if (!reviewItem) throw new LearningError('NOT_FOUND', 'That review item was not found.');

    const expectedKind = plan.scope === 'niche' ? 'niche_change' : 'plan_change';
    if (
      reviewItem.kind !== expectedKind ||
      reviewItem.subjectId !== plan.planChangeId ||
      reviewItem.version !== plan.version ||
      reviewItem.contentHash !== plan.contentHash
    ) {
      throw new LearningError(
        'APPROVAL_STALE',
        'The review item does not match this plan change version and content hash.',
      );
    }

    if (reviewItem.state === 'Rejected') {
      const rejected = await updatePlanChange(
        tx,
        projectId,
        plan.planChangeId,
        { state: 'Rejected' },
        at,
        { allowedFrom: ['Proposed', 'Approved'] },
      );
      await appendLearningAudit(tx, {
        projectId,
        actor: 'system',
        action: 'learning.plan_change',
        subjectKind: 'learning_plan_change',
        subjectId: rejected.planChangeId,
        details: {
          planChangeId: rejected.planChangeId,
          scope: rejected.scope,
          attempt: rejected.attempt,
          state: rejected.state,
          reasonCode: null,
        },
        occurredAt: at,
      });
      return { planChange: rejected, experiment: null, changed: true as const };
    }
    if (reviewItem.state !== 'Approved') {
      throw new LearningError(
        'APPROVAL_NOT_ACTIVE',
        'The review item is not approved and has no Active approval.',
      );
    }

    let verified;
    if (plan.approvalId !== null) {
      try {
        verified = await getApproval(tx, projectId, plan.approvalId);
      } catch (error) {
        throw mapCrossUnitError(error, 'The approval could not be re-verified.');
      }
      if (!verified) throw new LearningError('NOT_FOUND', 'That approval was not found.');
    } else {
      let approval;
      try {
        approval = await getApprovalForItem(tx, projectId, plan.reviewItemId);
      } catch (error) {
        throw mapCrossUnitError(error, 'The approval could not be read.');
      }
      if (!approval) {
        throw new LearningError(
          'APPROVAL_NOT_ACTIVE',
          'No Active approval exists for this review item.',
        );
      }
      try {
        verified = await getApproval(tx, projectId, approval.approvalId);
      } catch (error) {
        throw mapCrossUnitError(error, 'The approval could not be re-verified.');
      }
      if (!verified) throw new LearningError('NOT_FOUND', 'That approval was not found.');
    }
    if (verified.state !== 'Active') {
      throw new LearningError('APPROVAL_STALE', 'The approval is no longer Active.');
    }
    if (
      verified.itemId !== plan.reviewItemId ||
      verified.version !== plan.version ||
      verified.contentHash !== plan.contentHash
    ) {
      throw new LearningError(
        'APPROVAL_STALE',
        'The Active approval does not match this review item version and content hash.',
      );
    }

    let current = planView;
    if (current.state === 'Proposed') {
      current = await updatePlanChange(
        tx,
        projectId,
        plan.planChangeId,
        { state: 'Approved', approvalId: verified.approvalId },
        at,
        { allowedFrom: ['Proposed'] },
      );
      await appendLearningAudit(tx, {
        projectId,
        actor: 'system',
        action: 'learning.plan_change',
        subjectKind: 'learning_plan_change',
        subjectId: current.planChangeId,
        details: {
          planChangeId: current.planChangeId,
          scope: current.scope,
          attempt: current.attempt,
          state: current.state,
          approvalId: verified.approvalId,
          reasonCode: null,
        },
        occurredAt: at,
      });
    } else if (current.approvalId !== verified.approvalId) {
      throw new LearningError('APPROVAL_STALE', 'The stored approval does not match the Active approval.');
    }

    if (current.scope === 'niche') {
      try {
        await applyApprovedNicheChange(
          tx,
          owner,
          projectId,
          {
            niche: current.proposed,
            planChangeId: current.planChangeId,
            approvalId: verified.approvalId,
            contentHash: current.contentHash,
          },
          { now: () => at },
        );
      } catch (error) {
        throw mapCrossUnitError(error, 'The approved niche change could not be applied.');
      }
    }

    const applied = await updatePlanChange(
      tx,
      projectId,
      current.planChangeId,
      { state: 'Applied', appliedAt: at },
      at,
      { allowedFrom: ['Approved'] },
    );
    await appendLearningAudit(tx, {
      projectId,
      actor: 'system',
      action: 'learning.plan_change',
      subjectKind: 'learning_plan_change',
      subjectId: applied.planChangeId,
      details: {
        planChangeId: applied.planChangeId,
        scope: applied.scope,
        attempt: applied.attempt,
        state: applied.state,
        approvalId: verified.approvalId,
        reasonCode: null,
      },
      occurredAt: at,
    });

    const { analysis, gate, baseline } = await resolveAnalysisForExperiment(
      tx,
      projectId,
      applied.planChangeId,
      at,
    );
    const planned = await createExperimentPlanned(tx, {
      projectId,
      planChangeId: applied.planChangeId,
      analysisId: analysis.analysisId,
      hypothesis: hypothesisFor(applied, gate),
      gate,
      baselineValue: baseline,
      now: at,
    });
    let experiment = planned.experiment;
    if (planned.created || experiment.status === 'Planned') {
      experiment = await startExperiment(tx, projectId, experiment.experimentId, at);
    }
    if (analysis.state === 'Ready' && !analysis.experimentId) {
      await updateWeeklyAnalysis(tx, projectId, analysis.analysisId, { experimentId: experiment.experimentId }, at);
    }
    return { planChange: applied, experiment, changed: true as const };
  });

  if (result.changed) {
    log.info('learning.plan_change', {
      projectId,
      planChangeId: result.planChange.planChangeId,
      scope: result.planChange.scope,
      state: result.planChange.state,
      attempt: result.planChange.attempt,
      reasonCode: null,
    });
  }
  return { planChange: result.planChange, experiment: result.experiment };
}

/** Records the owner's explicit answer to the three-failure question (BR7.9). */
export async function recordOwnerAnswer(
  db: Db,
  ownerId: string,
  rawProjectId: string,
  rawAnalysisId: string,
  rawAnswer: string,
  options: { now?: () => Date; logger?: Logger } = {},
): Promise<WeeklyAnalysisView> {
  const projectId = scope(rawProjectId).projectId;
  if (typeof rawAnswer !== 'string' || rawAnswer.trim() === '') {
    throw new LearningError('INVALID_INPUT', 'An answer is required.', { field: 'answer' });
  }
  const answer = rawAnswer.trim();
  if (answer.length > 500) {
    throw new LearningError('INVALID_INPUT', 'The answer must be 500 characters or fewer.', {
      field: 'answer',
    });
  }
  if (typeof ownerId !== 'string' || ownerId.trim() === '') {
    throw new LearningError('NOT_FOUND', 'That project was not found.');
  }
  const runtime = resolveLearningRuntime(db);
  const now = options.now ?? runtime.now;
  const log = options.logger ?? runtime.logger;
  const at = now();
  const owner = ownerId.trim();
  const project = await projectRepo(owner, { db, now }).get(asProjectId(projectId));
  if (!project) throw new LearningError('NOT_FOUND', 'That project was not found.');
  if (project.lifecycle === 'Paused') {
    throw new LearningError('PROJECT_PAUSED', 'The project is paused.');
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawAnalysisId)) {
    throw new LearningError('NOT_FOUND', 'That weekly analysis was not found.');
  }
  const updated = await db.transaction(async (tx) => {
    const analysis = await getWeeklyAnalysisRow(tx, projectId, rawAnalysisId);
    if (!analysis) throw new LearningError('NOT_FOUND', 'That weekly analysis was not found.');
    if (analysis.state !== 'Ready' || !analysis.ownerInputRequired) {
      throw new LearningError(
        'INVALID_STATE_TRANSITION',
        'There is no owner question waiting on that analysis.',
      );
    }
    const row = await updateWeeklyAnalysis(
      tx,
      projectId,
      rawAnalysisId,
      {
        ownerAnswer: answer,
        answeredAt: at,
        ownerInputRequired: false,
      },
      at,
    );
    await clearOpenOwnerQuestions(tx, projectId, at);
    await appendLearningAudit(tx, {
      projectId,
      actor: 'owner',
      action: 'learning.owner_answered',
      subjectKind: 'learning_analysis',
      subjectId: row.analysisId,
      details: {},
      occurredAt: at,
    });
    return row;
  });
  log.info('learning.owner_answered', { projectId, analysisId: updated.analysisId });
  return updated;
}

/**
 * Internal failure-pivot proposal (BR7.9): one change in the next scope
 * (offer -> format -> angle -> offer; niche -> offer, never auto-niche),
 * reusing the failed plan's same-project DecisionRecord under BR7.6 path (b).
 */
export async function createPivotPlanChange(
  db: Handle,
  projectId: string,
  failedPlan: PlanChangeView,
  analysis: WeeklyAnalysisView,
  gateNumbers: LearningGateNumbers,
  options: ProposeOptions & { reason?: string } = {},
): Promise<ProposeInternalResult> {
  const runtime = resolveLearningRuntime(db as Db);
  const now = options.now ?? runtime.now;
  const nextScope = nextPivotScope(failedPlan.scope);
  const gate = analysis.weakestGate ?? weakestGate(gateNumbers);
  const experiment = await getExperimentByPlanChange(db, projectId, failedPlan.planChangeId);
  const resultValue = experiment?.resultValue ?? 0;
  const target = experiment?.targetValue ?? targetValue(gate, experiment?.baselineValue ?? 0);
  const proposed = pivotProposalText({
    nextScope,
    failedScope: failedPlan.scope,
    weakestGate: gate,
    resultValue,
    targetValue: target,
  });
  const streak = await currentStreak(db, projectId);
  return proposeInternal(
    db,
    {
      projectId,
      scope: nextScope,
      current: failedPlan.proposed,
      proposed,
      evidence: {
        decisionId: failedPlan.evidence.decisionId,
        observed: `result ${resultValue} vs target ${target}`,
        expected: `target ${target}`,
      },
      attempt: streak + 1,
    },
    {
      ...options,
      now,
      path: 'pivot',
      reason: options.reason ?? 'pivot_after_failure',
      actor: options.actor ?? 'system',
    },
  );
}

export { ownerQuestionText, targetValue };
