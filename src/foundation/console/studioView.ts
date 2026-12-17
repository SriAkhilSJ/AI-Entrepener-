import type { Db } from '../db/client';
import type { OwnerSession } from '../auth/owner-session';
import { latestPassedEvaluation, listItems, listPlans } from '../content/contentRepo';
import { listReviewItems } from '../content/reviewDesk';
import { listJobs } from '../jobs/store';
import { readConnectionDisplay } from '../instagram/connection';
import { projectRepo, requireOwnedProject } from '../project/repo';
import { dataOr, safeSection } from './sections';
import { truncatePreview } from './format';
import type { StudioItemView, StudioView } from './types';

export type StudioDeps = {
  project: () => Promise<{ projectId: string; name: string; lifecycle: string } | null>;
  plans: () => Promise<Awaited<ReturnType<typeof listPlans>>>;
  items: () => Promise<Awaited<ReturnType<typeof listItems>>>;
  reviewItems: () => Promise<Awaited<ReturnType<typeof listReviewItems>>>;
  jobs: () => Promise<Awaited<ReturnType<typeof listJobs>>>;
  evaluation: (contentItemId: string) => Promise<Awaited<ReturnType<typeof latestPassedEvaluation>>>;
  connection: () => Promise<Awaited<ReturnType<typeof readConnectionDisplay>>>;
};

export function defaultStudioDeps(db: Db, owner: OwnerSession, projectId: string, now: () => Date): StudioDeps {
  return {
    project: async () => {
      const project = await projectRepo(owner.ownerId, { db, now }).get(projectId as never);
      return project ? { projectId: project.projectId, name: project.name, lifecycle: project.lifecycle } : null;
    },
    plans: () => listPlans(db, projectId, { limit: 5 }),
    items: () => listItems(db, projectId, { limit: 30 }),
    reviewItems: () => listReviewItems(db, projectId, { kind: 'content', limit: 50 }),
    jobs: () => listJobs(db, projectId, { limit: 50 }),
    evaluation: (contentItemId) => latestPassedEvaluation(db, projectId, contentItemId),
    connection: () => readConnectionDisplay(db, projectId),
  };
}

export async function readStudioView(
  db: Db,
  owner: OwnerSession,
  projectId: string,
  options: { now?: () => Date; deps?: Partial<StudioDeps> } = {},
): Promise<StudioView> {
  await requireOwnedProject(db, owner.ownerId, projectId);
  const now = options.now ?? (() => new Date());
  const deps: StudioDeps = { ...defaultStudioDeps(db, owner, projectId, now), ...options.deps };

  const [projectSection, plansSection, itemsSection, reviewsSection, jobsSection, connectionSection] =
    await Promise.all([
      safeSection('project', () => deps.project()),
      safeSection('plans', () => deps.plans()),
      safeSection('items', () => deps.items()),
      safeSection('reviewItems', () => deps.reviewItems()),
      safeSection('jobs', () => deps.jobs()),
      safeSection('connection', () => deps.connection()),
    ]);

  const items = dataOr(itemsSection, []);
  const reviews = dataOr(reviewsSection, []);
  const jobs = dataOr(jobsSection, []);
  const evaluations = await Promise.all(
    items.map((item) => deps.evaluation(item.contentItemId).catch(() => null)),
  );
  const reviewBySubject = new Map(reviews.map((r) => [r.subjectId, r]));

  const cards: StudioItemView[] = items.map((item, index) => {
    const review = reviewBySubject.get(item.contentItemId) ?? null;
    const renderJob = jobs.find(
      (job) =>
        job.kind === 'content_render' &&
        job.payload &&
        (job.payload['contentItemId'] === item.contentItemId || String(job.payload['renderId'] ?? '') !== ''),
    );
    const evaluation = evaluations[index];
    let renderStatus: string | null = null;
    let failureReason: string | null = null;
    if (renderJob) {
      renderStatus = renderJob.status;
      failureReason = renderJob.lastError ?? null;
    }
    const state = item.state;
    const mediaId = item.format === 'reel' ? item.media[0]?.mediaId ?? null : null;
    const plan = item.reelPlan;
    return {
      contentItemId: item.contentItemId,
      format: item.format,
      status: state,
      captionPreview: truncatePreview(item.caption, 160),
      objective: item.objective,
      reviewItemId: review?.itemId ?? null,
      reviewState: review?.state ?? null,
      renderStatus,
      failureReason,
      evaluation: evaluation
        ? {
            passed: evaluation.passed,
            quality: evaluation.quality,
            failureReasons: evaluation.failureReasons,
          }
        : null,
      openHref: review ? `/console/approvals?item=${review.itemId}` : null,
      previewUrl:
        mediaId === null
          ? null
          : `/api/console/studio/media/${encodeURIComponent(mediaId)}?projectId=${encodeURIComponent(projectId)}`,
      reel: plan
        ? {
            hook: plan.hook,
            durationSec: plan.durationSec,
            scenes: plan.scenes.length,
            disclosure:
              typeof plan.fictionalDisclosure === 'string' ? plan.fictionalDisclosure : null,
          }
        : null,
    };
  });

  const project = dataOr(projectSection, null);
  const connection = dataOr(connectionSection, null);
  const lastJob = jobs[0] ?? null;
  const reelJob = jobs.find((job) => job.kind === 'reel.generate') ?? null;

  return {
    project: project ?? { projectId, name: 'Project', lifecycle: 'Unknown' },
    items: cards,
    lastRunStatus: lastJob ? `${lastJob.kind}: ${lastJob.status}` : null,
    lastReelJob: reelJob
      ? { jobId: reelJob.jobId, status: reelJob.status, lastError: reelJob.lastError }
      : null,
    canRun: (project?.lifecycle ?? '') !== 'Paused',
    banners: {
      paused: project?.lifecycle === 'Paused',
      disconnected: connection !== null && connection.state !== 'connected',
    },
    sections: {
      project: projectSection,
      plans: plansSection,
      items: itemsSection,
      reviewItems: reviewsSection,
      jobs: jobsSection,
      connection: connectionSection,
    },
  };
}
