/**
 * Render orchestration for U4 Content (W1, BR4.3, NFR19.4).
 *
 * `startRender` creates a Queued RenderJob and enqueues the U2 job kind
 * `content_render`. `runRenderJob` claims the RenderJob, attempts Canva only
 * when the Canva seam says it is healthy (falling back to the local renderer
 * when disabled, unavailable or failing), allows Gemini Omni only after an
 * owner budget approval and only through ProviderHub, validates every reel as
 * a real MP4/H.264 (`avc1`) video, stores output through U2 MediaStore under
 * the project prefix, and records Succeeded/Failed. A failed render never
 * changes a Draft item and never creates a ReviewItem. Logs carry ids, codes
 * and counts only — never media bytes or caption text.
 */

import { appendAudit } from '../audit/writer';
import { transaction, type Db, type Tx } from '../db/client';
import type { AuditActor } from '../db/schema';
import type { RendererKind } from '../db/u4-schema';
import { scope } from '../db/tenancy';
import { enqueue, type Job } from '../jobs/store';
import { MAX_JOB_ATTEMPTS, runNext, type RunnerOptions, type RunResult } from '../jobs/runner';
import { putMedia, type MediaStore } from '../media/store';
import type { MediaStorage } from '../media/storage';
import type { ProviderHub } from '../provider/hub';
import type { OperationSnapshot } from '../provider/operations';
import { ProviderError } from '../provider/types';
import { requireOwnedProject } from '../project/repo';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import type { ContentFormat, MediaRef } from '../../shared/contracts/v1';
import {
  ContentError,
  claimRenderJob,
  createRenderJob,
  editItem,
  finishRenderJob,
  getItem,
  requeueRenderJob,
  updateItemState,
  type RenderJob,
} from './contentRepo';
import {
  inspectMp4,
  isPng,
  isValidH264Mp4,
  localRenderer,
  type ContentRenderer,
  type RenderRequest,
  type RenderResult,
  type RenderedMedia,
} from './renderer';

type Handle = Db | Tx;

export type CanvaHealth = boolean | (() => boolean) | (() => Promise<boolean>);

export type GeminiBudget =
  | boolean
  | (() => boolean | Promise<boolean>)
  | {
      approved?: boolean;
      ownerApproved?: boolean;
      action?: string;
      expiresAt?: string;
      consumedAt?: string | null;
    };

export type RenderServiceDeps = {
  /** A local renderer stub, or a renderer kind string for `startRender`. */
  renderer?: ContentRenderer | RendererKind;
  /** Explicit renderer selection for `startRender`. */
  rendererKind?: RendererKind;
  /** Canva renderer seam (called only when canvaHealthy is true). */
  canvaRenderer?: ContentRenderer;
  canva?: ContentRenderer;
  canvaHealthy?: CanvaHealth;
  /** Owner-approved budget flag/authorization for Gemini Omni. */
  geminiBudgetApproved?: GeminiBudget;
  budgetApproved?: GeminiBudget;
  geminiApproved?: boolean;
  hub?: ProviderHub;
  media?: MediaStore;
  storage?: MediaStorage;
  now?: () => Date;
  logger?: Logger;
  actor?: AuditActor;
  costCeilingMinor?: number;
  qualityTarget?: 'best' | 'good';
  /** Additive U8 Console W8 confirmation snapshot forwarded to provider-backed render paths. */
  confirmedOperation?: OperationSnapshot;
};

export type StartRenderResult = {
  renderId: string;
  jobId: string;
  renderJob: RenderJob;
  job: Job;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isRendererKind(value: unknown): value is RendererKind {
  return value === 'local' || value === 'canva' || value === 'gemini_omni';
}

async function resolveCanvaHealthy(deps: RenderServiceDeps): Promise<boolean> {
  const value = deps.canvaHealthy;
  if (typeof value === 'function') {
    try {
      return Boolean(await value());
    } catch {
      return false;
    }
  }
  return value === true;
}

function approvedFromObject(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  if (record['approved'] === true || record['ownerApproved'] === true) return true;
  if (record['action'] === 'over_cap') {
    if (record['consumedAt'] !== undefined && record['consumedAt'] !== null) return false;
    if (typeof record['expiresAt'] === 'string') {
      const expires = new Date(record['expiresAt']).getTime();
      if (Number.isFinite(expires) && expires <= Date.now()) return false;
    }
    return true;
  }
  return false;
}

async function resolveGeminiBudgetApproved(deps: RenderServiceDeps): Promise<boolean> {
  const raw =
    deps.geminiBudgetApproved !== undefined
      ? deps.geminiBudgetApproved
      : deps.budgetApproved !== undefined
        ? deps.budgetApproved
        : deps.geminiApproved;
  if (typeof raw === 'function') {
    try {
      return Boolean(await raw());
    } catch {
      return false;
    }
  }
  if (typeof raw === 'boolean') return raw;
  return approvedFromObject(raw);
}

function localRendererFor(deps: RenderServiceDeps): ContentRenderer {
  const candidate = deps.renderer;
  if (candidate !== undefined && typeof candidate === 'object' && candidate !== null) {
    if (typeof candidate.render === 'function') return candidate;
  }
  return localRenderer;
}

function selectedKindForStart(deps: RenderServiceDeps): Promise<RendererKind> {
  if (deps.rendererKind !== undefined) {
    if (!isRendererKind(deps.rendererKind)) {
      return Promise.reject(
        new ContentError('INVALID_INPUT', 'rendererKind must be local, canva or gemini_omni.', {
          field: 'rendererKind',
        }),
      );
    }
    return Promise.resolve(deps.rendererKind);
  }
  if (typeof deps.renderer === 'string') {
    if (!isRendererKind(deps.renderer)) {
      return Promise.reject(
        new ContentError('INVALID_INPUT', 'renderer must be local, canva or gemini_omni.', {
          field: 'renderer',
        }),
      );
    }
    return Promise.resolve(deps.renderer);
  }
  return resolveCanvaHealthy(deps).then((healthy) => (healthy ? 'canva' : 'local'));
}

function normalizeContentType(value: string): string {
  return value.split(';')[0]?.trim().toLowerCase() ?? '';
}

function validateRenderedResult(format: ContentFormat, result: RenderResult): RenderedMedia[] {
  if (!isRecord(result) || !Array.isArray(result.media)) {
    throw new ContentError('RENDER_FAILED', 'The renderer returned no media.');
  }
  const media = result.media;
  if (format === 'single_image') {
    if (media.length !== 1) {
      throw new ContentError('RENDER_FAILED', 'A single_image render must produce exactly one PNG.');
    }
    const entry = media[0]!;
    if (
      !(entry.bytes instanceof Uint8Array) ||
      normalizeContentType(entry.contentType) !== 'image/png' ||
      !isPng(entry.bytes)
    ) {
      throw new ContentError('RENDER_FAILED', 'A single_image render must be a real PNG.');
    }
    return [{ ...entry, kind: 'image' }];
  }
  if (format === 'carousel') {
    if (media.length < 2) {
      throw new ContentError('RENDER_FAILED', 'A carousel render needs two or more PNG slides.');
    }
    return media.map((entry, index) => {
      if (
        !(entry.bytes instanceof Uint8Array) ||
        normalizeContentType(entry.contentType) !== 'image/png' ||
        !isPng(entry.bytes)
      ) {
        throw new ContentError(
          'RENDER_FAILED',
          `Carousel slide ${index} is not a real PNG.`,
        );
      }
      return { ...entry, kind: 'carousel_slide' as const };
    });
  }
  if (format === 'reel') {
    if (media.length !== 1) {
      throw new ContentError('RENDER_FAILED', 'A reel render must produce exactly one MP4 video.');
    }
    const entry = media[0]!;
    if (!(entry.bytes instanceof Uint8Array)) {
      throw new ContentError('RENDER_FAILED', 'A reel render produced no video bytes.');
    }
    const info = inspectMp4(entry.bytes);
    if (
      normalizeContentType(entry.contentType) !== 'video/mp4' ||
      !info.hasFtyp ||
      !info.hasMoov ||
      !info.hasAvc1 ||
      info.videoCodec !== 'avc1' ||
      !isValidH264Mp4(entry.bytes)
    ) {
      throw new ContentError(
        'RENDER_FAILED',
        'A reel must be a real MP4 video with an H.264/AVC (avc1) track, never a GIF or script.',
      );
    }
    if (info.width !== 1080 || info.height !== 1920) {
      throw new ContentError(
        'RENDER_FAILED',
        'A reel must be vertical 1080x1920 (9:16) MP4 video.',
      );
    }
    if (info.durationMs === null || info.durationMs < 1000) {
      throw new ContentError(
        'RENDER_FAILED',
        'A reel must be at least 1 second long with duration metadata.',
      );
    }
    if (info.frameCount === null || info.frameCount < 24) {
      throw new ContentError(
        'RENDER_FAILED',
        'A reel must have at least 24 rendered frames at 24fps.',
      );
    }
    return [{ ...entry, kind: 'reel' }];
  }
  throw new ContentError('RENDER_FAILED', `Unknown content format: ${String(format)}`);
}

function failureCodeFrom(error: unknown): string {
  if (error instanceof ContentError) return error.code;
  if (error instanceof ProviderError) return error.code;
  if (error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string') {
    const code = (error as { code: string }).code;
    if (/^[A-Z0-9_]{1,48}$/.test(code)) return code;
  }
  return 'RENDER_FAILED';
}

function rendererFromError(error: unknown): RendererKind | null {
  if (error instanceof ContentError) {
    const candidate = error.details?.['rendererUsed'];
    if (isRendererKind(candidate)) return candidate;
  }
  return null;
}

function decodeBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (Array.isArray(value) && value.every((entry) => typeof entry === 'number')) {
    return new Uint8Array(value as number[]);
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const buffer = Buffer.from(value, 'base64');
    return buffer.length > 0 ? new Uint8Array(buffer) : null;
  }
  return null;
}

function defaultContentType(format: ContentFormat): string {
  return format === 'reel' ? 'video/mp4' : 'image/png';
}

function renderResultFromHubOutput(
  format: ContentFormat,
  output: unknown,
  request: RenderRequest,
): RenderResult {
  if (!isRecord(output)) {
    throw new ContentError('RENDER_FAILED', 'The video provider returned no media payload.');
  }
  let rawMedia: unknown[] = [];
  if (Array.isArray(output['media'])) {
    rawMedia = output['media'];
  } else {
    const bytes =
      decodeBytes(output['bytes']) ??
      decodeBytes(output['bytesBase64']) ??
      decodeBytes(output['base64']);
    if (bytes) {
      rawMedia = [
        {
          bytes,
          contentType: output['contentType'],
          kind: output['kind'],
        },
      ];
    }
  }
  if (rawMedia.length === 0) {
    throw new ContentError('RENDER_FAILED', 'The video provider returned no media.');
  }

  const media: RenderedMedia[] = rawMedia.map((entry) => {
    if (!isRecord(entry)) {
      throw new ContentError('RENDER_FAILED', 'The video provider returned a malformed media entry.');
    }
    const bytes =
      decodeBytes(entry['bytes']) ??
      decodeBytes(entry['bytesBase64']) ??
      decodeBytes(entry['base64']) ??
      decodeBytes(entry['data']);
    if (!bytes) {
      throw new ContentError('RENDER_FAILED', 'The video provider returned no media bytes.');
    }
    const contentType =
      typeof entry['contentType'] === 'string'
        ? entry['contentType']
        : defaultContentType(format);
    const rawKind = entry['kind'];
    const kind: RenderedMedia['kind'] =
      format === 'reel'
        ? 'reel'
        : format === 'carousel'
          ? 'carousel_slide'
          : rawKind === 'carousel_slide'
            ? 'carousel_slide'
            : 'image';
    return {
      bytes,
      contentType: contentType as RenderedMedia['contentType'],
      kind,
    };
  });

  const metadataRecord = isRecord(output['metadata']) ? output['metadata'] : null;
  const metadataNumber = (key: string, fallback: number): number => {
    const value = metadataRecord?.[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  };
  const slides = format === 'carousel' ? Math.max(2, request.slideCount ?? 2) : 1;
  const metadata =
    format === 'reel'
      ? {
          width: metadataNumber('width', 1080),
          height: metadataNumber('height', 1920),
          fps: metadataNumber('fps', 24),
          frames: metadataNumber('frames', 24),
          durationMs: metadataNumber('durationMs', 1000),
        }
      : {
          width: metadataNumber('width', 1080),
          height: metadataNumber('height', 1080),
          fps: metadataNumber('fps', 0),
          frames: metadataNumber('frames', slides),
          durationMs: metadataNumber('durationMs', 0),
        };
  return { media, metadata };
}

type ChosenRender = {
  result: RenderResult;
  rendererUsed: RendererKind;
  validated: RenderedMedia[];
  provider?: string;
  model?: string;
  costActualMinor?: number;
};

async function renderLocalOrCanva(
  format: ContentFormat,
  request: RenderRequest,
  jobRenderer: RendererKind,
  deps: RenderServiceDeps,
): Promise<ChosenRender> {
  if (jobRenderer === 'canva' && (await resolveCanvaHealthy(deps))) {
    const canva = deps.canvaRenderer ?? deps.canva;
    if (canva !== undefined) {
      try {
        const result = await canva.render(request);
        const validated = validateRenderedResult(format, result);
        return {
          result,
          rendererUsed: 'canva',
          validated,
          ...(result.provider === undefined ? {} : { provider: result.provider }),
          ...(result.model === undefined ? {} : { model: result.model }),
          ...(result.costActualMinor === undefined
            ? {}
            : { costActualMinor: result.costActualMinor }),
        };
      } catch {
        // Canva is unavailable or its export failed: availability fallback to local.
      }
    }
  }

  const local = localRendererFor(deps);
  let result: RenderResult;
  try {
    result = await local.render(request);
    const validated = validateRenderedResult(format, result);
    return {
      result,
      rendererUsed: 'local',
      validated,
      ...(result.provider === undefined ? {} : { provider: result.provider }),
      ...(result.model === undefined ? {} : { model: result.model }),
      ...(result.costActualMinor === undefined
        ? {}
        : { costActualMinor: result.costActualMinor }),
    };
  } catch (error) {
    if (error instanceof ContentError) {
      throw new ContentError(error.code, error.message, {
        ...(error.field === undefined ? {} : { field: error.field }),
        details: { ...(error.details ?? {}), rendererUsed: 'local' },
      });
    }
    throw new ContentError('RENDER_FAILED', 'The local renderer failed.', {
      details: { rendererUsed: 'local' },
    });
  }
}

async function renderWithGemini(
  projectId: string,
  renderId: string,
  request: RenderRequest,
  format: ContentFormat,
  deps: RenderServiceDeps,
): Promise<ChosenRender> {
  if (!(await resolveGeminiBudgetApproved(deps))) {
    throw new ContentError(
      'BUDGET_APPROVAL_REQUIRED',
      'Gemini Omni requires owner-approved budget before any video call.',
      { details: { rendererUsed: 'gemini_omni' } },
    );
  }
  if (!deps.hub) {
    throw new ContentError(
      'RENDER_FAILED',
      'Gemini Omni must go through ProviderHub; no direct provider call is allowed.',
      { details: { rendererUsed: 'gemini_omni' } },
    );
  }
  const response = await deps.hub.generate({
    projectId,
    capability: 'video',
    operationRef: `content:render:${renderId}:video`,
    qualityTarget: deps.qualityTarget ?? 'best',
    costCeilingMinor: deps.costCeilingMinor ?? 0,
    input: {
      renderId,
      format: request.format,
      caption: request.caption,
      objective: request.objective ?? '',
    },
  });
  const result = renderResultFromHubOutput(format, response.output, request);
  let validated: RenderedMedia[];
  try {
    validated = validateRenderedResult(format, result);
  } catch (error) {
    if (error instanceof ContentError) {
      throw new ContentError(error.code, error.message, {
        details: { ...(error.details ?? {}), rendererUsed: 'gemini_omni' },
      });
    }
    throw new ContentError('RENDER_FAILED', 'Gemini Omni returned invalid media.', {
      details: { rendererUsed: 'gemini_omni' },
    });
  }
  return {
    result: {
      ...result,
      provider: response.provider,
      model: response.model,
      costActualMinor: response.costActualMinor,
    },
    rendererUsed: 'gemini_omni',
    validated,
    provider: response.provider,
    model: response.model,
    costActualMinor: response.costActualMinor,
  };
}

/* -------------------------------------------------------------------------- *
 * Public API.
 * -------------------------------------------------------------------------- */

export async function startRender(
  db: Handle,
  rawProjectId: string,
  contentItemId: string,
  options: RenderServiceDeps = {},
): Promise<StartRenderResult> {
  const projectId = scope(rawProjectId).projectId;
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'owner';
  const rendererKind = await selectedKindForStart(options);

  return transaction(async (tx) => {
    const renderJob = await createRenderJob(
      tx,
      projectId,
      { contentItemId, renderer: rendererKind },
      { now, actor },
    );
    const job = await enqueue(
      tx,
      projectId,
      {
        kind: 'content_render',
        payload: { renderId: renderJob.renderId, contentItemId },
      },
      { now },
    );
    return { renderId: renderJob.renderId, jobId: job.jobId, renderJob, job };
  }, db);
}

/**
 * Additive U8 Console retry render port: owner/project/content-item scoped,
 * selects the guaranteed local fallback renderer, and accepts the optional W8
 * confirmed-operation snapshot. Local rendering makes no provider call.
 */
export async function retryRender(
  db: Db,
  ownerId: string,
  rawProjectId: string,
  contentItemId: string,
  options: RenderServiceDeps = {},
): Promise<StartRenderResult> {
  const projectId = await requireOwnedProject(db, ownerId, rawProjectId);
  if (typeof contentItemId !== 'string' || contentItemId.trim() === '') {
    throw new ContentError('INVALID_INPUT', 'contentItemId is required.', {
      field: 'contentItemId',
    });
  }
  const item = await getItem(db, projectId, contentItemId.trim());
  if (!item) {
    throw new ContentError('NOT_FOUND', 'That content item was not found in this project.', {
      field: 'contentItemId',
    });
  }
  if (options.confirmedOperation) {
    const snapshot = options.confirmedOperation;
    if (snapshot.projectId !== projectId || snapshot.capability !== 'render') {
      throw new ContentError(
        'CONFIRMATION_STALE',
        'The confirmed operation does not match this render. Review the updated preview before confirming.',
      );
    }
  }
  return startRender(db, projectId, item.contentItemId, {
    ...options,
    rendererKind: 'local',
  });
}

export async function runRenderJob(
  db: Handle,
  rawProjectId: string,
  renderId: string,
  options: RenderServiceDeps = {},
): Promise<RenderJob> {
  const projectId = scope(rawProjectId).projectId;
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'worker';
  const log = options.logger ?? sharedLogger;

  const claimed = await claimRenderJob(db, projectId, renderId, { now, actor });
  const item = await getItem(db, projectId, claimed.contentItemId);
  if (!item) {
    return finishRenderJob(
      db,
      projectId,
      renderId,
      { status: 'Failed', failureReason: 'NOT_FOUND' },
      { now, actor },
    );
  }

  const startedAt = Date.now();
  const request: RenderRequest = {
    format: item.format,
    caption: item.caption,
    objective: item.objective,
    ...(item.format === 'carousel' ? { slideCount: Math.max(2, item.media.length) } : {}),
    ...(item.reelPlan === null || item.reelPlan === undefined ? {} : { reelPlan: item.reelPlan }),
  };
  let attemptedRenderer: RendererKind = claimed.renderer;

  try {
    const chosen =
      claimed.renderer === 'gemini_omni'
        ? await renderWithGemini(projectId, renderId, request, item.format, options)
        : await renderLocalOrCanva(item.format, request, claimed.renderer, options);
    attemptedRenderer = chosen.rendererUsed;

    const mediaKind: 'image' | 'carousel_slide' | 'reel' =
      item.format === 'reel' ? 'reel' : item.format === 'carousel' ? 'carousel_slide' : 'image';

    const finished = await transaction(async (tx) => {
      const refs: MediaRef[] = [];
      for (let index = 0; index < chosen.validated.length; index += 1) {
        const output = chosen.validated[index]!;
        const meta = {
          contentType: output.contentType,
          ownerKind: 'content_item',
          ownerId: item.contentItemId,
        };
        const object =
          options.media !== undefined
            ? await options.media.put(projectId, mediaKind, output.bytes, meta)
            : await putMedia(tx, projectId, mediaKind, output.bytes, meta, {
                ...(options.storage === undefined ? {} : { storage: options.storage }),
                ...(options.now === undefined ? {} : { now: options.now }),
              });
        refs.push({ mediaId: object.mediaId, order: index });
      }

      await editItem(
        tx,
        projectId,
        item.contentItemId,
        { media: refs },
        { now, actor, keepState: true, audit: false },
      );
      await updateItemState(tx, projectId, item.contentItemId, 'Evaluating', {
        now,
        actor,
        audit: false,
      });
      const job = await finishRenderJob(
        tx,
        projectId,
        renderId,
        {
          status: 'Succeeded',
          outputMediaIds: refs.map((entry) => entry.mediaId),
          renderer: chosen.rendererUsed,
        },
        { now, actor },
      );
      return { job, refs };
    }, db);

    const durationMs = Date.now() - startedAt;
    log.info('content.render', {
      projectId,
      contentItemId: item.contentItemId,
      format: item.format,
      renderer: chosen.rendererUsed,
      status: 'Succeeded',
      mediaCount: finished.refs.length,
      durationMs,
      ...(chosen.provider === undefined ? {} : { provider: chosen.provider }),
      ...(chosen.model === undefined ? {} : { model: chosen.model }),
      ...(chosen.costActualMinor === undefined
        ? {}
        : { costActualMinor: chosen.costActualMinor }),
    });
    return finished.job;
  } catch (error) {
    const failureReason = failureCodeFrom(error);
    attemptedRenderer = rendererFromError(error) ?? attemptedRenderer;

    if (item.state === 'Evaluating' || item.state === 'Ready') {
      try {
        await updateItemState(db, projectId, item.contentItemId, 'Draft', {
          now,
          actor,
          audit: false,
        });
      } catch {
        // The failed render is still recorded; an item state refusal must not hide it.
      }
    }

    const failed = await finishRenderJob(
      db,
      projectId,
      renderId,
      { status: 'Failed', failureReason, renderer: attemptedRenderer },
      { now, actor },
    );
    const durationMs = Date.now() - startedAt;
    log.warn('content.render', {
      projectId,
      contentItemId: item.contentItemId,
      format: item.format,
      renderer: attemptedRenderer,
      status: 'Failed',
      mediaCount: 0,
      durationMs,
      code: failureReason,
      failureReason,
    });
    return failed;
  }
}

/**
 * Executes one claimed U2 `content_render` job. runRenderJob claims the
 * RenderJob and records Succeeded or Failed; on Failed, the RenderJob is
 * re-queued while the U2 job has attempts left (throwing a retryable error so
 * the runner queues a retry with backoff), and a non-retryable error closes the
 * U2 job as failed when attempts are exhausted. Any exception escaping
 * runRenderJob is treated as a non-retryable job failure unless it is a
 * retryable transaction error.
 */
export async function executeContentRenderJob(
  db: Db,
  job: Job,
  options: RenderServiceDeps = {},
): Promise<RenderJob> {
  if (job.kind !== 'content_render') {
    const error = new Error(`Unsupported content render job kind: ${job.kind}`) as Error & {
      retryable?: boolean;
    };
    error.retryable = false;
    throw error;
  }
  const renderId =
    typeof job.payload?.['renderId'] === 'string' ? job.payload['renderId'].trim() : '';
  if (renderId === '') {
    const error = new Error('content_render job payload is missing renderId') as Error & {
      retryable?: boolean;
    };
    error.retryable = false;
    throw error;
  }

  let renderJob: RenderJob;
  try {
    renderJob = await runRenderJob(db, job.projectId, renderId, {
      ...options,
      actor: 'worker',
    });
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    const withFlag = err as Error & { retryable?: boolean };
    if (typeof withFlag.retryable !== 'boolean') withFlag.retryable = false;
    throw err;
  }

  if (renderJob.status === 'Succeeded') return renderJob;

  const retryable = job.attempt < MAX_JOB_ATTEMPTS;
  if (retryable) {
    try {
      await requeueRenderJob(db, job.projectId, renderId, {
        now: options.now,
        actor: 'worker',
      });
    } catch {
      // Re-queue failed; do not pretend a retry is possible.
      const error = new Error(renderJob.failureReason ?? 'RENDER_FAILED') as Error & {
        retryable?: boolean;
      };
      error.retryable = false;
      throw error;
    }
  }
  const error = new Error(renderJob.failureReason ?? 'RENDER_FAILED') as Error & {
    retryable?: boolean;
  };
  error.retryable = retryable;
  throw error;
}

/**
 * Production worker for U2 `content_render` jobs: claims only jobs of that
 * kind, runs them under the U2 timeout/retry/backoff state machine, and marks
 * the U2 job succeeded/failed through runNext. Called by the shared cron path
 * (POST /api/tick) and tests.
 */
export async function runNextContentRenderJob(
  db: Db,
  options: RenderServiceDeps & { runner?: RunnerOptions } = {},
): Promise<RunResult<RenderJob> | null> {
  const { runner, ...renderOptions } = options;
  const now = renderOptions.now;
  const runnerOptions: RunnerOptions = {
    ...(runner ?? {}),
    kind: 'content_render',
    ...(now === undefined ? {} : { now }),
  };
  return runNext<RenderJob>(
    db,
    (job) => executeContentRenderJob(db, job, renderOptions),
    runnerOptions,
  );
}

// Kept for callers that want an explicit audit of a render refusal without a
// RenderJob row (for example a caller-side validation error).
export async function auditRenderRefusal(
  db: Handle,
  rawProjectId: string,
  contentItemId: string,
  reasonCode: string,
  options: { now?: () => Date; actor?: AuditActor } = {},
): Promise<void> {
  const projectId = scope(rawProjectId).projectId;
  const at = (options.now ?? (() => new Date()))();
  await appendAudit(db, {
    projectId,
    actor: options.actor ?? 'worker',
    action: 'content.render_refused',
    subjectKind: 'content_item',
    subjectId: contentItemId,
    details: { contentItemId, failureReason: reasonCode },
    occurredAt: at,
  });
}
