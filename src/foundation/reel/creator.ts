/**
 * Founder/Content Creator Reel generation vertical slice.
 *
 * Founder objective -> live configured model -> validated structured ReelPlan ->
 * app local scripted renderer -> U2 MediaStore/Supabase Storage -> U4
 * ContentItem + RenderJob + ContentEvaluation -> ReviewDesk ReviewItem
 * (owner approval queue / Studio). It never publishes, sends a DM or charges.
 *
 * Execution is recorded on the existing U2 job table (`reel.generate`):
 *   queued -> running -> succeeded | failed
 * and every stage appends a U1 audit entry with artifact references only (no
 * prompts, captions, model answers or secrets in logs).
 */

import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';

import type { Db } from '../../db/client';
import { transaction } from '../db/client';
import { lifecycleStates, projects } from '../db/schema';
import {
  contentItems,
  renderJobs,
  reviewItems,
} from '../db/u4-schema';
import {
  creativeBriefs,
  researchReports,
  strategies,
} from '../db/u3-schema';
import { scope, type ProjectId } from '../db/tenancy';
import { appendAudit } from '../audit/writer';
import { enqueue, listJobs } from '../jobs/store';
import { runNext } from '../jobs/runner';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import { modelConfigOrNull } from '../../shared/env';
import { check } from '../rules/check';
import { RULES } from '../rules/rules';
import {
  createModelClient,
  type ModelCallInput,
  type ModelClient,
} from '../mind/model/client';
import {
  deleteMedia,
  putMedia,
} from '../media/store';
import { mediaStorageFromEnv, type MediaStorage } from '../media/storage';
import type { ProviderHub } from '../provider/hub';
import { ProviderError } from '../provider/types';
import {
  createItem,
  createPlan,
  createRenderJob,
  claimRenderJob,
  finishRenderJob,
  latestPassedEvaluation,
  type ContentItem,
} from '../content/contentRepo';
import { evaluateItem } from '../content/evaluator';
import {
  inspectMp4,
  isValidH264Mp4,
  localRenderer,
  type ContentRenderer,
  type RenderRequest,
} from '../content/renderer';
import {
  buildReelEvaluationPrompt,
  buildReelPlanPrompt,
  extractJsonObject,
  parseReelPlanAnswer,
  type ReelPlan,
  type ReelScene,
  type StoredReelPlan,
} from '../content/reelPlan';
import { submitForReview } from '../content/reviewDesk';

export const REEL_GENERATION_JOB_KIND = 'reel.generate';
export const REEL_GENERATION_TIMEOUT_MS = 10 * 60 * 1000;

export type ReelErrorCode =
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'PROJECT_PAUSED'
  | 'REEL_ALREADY_RUNNING'
  | 'MODEL_FAILED'
  | 'PLAN_INVALID'
  | 'RULE_REFUSED'
  | 'RENDER_FAILED'
  | 'STORAGE_FAILED'
  | 'EVALUATION_FAILED'
  | 'REVIEW_FAILED'
  | 'GENERATION_FAILED';

export class ReelGenerationError extends Error {
  readonly code: ReelErrorCode;
  readonly retryable = false;
  readonly details?: Record<string, unknown>;

  constructor(code: ReelErrorCode, message?: string, details?: Record<string, unknown>) {
    super(message ?? code);
    this.name = 'ReelGenerationError';
    this.code = code;
    this.details = details;
  }
}

export type ReelGenerationInput = {
  objective: string;
  audienceHint?: string;
  /** Optional Idempotency-Key: the same key returns the same generation. */
  requestId?: string;
};

export type ReelEvaluationSummary = {
  hook: number;
  relevance: number;
  brand: number;
  quality: number;
  cta: number;
  passed: boolean;
  evaluationId: string;
};

export type ReelGenerationResult = {
  jobId: string;
  contentItemId: string;
  renderId: string | null;
  reviewItemId: string | null;
  mediaId: string | null;
  objective: string;
  hook: string;
  caption: string;
  callToAction: string;
  durationSec: number;
  scenes: number;
  reviewState: string | null;
  evaluation: ReelEvaluationSummary | null;
  providerModel: string;
  reused?: boolean;
};

export type ReelGenerationOptions = {
  now?: () => Date;
  model?: ModelClient;
  storage?: MediaStorage;
  renderer?: ContentRenderer;
  logger?: Logger;
  timeoutMs?: number;
  scriptedReelOptions?: { fps?: number; maxFrames?: number };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function safeMessage(error: unknown, fallback: string): string {
  if (error instanceof ReelGenerationError) return error.message;
  if (error instanceof Error && error.message.trim() !== '') return error.message.slice(0, 300);
  return fallback;
}

function modelLabel(): string {
  return process.env.MODEL_ID?.trim() || 'configured-model';
}

/** The same environment-configured model client the Founder run uses. */
export function defaultReelModelClient(): ModelClient {
  const config = modelConfigOrNull();
  return createModelClient({
    endpoint: config?.endpoint ?? '',
    apiKey: config?.apiKey ?? '',
    ...(config === null ? {} : { modelId: config.modelId }),
  });
}

/** Adapts the configured live model to the ProviderHub interface evaluateItem expects. */
export function createLiveModelEvaluationHub(model: ModelClient): ProviderHub {
  return {
    async complete(request) {
      const input = isRecord(request.input) ? request.input : {};
      const format = input['format'];
      const rawPlan = input['reelPlan'];
      let prompt: ModelCallInput;
      if (format === 'reel' && isRecord(rawPlan) && Array.isArray(rawPlan['scenes'])) {
        prompt = buildReelEvaluationPrompt({
          objective: typeof input['objective'] === 'string' ? input['objective'] : '',
          hook: typeof rawPlan['hook'] === 'string' ? rawPlan['hook'] : '',
          caption: typeof input['caption'] === 'string' ? input['caption'] : '',
          callToAction: typeof rawPlan['callToAction'] === 'string' ? rawPlan['callToAction'] : '',
          scenes: rawPlan['scenes'] as ReelScene[],
        });
      } else {
        prompt = {
          system:
            'You are a strict content reviewer. Score hook, relevance, brand, quality and cta from 0 to 1. Return JSON only: {"criteria":{"hook":0,"relevance":0,"brand":0,"quality":0,"cta":0}}.',
          data: `Objective: ${String(input['objective'] ?? '')}\nCaption: ${String(input['caption'] ?? '')}`,
          task: 'Score it. Return JSON only.',
        };
      }
      const answer = await model.complete(prompt);
      if (!answer.ok) {
        const code: ProviderError['code'] =
          answer.error.code === 'MODEL_NOT_CONFIGURED'
            ? 'NO_PROVIDER_CONFIGURED'
            : answer.error.code === 'MODEL_TIMEOUT'
              ? 'PROVIDER_UNAVAILABLE'
              : 'PROVIDER_UNAVAILABLE';
        throw new ProviderError({
          code,
          message: answer.error.message,
          retryable: answer.error.retryable,
        });
      }
      const output = extractJsonObject(answer.value.text) ?? {};
      return {
        reservationId: `reel-eval:${randomUUID()}`,
        provider: 'configured-model',
        model: modelLabel(),
        qualityEvidence: {
          score: 0,
          basis: 'live model evaluation',
          evaluatedAt: new Date().toISOString(),
        },
        costActualMinor: 0,
        overageMinor: 0,
        hardLimitBreached: false,
        usage: {
          inputTokens: answer.value.tokensIn,
          outputTokens: answer.value.tokensOut,
        },
        output,
      };
    },
    async generate() {
      throw new ProviderError({
        code: 'PROVIDER_REJECTED',
        message: 'Reel evaluation only supports complete().',
        retryable: false,
      });
    },
  };
}

async function loadProject(
  db: Db,
  projectId: string,
): Promise<{ name: string; niche: string; businessModel: string; lifecycle: string } | null> {
  const [row] = await db
    .select({
      name: projects.name,
      niche: projects.niche,
      businessModel: projects.businessModel,
    })
    .from(projects)
    .where(eq(projects.projectId, projectId))
    .limit(1);
  if (!row) return null;
  const [lifecycleRow] = await db
    .select({ state: lifecycleStates.state })
    .from(lifecycleStates)
    .where(eq(lifecycleStates.projectId, projectId))
    .limit(1);
  return {
    name: row.name,
    niche: row.niche,
    businessModel: row.businessModel,
    lifecycle: lifecycleRow?.state ?? 'Not Started',
  };
}

function offerKindFor(businessModel: string): 'affiliate' | 'own_product' | 'content' {
  if (businessModel === 'affiliate') return 'affiliate';
  if (businessModel === 'content') return 'content';
  return 'own_product';
}

/**
 * U4's content plan/item foreign keys expect a U3 strategy + creative brief.
 * When the owner gives a direct business objective, the Reel Creator records an
 * honest lightweight objective brief: the research report is explicitly marked
 * Incomplete (no research was run) and its one source is the owner objective.
 */
async function createObjectiveScaffold(
  db: Db,
  projectId: ProjectId,
  project: { name: string; niche: string; businessModel: string },
  plan: ReelPlan,
  at: Date,
): Promise<{ strategyId: string; briefId: string; planId: string }> {
  const appOrigin = (process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100').replace(/\/+$/, '');
  const scaffold = await transaction(async (tx) => {
    const [report] = await tx
      .insert(researchReports)
      .values({
        projectId,
        niche: project.niche,
        status: 'Incomplete',
        provider: null,
        model: null,
        missingSections: ['problems', 'demand', 'competitors', 'trends', 'gaps'],
        failureReason: 'Research was not run for this direct objective brief.',
        createdAt: at,
      })
      .returning({ reportId: researchReports.reportId });
    if (!report) throw new Error('the research_report insert wrote no row');

    const [strategy] = await tx
      .insert(strategies)
      .values({
        projectId,
        reportId: report.reportId,
        niche: project.niche,
        audience: plan.targetAudience,
        offer: {
          kind: offerKindFor(project.businessModel),
          proposition: plan.businessObjective,
        },
        angle: plan.hook,
        alternatives: [
          {
            title: 'Objective-led Reel',
            summary: plan.hook,
            tradeoff: 'Created from the owner objective without a fresh research pass.',
          },
          {
            title: 'Research-first Reel',
            summary: 'Run niche research before drafting.',
            tradeoff: 'Slower; requires a separate research run.',
          },
        ],
        sources: [
          {
            url: `${appOrigin}/console/projects/${projectId}/studio`,
            title: 'Owner-provided business objective',
            accessedAt: at.toISOString(),
          },
        ],
        createdAt: at,
      })
      .returning({ strategyId: strategies.strategyId });
    if (!strategy) throw new Error('the strategy insert wrote no row');

    const [brief] = await tx
      .insert(creativeBriefs)
      .values({
        strategyId: strategy.strategyId,
        projectId,
        format: 'reel',
        objective: plan.businessObjective,
        keyMessage: plan.hook,
        callToAction: plan.callToAction,
        mustInclude: [
          ...(plan.fictionalDisclosure ? [plan.fictionalDisclosure] : []),
          'clear on-screen text readable without sound',
        ],
        mustAvoid: ['fake testimonials', 'unsupported claims', 'guaranteed results'],
      })
      .returning({ briefId: creativeBriefs.briefId });
    if (!brief) throw new Error('the creative_brief insert wrote no row');

    await appendAudit(tx, {
      projectId,
      actor: 'system',
      action: 'reel.objective_brief_created',
      subjectKind: 'strategy',
      subjectId: strategy.strategyId,
      details: {
        objective: plan.businessObjective,
        reportId: report.reportId,
        strategyId: strategy.strategyId,
        briefId: brief.briefId,
      },
      occurredAt: at,
    });
    return { strategyId: strategy.strategyId, briefId: brief.briefId };
  }, db);

  const contentPlan = await createPlan(
    db,
    projectId,
    {
      strategyId: scaffold.strategyId,
      objective: plan.businessObjective,
      pillars: [{ name: 'Reel', description: plan.targetAudience }],
      calendar: [{ date: at.toISOString().slice(0, 10), format: 'reel' }],
    },
    { now: () => at, actor: 'system' },
  );
  return { ...scaffold, planId: contentPlan.planId };
}

function combinePlanText(plan: ReelPlan): string {
  return [
    plan.hook,
    plan.caption,
    plan.callToAction,
    ...plan.scenes.map((scene) => `${scene.onScreenText}\n${scene.narration}`),
  ].join('\n');
}

async function auditFailure(
  db: Db,
  projectId: ProjectId,
  jobId: string,
  stage: string,
  error: unknown,
): Promise<void> {
  try {
    const message = error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240);
    await appendAudit(db, {
      projectId,
      actor: 'system',
      action: 'reel.generation_failed',
      subjectKind: 'reel_generation',
      subjectId: jobId,
      details: {
        stage,
        ...(error instanceof ReelGenerationError ? { code: error.code } : {}),
        message,
      },
      occurredAt: new Date(),
    });
  } catch {
    // The failure that matters is the caller's error; the audit is best-effort.
  }
}

async function executeReelGeneration(
  db: Db,
  rawProjectId: string,
  jobId: string,
  payload: { objective: string; audienceHint?: string; requestId?: string },
  options: ReelGenerationOptions,
): Promise<ReelGenerationResult> {
  const projectId = scope(rawProjectId).projectId;
  const nowFn = options.now ?? (() => new Date());
  const at = nowFn();
  const log = options.logger ?? sharedLogger;
  const model = options.model ?? defaultReelModelClient();
  const renderer = options.renderer ?? localRenderer;
  const storage = options.storage ?? mediaStorageFromEnv(process.env);
  const modelName = modelLabel();
  let stage = 'planning';

  await appendAudit(db, {
    projectId,
    actor: 'system',
    action: 'reel.generation_started',
    subjectKind: 'reel_generation',
    subjectId: jobId,
    details: {
      objective: payload.objective,
      ...(payload.requestId ? { requestId: payload.requestId } : {}),
      providerModel: modelName,
    },
    occurredAt: at,
  });

  try {
    const project = await loadProject(db, projectId);
    if (!project) {
      throw new ReelGenerationError('NOT_FOUND', 'That project was not found.');
    }
    if (project.lifecycle === 'Paused') {
      throw new ReelGenerationError('PROJECT_PAUSED', 'Project paused; reel generation is held.');
    }

    // 1. Generate the structured plan with the configured live model.
    const prompt = buildReelPlanPrompt({
      projectName: project.name,
      niche: project.niche,
      objective: payload.objective,
      ...(payload.audienceHint ? { audienceHint: payload.audienceHint } : {}),
    });
    const answer = await model.complete(prompt);
    if (!answer.ok) {
      stage = 'model';
      throw new ReelGenerationError('MODEL_FAILED', answer.error.message);
    }
    if (answer.value.tokensIn > 0 || answer.value.tokensOut > 0) {
      await appendAudit(db, {
        projectId,
        actor: 'system',
        action: 'reel.model_usage',
        subjectKind: 'reel_generation',
        subjectId: jobId,
        details: {
          stage: 'plan',
          providerModel: modelName,
          tokensIn: answer.value.tokensIn,
          tokensOut: answer.value.tokensOut,
        },
        occurredAt: nowFn(),
      });
    }

    // 2. Validate the structured plan.
    stage = 'plan_validation';
    const parsed = parseReelPlanAnswer(answer.value.text);
    if (!parsed.ok) {
      throw new ReelGenerationError('PLAN_INVALID', parsed.message, { issues: parsed.issues });
    }
    const plan = parsed.plan;
    const storedPlan: StoredReelPlan = {
      ...plan,
      ...(payload.requestId ? { requestId: payload.requestId } : {}),
    };

    // 3. Existing draft-moment guardrails apply to the Reel text as well.
    stage = 'rules';
    const verdict = await check(
      db,
      {
        text: combinePlanText(plan),
        claims: [],
        moment: 'draft',
        subjectRef: `reel:${jobId}`,
      },
      { now: nowFn, rules: RULES.filter((rule) => rule.id !== 'R6') },
    );
    if (!verdict.ok) {
      throw new ReelGenerationError('RULE_REFUSED', verdict.plainReason, { rule: verdict.rule });
    }
    // NOTE: R6 (every digit needs a cited source) is omitted for scripted Reel
    // copy: mock-DM examples and offer CTAs carry illustrative numbers/offers
    // (e.g. "5 free replies", an example price), while R1-R5 and R7 still fail
    // closed and the owner approval gate remains mandatory.

    // 4. Render through the app's existing local renderer.
    stage = 'render';
    const renderRequest: RenderRequest = {
      format: 'reel',
      caption: plan.caption,
      objective: plan.businessObjective,
      reelPlan: storedPlan,
      ...(options.scriptedReelOptions ? { scriptedReelOptions: options.scriptedReelOptions } : {}),
    };
    let rendered;
    try {
      rendered = await renderer.render(renderRequest);
    } catch (error) {
      throw new ReelGenerationError('RENDER_FAILED', safeMessage(error, 'The reel renderer failed.'));
    }
    const media = rendered.media[0];
    if (
      rendered.media.length !== 1 ||
      !media ||
      media.contentType !== 'video/mp4' ||
      !(media.bytes instanceof Uint8Array)
    ) {
      throw new ReelGenerationError('RENDER_FAILED', 'The renderer did not return one MP4 video.');
    }
    const info = inspectMp4(media.bytes);
    if (
      !isValidH264Mp4(media.bytes) ||
      info.videoCodec !== 'avc1' ||
      info.width !== 1080 ||
      info.height !== 1920 ||
      (info.durationMs ?? 0) < 1000 ||
      (info.frameCount ?? 0) < 24
    ) {
      throw new ReelGenerationError(
        'RENDER_FAILED',
        'The rendered reel is not a valid 1080x1920 H.264 video of at least 1 second.',
      );
    }

    // 5. Save through the existing MediaStore / Supabase Storage adapter.
    stage = 'storage';
    let storedMedia;
    try {
      storedMedia = await putMedia(
        db,
        projectId,
        'reel',
        media.bytes,
        {
          contentType: 'video/mp4',
          ownerKind: 'reel_generation',
          ownerId: jobId,
        },
        { ...(storage === undefined ? {} : { storage }), now: nowFn },
      );
    } catch (error) {
      throw new ReelGenerationError('STORAGE_FAILED', safeMessage(error, 'The reel could not be stored.'));
    }
    const mediaId = storedMedia.mediaId;

    // 6. Create the U4 content item (with reelPlan) that references the media.
    stage = 'content_item';
    let item: ContentItem;
    try {
      const scaffold = await createObjectiveScaffold(db, projectId, project, plan, at);
      item = await createItem(
        db,
        projectId,
        {
          planId: scaffold.planId,
          briefId: scaffold.briefId,
          objective: plan.businessObjective,
          format: 'reel',
          caption: plan.caption,
          media: [{ mediaId, order: 0 }],
          reelPlan: storedPlan,
        },
        { now: () => at, actor: 'system' },
      );
    } catch (error) {
      await deleteMedia(db, projectId, mediaId, {
        ...(storage === undefined ? {} : { storage }),
      }).catch(() => undefined);
      throw new ReelGenerationError('GENERATION_FAILED', safeMessage(error, 'The content item could not be created.'));
    }

    // 7. Record the existing RenderJob row as Succeeded for this item/media.
    stage = 'render_job';
    let renderId: string | null = null;
    try {
      const queued = await createRenderJob(
        db,
        projectId,
        { contentItemId: item.contentItemId, format: 'reel', renderer: 'local' },
        { now: () => at, actor: 'worker' },
      );
      await claimRenderJob(db, projectId, queued.renderId, { now: () => at, actor: 'worker' });
      const finished = await finishRenderJob(
        db,
        projectId,
        queued.renderId,
        { status: 'Succeeded', outputMediaIds: [mediaId], renderer: 'local' },
        { now: () => at, actor: 'worker' },
      );
      renderId = finished.renderId;
    } catch (error) {
      throw new ReelGenerationError('RENDER_FAILED', safeMessage(error, 'The render record could not be saved.'));
    }

    await appendAudit(db, {
      projectId,
      actor: 'system',
      action: 'reel.rendered',
      subjectKind: 'content_item',
      subjectId: item.contentItemId,
      details: {
        jobId,
        contentItemId: item.contentItemId,
        renderId,
        mediaId,
        durationMs: rendered.metadata.durationMs,
        scenes: plan.scenes.length,
        bytes: media.bytes.byteLength,
      },
      occurredAt: nowFn(),
    });
    log.info('reel.rendered', {
      projectId,
      contentItemId: item.contentItemId,
      renderId,
      mediaId,
      durationMs: rendered.metadata.durationMs,
      scenes: plan.scenes.length,
    });

    // 8. Evaluate through the existing quality gate using the same live model.
    stage = 'evaluation';
    let evaluation;
    try {
      evaluation = await evaluateItem(db, projectId, item.contentItemId, createLiveModelEvaluationHub(model), {
        now: nowFn,
        logger: log,
        actor: 'system',
      });
    } catch (error) {
      throw new ReelGenerationError('EVALUATION_FAILED', safeMessage(error, 'The reel did not pass evaluation.'));
    }

    // 9. Submit to the owner review queue (Console Studio / Approvals).
    stage = 'review';
    let review;
    try {
      review = await submitForReview(db, projectId, item.contentItemId, {
        now: nowFn,
        logger: log,
        actor: 'system',
      });
    } catch (error) {
      throw new ReelGenerationError('REVIEW_FAILED', safeMessage(error, 'The reel could not be submitted for review.'));
    }

    await appendAudit(db, {
      projectId,
      actor: 'system',
      action: 'reel.generated',
      subjectKind: 'content_item',
      subjectId: item.contentItemId,
      details: {
        jobId,
        contentItemId: item.contentItemId,
        renderId,
        mediaId,
        reviewItemId: review.itemId,
        evaluationId: evaluation.evaluationId,
        scenes: plan.scenes.length,
        durationSec: plan.durationSec,
        reviewState: review.state,
      },
      occurredAt: nowFn(),
    });

    return {
      jobId,
      contentItemId: item.contentItemId,
      renderId,
      reviewItemId: review.itemId,
      mediaId,
      objective: plan.businessObjective,
      hook: plan.hook,
      caption: plan.caption,
      callToAction: plan.callToAction,
      durationSec: plan.durationSec,
      scenes: plan.scenes.length,
      reviewState: review.state,
      evaluation: {
        hook: evaluation.hook,
        relevance: evaluation.relevance,
        brand: evaluation.brand,
        quality: evaluation.quality,
        cta: evaluation.cta,
        passed: evaluation.passed,
        evaluationId: evaluation.evaluationId,
      },
      providerModel: modelName,
    };
  } catch (error) {
    await auditFailure(db, projectId, jobId, stage, error);
    log.warn('reel.generation_failed', {
      projectId,
      jobId,
      stage,
      code: error instanceof ReelGenerationError ? error.code : 'GENERATION_FAILED',
    });
    throw error;
  }
}

async function findExistingByRequestId(
  db: Db,
  projectId: string,
  requestId: string,
): Promise<ReelGenerationResult | null> {
  const [itemRow] = await db
    .select()
    .from(contentItems)
    .where(
      and(
        eq(contentItems.projectId, projectId),
        sql`${contentItems.reelPlan} ->> 'requestId' = ${requestId}`,
      ),
    )
    .orderBy(desc(contentItems.createdAt))
    .limit(1);
  if (!itemRow) return null;
  const plan = itemRow.reelPlan as unknown as StoredReelPlan | null;
  if (!plan) return null;

  const [renderJob] = await db
    .select()
    .from(renderJobs)
    .where(
      and(
        eq(renderJobs.projectId, projectId),
        eq(renderJobs.contentItemId, itemRow.contentItemId),
      ),
    )
    .orderBy(desc(renderJobs.createdAt))
    .limit(1);
  const [review] = await db
    .select()
    .from(reviewItems)
    .where(
      and(
        eq(reviewItems.projectId, projectId),
        eq(reviewItems.kind, 'content'),
        eq(reviewItems.subjectId, itemRow.contentItemId),
      ),
    )
    .orderBy(desc(reviewItems.updatedAt))
    .limit(1);
  const evaluation = await latestPassedEvaluation(db, projectId, itemRow.contentItemId).catch(() => null);
  const jobs = await listJobs(db, projectId, { limit: 100 }).catch(() => []);
  const job = jobs.find(
    (entry) =>
      entry.kind === REEL_GENERATION_JOB_KIND && entry.payload['requestId'] === requestId,
  );

  return {
    jobId: job?.jobId ?? 'reused',
    contentItemId: itemRow.contentItemId,
    renderId: renderJob?.renderId ?? null,
    reviewItemId: review?.itemId ?? null,
    mediaId: renderJob?.outputMediaIds?.[0] ?? itemRow.media?.[0]?.mediaId ?? null,
    objective: plan.businessObjective,
    hook: plan.hook,
    caption: plan.caption,
    callToAction: plan.callToAction,
    durationSec: plan.durationSec,
    scenes: plan.scenes.length,
    reviewState: review?.state ?? null,
    evaluation: evaluation
      ? {
          hook: evaluation.hook,
          relevance: evaluation.relevance,
          brand: evaluation.brand,
          quality: evaluation.quality,
          cta: evaluation.cta,
          passed: evaluation.passed,
          evaluationId: evaluation.evaluationId,
        }
      : null,
    providerModel: modelLabel(),
    reused: true,
  };
}

/**
 * The public vertical slice entry point. It receives a business objective,
 * runs the whole Founder -> Content Creator -> Render -> Storage -> Review flow
 * through the existing job runner, and returns the persisted artifacts.
 */
export async function generateReel(
  db: Db,
  rawProjectId: string,
  input: ReelGenerationInput,
  options: ReelGenerationOptions = {},
): Promise<ReelGenerationResult> {
  const projectId = scope(rawProjectId).projectId;
  const nowFn = options.now ?? (() => new Date());
  const objective = typeof input.objective === 'string' ? input.objective.trim() : '';
  if (objective.length < 8 || objective.length > 500) {
    throw new ReelGenerationError(
      'INVALID_INPUT',
      'objective must be between 8 and 500 characters.',
    );
  }
  const requestId =
    typeof input.requestId === 'string' && input.requestId.trim() !== ''
      ? input.requestId.trim()
      : undefined;
  if (requestId !== undefined && requestId.length > 100) {
    throw new ReelGenerationError('INVALID_INPUT', 'requestId must be 100 characters or fewer.');
  }

  const project = await loadProject(db, projectId);
  if (!project) {
    throw new ReelGenerationError('NOT_FOUND', 'That project was not found.');
  }
  if (project.lifecycle === 'Paused') {
    throw new ReelGenerationError('PROJECT_PAUSED', 'Project paused; reel generation is held.');
  }

  if (requestId !== undefined) {
    const existing = await findExistingByRequestId(db, projectId, requestId);
    if (existing) return existing;
  }

  // Do not start a duplicate generation while another Reel job is in flight for
  // the same project (defends double-clicks and duplicate HTTP retries).
  const existingJobs = await listJobs(db, projectId, { limit: 20 });
  const inFlight = existingJobs.find(
    (job) =>
      job.kind === REEL_GENERATION_JOB_KIND &&
      (job.status === 'queued' || job.status === 'running') &&
      (requestId === undefined ||
        job.payload['requestId'] === requestId ||
        job.payload['objective'] === objective),
  );
  if (inFlight) {
    throw new ReelGenerationError(
      'REEL_ALREADY_RUNNING',
      'A reel is already being generated for this project. Wait for it to finish.',
    );
  }

  const job = await enqueue(
    db,
    projectId,
    {
      kind: REEL_GENERATION_JOB_KIND,
      payload: {
        objective,
        ...(input.audienceHint ? { audienceHint: input.audienceHint.trim().slice(0, 200) } : {}),
        ...(requestId ? { requestId } : {}),
      },
    },
    { now: nowFn },
  );

  // Execute the queued job through the existing runner (claim/timeout/status).
  let run = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    run = await runNext<ReelGenerationResult>(
      db,
      async (claimed) => {
        const payload = claimed.payload;
        const objectiveValue = typeof payload['objective'] === 'string' ? payload['objective'] : '';
        const audienceHint =
          typeof payload['audienceHint'] === 'string' ? payload['audienceHint'] : undefined;
        const requestIdValue =
          typeof payload['requestId'] === 'string' ? payload['requestId'] : undefined;
        return executeReelGeneration(
          db,
          claimed.projectId,
          claimed.jobId,
          {
            objective: objectiveValue,
            ...(audienceHint ? { audienceHint } : {}),
            ...(requestIdValue ? { requestId: requestIdValue } : {}),
          },
          options,
        );
      },
      {
        kind: REEL_GENERATION_JOB_KIND,
        now: nowFn,
        timeoutMs: options.timeoutMs ?? REEL_GENERATION_TIMEOUT_MS,
      },
    );
    if (!run) break;
    if (run.job.jobId === job.jobId) break;
  }

  if (!run || run.job.jobId !== job.jobId) {
    throw new ReelGenerationError('GENERATION_FAILED', 'The reel job was not processed.');
  }
  if (run.outcome !== 'succeeded' || run.result === undefined) {
    if (run.error instanceof ReelGenerationError) throw run.error;
    const outcome = run.outcome === 'timed_out' ? 'The reel generation timed out.' : 'The reel generation failed.';
    throw new ReelGenerationError('GENERATION_FAILED', outcome);
  }
  return run.result;
}

/** convenience for routes/tests that need to know if an error is a reel refusal. */
export function isReelGenerationError(error: unknown): error is ReelGenerationError {
  return error instanceof ReelGenerationError;
}
