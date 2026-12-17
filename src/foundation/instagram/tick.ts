/**
 * Bounded U5 job drain. The 20 s / 10-job claim cutoff stops claiming new jobs;
 * an in-flight provider call is bounded by its own 30 s client timeout.
 */

import type { Db } from '../db/client';
import { runNextPublishJob } from './publication';
import { runNextDmJob } from './dm';
import { runNextInsightsJob } from './insights';
import type { RunnerOptions } from '../jobs/runner';

export type DrainOptions = RunnerOptions & {
  maxJobs?: number;
  maxDurationMs?: number;
  now?: () => Date;
};

export type DrainResult = {
  jobsRun: number;
  outcomes: Record<string, number>;
};

export async function drainInstagramJobs(db: Db, options: DrainOptions = {}): Promise<DrainResult> {
  const maxJobs = options.maxJobs ?? 10;
  const maxDurationMs = options.maxDurationMs ?? 15_000;
  const now = options.now ?? (() => new Date());
  const started = now().getTime();
  let jobsRun = 0;
  const outcomes: Record<string, number> = {};

  while (jobsRun < maxJobs && now().getTime() - started < maxDurationMs) {
    const publish = await runNextPublishJob(db, options);
    if (publish) {
      jobsRun += 1;
      outcomes[publish.outcome] = (outcomes[publish.outcome] ?? 0) + 1;
      continue;
    }
    const dm = await runNextDmJob(db, options);
    if (dm) {
      jobsRun += 1;
      outcomes[dm.outcome] = (outcomes[dm.outcome] ?? 0) + 1;
      continue;
    }
    const insights = await runNextInsightsJob(db, options);
    if (insights) {
      jobsRun += 1;
      outcomes[insights.outcome] = (outcomes[insights.outcome] ?? 0) + 1;
      continue;
    }
    break;
  }
  return { jobsRun, outcomes };
}
