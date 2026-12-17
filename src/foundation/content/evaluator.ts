/**
 * The pre-approval quality evaluation gate (BR4.4, FR5.4, NFR19.5).
 *
 * One `ProviderHub.complete` capability `reasoning` call scores the current
 * content version on hook, relevance, brand, quality and CTA (each 0..1). A
 * passing evaluation (all five at or above the rubric threshold, default 0.6)
 * records the ContentEvaluation and moves the item to Ready. A failed or
 * malformed evaluation records failureReasons (when all five criteria are
 * present), keeps the item in Draft and refuses with `EVALUATION_FAILED`.
 *
 * Logs carry ids, scores, provider/model/cost and duration only — never the
 * caption or a provider key.
 */

import { and, eq, inArray } from 'drizzle-orm';

import { appendAudit } from '../audit/writer';
import { transaction, type Db, type Tx } from '../db/client';
import type { AuditActor } from '../db/schema';
import { approvals, reviewItems } from '../db/u4-schema';
import { scope } from '../db/tenancy';
import type { ProviderHub } from '../provider/hub';
import { ProviderError } from '../provider/types';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import {
  CONTENT_RUBRIC_VERSION,
  DEFAULT_EVALUATION_THRESHOLD,
  ContentError,
  RUBRIC_FIELDS,
  getItem,
  recordEvaluation,
  updateItemState,
  type ContentEvaluation,
  type EvaluationScores,
} from './contentRepo';

type Handle = Db | Tx;

/**
 * A failed evaluation of the current version/hash supersedes any Waiting or
 * Approved ReviewItem for that exact version/hash and invalidates its active
 * approvals, so the item leaves the queue and states stay coherent (item Draft,
 * review Superseded, approval Invalidated).
 */
async function supersedeReviewItemsForFailedEvaluation(
  tx: Handle,
  projectId: string,
  item: { contentItemId: string; version: number; contentHash: string },
  at: Date,
): Promise<void> {
  const rows = await tx
    .select({ itemId: reviewItems.itemId })
    .from(reviewItems)
    .where(
      and(
        eq(reviewItems.projectId, projectId),
        eq(reviewItems.kind, 'content'),
        eq(reviewItems.subjectId, item.contentItemId),
        eq(reviewItems.version, item.version),
        eq(reviewItems.contentHash, item.contentHash),
        inArray(reviewItems.state, ['Waiting', 'Approved']),
      ),
    )
    .orderBy(reviewItems.itemId)
    .for('update');
  if (rows.length === 0) return;
  const ids = rows.map((row) => row.itemId);
  await tx
    .update(reviewItems)
    .set({ state: 'Superseded', held: false, rejectionReason: null, updatedAt: at })
    .where(and(eq(reviewItems.projectId, projectId), inArray(reviewItems.itemId, ids)));
  await tx
    .update(approvals)
    .set({ state: 'Invalidated', invalidatedAt: at })
    .where(
      and(
        eq(approvals.projectId, projectId),
        inArray(approvals.itemId, ids),
        eq(approvals.state, 'Active'),
      ),
    );
}

export { CONTENT_RUBRIC_VERSION, DEFAULT_EVALUATION_THRESHOLD };
export const RUBRIC_VERSION = CONTENT_RUBRIC_VERSION;
export const DEFAULT_THRESHOLD = DEFAULT_EVALUATION_THRESHOLD;
export const DEFAULT_EVALUATION_COST_CEILING_MINOR = 1000;

export type EvaluationResult = ContentEvaluation & {
  provider: string;
  model: string;
  costActualMinor: number;
};

export type EvaluateOptions = {
  threshold?: number;
  rubricVersion?: string;
  now?: () => Date;
  logger?: Logger;
  actor?: AuditActor;
  costCeilingMinor?: number;
  qualityTarget?: 'best' | 'good';
  operationRef?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function scoreFromValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (isRecord(value)) {
    const score = value['score'];
    if (typeof score === 'number' && Number.isFinite(score)) return score;
  }
  return null;
}

type ParsedCriteria = {
  scores: Partial<EvaluationScores>;
  failureReasons: string[];
};

export function parseCriteriaOutput(output: unknown): ParsedCriteria {
  const root = isRecord(output) ? output : {};
  const candidate = isRecord(root['criteria'])
    ? root['criteria']
    : isRecord(root['scores'])
      ? root['scores']
      : root;
  const scores: Partial<EvaluationScores> = {};
  const failureReasons: string[] = [];
  for (const field of RUBRIC_FIELDS) {
    const raw = candidate[field];
    if (raw === undefined || raw === null) {
      failureReasons.push(`MISSING_${field.toUpperCase()}`);
      continue;
    }
    const score = scoreFromValue(raw);
    if (score === null || score < 0 || score > 1) {
      failureReasons.push(`INVALID_${field.toUpperCase()}`);
      continue;
    }
    scores[field] = score;
  }
  return { scores, failureReasons };
}

function failureCodeFromError(error: unknown): string {
  if (error instanceof ContentError) return error.code;
  if (error instanceof ProviderError) return error.code;
  if (error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string') {
    const code = (error as { code: string }).code;
    if (/^[A-Z0-9_]{1,48}$/.test(code)) return code;
  }
  return 'EVALUATION_FAILED';
}

export async function evaluateItem(
  db: Handle,
  rawProjectId: string,
  contentItemId: string,
  hub: ProviderHub,
  options: EvaluateOptions = {},
): Promise<EvaluationResult> {
  const projectId = scope(rawProjectId).projectId;
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'system';
  const log = options.logger ?? sharedLogger;
  const threshold = options.threshold ?? DEFAULT_EVALUATION_THRESHOLD;
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    throw new ContentError('INVALID_INPUT', 'threshold must be between 0 and 1.', {
      field: 'threshold',
    });
  }
  const rubricVersion =
    options.rubricVersion === undefined
      ? CONTENT_RUBRIC_VERSION
      : options.rubricVersion.trim();
  if (rubricVersion === '') {
    throw new ContentError('INVALID_INPUT', 'rubricVersion must not be blank.', {
      field: 'rubricVersion',
    });
  }

  const item = await getItem(db, projectId, contentItemId);
  if (!item) {
    throw new ContentError('NOT_FOUND', 'That content item was not found in this project.', {
      field: 'contentItemId',
    });
  }

  const operationRef =
    options.operationRef ??
    `content:evaluate:${item.contentItemId}:v${item.version}:${item.contentHash.slice(0, 12)}`;

  const startedAt = Date.now();
  let response: Awaited<ReturnType<ProviderHub['complete']>>;
  try {
    response = await hub.complete({
      projectId,
      capability: 'reasoning',
      operationRef,
      qualityTarget: options.qualityTarget ?? 'best',
      costCeilingMinor: options.costCeilingMinor ?? DEFAULT_EVALUATION_COST_CEILING_MINOR,
      input: {
        contentItemId: item.contentItemId,
        version: item.version,
        contentHash: item.contentHash,
        format: item.format,
        objective: item.objective,
        caption: item.caption,
        media: item.media,
        ...(item.reelPlan === null || item.reelPlan === undefined ? {} : { reelPlan: item.reelPlan }),
        isAffiliate: item.isAffiliate,
        disclosure: item.disclosure,
        ...(item.firstComment === null ? {} : { firstComment: item.firstComment }),
        ...(item.locationId === null ? {} : { locationId: item.locationId }),
        ...(item.linkUrl === null ? {} : { linkUrl: item.linkUrl }),
      },
    });
  } catch (error) {
    const failureReason = failureCodeFromError(error);
    try {
      await transaction(async (tx) => {
        if (item.state !== 'Draft') {
          await updateItemState(tx, projectId, item.contentItemId, 'Draft', {
            now,
            actor,
            audit: false,
          });
        }
        await supersedeReviewItemsForFailedEvaluation(tx, projectId, item, now());
        await appendAudit(tx, {
          projectId,
          actor,
          action: 'content.evaluation_failed',
          subjectKind: 'content_item',
          subjectId: item.contentItemId,
          details: {
            contentItemId: item.contentItemId,
            version: item.version,
            contentHash: item.contentHash,
            passed: false,
            failureReasons: [failureReason],
            rubricVersion,
          },
          occurredAt: now(),
        });
      }, db);
    } catch {
      // The provider error is the primary failure; the Draft state is already safe.
    }
    log.warn('content.evaluate', {
      projectId,
      contentItemId: item.contentItemId,
      version: item.version,
      contentHash: item.contentHash,
      passed: false,
      code: failureReason,
      failureReasons: [failureReason],
      durationMs: Date.now() - startedAt,
    });
    throw error;
  }

  const durationMs = Date.now() - startedAt;
  const provider = response.provider;
  const model = response.model;
  const costActualMinor = response.costActualMinor;
  const parsed = parseCriteriaOutput(response.output);

  if (parsed.failureReasons.length > 0) {
    try {
      await transaction(async (tx) => {
        if (item.state !== 'Draft') {
          await updateItemState(tx, projectId, item.contentItemId, 'Draft', {
            now,
            actor,
            audit: false,
          });
        }
        await supersedeReviewItemsForFailedEvaluation(tx, projectId, item, now());
        await appendAudit(tx, {
          projectId,
          actor,
          action: 'content.evaluation_failed',
          subjectKind: 'content_item',
          subjectId: item.contentItemId,
          details: {
            contentItemId: item.contentItemId,
            version: item.version,
            contentHash: item.contentHash,
            passed: false,
            failureReasons: parsed.failureReasons,
            rubricVersion,
            provider,
            model,
            costActualMinor,
            durationMs,
          },
          occurredAt: now(),
        });
      }, db);
    } catch {
      // Keep the refusal below as the observable outcome.
    }
    const { scores } = parsed;
    log.warn('content.evaluate', {
      projectId,
      contentItemId: item.contentItemId,
      version: item.version,
      contentHash: item.contentHash,
      passed: false,
      code: 'EVALUATION_FAILED',
      hook: scores.hook ?? null,
      relevance: scores.relevance ?? null,
      brand: scores.brand ?? null,
      quality: scores.quality ?? null,
      cta: scores.cta ?? null,
      failureReasons: parsed.failureReasons,
      provider,
      model,
      costActualMinor,
      durationMs,
    });
    throw new ContentError(
      'EVALUATION_FAILED',
      `The evaluation response is missing or has invalid criteria: ${parsed.failureReasons.join(', ')}.`,
      { details: { failureReasons: parsed.failureReasons }, failureReasons: parsed.failureReasons },
    );
  }

  const scores: EvaluationScores = {
    hook: parsed.scores.hook!,
    relevance: parsed.scores.relevance!,
    brand: parsed.scores.brand!,
    quality: parsed.scores.quality!,
    cta: parsed.scores.cta!,
  };
  const passed = RUBRIC_FIELDS.every((field) => scores[field] >= threshold);
  const failureReasons = passed
    ? []
    : RUBRIC_FIELDS.filter((field) => scores[field] < threshold).map(
        (field) => `LOW_${field.toUpperCase()}`,
      );

  const evaluated = await transaction(async (tx) => {
    const evaluation = await recordEvaluation(
      tx,
      projectId,
      {
        contentItemId: item.contentItemId,
        version: item.version,
        contentHash: item.contentHash,
        criteria: scores,
        passed,
        failureReasons,
        rubricVersion,
        threshold,
      },
      { now, actor, audit: false },
    );
    await updateItemState(
      tx,
      projectId,
      item.contentItemId,
      passed ? 'Ready' : 'Draft',
      { now, actor, audit: false },
    );
    if (!passed) {
      await supersedeReviewItemsForFailedEvaluation(tx, projectId, item, now());
    }
    await appendAudit(tx, {
      projectId,
      actor,
      action: passed ? 'content.evaluated' : 'content.evaluation_failed',
      subjectKind: 'content_item',
      subjectId: item.contentItemId,
      details: {
        evaluationId: evaluation.evaluationId,
        contentItemId: item.contentItemId,
        version: item.version,
        contentHash: item.contentHash,
        passed,
        failureReasons,
        rubricVersion,
        provider,
        model,
        costActualMinor,
        durationMs,
      },
      occurredAt: now(),
    });
    return evaluation;
  }, db);

  if (passed) {
    log.info('content.evaluate', {
      projectId,
      contentItemId: item.contentItemId,
      version: item.version,
      contentHash: item.contentHash,
      passed: true,
      hook: scores.hook,
      relevance: scores.relevance,
      brand: scores.brand,
      quality: scores.quality,
      cta: scores.cta,
      failureReasons: [],
      provider,
      model,
      costActualMinor,
      durationMs,
    });
  } else {
    log.warn('content.evaluate', {
      projectId,
      contentItemId: item.contentItemId,
      version: item.version,
      contentHash: item.contentHash,
      passed: false,
      code: 'EVALUATION_FAILED',
      hook: scores.hook,
      relevance: scores.relevance,
      brand: scores.brand,
      quality: scores.quality,
      cta: scores.cta,
      failureReasons,
      provider,
      model,
      costActualMinor,
      durationMs,
    });
  }

  if (!passed) {
    throw new ContentError(
      'EVALUATION_FAILED',
      `The evaluation failed the rubric: ${failureReasons.join(', ')}.`,
      {
        details: {
          failureReasons,
          evaluationId: evaluated.evaluationId,
        },
        failureReasons,
      },
    );
  }

  return { ...evaluated, provider, model, costActualMinor };
}
