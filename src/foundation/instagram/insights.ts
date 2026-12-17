/**
 * U5 insight service: native account/media readings stored with source
 * separation, deterministic dedupeKey, chunked writes (<=500 rows/tx) and C7
 * MetricsPort facts. U5 never writes /go clicks (U6 ClickOut owns them).
 */

import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { appendAudit } from '../audit/writer';
import { transaction, type Db, type Tx } from '../db/client';
import {
  insightSnapshots,
  type InsightSource,
  type InsightSnapshotRow,
} from '../db/u5-schema';
import { scope } from '../db/tenancy';
import { enqueue, JobError, type Job } from '../jobs/store';
import { runNext, type RunnerOptions, type RunResult } from '../jobs/runner';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import type { MetricsFactKind, MetricsPort } from '../brain/metricsPort';
import { requireConnected } from './connection';
import { InstagramError } from './errors';
import {
  asRecord,
  insightDedupeKey,
  listInsightSnapshots,
  requireUuid,
  validateMetricMap,
} from './repo';
import { resolveInstagramDeps, type ResolvedInstagramRuntime } from './runtime';
import type { InsightRow } from './client';

export { listInsightSnapshots };
export const INSIGHT_CHUNK_SIZE = 500;

export type InsightOptions = {
  now?: () => Date;
  logger?: Logger;
  metricsPort?: MetricsPort;
  actor?: 'owner' | 'system' | 'worker';
};

export type StoreInsightsInput = {
  projectId: string;
  since?: string;
  rows: InsightRow[];
};

export type StoreInsightsResult = {
  recorded: number;
  duplicates: number;
  snapshots: InsightSnapshotRow[];
};

function factId(preimage: string): string {
  return createHash('sha256').update(preimage).digest('hex');
}

function kindForMetric(metricKey: string): MetricsFactKind {
  if (metricKey === 'reach') return 'reach';
  if (metricKey === 'impressions') return 'impression';
  if (metricKey === 'comments') return 'comment';
  return 'impression';
}

export async function storeInsightSnapshots(
  db: Db,
  projectIdRaw: string,
  rows: InsightRow[],
  options: InsightOptions = {},
): Promise<StoreInsightsResult> {
  const projectId = scope(projectIdRaw).projectId;
  const now = options.now ?? (() => new Date());
  const at = now();
  const logger = options.logger ?? sharedLogger;
  const metricsPort = options.metricsPort;
  let recorded = 0;
  let duplicates = 0;
  const stored: InsightSnapshotRow[] = [];

  for (let start = 0; start < rows.length; start += INSIGHT_CHUNK_SIZE) {
    const chunk = rows.slice(start, start + INSIGHT_CHUNK_SIZE);
    for (const raw of chunk) {
      if (raw.level !== 'account' && raw.level !== 'media') {
        throw new InstagramError('INVALID_INPUT', 'Insight level must be account or media.', {
          field: 'level',
        });
      }
      if (raw.source !== 'instagram_native_insight' && raw.source !== 'instagram_story_link_click') {
        throw new InstagramError('INVALID_INPUT', 'Unsupported insight source.', {
          field: 'source',
        });
      }
      const actualPublicationId =
        raw.level === 'account'
          ? null
          : typeof raw.publicationId === 'string' && raw.publicationId.trim() !== ''
            ? raw.publicationId
            : null;
      if (raw.level === 'media' && actualPublicationId === null) {
        throw new InstagramError('INVALID_INPUT', 'A media insight needs a publicationId.', {
          field: 'publicationId',
        });
      }
      if (raw.level === 'account' && raw.publicationId) {
        throw new InstagramError('INVALID_INPUT', 'An account insight must not name a publication.', {
          field: 'publicationId',
        });
      }
      const metrics = validateMetricMap(raw.metrics);
      const windowStart = new Date(raw.windowStart);
      const windowEnd = new Date(raw.windowEnd);
      if (
        Number.isNaN(windowStart.getTime()) ||
        Number.isNaN(windowEnd.getTime()) ||
        windowEnd <= windowStart
      ) {
        throw new InstagramError('INVALID_INPUT', 'Insight window must have windowEnd after windowStart.', {
          field: 'windowStart',
        });
      }
      const dedupeKey = insightDedupeKey({
        projectId,
        level: raw.level,
        source: raw.source,
        providerObjectId: raw.providerObjectId ?? null,
        windowStart: windowStart.toISOString(),
        windowEnd: windowEnd.toISOString(),
      });
      const fetchedAt = raw.fetchedAt ? new Date(raw.fetchedAt) : at;
      const inserted = await transaction(async (tx) => {
        const [row] = await tx
          .insert(insightSnapshots)
          .values({
            projectId,
            level: raw.level,
            publicationId: actualPublicationId,
            providerObjectId: raw.providerObjectId ?? null,
            source: raw.source as InsightSource,
            metrics,
            windowStart,
            windowEnd,
            fetchedAt: Number.isNaN(fetchedAt.getTime()) ? at : fetchedAt,
            dedupeKey,
          })
          .onConflictDoNothing({ target: insightSnapshots.dedupeKey })
          .returning();
        if (!row) return null;
        await appendAudit(tx as unknown as Db, {
          projectId,
          actor: options.actor ?? 'system',
          action: 'instagram.insight_recorded',
          subjectKind: 'instagram_insight_snapshot',
          subjectId: row.snapshotId,
          details: {
            level: row.level,
            source: row.source,
            windowStart: windowStart.toISOString(),
            windowEnd: windowEnd.toISOString(),
          },
          occurredAt: at,
        });
        return row;
      });
      if (!inserted) {
        duplicates += 1;
        continue;
      }
      recorded += 1;
      stored.push(inserted);
      if (metricsPort) {
        for (const [metricKey, value] of Object.entries(metrics)) {
          await metricsPort.recordFact({
            factId: factId(`fact:ig-insight:v1:${dedupeKey}:${metricKey}`),
            projectId,
            kind: kindForMetric(metricKey),
            occurredAt: windowEnd.toISOString(),
            payload: {
              snapshotId: inserted.snapshotId,
              level: inserted.level,
              source: inserted.source,
              metricKey,
              value,
              windowStart: windowStart.toISOString(),
              windowEnd: windowEnd.toISOString(),
              ...(inserted.publicationId ? { publicationId: inserted.publicationId } : {}),
              ...(inserted.providerObjectId ? { providerObjectId: inserted.providerObjectId } : {}),
            },
          });
        }
      }
    }
  }

  logger.info('instagram.insights', {
    projectId,
    snapshotsRecorded: recorded,
    duplicatesSkipped: duplicates,
    durationMs: 30,
  });
  return { recorded, duplicates, snapshots: stored };
}

export async function startInsightPull(
  db: Db,
  input: { projectId: string; since: string },
  options: InsightOptions = {},
): Promise<{ job: Job }> {
  const projectId = scope(input.projectId).projectId;
  const now = options.now ?? (() => new Date());
  const at = now();
  requireConnected(db, projectId);
  if (typeof input.since !== 'string' || Number.isNaN(new Date(input.since).getTime())) {
    throw new InstagramError('INVALID_INPUT', 'since must be a valid timestamp.', { field: 'since' });
  }
  const job = await enqueue(
    db,
    projectId,
    { kind: 'instagram_insights', payload: { since: new Date(input.since).toISOString() } },
    { now },
  );
  await appendAudit(db, {
    projectId,
    actor: options.actor ?? 'owner',
    action: 'instagram.insights_queued',
    subjectKind: 'project',
    subjectId: projectId,
    details: { jobId: job.jobId, since: new Date(input.since).toISOString() },
    occurredAt: at,
  });
  return { job };
}

export async function executeInsightsJob(
  db: Db,
  job: Job,
  deps: ResolvedInstagramRuntime,
  options: InsightOptions = {},
): Promise<{ recorded: number; duplicates: number }> {
  const projectId = scope(job.projectId).projectId;
  const since = job.payload.since;
  if (typeof since !== 'string' || Number.isNaN(new Date(since).getTime())) {
    throw new JobError('INVALID_PAYLOAD', 'Malformed instagram_insights payload.');
  }
  requireConnected(db, projectId);
  const rows = await deps.client.fetchInsights(projectId, since);
  const result = await storeInsightSnapshots(db, projectId, rows, {
    ...options,
    now: options.now ?? deps.now,
    logger: options.logger ?? deps.logger,
    metricsPort: options.metricsPort ?? deps.metricsPort,
    actor: options.actor ?? 'worker',
  });
  return { recorded: result.recorded, duplicates: result.duplicates };
}

export async function runNextInsightsJob(
  db: Db,
  options: RunnerOptions = {},
): Promise<RunResult<{ recorded: number; duplicates: number }> | null> {
  return runNext(
    db,
    async (job) => executeInsightsJob(db, job, resolveInstagramDeps(db)),
    { ...options, kind: options.kind ?? 'instagram_insights' },
  );
}

export const pullInsights = startInsightPull;
export const runNextInsightPullJob = runNextInsightsJob;
