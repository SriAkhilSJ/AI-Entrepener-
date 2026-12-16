/**
 * Weekly analysis (BR7.3, BR7.4, BR7.8, BR7.9, NFR37.2–37.3).
 *
 * One analysis per project ISO week (rolling 7-day window in IST). Zero facts
 * yields an honest `NotEnoughData` row and mutates no plan/experiment/playbook.
 * A `Ready` analysis computes the deterministic weakest gate, records the
 * pattern with evidence, evaluates due Running experiments, handles failure
 * pivot / owner question, and may propose the newest unused DecisionRecord.
 * No model/provider call, no U3/U4/U5/U6 table writes.
 */

import { asProjectId, scope } from '../db/tenancy';
import type { Db } from '../db/client';
import type { LearningGateNumbers } from '../db/u7-schema';
import { listDecisions } from '../brain/decisionStore';
import { projectRepo } from '../project/repo';
import { appendPlaybookEvidence, ensureWeakGatePattern } from './playbook';
import { getPlaybookEntryByPatternKey } from './repo';
import {
  appendLearningAudit,
  getActivePlanChange,
  getOpenOwnerQuestion,
  getWeeklyAnalysisByWeek,
  insertWeeklyAnalysis,
  latestOwnerAnswerAt,
  listExperimentsByStatus,
  listMetricFactsInRange,
  listPlanChangeDecisionIds,
  listPlanChangeHistory,
  updateWeeklyAnalysis,
  type WeeklyAnalysisView,
} from './repo';
import { evaluateDueExperiments } from './experiment';
import { createPivotPlanChange, proposePlanChangeDetailed } from './planChange';
import {
  buildPatternSummary,
  consecutiveFailedStreak,
  gateNumbersFromFacts,
  ownerQuestionText,
  rollingWindow,
  weekKeyFor,
  weakestGate,
  weakGatePatternKey,
  weakGatePatternText,
} from './domain';
import { LearningError } from './errors';
import { resolveLearningRuntime } from './runtime';
import type { Logger } from '../../shared/logger';

export type WeeklyAnalysisOptions = {
  now?: Date;
  trigger: 'owner' | 'tick';
  ownerId?: string;
  logger?: Logger;
};

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current instanceof Error && depth < 5; depth += 1) {
    const withCode = current as Error & { code?: string; cause?: unknown };
    if (withCode.code === '23505') return true;
    if (/duplicate key|unique constraint/i.test(current.message)) return true;
    current = withCode.cause;
  }
  return false;
}

export async function runWeeklyAnalysis(
  db: Db,
  rawProjectId: string,
  options: WeeklyAnalysisOptions,
): Promise<WeeklyAnalysisView | null> {
  let projectId: string;
  try {
    projectId = scope(rawProjectId).projectId;
  } catch {
    throw new LearningError('INVALID_INPUT', 'projectId is required.', { field: 'projectId' });
  }
  const runtime = resolveLearningRuntime(db);
  const at = options.now ?? runtime.now();
  const log = options.logger ?? runtime.logger;
  const weekKey = weekKeyFor(at);
  const window = rollingWindow(at);

  let ownerId: string;
  if (typeof options.ownerId === 'string' && options.ownerId.trim() !== '') {
    ownerId = options.ownerId.trim();
  } else {
    try {
      ownerId = await runtime.ownerIdForProject(projectId);
    } catch {
      throw new LearningError('NOT_FOUND', 'That project was not found.');
    }
  }
  const project = await projectRepo(ownerId, { db, now: () => at }).get(asProjectId(projectId));
  if (!project) throw new LearningError('NOT_FOUND', 'That project was not found.');
  if (project.lifecycle === 'Paused') {
    throw new LearningError('PROJECT_PAUSED', 'The project is paused.');
  }
  if (options.trigger === 'tick') {
    if (project.lifecycle !== 'Active') return null;
    if (project.autonomyMode === 'Advisory') return null;
  }

  const existingBefore = await getWeeklyAnalysisByWeek(db, projectId, weekKey);
  if (existingBefore) return existingBefore;

  const actor = options.trigger === 'tick' ? 'system' : 'owner';

  try {
    const outcome = await db.transaction(async (tx) => {
      const existing = await getWeeklyAnalysisByWeek(tx, projectId, weekKey);
      if (existing) return { analysis: existing, emitLog: false };

      const facts = await listMetricFactsInRange(
        tx,
        projectId,
        window.windowStart,
        window.windowEnd,
      );

      if (facts.length === 0) {
        const analysis = await insertWeeklyAnalysis(tx, {
          projectId,
          weekKey,
          windowStart: window.windowStart,
          windowEnd: window.windowEnd,
          state: 'NotEnoughData',
          weakestGate: null,
          gateNumbers: {},
          patternSummary: 'not enough data',
          now: at,
        });
        await appendLearningAudit(tx, {
          projectId,
          actor,
          action: 'learning.weekly_analysis',
          subjectKind: 'learning_analysis',
          subjectId: analysis.analysisId,
          details: {
            weekKey,
            state: 'NotEnoughData',
            weakestGate: null,
            factsUsed: 0,
            proposed: false,
          },
          occurredAt: at,
        });
        return { analysis, emitLog: true };
      }

      const gateNumbers: LearningGateNumbers = gateNumbersFromFacts(facts);
      const gate = weakestGate(gateNumbers);
      let analysis = await insertWeeklyAnalysis(tx, {
        projectId,
        weekKey,
        windowStart: window.windowStart,
        windowEnd: window.windowEnd,
        state: 'Ready',
        weakestGate: gate,
        gateNumbers: { ...gateNumbers },
        patternSummary: `Weakest gate is ${gate}.`,
        now: at,
      });

      // Pattern behind the weakest gate, deterministic with evidence.
      const patternKey = weakGatePatternKey(gate);
      const existingPattern = await getPlaybookEntryByPatternKey(tx, projectId, patternKey);
      let patternText: string;
      if (existingPattern && existingPattern.state === 'Active') {
        patternText = existingPattern.pattern;
        await appendPlaybookEvidence(tx, {
          projectId,
          entryId: existingPattern.entryId,
          evidence: {
            analysisId: analysis.analysisId,
            observed: `weakest gate ${gate} with ${facts.length} facts`,
            expected: `improve ${gate}`,
            outcome: null,
          },
          now: at,
        });
      } else if (existingPattern && existingPattern.state === 'Retired') {
        patternText = existingPattern.pattern;
      } else {
        patternText = weakGatePatternText(gate);
        await ensureWeakGatePattern(tx, {
          projectId,
          gate,
          patternKey,
          analysisId: analysis.analysisId,
          observed: `weakest gate ${gate} with ${facts.length} facts`,
          expected: `improve ${gate}`,
          now: at,
        });
      }

      // Evaluate due Running experiments first (only in a Ready analysis).
      const evaluations = await evaluateDueExperiments(
        tx as unknown as Db,
        projectId,
        gateNumbers,
        gate,
        analysis.analysisId,
        at,
      );

      let proposedPlanChangeId: string | null = null;
      const experimentId: string | null =
        evaluations.length > 0 ? evaluations[0]!.experiment.experimentId : null;
      const openQuestion = await getOpenOwnerQuestion(tx, projectId);
      let ownerInputRequired = openQuestion !== null;
      let ownerQuestion: string | null = openQuestion?.ownerQuestion ?? null;

      const failedEvaluation = evaluations.find((item) => item.outcome === 'Failed');
      if (failedEvaluation) {
        const [history, lastAnswer] = await Promise.all([
          listPlanChangeHistory(tx, projectId),
          latestOwnerAnswerAt(tx, projectId),
        ]);
        const streak = consecutiveFailedStreak(
          history.map((plan) => ({ state: plan.state, createdAt: plan.createdAt })),
          lastAnswer,
        );
        if (streak >= 3) {
          ownerInputRequired = true;
          ownerQuestion = openQuestion?.ownerQuestion ?? ownerQuestionText(gate);
          if (!openQuestion) {
            await appendLearningAudit(tx, {
              projectId,
              actor,
              action: 'learning.owner_question',
              subjectKind: 'learning_analysis',
              subjectId: analysis.analysisId,
              details: { weakestGate: gate },
              occurredAt: at,
            });
            log.info('learning.owner_question', {
              projectId,
              analysisId: analysis.analysisId,
              weakestGate: gate,
            });
          }
        } else {
          const analysisForPivot: WeeklyAnalysisView = {
            ...analysis,
            weakestGate: gate,
            gateNumbers: { ...gateNumbers },
          };
          const pivot = await createPivotPlanChange(
            tx as unknown as Db,
            projectId,
            failedEvaluation.planChange,
            analysisForPivot,
            gateNumbers,
            {
              now: () => at,
              actor,
              ownerId,
              reason: 'pivot_after_failure',
            },
          );
          proposedPlanChangeId = pivot.planChangeId;
        }
      }

      if (!failedEvaluation && !ownerInputRequired) {
        const activePlan = await getActivePlanChange(tx, projectId);
        const running = await listExperimentsByStatus(tx, projectId, 'Running');
        const planned = await listExperimentsByStatus(tx, projectId, 'Planned');
        const hasExperiment = running.length > 0 || planned.length > 0;
        if (!activePlan && !hasExperiment) {
          const [decisions, usedDecisionIds, history, lastAnswer] = await Promise.all([
            listDecisions(tx as unknown as Db, projectId, { limit: 50 }),
            listPlanChangeDecisionIds(tx, projectId),
            listPlanChangeHistory(tx, projectId),
            latestOwnerAnswerAt(tx, projectId),
          ]);
          const streak = consecutiveFailedStreak(
            history.map((plan) => ({ state: plan.state, createdAt: plan.createdAt })),
            lastAnswer,
          );
          const candidate = decisions.find((decision) => {
            if (!decision.proposedChange) return false;
            if (decision.proposedChange.evidence.decisionId !== decision.decisionId) return false;
            if (usedDecisionIds.has(decision.decisionId)) return false;
            return true;
          });
          if (candidate && candidate.proposedChange && streak < 3) {
            const pc = candidate.proposedChange;
            try {
              const proposed = await proposePlanChangeDetailed(
                tx as unknown as Db,
                {
                  projectId,
                  scope: pc.scope,
                  current: pc.current,
                  proposed: pc.proposed,
                  evidence: {
                    decisionId: candidate.decisionId,
                    observed: pc.evidence.observed,
                    expected: pc.evidence.expected,
                  },
                  attempt: 1 + streak,
                },
                { now: () => at, actor, ownerId, logger: log },
              );
              proposedPlanChangeId = proposed.planChangeId;
            } catch (error) {
              if (
                error instanceof LearningError &&
                (error.code === 'CONFLICT' || error.code === 'OWNER_INPUT_REQUIRED')
              ) {
                // Another run created a plan or the owner question is open.
              } else {
                throw error;
              }
            }
          }
        }
      }

      const patternSummary = buildPatternSummary(gate, patternKey, patternText);
      const patch: Parameters<typeof updateWeeklyAnalysis>[3] = {
        weakestGate: gate,
        gateNumbers: { ...gateNumbers },
        patternSummary,
        proposedPlanChangeId,
        experimentId,
        ownerInputRequired,
        ownerQuestion,
      };
      analysis = await updateWeeklyAnalysis(tx, projectId, analysis.analysisId, patch, at);

      await appendLearningAudit(tx, {
        projectId,
        actor,
        action: 'learning.weekly_analysis',
        subjectKind: 'learning_analysis',
        subjectId: analysis.analysisId,
        details: {
          weekKey,
          state: 'Ready',
          weakestGate: gate,
          factsUsed: facts.length,
          proposed: proposedPlanChangeId !== null,
        },
        occurredAt: at,
      });
      return { analysis, emitLog: true };
    });

    if (outcome.emitLog) {
      log.info('learning.weekly_analysis', {
        projectId,
        analysisId: outcome.analysis.analysisId,
        weekKey: outcome.analysis.weekKey,
        state: outcome.analysis.state,
        weakestGate: outcome.analysis.weakestGate,
        factsUsed:
          typeof outcome.analysis.gateNumbers['factsUsed'] === 'number'
            ? outcome.analysis.gateNumbers['factsUsed']
            : 0,
        proposed: outcome.analysis.proposedPlanChangeId !== null,
      });
    }
    return outcome.analysis;
  } catch (error) {
    if (isUniqueViolation(error)) {
      const winner = await getWeeklyAnalysisByWeek(db, projectId, weekKey);
      if (winner) return winner;
    }
    throw error;
  }
}
