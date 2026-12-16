/**
 * Dedicated bounded U7 tick (NFR36.4, NFR37.9, infrastructure-design).
 *
 * Runs `learning_weekly_analysis` for at most 20 Active Assisted/Autonomous
 * projects, within a 45 s wall-clock budget and a 10 s per-project hard cap.
 * Advisory, Paused and Error projects are skipped by the project query. One
 * project's failure is isolated and logged as the exact two-field
 * `learning.job_failed` event; the rest continue. Idempotent by (project,
 * weekKey). No external call, no busy loop, existing /api/tick untouched.
 */

import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client';
import { lifecycleStates, projects } from '../db/schema';
import { runWeeklyAnalysis, type WeeklyAnalysisOptions } from './weeklyAnalysis';
import type { WeeklyAnalysisView } from './repo';
import { jobFailureLogFields, LearningError, errorReasonCode } from './errors';
import { resolveLearningRuntime } from './runtime';
import { logger as sharedLogger, type Logger } from '../../shared/logger';

export const LEARNING_TICK_MAX_PROJECTS = 20;
export const LEARNING_TICK_BUDGET_MS = 45_000;
export const LEARNING_TICK_PER_PROJECT_MS = 10_000;

export type LearningTickOptions = {
  now?: Date;
  maxProjects?: number;
  budgetMs?: number;
  perProjectMs?: number;
  deadlineAt?: Date;
  wallNow?: () => number;
  logger?: Logger;
  /** Test seam: replace the per-project analysis runner. */
  runProject?: (
    db: Db,
    projectId: string,
    options: WeeklyAnalysisOptions,
  ) => Promise<WeeklyAnalysisView | null>;
};

export type LearningTickResult = {
  projectsSelected: number;
  projectsProcessed: number;
  projectsSkipped: number;
  projectsFailed: number;
  deferred: number;
  durationMs: number;
};

function withTimeout<T>(work: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new LearningError('INVALID_INPUT', `${label} timed out.`));
    }, timeoutMs);
    const unref = (timer as unknown as { unref?: () => void }).unref;
    if (typeof unref === 'function') unref.call(timer);
    work.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export async function drainLearningTick(
  db: Db,
  options: LearningTickOptions = {},
): Promise<LearningTickResult> {
  const runtime = resolveLearningRuntime(db);
  const at = options.now ?? runtime.now();
  const log = options.logger ?? runtime.logger ?? sharedLogger;
  const wallNow = options.wallNow ?? runtime.wallNow;
  const maxProjects = Math.min(
    LEARNING_TICK_MAX_PROJECTS,
    Math.max(1, Math.trunc(options.maxProjects ?? LEARNING_TICK_MAX_PROJECTS)),
  );
  const budgetFromOption = Math.min(
    LEARNING_TICK_BUDGET_MS,
    Math.max(0, Math.trunc(options.budgetMs ?? LEARNING_TICK_BUDGET_MS)),
  );
  const deadlineBudget =
    options.deadlineAt === undefined
      ? budgetFromOption
      : Math.min(budgetFromOption, Math.max(0, options.deadlineAt.getTime() - at.getTime()));
  const budgetMs = deadlineBudget;
  const perProjectMs = Math.min(
    LEARNING_TICK_PER_PROJECT_MS,
    Math.max(1, Math.trunc(options.perProjectMs ?? LEARNING_TICK_PER_PROJECT_MS)),
  );
  const startedWall = wallNow();
  const elapsed = (): number => Math.max(0, wallNow() - startedWall);

  const rows = await db
    .select({
      projectId: projects.projectId,
      ownerId: projects.ownerId,
      autonomyMode: projects.autonomyMode,
      lifecycle: lifecycleStates.state,
    })
    .from(projects)
    .innerJoin(lifecycleStates, eq(lifecycleStates.projectId, projects.projectId))
    .where(
      and(
        eq(lifecycleStates.state, 'Active'),
        inArray(projects.autonomyMode, ['Assisted', 'Autonomous']),
      ),
    )
    .orderBy(asc(projects.createdAt), asc(projects.projectId))
    .limit(maxProjects);

  const runProject =
    options.runProject ?? ((targetDb: Db, projectId: string, runOptions: WeeklyAnalysisOptions) => runWeeklyAnalysis(targetDb, projectId, runOptions));

  let processed = 0;
  let skipped = 0;
  let failed = 0;
  let deferred = 0;
  let index = 0;
  for (; index < rows.length; index += 1) {
    if (elapsed() >= budgetMs) {
      deferred = rows.length - index;
      break;
    }
    const row = rows[index]!;
    try {
      const result = await withTimeout(
        runProject(db, row.projectId, {
          now: at,
          trigger: 'tick',
          ownerId: row.ownerId,
          logger: log,
        }),
        perProjectMs,
        'learning_weekly_analysis',
      );
      if (result === null) skipped += 1;
      else processed += 1;
    } catch (error) {
      failed += 1;
      log.error('learning.job_failed', jobFailureLogFields(errorReasonCode(error)));
    }
  }
  if (deferred === 0 && index < rows.length) deferred = rows.length - index;

  return {
    projectsSelected: rows.length,
    projectsProcessed: processed,
    projectsSkipped: skipped,
    projectsFailed: failed,
    deferred,
    durationMs: elapsed(),
  };
}
