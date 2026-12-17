import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';

import type { Db } from '../../src/db/client';
import { lifecycleStates } from '../../src/foundation/db/schema';
import { reviewItems } from '../../src/foundation/db/u4-schema';
import { mediaObjects, jobs as jobsTable } from '../../src/foundation/db/u2-schema';
import {
  createMemoryMediaStorage,
  type MediaStorage,
} from '../../src/foundation/media/storage';
import { getMedia } from '../../src/foundation/media/store';
import { createLogger } from '../../src/shared/logger';
import { ok, type Failure, type Result } from '../../src/shared/result';
import type { ModelCallInput, ModelClient } from '../../src/foundation/mind/model/client';
import { getItem, getRenderJob } from '../../src/foundation/content/contentRepo';
import { localRenderer, type ContentRenderer, type RenderResult } from '../../src/foundation/content/renderer';
import { normalizeReelPlan, type ReelPlan } from '../../src/foundation/content/reelPlan';
import { listJobs } from '../../src/foundation/jobs/store';
import {
  generateReel,
  ReelGenerationError,
  REEL_GENERATION_JOB_KIND,
  type ReelGenerationResult,
} from '../../src/foundation/reel/creator';
import { auditRows } from '../fixtures/u1';
import { closeTestDb, openTestDb } from '../setup';
import { NOW, seedContent, type ContentFixture } from './helpers';

let db: Db;
let fx: ContentFixture;
let cachedRender: RenderResult;

function planFixture(): ReelPlan {
  return normalizeReelPlan({
    businessObjective:
      'The Small Shop Reply Pack — educate Indian small-shop owners about slow DM replies and invite DM SAMPLE for the free 5-reply sampler.',
    targetAudience: 'Indian small-shop owners handling Instagram DMs',
    hook: 'Customer asks price... you reply hours later?',
    durationSec: 6,
    scenes: [
      {
        durationSec: 2,
        sceneType: 'hook',
        onScreenText: 'Customer asks price... you reply hours later?',
        narration: 'Customer asks the price, and you reply hours later?',
        visual: 'Bold navy typography',
        transition: 'fade',
      },
      {
        durationSec: 2,
        sceneType: 'demo',
        onScreenText: 'Orders. Packing. Calls...',
        narration: 'Between orders, packing and calls, the customer may move on.',
        visual: 'Mock DM chat card',
        transition: 'slide_up',
        mockDm: {
          contactName: 'Maya Boutique',
          incoming: 'Hi, price for this kurti?',
          outgoing: 'Hi! This kurti is Rs 899. Want the available sizes?',
          timeChip: '2 hours later...',
        },
      },
      {
        durationSec: 2,
        sceneType: 'cta',
        onScreenText: 'Want 5 free replies for your shop DMs?',
        narration: 'Want five free replies? Just DM sample.',
        visual: 'Orange CTA button',
        transition: 'fade',
      },
    ],
    callToAction: 'DM SAMPLE',
    caption: 'A few ready-to-use replies make answering easier. DM SAMPLE.',
    fictionalDisclosure: 'Fictional shop example. Replies must match your real stock, prices & policies.',
  });
}

function stubModel(options: {
  planText?: string;
  planFailure?: Failure;
  scores?: Record<string, number>;
} = {}): ModelClient & { calls: ModelCallInput[] } {
  const calls: ModelCallInput[] = [];
  return {
    calls,
    async complete(
      input: ModelCallInput,
    ): Promise<Result<{ text: string; tokensIn: number; tokensOut: number }>> {
      calls.push(input);
      if (input.system.includes('Content Creator')) {
        if (options.planFailure) return { ok: false, error: options.planFailure };
        return ok({ text: options.planText ?? JSON.stringify(planFixture()), tokensIn: 120, tokensOut: 240 });
      }
      if (input.system.includes('strict content quality reviewer')) {
        return ok({
          text: JSON.stringify({
            criteria: options.scores ?? { hook: 0.9, relevance: 0.9, brand: 0.9, quality: 0.9, cta: 0.9 },
          }),
          tokensIn: 80,
          tokensOut: 40,
        });
      }
      return {
        ok: false,
        error: { code: 'MODEL_BAD_RESPONSE', message: 'unexpected prompt', retryable: false },
      };
    },
  };
}

const silentLogger = createLogger(() => undefined);

function optionsFor(
  model: ModelClient,
  storage: MediaStorage,
  overrides: Partial<Parameters<typeof generateReel>[3]> = {},
): Parameters<typeof generateReel>[3] {
  return {
    now: () => NOW,
    model,
    storage,
    logger: silentLogger,
    scriptedReelOptions: { fps: 4 },
    ...overrides,
  };
}

async function expectReelError(promise: Promise<unknown>, code: string): Promise<ReelGenerationError> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ReelGenerationError);
  const error = caught as ReelGenerationError;
  expect(error.code).toBe(code);
  return error;
}

beforeAll(async () => {
  db = await openTestDb();
  // One real scripted render reused by failure tests that do not test rendering.
  cachedRender = await localRenderer.render({
    format: 'reel',
    caption: planFixture().caption,
    objective: planFixture().businessObjective,
    reelPlan: planFixture(),
    scriptedReelOptions: { fps: 4 },
  });
}, 120_000);

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  fx = await seedContent(db);
});

describe('agent-generated reel workflow', () => {
  it('objective -> live model plan -> renderer -> storage -> content item -> evaluation -> owner review queue', async () => {
    const model = stubModel();
    const storage = createMemoryMediaStorage();
    const objective =
      'The Small Shop Reply Pack — educate Indian small-shop owners about slow DM replies and invite them to DM SAMPLE for the free 5-reply sampler.';

    const result: ReelGenerationResult = await generateReel(
      db,
      fx.projectA,
      { objective, requestId: 'reel-request-1' },
      optionsFor(model, storage),
    );

    expect(result.objective).toContain('Small Shop Reply Pack');
    expect(result.scenes).toBe(3);
    expect(result.durationSec).toBe(6);
    expect(result.reviewState).toBe('Waiting');
    expect(result.evaluation?.passed).toBe(true);
    expect(result.reviewItemId).toBeTruthy();
    expect(result.renderId).toBeTruthy();
    expect(result.mediaId).toBeTruthy();
    expect(model.calls).toHaveLength(2);

    const item = await getItem(db, fx.projectA, result.contentItemId);
    expect(item?.format).toBe('reel');
    expect(item?.state).toBe('InReview');
    expect(item?.reelPlan?.scenes).toHaveLength(3);
    expect(item?.reelPlan?.scenes[1]?.mockDm?.incoming).toBe('Hi, price for this kurti?');
    expect(item?.reelPlan?.requestId).toBe('reel-request-1');
    expect(item?.media).toEqual([{ mediaId: result.mediaId, order: 0 }]);

    const renderJob = result.renderId ? await getRenderJob(db, fx.projectA, result.renderId) : null;
    expect(renderJob?.status).toBe('Succeeded');
    expect(renderJob?.outputMediaIds).toEqual([result.mediaId]);

    const review = await db
      .select()
      .from(reviewItems)
      .where(eq(reviewItems.itemId, result.reviewItemId!));
    expect(review).toHaveLength(1);
    expect(review[0]?.state).toBe('Waiting');
    expect(review[0]?.kind).toBe('content');
    expect(review[0]?.preview['format']).toBe('reel');
    expect(review[0]?.preview['reelPlan']).toBeTruthy();
    const previewMedia = review[0]?.preview['media'] as Array<{ mediaId: string }>;
    expect(previewMedia[0]?.mediaId).toBe(result.mediaId);

    // Video bytes really stored through the injected storage adapter.
    expect(storage.keys().some((key) => key.endsWith(`/reel/${result.mediaId}`))).toBe(true);
    const readBack = await getMedia(db, fx.projectA, result.mediaId!, { storage });
    expect(readBack.media.contentType).toBe('video/mp4');
    expect(readBack.media.kind).toBe('reel');
    expect(readBack.bytes.byteLength).toBeGreaterThan(1000);

    const jobs = await listJobs(db, fx.projectA);
    const reelJob = jobs.find((job) => job.jobId === result.jobId);
    expect(reelJob?.kind).toBe(REEL_GENERATION_JOB_KIND);
    expect(reelJob?.status).toBe('succeeded');

    const audits = await auditRows(db, fx.projectA);
    expect(audits.some((row) => row.action === 'reel.generated')).toBe(true);
    expect(audits.some((row) => row.action === 'reel.rendered')).toBe(true);
    expect(audits.some((row) => row.action === 'review.item_submitted')).toBe(true);
  }, 120_000);

  it('returns the same artifacts for a duplicate idempotency key without rerunning the model or renderer', async () => {
    const model = stubModel();
    const storage = createMemoryMediaStorage();
    const objective = 'Educate shop owners about slow DM replies and invite DM SAMPLE.';
    const first = await generateReel(
      db,
      fx.projectA,
      { objective, requestId: 'same-key' },
      optionsFor(model, storage, {
        renderer: { async render() { return cachedRender; } },
      }),
    );
    const callsAfterFirst = model.calls.length;
    const second = await generateReel(
      db,
      fx.projectA,
      { objective, requestId: 'same-key' },
      optionsFor(model, storage, {
        renderer: { async render() { return cachedRender; } },
      }),
    );
    expect(second.reused).toBe(true);
    expect(second.contentItemId).toBe(first.contentItemId);
    expect(second.reviewItemId).toBe(first.reviewItemId);
    expect(model.calls.length).toBe(callsAfterFirst);

    const items = await db.select().from(reviewItems);
    expect(items).toHaveLength(1);
  }, 120_000);

  it('persists a failed job and creates no content item when the model fails', async () => {
    const model = stubModel({
      planFailure: { code: 'MODEL_UNAVAILABLE', message: 'The model is unavailable right now.', retryable: false },
    });
    const storage = createMemoryMediaStorage();
    await expectReelError(
      generateReel(db, fx.projectA, { objective: 'Educate shop owners about DM replies.' }, optionsFor(model, storage)),
      'MODEL_FAILED',
    );
    const jobs = await listJobs(db, fx.projectA);
    const failed = jobs.find((job) => job.kind === REEL_GENERATION_JOB_KIND);
    expect(failed?.status).toBe('failed');
    expect(failed?.lastError).toContain('unavailable');
    const items = await db.select().from(reviewItems);
    expect(items).toHaveLength(0);
    const audits = await auditRows(db, fx.projectA);
    const failure = audits.find((row) => row.action === 'reel.generation_failed');
    expect(failure?.details?.['stage']).toBe('model');
  }, 60_000);

  it('refuses a malformed or invalid plan without rendering or queueing', async () => {
    const model = stubModel({ planText: 'Sure, here is a reel idea without JSON.' });
    const storage = createMemoryMediaStorage();
    const renderer: ContentRenderer = {
      async render() {
        throw new Error('renderer must not be called');
      },
    };
    await expectReelError(
      generateReel(db, fx.projectA, { objective: 'Educate shop owners about slow replies.' }, optionsFor(model, storage, { renderer })),
      'PLAN_INVALID',
    );
    const jobs = await listJobs(db, fx.projectA);
    expect(jobs.find((job) => job.kind === REEL_GENERATION_JOB_KIND)?.status).toBe('failed');
    expect(await db.select().from(mediaObjects)).toHaveLength(0);
    expect(await db.select().from(reviewItems)).toHaveLength(0);
  }, 60_000);

  it('records the job failure and leaves no queue item when rendering fails', async () => {
    const model = stubModel();
    const storage = createMemoryMediaStorage();
    const failingRenderer: ContentRenderer = {
      async render() {
        throw new Error('encoder exploded');
      },
    };
    await expectReelError(
      generateReel(db, fx.projectA, { objective: 'Educate shop owners about slow replies.' }, optionsFor(model, storage, { renderer: failingRenderer })),
      'RENDER_FAILED',
    );
    const jobs = await listJobs(db, fx.projectA);
    expect(jobs.find((job) => job.kind === REEL_GENERATION_JOB_KIND)?.status).toBe('failed');
    expect(await db.select().from(reviewItems)).toHaveLength(0);
    expect(await db.select().from(mediaObjects)).toHaveLength(0);
  }, 60_000);

  it('does not create a content item or review when storage fails', async () => {
    const model = stubModel();
    const memory = createMemoryMediaStorage();
    const failingStorage: MediaStorage = {
      kind: 'failing',
      async put() {
        throw new Error('storage down');
      },
      get: memory.get,
      delete: memory.delete,
    };
    const renderer: ContentRenderer = { async render() { return cachedRender; } };
    await expectReelError(
      generateReel(db, fx.projectA, { objective: 'Educate shop owners about slow replies.' }, optionsFor(model, failingStorage, { renderer })),
      'STORAGE_FAILED',
    );
    const jobs = await listJobs(db, fx.projectA);
    expect(jobs.find((job) => job.kind === REEL_GENERATION_JOB_KIND)?.status).toBe('failed');
    expect(await db.select().from(mediaObjects)).toHaveLength(0);
    expect(await db.select().from(reviewItems)).toHaveLength(0);
  }, 60_000);

  it('keeps the item out of review and marks the job failed when evaluation does not pass', async () => {
    const model = stubModel({ scores: { hook: 0.2, relevance: 0.2, brand: 0.9, quality: 0.2, cta: 0.2 } });
    const storage = createMemoryMediaStorage();
    const renderer: ContentRenderer = { async render() { return cachedRender; } };
    await expectReelError(
      generateReel(db, fx.projectA, { objective: 'Educate shop owners about slow replies.' }, optionsFor(model, storage, { renderer })),
      'EVALUATION_FAILED',
    );
    const jobs = await listJobs(db, fx.projectA);
    expect(jobs.find((job) => job.kind === REEL_GENERATION_JOB_KIND)?.status).toBe('failed');
    expect(await db.select().from(reviewItems)).toHaveLength(0);

    const audits = await auditRows(db, fx.projectA);
    const failure = audits.find((row) => row.action === 'reel.generation_failed');
    expect(failure?.details?.['stage']).toBe('evaluation');
  }, 60_000);

  it('refuses to run while the project is paused', async () => {
    await db
      .update(lifecycleStates)
      .set({ state: 'Paused', reason: 'owner paused' })
      .where(eq(lifecycleStates.projectId, fx.projectA));
    const model = stubModel();
    const storage = createMemoryMediaStorage();
    await expectReelError(
      generateReel(db, fx.projectA, { objective: 'Educate shop owners about slow replies.' }, optionsFor(model, storage)),
      'PROJECT_PAUSED',
    );
    expect(model.calls).toHaveLength(0);
    expect(await db.select().from(jobsTable)).toHaveLength(0);
  }, 60_000);
});
