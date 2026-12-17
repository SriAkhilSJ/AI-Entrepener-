/**
 * Local renderer and render service (plan Step 4).
 *
 * The local renderer is proved to emit real PNG bytes (1080x1080) and a real
 * Reel-compatible MP4/H.264 (avc1, 1080x1920, 24 fps, >=24 frames). The render
 * service is proved to store output through U2 MediaStore, update the item,
 * fall back to local when Canva is disabled/failing, require owner budget
 * approval for Gemini Omni (and only call it through ProviderHub), reject a GIF
 * or script for a reel with RENDER_FAILED, and never log media bytes or caption.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../src/db/client';
import { mediaObjects } from '../../src/foundation/db/u2-schema';
import { reviewItems } from '../../src/foundation/db/u4-schema';
import { eq } from 'drizzle-orm';
import { getMedia, putMedia } from '../../src/foundation/media/store';
import { enqueue, getJobStatus } from '../../src/foundation/jobs/store';
import { createLogger } from '../../src/shared/logger';
import { publishContentHash, type ContentFormat, type MediaRef } from '../../src/shared/contracts/v1';
import {
  createItem,
  createPlan,
  getItem,
  getRenderJob,
  type ContentItem,
} from '../../src/foundation/content/contentRepo';
import {
  createLocalRenderer,
  inspectMp4,
  isPng,
  isValidH264Mp4,
  localRenderer,
  type ContentRenderer,
  type RenderResult,
} from '../../src/foundation/content/renderer';
import {
  runNextContentRenderJob,
  runRenderJob,
  startRender,
} from '../../src/foundation/content/renderService';
import { auditRows } from '../fixtures/u1';
import { closeTestDb, openTestDb } from '../setup';
import { NOW, seedContent, stubHub, hubResponse, type ContentFixture } from './helpers';

let db: Db;
let fx: ContentFixture;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  fx = await seedContent(db);
});

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  );
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let index = 0; index < length; index += 1) {
    out += String.fromCharCode(bytes[offset + index] ?? 0);
  }
  return out;
}

function pngDimensions(bytes: Uint8Array): { width: number; height: number } {
  expect(Array.from(bytes.slice(0, 8))).toEqual(PNG_SIGNATURE);
  expect(readAscii(bytes, 12, 4)).toBe('IHDR');
  return { width: readU32(bytes, 16), height: readU32(bytes, 20) };
}

type CapturedLogger = {
  logger: ReturnType<typeof createLogger>;
  lines: Array<{ level: string; event: string; fields: Record<string, unknown>; at: string }>;
};

function captureLogger(): CapturedLogger {
  const lines: CapturedLogger['lines'] = [];
  const logger = createLogger((line) => {
    lines.push(line);
  }, () => NOW);
  return { logger, lines };
}

function strategyFor(projectId: string): string {
  if (projectId === fx.projectA) return fx.strategyA;
  if (projectId === fx.projectB) return fx.strategyB;
  return fx.otherStrategyId;
}

function briefFor(projectId: string): string {
  if (projectId === fx.projectA) return fx.briefA;
  if (projectId === fx.projectB) return fx.briefB;
  return fx.otherBriefId;
}

async function storedMedia(
  projectId: string,
  kind: 'image' | 'carousel_slide' | 'reel',
  contentType: string,
): Promise<string> {
  const record = await putMedia(
    db,
    projectId,
    kind,
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]),
    { contentType, ownerKind: 'content_item', ownerId: 'fixture' },
  );
  return record.mediaId;
}

async function anItem(
  format: ContentFormat,
  options: { caption?: string; projectId?: string } = {},
): Promise<ContentItem> {
  const projectId = options.projectId ?? fx.projectA;
  const plan = await createPlan(db, projectId, {
    strategyId: strategyFor(projectId),
    objective: 'Grow saves with a one-page budget',
  });
  let media: MediaRef[];
  if (format === 'single_image') {
    media = [{ mediaId: await storedMedia(projectId, 'image', 'image/png'), order: 0 }];
  } else if (format === 'carousel') {
    media = [
      { mediaId: await storedMedia(projectId, 'carousel_slide', 'image/png'), order: 0 },
      { mediaId: await storedMedia(projectId, 'carousel_slide', 'image/png'), order: 1 },
    ];
  } else {
    media = [{ mediaId: await storedMedia(projectId, 'reel', 'video/mp4'), order: 0 }];
  }
  return createItem(
    db,
    projectId,
    {
      planId: plan.planId,
      briefId: briefFor(projectId),
      objective: 'Get saves',
      format,
      caption: options.caption ?? `Caption for ${format}`,
      media,
    },
    { now: () => NOW },
  );
}

let cachedReel: RenderResult | null = null;

async function cachedReelResult(): Promise<RenderResult> {
  if (cachedReel === null) {
    cachedReel = await localRenderer.render({ format: 'reel', caption: 'Cached reel caption' });
  }
  return cachedReel;
}

type TestH264Encoder = {
  outputFilename: string;
  width: number;
  height: number;
  frameRate: number;
  initialize(): void;
  addFrameRgba(buffer: Uint8Array): void;
  finalize(): void;
  delete(): void;
  FS: { readFile(path: string): Uint8Array };
};

async function testMp4(width: number, height: number, frames: number): Promise<Uint8Array> {
  const mod = (await import('h264-mp4-encoder')) as unknown as {
    createH264MP4Encoder?: () => Promise<TestH264Encoder>;
    default?: { createH264MP4Encoder?: () => Promise<TestH264Encoder> };
  };
  const create = mod.createH264MP4Encoder ?? mod.default?.createH264MP4Encoder;
  if (!create) throw new Error('h264-mp4-encoder unavailable');
  const encoder = await create();
  try {
    encoder.width = width;
    encoder.height = height;
    encoder.frameRate = 24;
    encoder.initialize();
    const frame = new Uint8Array(width * height * 4).fill(180);
    for (let index = 0; index < frames; index += 1) encoder.addFrameRgba(frame);
    encoder.finalize();
    return encoder.FS.readFile(encoder.outputFilename);
  } finally {
    encoder.delete();
  }
}

describe('the built-in local renderer', () => {
  it('produces a real 1080x1080 PNG with a real signature and deterministic bytes', async () => {
    const renderer = createLocalRenderer();
    const result = await renderer.render({ format: 'single_image', caption: 'One page budget.' });
    expect(result.media).toHaveLength(1);
    const media = result.media[0]!;
    expect(media.contentType).toBe('image/png');
    expect(media.kind).toBe('image');
    expect(media.bytes).toBeInstanceOf(Uint8Array);
    expect(isPng(media.bytes)).toBe(true);
    expect(pngDimensions(media.bytes)).toEqual({ width: 1080, height: 1080 });
    expect(result.metadata).toEqual({
      width: 1080,
      height: 1080,
      fps: 0,
      frames: 1,
      durationMs: 0,
    });

    const second = await renderer.render({ format: 'single_image', caption: 'One page budget.' });
    expect(Buffer.from(second.media[0]!.bytes).equals(Buffer.from(media.bytes))).toBe(true);
  });

  it('produces ordered PNG slides for a carousel (2+ slides)', async () => {
    const result = await localRenderer.render({
      format: 'carousel',
      caption: 'Slide one carries the hook',
      slideCount: 3,
    });
    expect(result.media).toHaveLength(3);
    expect(result.metadata.width).toBe(1080);
    expect(result.metadata.height).toBe(1080);
    expect(result.metadata.frames).toBe(3);
    for (const media of result.media) {
      expect(media.kind).toBe('carousel_slide');
      expect(media.contentType).toBe('image/png');
      expect(isPng(media.bytes)).toBe(true);
      expect(pngDimensions(media.bytes)).toEqual({ width: 1080, height: 1080 });
    }
    const defaults = await localRenderer.render({ format: 'carousel', caption: 'Default slides' });
    expect(defaults.media.length).toBeGreaterThanOrEqual(2);
    expect(defaults.media.every((entry) => entry.contentType === 'image/png')).toBe(true);
  });

  it('produces a real Reel-compatible MP4/H.264 video (1080x1920, 24 fps, >=24 frames), never GIF', async () => {
    const result = await localRenderer.render({ format: 'reel', caption: 'Watch this reel' });
    expect(result.media).toHaveLength(1);
    const media = result.media[0]!;
    expect(media.contentType).toBe('video/mp4');
    expect(media.kind).toBe('reel');
    expect(media.bytes).toBeInstanceOf(Uint8Array);

    const firstSix = Buffer.from(media.bytes.slice(0, 6)).toString('ascii');
    expect(firstSix).not.toBe('GIF87a');
    expect(firstSix).not.toBe('GIF89a');
    expect(readAscii(media.bytes, 4, 4)).toBe('ftyp');

    expect(isValidH264Mp4(media.bytes)).toBe(true);
    const info = inspectMp4(media.bytes);
    expect(info.hasFtyp).toBe(true);
    expect(info.hasMoov).toBe(true);
    expect(info.hasAvc1).toBe(true);
    expect(info.videoCodec).toBe('avc1');
    expect(info.width).toBe(1080);
    expect(info.height).toBe(1920);
    expect(info.width!).toBeLessThan(info.height!);
    expect(info.frameCount).toBeGreaterThanOrEqual(24);
    expect(info.timescale).toBeTruthy();
    expect(info.durationMs).toBeGreaterThanOrEqual(1000);

    expect(result.metadata).toEqual({
      width: 1080,
      height: 1920,
      fps: 24,
      frames: 24,
      durationMs: 1000,
    });
  });
});

describe('startRender and runRenderJob', () => {
  it('creates a Queued RenderJob and enqueues a U2 content_render job', async () => {
    const item = await anItem('single_image');
    const started = await startRender(db, fx.projectA, item.contentItemId, { now: () => NOW });
    expect(started.renderId).toBeTruthy();
    expect(started.jobId).toBeTruthy();

    const renderJob = await getRenderJob(db, fx.projectA, started.renderId);
    expect(renderJob?.status).toBe('Queued');
    expect(renderJob?.contentItemId).toBe(item.contentItemId);

    const job = await getJobStatus(db, fx.projectA, started.jobId);
    expect(job?.kind).toBe('content_render');
    expect(job?.status).toBe('queued');
    expect(job?.payload).toMatchObject({
      renderId: started.renderId,
      contentItemId: item.contentItemId,
    });
  });

  it('renders a single_image locally, stores the PNG through MediaStore and updates the item', async () => {
    const item = await anItem('single_image', { caption: 'TOP_SECRET_CAPTION' });
    const captured = captureLogger();
    const started = await startRender(db, fx.projectA, item.contentItemId, {
      now: () => NOW,
      logger: captured.logger,
    });
    const finished = await runRenderJob(db, fx.projectA, started.renderId, {
      now: () => NOW,
      logger: captured.logger,
    });

    expect(finished.status).toBe('Succeeded');
    expect(finished.renderer).toBe('local');
    expect(finished.failureReason).toBeNull();
    expect(finished.outputMediaIds).toHaveLength(1);

    const mediaId = finished.outputMediaIds[0]!;
    const stored = await getMedia(db, fx.projectA, mediaId);
    expect(stored.media.kind).toBe('image');
    expect(stored.media.contentType).toBe('image/png');
    expect(stored.media.key).toBe(`projects/${fx.projectA}/image/${mediaId}`);
    expect(isPng(stored.bytes)).toBe(true);
    expect(pngDimensions(stored.bytes)).toEqual({ width: 1080, height: 1080 });

    const updated = await getItem(db, fx.projectA, item.contentItemId);
    expect(updated?.version).toBe(2);
    expect(updated?.state).toBe('Evaluating');
    expect(updated?.media).toEqual([{ mediaId, order: 0 }]);
    expect(updated?.contentHash).toBe(
      publishContentHash({
        format: 'single_image',
        caption: item.caption,
        media: [{ mediaId, order: 0 }],
      }),
    );

    const renderEvents = captured.lines.filter((line) => line.event === 'content.render');
    expect(renderEvents).toHaveLength(1);
    const fields = renderEvents[0]!.fields;
    expect(fields).toMatchObject({
      projectId: fx.projectA,
      contentItemId: item.contentItemId,
      format: 'single_image',
      renderer: 'local',
      status: 'Succeeded',
      mediaCount: 1,
    });
    expect(typeof fields['durationMs']).toBe('number');
    expect(fields['durationMs'] as number).toBeGreaterThanOrEqual(0);

    const logJson = JSON.stringify(captured.lines);
    expect(logJson).not.toContain('TOP_SECRET_CAPTION');
    expect(logJson).not.toContain(Buffer.from(stored.bytes).toString('base64'));

    const audits = await auditRows(db, fx.projectA);
    expect(
      audits.some(
        (row) =>
          row.action === 'content.render_finished' && row.subjectId === started.renderId,
      ),
    ).toBe(true);
    expect(JSON.stringify(audits)).not.toContain('TOP_SECRET_CAPTION');
  });

  it('renders ordered carousel PNG slides and stores each with kind carousel_slide', async () => {
    const item = await anItem('carousel');
    const captured = captureLogger();
    const started = await startRender(db, fx.projectA, item.contentItemId, {
      now: () => NOW,
      logger: captured.logger,
    });
    const finished = await runRenderJob(db, fx.projectA, started.renderId, {
      now: () => NOW,
      logger: captured.logger,
    });
    expect(finished.status).toBe('Succeeded');
    expect(finished.outputMediaIds.length).toBeGreaterThanOrEqual(2);

    const updated = await getItem(db, fx.projectA, item.contentItemId);
    expect(updated?.media.map((entry) => entry.order)).toEqual(
      finished.outputMediaIds.map((_, index) => index),
    );
    expect(updated?.media.map((entry) => entry.mediaId)).toEqual(finished.outputMediaIds);
    for (const mediaId of finished.outputMediaIds) {
      const stored = await getMedia(db, fx.projectA, mediaId);
      expect(stored.media.kind).toBe('carousel_slide');
      expect(stored.media.contentType).toBe('image/png');
      expect(isPng(stored.bytes)).toBe(true);
    }
    expect(captured.lines.find((line) => line.event === 'content.render')?.fields).toMatchObject({
      format: 'carousel',
      renderer: 'local',
      status: 'Succeeded',
      mediaCount: finished.outputMediaIds.length,
    });
  });

  it('renders a reel locally to MP4/H.264 and stores video/mp4 in MediaStore', async () => {
    const item = await anItem('reel');
    const captured = captureLogger();
    const started = await startRender(db, fx.projectA, item.contentItemId, {
      now: () => NOW,
      logger: captured.logger,
    });
    const finished = await runRenderJob(db, fx.projectA, started.renderId, {
      now: () => NOW,
      logger: captured.logger,
    });
    expect(finished.status).toBe('Succeeded');
    expect(finished.outputMediaIds).toHaveLength(1);
    const mediaId = finished.outputMediaIds[0]!;
    const stored = await getMedia(db, fx.projectA, mediaId);
    expect(stored.media.kind).toBe('reel');
    expect(stored.media.contentType).toBe('video/mp4');
    expect(stored.media.key).toBe(`projects/${fx.projectA}/reel/${mediaId}`);
    expect(isValidH264Mp4(stored.bytes)).toBe(true);
    const info = inspectMp4(stored.bytes);
    expect(info.videoCodec).toBe('avc1');
    expect(info.width).toBe(1080);
    expect(info.height).toBe(1920);

    const updated = await getItem(db, fx.projectA, item.contentItemId);
    expect(updated?.media).toEqual([{ mediaId, order: 0 }]);
    expect(updated?.version).toBe(2);
    expect(updated?.state).toBe('Evaluating');
  });

  it('falls back to the local renderer when Canva is disabled or failing, for both carousel and reel (AT38)', async () => {
    let canvaCalls = 0;
    const failingCanva: ContentRenderer = {
      async render() {
        canvaCalls += 1;
        throw new Error('Canva export failed');
      },
    };
    const reel = await cachedReelResult();
    const localStub: ContentRenderer = {
      async render(request) {
        if (request.format === 'reel') return reel;
        return localRenderer.render(request);
      },
    };

    // Canva disabled: never called, local renders the carousel.
    const carousel = await anItem('carousel');
    const disabledStart = await startRender(db, fx.projectA, carousel.contentItemId, {
      canvaHealthy: false,
      canvaRenderer: failingCanva,
      now: () => NOW,
    });
    const disabledDone = await runRenderJob(db, fx.projectA, disabledStart.renderId, {
      canvaHealthy: false,
      canvaRenderer: failingCanva,
      now: () => NOW,
    });
    expect(disabledDone.status).toBe('Succeeded');
    expect(disabledDone.renderer).toBe('local');
    expect(canvaCalls).toBe(0);

    // Canva healthy but failing: falls back to local for the same carousel.
    const failingStart = await startRender(db, fx.projectA, carousel.contentItemId, {
      canvaHealthy: true,
      canvaRenderer: failingCanva,
      now: () => NOW,
    });
    const failingDone = await runRenderJob(db, fx.projectA, failingStart.renderId, {
      canvaHealthy: true,
      canvaRenderer: failingCanva,
      now: () => NOW,
    });
    expect(failingDone.status).toBe('Succeeded');
    expect(failingDone.renderer).toBe('local');
    expect(canvaCalls).toBe(1);

    // Canva failing on a reel: local still produces a valid MP4/H.264.
    const reelItem = await anItem('reel');
    const captured = captureLogger();
    const reelStart = await startRender(db, fx.projectA, reelItem.contentItemId, {
      canvaHealthy: true,
      canvaRenderer: failingCanva,
      renderer: localStub,
      now: () => NOW,
      logger: captured.logger,
    });
    const reelDone = await runRenderJob(db, fx.projectA, reelStart.renderId, {
      canvaHealthy: true,
      canvaRenderer: failingCanva,
      renderer: localStub,
      now: () => NOW,
      logger: captured.logger,
    });
    expect(reelDone.status).toBe('Succeeded');
    expect(reelDone.renderer).toBe('local');
    expect(reelDone.outputMediaIds).toHaveLength(1);
    const stored = await getMedia(db, fx.projectA, reelDone.outputMediaIds[0]!);
    expect(stored.media.contentType).toBe('video/mp4');
    expect(isValidH264Mp4(stored.bytes)).toBe(true);
    expect(captured.lines.find((line) => line.event === 'content.render')?.fields).toMatchObject({
      renderer: 'local',
      status: 'Succeeded',
    });
  });

  it('uses Canva when healthy and records renderer=canva', async () => {
    const reel = await cachedReelResult();
    let canvaCalls = 0;
    const canvaStub: ContentRenderer = {
      async render() {
        canvaCalls += 1;
        return {
          ...reel,
          provider: 'canva',
          model: 'canva-export',
          costActualMinor: 0,
        };
      },
    };
    const item = await anItem('reel');
    const captured = captureLogger();
    const deps = {
      canvaHealthy: true,
      canvaRenderer: canvaStub,
      now: () => NOW,
      logger: captured.logger,
    };
    const started = await startRender(db, fx.projectA, item.contentItemId, deps);
    expect(started.renderJob.renderer).toBe('canva');
    const finished = await runRenderJob(db, fx.projectA, started.renderId, deps);
    expect(finished.status).toBe('Succeeded');
    expect(finished.renderer).toBe('canva');
    expect(canvaCalls).toBe(1);
    expect(captured.lines.find((line) => line.event === 'content.render')?.fields).toMatchObject({
      renderer: 'canva',
      provider: 'canva',
      model: 'canva-export',
      status: 'Succeeded',
    });
  });

  it('rejects a landscape or too-short MP4 for a reel with RENDER_FAILED before storing it', async () => {
    const landscape = await testMp4(320, 240, 24);
    const shortVertical = await testMp4(1080, 1920, 1);
    const landscapeStub: ContentRenderer = {
      async render() {
        return {
          media: [{ bytes: landscape, contentType: 'video/mp4', kind: 'reel' }],
          metadata: { width: 320, height: 240, fps: 24, frames: 24, durationMs: 1000 },
        };
      },
    };
    const shortStub: ContentRenderer = {
      async render() {
        return {
          media: [{ bytes: shortVertical, contentType: 'video/mp4', kind: 'reel' }],
          metadata: { width: 1080, height: 1920, fps: 24, frames: 1, durationMs: 42 },
        };
      },
    };

    for (const renderer of [landscapeStub, shortStub]) {
      const item = await anItem('reel');
      const started = await startRender(db, fx.projectA, item.contentItemId, {
        renderer,
        now: () => NOW,
      });
      const finished = await runRenderJob(db, fx.projectA, started.renderId, {
        renderer,
        now: () => NOW,
      });
      expect(finished.status).toBe('Failed');
      expect(finished.failureReason).toBe('RENDER_FAILED');
      expect(finished.outputMediaIds).toEqual([]);
      const after = await getItem(db, fx.projectA, item.contentItemId);
      expect(after?.state).toBe('Draft');
      const reviews = await db
        .select()
        .from(reviewItems)
        .where(eq(reviewItems.subjectId, item.contentItemId));
      expect(reviews).toHaveLength(0);
    }
  });

  it('requires owner budget approval for Gemini Omni and calls it only through ProviderHub', async () => {
    const reel = await cachedReelResult();
    const reelBytes = reel.media[0]!.bytes;
    const hub = stubHub(() =>
      hubResponse(
        'google',
        'gemini-omni',
        {
          media: [
            {
              bytesBase64: Buffer.from(reelBytes).toString('base64'),
              contentType: 'video/mp4',
              kind: 'reel',
            },
          ],
          metadata: reel.metadata,
        },
        { costActualMinor: 250 },
      ),
    );

    const unapprovedItem = await anItem('reel');
    const unapprovedStart = await startRender(db, fx.projectA, unapprovedItem.contentItemId, {
      rendererKind: 'gemini_omni',
      now: () => NOW,
    });
    expect(unapprovedStart.renderJob.renderer).toBe('gemini_omni');
    const unapprovedDone = await runRenderJob(db, fx.projectA, unapprovedStart.renderId, {
      hub,
      geminiBudgetApproved: false,
      now: () => NOW,
    });
    expect(unapprovedDone.status).toBe('Failed');
    expect(unapprovedDone.failureReason).toBe('BUDGET_APPROVAL_REQUIRED');
    expect(hub.requests).toHaveLength(0);
    const stillDraft = await getItem(db, fx.projectA, unapprovedItem.contentItemId);
    expect(stillDraft?.state).toBe('Draft');
    expect(stillDraft?.version).toBe(1);

    const approvedItem = await anItem('reel');
    const captured = captureLogger();
    const approvedStart = await startRender(db, fx.projectA, approvedItem.contentItemId, {
      rendererKind: 'gemini_omni',
      now: () => NOW,
      logger: captured.logger,
    });
    const approvedDone = await runRenderJob(db, fx.projectA, approvedStart.renderId, {
      hub,
      geminiBudgetApproved: true,
      now: () => NOW,
      logger: captured.logger,
    });
    expect(approvedDone.status).toBe('Succeeded');
    expect(approvedDone.renderer).toBe('gemini_omni');
    expect(hub.requests).toHaveLength(1);
    expect(hub.requests[0]?.capability).toBe('video');
    expect(hub.requests[0]?.projectId).toBe(fx.projectA);
    const stored = await getMedia(db, fx.projectA, approvedDone.outputMediaIds[0]!);
    expect(stored.media.contentType).toBe('video/mp4');
    expect(isValidH264Mp4(stored.bytes)).toBe(true);
    expect(captured.lines.find((line) => line.event === 'content.render')?.fields).toMatchObject({
      renderer: 'gemini_omni',
      provider: 'google',
      model: 'gemini-omni',
      costActualMinor: 250,
      status: 'Succeeded',
    });
  });

  it('rejects a GIF or script returned for a reel with RENDER_FAILED, leaves Draft and creates no review item', async () => {
    const gifStub: ContentRenderer = {
      async render() {
        return {
          media: [
            {
              bytes: new TextEncoder().encode('GIF89a-not-a-video'),
              contentType: 'video/mp4',
              kind: 'reel',
            },
          ],
          metadata: { width: 1080, height: 1920, fps: 24, frames: 24, durationMs: 1000 },
        };
      },
    };
    const scriptStub: ContentRenderer = {
      async render() {
        return {
          media: [
            {
              bytes: new TextEncoder().encode('https://example.com/a-script.txt'),
              contentType: 'text/plain',
              kind: 'reel',
            },
          ],
          metadata: { width: 1080, height: 1920, fps: 24, frames: 24, durationMs: 1000 },
        };
      },
    };

    const item = await anItem('reel');
    const captured = captureLogger();
    const gifStart = await startRender(db, fx.projectA, item.contentItemId, {
      renderer: gifStub,
      now: () => NOW,
      logger: captured.logger,
    });
    const gifDone = await runRenderJob(db, fx.projectA, gifStart.renderId, {
      renderer: gifStub,
      now: () => NOW,
      logger: captured.logger,
    });
    expect(gifDone.status).toBe('Failed');
    expect(gifDone.failureReason).toBe('RENDER_FAILED');
    expect(gifDone.outputMediaIds).toEqual([]);

    let after = await getItem(db, fx.projectA, item.contentItemId);
    expect(after?.state).toBe('Draft');
    expect(after?.version).toBe(1);
    expect(after?.media).toEqual(item.media);
    expect(await db.select().from(reviewItems)).toHaveLength(0);

    const scriptStart = await startRender(db, fx.projectA, item.contentItemId, {
      renderer: scriptStub,
      now: () => NOW,
      logger: captured.logger,
    });
    const scriptDone = await runRenderJob(db, fx.projectA, scriptStart.renderId, {
      renderer: scriptStub,
      now: () => NOW,
      logger: captured.logger,
    });
    expect(scriptDone.status).toBe('Failed');
    expect(scriptDone.failureReason).toBe('RENDER_FAILED');
    after = await getItem(db, fx.projectA, item.contentItemId);
    expect(after?.state).toBe('Draft');
    expect(after?.version).toBe(1);
    expect(await db.select().from(reviewItems)).toHaveLength(0);

    const renderEvents = captured.lines.filter((line) => line.event === 'content.render');
    expect(renderEvents.length).toBeGreaterThanOrEqual(2);
    expect(renderEvents.at(-1)?.fields).toMatchObject({
      status: 'Failed',
      failureReason: 'RENDER_FAILED',
      mediaCount: 0,
    });
  });

  it('worker retries a failed render once through the U2 job runner and succeeds on the next attempt', async () => {
    let calls = 0;
    const flaky: ContentRenderer = {
      async render(input) {
        calls += 1;
        if (calls === 1) throw new Error('first local render failed');
        return localRenderer.render(input);
      },
    };
    const item = await anItem('single_image');
    const started = await startRender(db, fx.projectA, item.contentItemId, {
      renderer: flaky,
      now: () => NOW,
    });
    let nowMs = NOW.getTime();
    const opts = {
      renderer: flaky,
      now: () => new Date(nowMs),
      runner: { retryBaseMs: 1, retryJitterMs: 0, random: () => 0 },
    };

    const first = await runNextContentRenderJob(db, opts);
    expect(first?.outcome).toBe('queued');
    expect((await getJobStatus(db, fx.projectA, started.jobId))?.status).toBe('queued');
    expect((await getRenderJob(db, fx.projectA, started.renderId))?.status).toBe('Queued');

    nowMs += 5_000;
    const second = await runNextContentRenderJob(db, opts);
    expect(second?.outcome).toBe('succeeded');
    expect((await getJobStatus(db, fx.projectA, started.jobId))?.status).toBe('succeeded');
    expect((await getRenderJob(db, fx.projectA, started.renderId))?.status).toBe('Succeeded');
    expect((await getItem(db, fx.projectA, item.contentItemId))?.state).toBe('Evaluating');
  });

  it('worker closes the U2 job failed after retry attempts are exhausted', async () => {
    const failing: ContentRenderer = {
      async render() {
        throw new Error('always fails');
      },
    };
    const item = await anItem('single_image');
    const started = await startRender(db, fx.projectA, item.contentItemId, {
      renderer: failing,
      now: () => NOW,
    });
    let nowMs = NOW.getTime();
    const opts = {
      renderer: failing,
      now: () => new Date(nowMs),
      runner: { retryBaseMs: 1, retryJitterMs: 0, random: () => 0 },
    };
    const outcomes: Array<string | undefined> = [];
    for (let index = 0; index < 3; index += 1) {
      outcomes.push((await runNextContentRenderJob(db, opts))?.outcome);
      nowMs += 5_000;
    }
    expect(outcomes).toEqual(['queued', 'queued', 'failed']);
    const job = await getJobStatus(db, fx.projectA, started.jobId);
    expect(job?.status).toBe('failed');
    expect(job?.attempt).toBe(3);
    expect((await getRenderJob(db, fx.projectA, started.renderId))?.status).toBe('Failed');
    expect((await getItem(db, fx.projectA, item.contentItemId))?.state).toBe('Draft');
  });

  it('worker fails a malformed content_render payload non-retryably', async () => {
    const enqueued = await enqueue(
      db,
      fx.projectA,
      { kind: 'content_render', payload: {} },
      { now: () => NOW },
    );
    const result = await runNextContentRenderJob(db, {
      now: () => NOW,
      runner: { retryBaseMs: 0, retryJitterMs: 0, random: () => 0 },
    });
    expect(result?.outcome).toBe('failed');
    const job = await getJobStatus(db, fx.projectA, enqueued.jobId);
    expect(job?.status).toBe('failed');
    expect(job?.attempt).toBe(1);
  });

  it('keeps rendered media project-scoped in MediaStore and refuses a read from another project', async () => {
    const item = await anItem('single_image', { caption: 'ANOTHER_PRIVATE_CAPTION' });
    const captured = captureLogger();
    const started = await startRender(db, fx.projectA, item.contentItemId, {
      now: () => NOW,
      logger: captured.logger,
    });
    const finished = await runRenderJob(db, fx.projectA, started.renderId, {
      now: () => NOW,
      logger: captured.logger,
    });
    const mediaId = finished.outputMediaIds[0]!;

    const mediaRow = await db
      .select()
      .from(mediaObjects)
      .where(eq(mediaObjects.mediaId, mediaId))
      .limit(1);
    expect(mediaRow[0]?.projectId).toBe(fx.projectA);
    expect(mediaRow[0]?.key.startsWith(`projects/${fx.projectA}/`)).toBe(true);

    await expect(getMedia(db, fx.projectB, mediaId)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(JSON.stringify(captured.lines)).not.toContain('ANOTHER_PRIVATE_CAPTION');
  });
});
