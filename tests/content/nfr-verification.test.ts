/**
 * NFR verification for u4-content (plan Step 9): timing (NFR17.x),
 * scalability fixtures (NFR18.x), reliability/security edge cases (NFR19.x),
 * structural/tenancy guarantees (NFR20.x/NFR21.x) and observability log shapes
 * (NFR22.x). Everything runs against the real in-process PGlite database with
 * stubbed ProviderHub/renderer seams; no live provider, Canva or platform call
 * is made.
 */

import { performance } from 'node:perf_hooks';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../src/db/client';
import { lifecycleStates, projects } from '../../src/foundation/db/schema';
import {
  approvals,
  authorizations,
  contentItems,
  reviewItems,
  type ContentItemState,
} from '../../src/foundation/db/u4-schema';
import { getJobStatus } from '../../src/foundation/jobs/store';
import { getMedia, putMedia } from '../../src/foundation/media/store';
import { createLogger, type Logger } from '../../src/shared/logger';
import {
  CONTRACT_HASH_VECTORS_V1,
  DM_HASH_VECTOR_V1,
  PLAN_CHANGE_HASH_VECTOR_V1,
  PUBLISH_HASH_VECTOR_V1,
  PUBLISH_SINGLE_IMAGE_HASH_VECTOR_V1,
  REFUND_HASH_VECTOR_V1,
  canonicalPublishInput,
  canonicalStringify,
  dmContentHash,
  formatToPublishKind,
  publishContentHash,
  refundContentHash,
  reviewContentHash,
  sha256Hex,
  type ContentFormat,
  type PublishInput,
} from '../../src/shared/contracts/v1';
import {
  ContentError,
  computeItemContentHash,
  createItem,
  createPlan,
  createRenderJob,
  editItem,
  getItem,
  getPlan,
  getRenderJob,
  latestPassedEvaluation,
  listItems,
  listPlans,
  listRejectedForRedraft,
  requireItem,
  type ContentErrorCode,
  type ContentItem,
} from '../../src/foundation/content/contentRepo';
import { evaluateItem } from '../../src/foundation/content/evaluator';
import {
  PREVIEW_MAX_BYTES,
  approveItem,
  buildContentPreview,
  editReviewItem,
  getApproval,
  getReviewItem,
  listApprovalQueue,
  listReviewItems,
  onProjectPaused,
  onProjectResumed,
  rejectItem,
  submitForReview,
  submitReviewItem,
  validateContentItemPreview,
  type ReviewItem,
} from '../../src/foundation/content/reviewDesk';
import {
  AUTHORIZATION_TTL_MS,
  authorize,
  consumeAuthorization,
  getAuthorization,
  listAuthorizationsForApproval,
  type AuthorityRequest,
  type ConsumeTuple,
} from '../../src/foundation/content/approvalGate';
import { runRenderJob, startRender } from '../../src/foundation/content/renderService';
import {
  createLocalRenderer,
  escapeText,
  inspectMp4,
  isPng,
  isValidH264Mp4,
  localRenderer,
  type ContentRenderer,
  type RenderResult,
} from '../../src/foundation/content/renderer';
import { auditRows, refusal } from '../fixtures/u1';
import { closeTestDb, openTestDb } from '../setup';
import {
  NICHE,
  NOW,
  OWNER_ID,
  OTHER_OWNER_ID,
  PROJECT_A,
  PROJECT_B,
  PROJECT_OTHER,
  hubResponse,
  seedContent,
  stubHub,
  type ContentFixture,
} from './helpers';

const PROJECT_C = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const PROJECT_D = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

let db: Db;
let fx: ContentFixture;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  fx = await seedContent(db);
});

/* -------------------------------------------------------------------------- *
 * Shared helpers.
 * -------------------------------------------------------------------------- */

type CapturedLine = {
  level: string;
  event: string;
  fields: Record<string, unknown>;
  at: string;
};

function captureLogger(): { logger: Logger; lines: CapturedLine[] } {
  const lines: CapturedLine[] = [];
  const logger = createLogger((line) => {
    lines.push(line as CapturedLine);
  }, () => NOW);
  return { logger, lines };
}

function p95(samples: number[]): number {
  const sorted = [...samples].sort((left, right) => left - right);
  const index = Math.max(0, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[index] ?? 0;
}

async function expectContentError(
  promise: Promise<unknown>,
  codes: ContentErrorCode | readonly ContentErrorCode[],
): Promise<ContentError> {
  const allowed = Array.isArray(codes) ? codes : [codes];
  let caught: unknown = null;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ContentError);
  const error = caught as ContentError;
  expect(allowed).toContain(error.code);
  return error;
}

function pngBytes(extraText?: string): Uint8Array {
  if (extraText === undefined) return new Uint8Array(PNG_SIGNATURE);
  return new Uint8Array([...PNG_SIGNATURE, ...new TextEncoder().encode(extraText)]);
}

function pngDimensions(bytes: Uint8Array): { width: number; height: number } {
  expect(isPng(bytes)).toBe(true);
  expect(String.fromCharCode(...bytes.slice(12, 16))).toBe('IHDR');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

async function storedImage(projectId: string): Promise<string> {
  const record = await putMedia(db, projectId, 'image', pngBytes(), {
    contentType: 'image/png',
    ownerKind: 'content_item',
    ownerId: 'fixture',
  });
  return record.mediaId;
}

async function storedReelPlaceholder(projectId: string): Promise<string> {
  const record = await putMedia(
    db,
    projectId,
    'reel',
    new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]),
    { contentType: 'video/mp4', ownerKind: 'content_item', ownerId: 'fixture' },
  );
  return record.mediaId;
}

function strategyFor(projectId: string): string {
  if (projectId === PROJECT_A) return fx.strategyA;
  if (projectId === PROJECT_B) return fx.strategyB;
  return fx.otherStrategyId;
}

function briefFor(projectId: string): string {
  if (projectId === PROJECT_A) return fx.briefA;
  if (projectId === PROJECT_B) return fx.briefB;
  return fx.otherBriefId;
}

function passingScores(): Record<string, number> {
  return { hook: 0.8, relevance: 0.8, brand: 0.8, quality: 0.8, cta: 0.8 };
}

function passingHub(costActualMinor = 0): ReturnType<typeof stubHub> {
  return stubHub(() =>
    hubResponse('openai', 'gpt-eval', passingScores(), { costActualMinor }),
  );
}

async function setLifecycle(projectId: string, state: 'Active' | 'Paused'): Promise<void> {
  await db.update(lifecycleStates).set({ state }).where(eq(lifecycleStates.projectId, projectId));
}

async function insertOwnedProject(projectId: string, name: string): Promise<void> {
  await db.insert(projects).values({
    projectId,
    ownerId: OWNER_ID,
    name,
    niche: NICHE,
    businessModel: 'content',
    autonomyMode: 'Assisted',
    createdAt: NOW,
    updatedAt: NOW,
  });
  await db.insert(lifecycleStates).values({
    projectId,
    state: 'Active',
    reason: '',
    changedAt: NOW,
  });
}

type DraftOptions = {
  projectId?: string;
  format?: ContentFormat;
  caption?: string;
  mediaId?: string;
  firstComment?: string;
  locationId?: string;
  linkUrl?: string;
  isAffiliate?: boolean;
  disclosure?: string | null;
  at?: Date;
};

async function draftItem(
  options: DraftOptions = {},
): Promise<{ item: ContentItem; planId: string; mediaId: string }> {
  const projectId = options.projectId ?? PROJECT_A;
  const at = options.at ?? NOW;
  const plan = await createPlan(
    db,
    projectId,
    { strategyId: strategyFor(projectId), objective: 'Grow saves with a one-page budget' },
    { now: () => at },
  );
  const format = options.format ?? 'single_image';
  const mediaId =
    options.mediaId ??
    (format === 'reel' ? await storedReelPlaceholder(projectId) : await storedImage(projectId));
  const item = await createItem(
    db,
    projectId,
    {
      planId: plan.planId,
      briefId: briefFor(projectId),
      objective: 'Get saves',
      format,
      caption: options.caption ?? 'NFR caption',
      ...(options.firstComment === undefined ? {} : { firstComment: options.firstComment }),
      ...(options.locationId === undefined ? {} : { locationId: options.locationId }),
      ...(options.isAffiliate === undefined ? {} : { isAffiliate: options.isAffiliate }),
      ...(options.disclosure === undefined ? {} : { disclosure: options.disclosure }),
      media: [{ mediaId, order: 0 }],
      ...(options.linkUrl === undefined ? {} : { linkUrl: options.linkUrl }),
    },
    { now: () => at },
  );
  return { item, planId: plan.planId, mediaId };
}

async function readyItem(
  options: DraftOptions = {},
): Promise<{ item: ContentItem; planId: string; mediaId: string }> {
  const projectId = options.projectId ?? PROJECT_A;
  const at = options.at ?? NOW;
  const draft = await draftItem(options);
  await evaluateItem(db, projectId, draft.item.contentItemId, passingHub(), { now: () => at });
  const item = await requireItem(db, projectId, draft.item.contentItemId);
  return { item, planId: draft.planId, mediaId: draft.mediaId };
}

async function submittedContent(
  options: DraftOptions & { reviewAt?: Date; logger?: Logger } = {},
): Promise<{ item: ContentItem; review: ReviewItem; planId: string; mediaId: string }> {
  const projectId = options.projectId ?? PROJECT_A;
  const ready = await readyItem(options);
  const reviewAt = options.reviewAt ?? options.at ?? NOW;
  const review = await submitForReview(db, projectId, ready.item.contentItemId, {
    now: () => reviewAt,
    ...(options.logger === undefined ? {} : { logger: options.logger }),
  });
  const item = await requireItem(db, projectId, ready.item.contentItemId);
  return { item, review, planId: ready.planId, mediaId: ready.mediaId };
}

async function approvedContent(
  options: DraftOptions & { reviewAt?: Date; approveAt?: Date; logger?: Logger } = {},
): Promise<{
  item: ContentItem;
  review: ReviewItem;
  approval: Awaited<ReturnType<typeof approveItem>>;
  planId: string;
  mediaId: string;
}> {
  const projectId = options.projectId ?? PROJECT_A;
  const submitted = await submittedContent(options);
  const approveAt = options.approveAt ?? options.reviewAt ?? options.at ?? NOW;
  const approval = await approveItem(
    db,
    OWNER_ID,
    projectId,
    submitted.review.itemId,
    submitted.review.version,
    submitted.review.contentHash,
    undefined,
    {
      now: () => approveAt,
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    },
  );
  const item = await requireItem(db, projectId, submitted.item.contentItemId);
  return { ...submitted, item, approval };
}

function publishRequest(item: ContentItem, approval: { approvalId: string; contentHash: string; version: number }): AuthorityRequest {
  return {
    projectId: item.projectId,
    approvalId: approval.approvalId,
    contentHash: approval.contentHash,
    action: 'publish',
    subjectId: item.contentItemId,
  };
}

function publishTuple(item: ContentItem, approval: { approvalId: string; contentHash: string; version: number }): ConsumeTuple {
  return {
    projectId: item.projectId,
    approvalId: approval.approvalId,
    contentHash: approval.contentHash,
    action: 'publish',
    subjectId: item.contentItemId,
    version: approval.version,
  };
}

const CONTENT_DIR = join(process.cwd(), 'src', 'foundation', 'content');
const U4_SOURCES: Array<{ file: string; source: string }> = [
  ...readdirSync(CONTENT_DIR)
    .filter((file) => file.endsWith('.ts'))
    .map((file) => ({
      file: `foundation/content/${file}`,
      source: readFileSync(join(CONTENT_DIR, file), 'utf8'),
    })),
  {
    file: 'app/api/content/route.ts',
    source: readFileSync(
      join(process.cwd(), 'src', 'app', 'api', 'content', 'route.ts'),
      'utf8',
    ),
  },
  {
    file: 'app/api/review/route.ts',
    source: readFileSync(
      join(process.cwd(), 'src', 'app', 'api', 'review', 'route.ts'),
      'utf8',
    ),
  },
];

/* -------------------------------------------------------------------------- *
 * NFR17 — timing targets (with stubbed providers and rendering).
 * -------------------------------------------------------------------------- */

describe('NFR17 timing', () => {
  it('NFR17.1: creates a content plan and item within 300 ms after warm-up', async () => {
    const mediaId = await storedImage(PROJECT_A);
    const warmPlan = await createPlan(
      db,
      PROJECT_A,
      { strategyId: fx.strategyA, objective: 'Warm the connection' },
      { now: () => NOW },
    );
    await createItem(
      db,
      PROJECT_A,
      {
        planId: warmPlan.planId,
        briefId: fx.briefA,
        objective: 'Warm item',
        format: 'single_image',
        caption: 'Warm caption',
        media: [{ mediaId, order: 0 }],
      },
      { now: () => NOW },
    );

    const planTimes: number[] = [];
    const itemTimes: number[] = [];
    let reusablePlanId = warmPlan.planId;
    for (let index = 0; index < 5; index += 1) {
      let started = performance.now();
      const plan = await createPlan(
        db,
        PROJECT_A,
        { strategyId: fx.strategyA, objective: `Timed plan ${index}` },
        { now: () => NOW },
      );
      planTimes.push(performance.now() - started);
      reusablePlanId = plan.planId;

      started = performance.now();
      await createItem(
        db,
        PROJECT_A,
        {
          planId: reusablePlanId,
          briefId: fx.briefA,
          objective: 'Timed item',
          format: 'single_image',
          caption: `Timed caption ${index}`,
          media: [{ mediaId, order: 0 }],
        },
        { now: () => NOW },
      );
      itemTimes.push(performance.now() - started);
    }

    expect(p95(planTimes)).toBeLessThanOrEqual(300);
    expect(p95(itemTimes)).toBeLessThanOrEqual(300);
  });

  it('NFR17.2: render starts as an asynchronous job and completes within 120 s', async () => {
    const draft = await draftItem({ caption: 'Timing render caption' });
    const renderer: ContentRenderer = {
      async render(): Promise<RenderResult> {
        return {
          media: [{ bytes: pngBytes(), contentType: 'image/png', kind: 'image' }],
          metadata: { width: 1080, height: 1080, fps: 0, frames: 1, durationMs: 0 },
        };
      },
    };
    const captured = captureLogger();

    const startAt = performance.now();
    const started = await startRender(db, PROJECT_A, draft.item.contentItemId, {
      renderer,
      now: () => NOW,
      logger: captured.logger,
    });
    const acceptMs = performance.now() - startAt;
    expect(acceptMs).toBeLessThanOrEqual(60_000);
    expect(started.renderJob.status).toBe('Queued');
    expect(started.jobId).toBeTruthy();

    const queuedJob = await getJobStatus(db, PROJECT_A, started.jobId);
    expect(queuedJob?.kind).toBe('content_render');
    expect(queuedJob?.status).toBe('queued');
    const storedJob = await getRenderJob(db, PROJECT_A, started.renderId);
    expect(storedJob?.status).toBe('Queued');

    const runAt = performance.now();
    const finished = await runRenderJob(db, PROJECT_A, started.renderId, {
      renderer,
      now: () => NOW,
      logger: captured.logger,
    });
    const runMs = performance.now() - runAt;
    expect(runMs).toBeLessThanOrEqual(120_000);
    expect(finished.status).toBe('Succeeded');
    expect(finished.outputMediaIds).toHaveLength(1);
  });

  it('NFR17.3: evaluation with a stubbed ProviderHub completes within 10 s', async () => {
    const draft = await draftItem({ caption: 'Timing evaluation caption' });
    await evaluateItem(db, PROJECT_A, draft.item.contentItemId, passingHub(), {
      now: () => NOW,
    });
    const second = await draftItem({ caption: 'Timed evaluation caption' });
    const hub = passingHub();
    const started = performance.now();
    const evaluation = await evaluateItem(db, PROJECT_A, second.item.contentItemId, hub, {
      now: () => NOW,
    });
    const elapsed = performance.now() - started;

    expect(elapsed).toBeLessThanOrEqual(10_000);
    expect(evaluation.passed).toBe(true);
    expect(hub.requests).toHaveLength(1);
  });

  it('NFR17.4: the owner queue for 4 projects and 50 items answers within 500 ms', async () => {
    await insertOwnedProject(PROJECT_C, 'Delta');
    await insertOwnedProject(PROJECT_D, 'Epsilon');
    const projectIds = [PROJECT_A, PROJECT_B, PROJECT_C, PROJECT_D];
    const base = NOW.getTime() + 10_000;
    for (let index = 0; index < 50; index += 1) {
      const projectId = projectIds[index % projectIds.length]!;
      const at = new Date(base + index * 1000);
      await submitReviewItem(
        db,
        projectId,
        {
          kind: 'dm_reply',
          subjectId: `timing-queue-${index}`,
          preview: { to: 'ig-user', text: `Timing reply ${index}` },
        },
        { now: () => at },
      );
    }

    await listApprovalQueue(db, OWNER_ID, { limit: 50, now: () => new Date(base + 120_000) });
    const started = performance.now();
    const page = await listApprovalQueue(db, OWNER_ID, {
      limit: 50,
      now: () => new Date(base + 120_000),
    });
    const elapsed = performance.now() - started;

    expect(elapsed).toBeLessThanOrEqual(500);
    expect(page.items).toHaveLength(50);
    expect(page.nextCursor).toBeNull();
    expect(new Set(page.items.map((item) => item.projectId)).size).toBe(4);
  });

  it('NFR17.5: approve, edit, reject and authorize each finish within 200 ms', async () => {
    // Warm up every operation once.
    const warmApprove = await submitReviewItem(db, PROJECT_A, {
      kind: 'dm_reply',
      subjectId: 'warm-approve',
      preview: { to: 'ig-user', text: 'warm approve' },
    });
    const warmApproval = await approveItem(
      db,
      OWNER_ID,
      PROJECT_A,
      warmApprove.itemId,
      warmApprove.version,
      warmApprove.contentHash,
    );
    await authorize(db, OWNER_ID, {
      projectId: PROJECT_A,
      approvalId: warmApproval.approvalId,
      contentHash: warmApprove.contentHash,
      action: 'reply',
      subjectId: 'warm-approve',
    });
    await editReviewItem(db, OWNER_ID, PROJECT_A, warmApprove.itemId, { text: 'warm edited' });
    const warmReject = await submitReviewItem(db, PROJECT_A, {
      kind: 'dm_reply',
      subjectId: 'warm-reject',
      preview: { to: 'ig-user', text: 'warm reject' },
    });
    await rejectItem(
      db,
      OWNER_ID,
      PROJECT_A,
      warmReject.itemId,
      warmReject.version,
      warmReject.contentHash,
      'warm reject reason',
    );

    const item = await submitReviewItem(db, PROJECT_A, {
      kind: 'dm_reply',
      subjectId: 'timed-dm',
      preview: { to: 'ig-user', text: 'timed text' },
    });

    let started = performance.now();
    const approval = await approveItem(
      db,
      OWNER_ID,
      PROJECT_A,
      item.itemId,
      item.version,
      item.contentHash,
    );
    expect(performance.now() - started).toBeLessThanOrEqual(200);

    started = performance.now();
    const issued = await authorize(db, OWNER_ID, {
      projectId: PROJECT_A,
      approvalId: approval.approvalId,
      contentHash: item.contentHash,
      action: 'reply',
      subjectId: 'timed-dm',
    });
    expect(performance.now() - started).toBeLessThanOrEqual(200);
    expect(issued.authorizationId).toBeTruthy();

    started = performance.now();
    const edited = await editReviewItem(db, OWNER_ID, PROJECT_A, item.itemId, {
      text: 'timed edited',
    });
    expect(performance.now() - started).toBeLessThanOrEqual(200);

    started = performance.now();
    const rejected = await rejectItem(
      db,
      OWNER_ID,
      PROJECT_A,
      item.itemId,
      edited.version,
      edited.contentHash,
      'timed reject',
    );
    expect(performance.now() - started).toBeLessThanOrEqual(200);
    expect(rejected.state).toBe('Rejected');
  });

  it('NFR17.6: canonical 100 KB publish hash recomputes within 10 ms', () => {
    const input: PublishInput = {
      kind: 'image',
      caption: 'x'.repeat(100 * 1024),
      media: [{ mediaId: 'media-1', order: 0 }],
    };
    publishContentHash(input);
    const samples: number[] = [];
    for (let index = 0; index < 5; index += 1) {
      const started = performance.now();
      const hash = publishContentHash(input);
      samples.push(performance.now() - started);
      expect(hash).toHaveLength(64);
    }
    expect(p95(samples)).toBeLessThanOrEqual(10);
  });
});

/* -------------------------------------------------------------------------- *
 * NFR18 — scalability fixtures.
 * -------------------------------------------------------------------------- */

describe('NFR18 scalability fixtures', () => {
  it('NFR18.1: stores 1,000 content items and lists by project/state newest first', async () => {
    const plan = await createPlan(
      db,
      PROJECT_A,
      { strategyId: fx.strategyA, objective: 'Scale plan' },
      { now: () => NOW },
    );
    const mediaId = await storedImage(PROJECT_A);
    const base = NOW.getTime();
    const rows = Array.from({ length: 1000 }, (_, index) => {
      const state: ContentItemState = index % 2 === 0 ? 'Draft' : 'Ready';
      const at = new Date(base + index * 1000);
      return {
        projectId: PROJECT_A,
        planId: plan.planId,
        briefId: fx.briefA,
        objective: 'Scale objective',
        format: 'single_image' as const,
        caption: `Scale item ${index}`,
        firstComment: null,
        locationId: null,
        isAffiliate: false,
        disclosure: null,
        media: [{ mediaId, order: 0 }],
        linkUrl: null,
        version: 1,
        contentHash: sha256Hex(`nfr18.1:${index}`),
        state,
        createdAt: at,
        updatedAt: at,
      };
    });
    for (let offset = 0; offset < rows.length; offset += 200) {
      await db.insert(contentItems).values(rows.slice(offset, offset + 200));
    }

    const stored = await db
      .select({ contentItemId: contentItems.contentItemId })
      .from(contentItems)
      .where(eq(contentItems.projectId, PROJECT_A));
    expect(stored).toHaveLength(1000);

    const all = await listItems(db, PROJECT_A, { limit: 50 });
    expect(all).toHaveLength(50);
    expect(all[0]?.caption).toBe('Scale item 999');

    const ready = await listItems(db, PROJECT_A, { state: 'Ready', limit: 50 });
    expect(ready).toHaveLength(50);
    expect(ready.every((item) => item.state === 'Ready')).toBe(true);
    expect(ready[0]?.caption).toBe('Scale item 999');
  });

  it('NFR18.2: accepts 50 pillars and 30 calendar entries, and refuses one more', async () => {
    const pillars = Array.from({ length: 50 }, (_, index) => ({
      name: `Pillar ${index}`,
      description: `Description ${index}`,
    }));
    const calendar = Array.from({ length: 30 }, (_, index) => ({
      date: `2026-12-${String((index % 28) + 1).padStart(2, '0')}`,
      format: (['single_image', 'carousel', 'reel'] as const)[index % 3]!,
    }));
    const plan = await createPlan(
      db,
      PROJECT_A,
      { strategyId: fx.strategyA, objective: 'Maximum horizon', pillars, calendar },
      { now: () => NOW },
    );
    expect(plan.pillars).toHaveLength(50);
    expect(plan.calendar).toHaveLength(30);
    const readBack = await getPlan(db, PROJECT_A, plan.planId);
    expect(readBack?.pillars).toHaveLength(50);
    expect(readBack?.calendar).toHaveLength(30);

    await expectContentError(
      createPlan(
        db,
        PROJECT_A,
        {
          strategyId: fx.strategyA,
          objective: 'Too many pillars',
          pillars: [...pillars, { name: 'Extra', description: 'Extra pillar' }],
        },
        { now: () => NOW },
      ),
      'INVALID_INPUT',
    );
    await expectContentError(
      createPlan(
        db,
        PROJECT_A,
        {
          strategyId: fx.strategyA,
          objective: 'Too many calendar entries',
          calendar: [...calendar, { date: '2027-01-01', format: 'single_image' }],
        },
        { now: () => NOW },
      ),
      'INVALID_INPUT',
    );
  });

  it('NFR18.3: cursor-paginates across 4 owner projects, max 50 per page, no other-owner leak', async () => {
    await insertOwnedProject(PROJECT_C, 'Delta');
    await insertOwnedProject(PROJECT_D, 'Epsilon');
    const projectIds = [PROJECT_A, PROJECT_B, PROJECT_C, PROJECT_D];
    const base = NOW.getTime() + 20_000;
    for (let index = 0; index < 60; index += 1) {
      const projectId = projectIds[index % projectIds.length]!;
      const at = new Date(base + index * 1000);
      await submitReviewItem(
        db,
        projectId,
        {
          kind: 'dm_reply',
          subjectId: `queue-${index}`,
          preview: { to: 'ig-user', text: `Queued reply ${index}` },
        },
        { now: () => at },
      );
    }
    await submitReviewItem(
      db,
      PROJECT_OTHER,
      {
        kind: 'dm_reply',
        subjectId: 'other-queue',
        preview: { to: 'ig-other', text: 'Other owner reply' },
      },
      { now: () => new Date(base + 999_000) },
    );

    const page1 = await listApprovalQueue(db, OWNER_ID, {
      limit: 50,
      now: () => new Date(base + 120_000),
    });
    expect(page1.items).toHaveLength(50);
    expect(page1.nextCursor).not.toBeNull();
    expect(page1.items[0]?.subjectId).toBe('queue-59');
    expect(new Set(page1.items.map((item) => item.projectId))).toEqual(
      new Set(projectIds),
    );
    expect(page1.items.some((item) => item.subjectId === 'other-queue')).toBe(false);

    const page2 = await listApprovalQueue(db, OWNER_ID, {
      limit: 50,
      cursor: page1.nextCursor ?? undefined,
      now: () => new Date(base + 120_000),
    });
    expect(page2.items).toHaveLength(10);
    expect(page2.nextCursor).toBeNull();
    const subjects = [...page1.items, ...page2.items].map((item) => item.subjectId);
    expect(new Set(subjects).size).toBe(60);
    expect(subjects).not.toContain('other-queue');
    expect(page2.items.at(-1)?.subjectId).toBe('queue-0');

    const capped = await listApprovalQueue(db, OWNER_ID, { limit: 500 });
    expect(capped.items).toHaveLength(50);
    expect(capped.nextCursor).not.toBeNull();

    const otherQueue = await listApprovalQueue(db, OTHER_OWNER_ID, { limit: 50 });
    expect(otherQueue.items.map((item) => item.subjectId)).toEqual(['other-queue']);
  });

  it('NFR18.4: retains 100 versions of approvals and authorizations with one active approval per version', async () => {
    const seeded = await submitReviewItem(
      db,
      PROJECT_A,
      {
        kind: 'dm_reply',
        subjectId: 'history-100',
        preview: { to: 'ig-user-history', text: 'History reply' },
      },
      { now: () => NOW },
    );
    const firstApproval = await approveItem(
      db,
      OWNER_ID,
      PROJECT_A,
      seeded.itemId,
      seeded.version,
      seeded.contentHash,
      undefined,
      { now: () => NOW },
    );
    await db
      .update(approvals)
      .set({ state: 'Invalidated', invalidatedAt: NOW })
      .where(eq(approvals.approvalId, firstApproval.approvalId));

    const hashFor = (version: number): string => sha256Hex(`history-version:${version}`);
    const historicalApprovals = Array.from({ length: 98 }, (_, index) => {
      const version = index + 2;
      return {
        projectId: PROJECT_A,
        itemId: seeded.itemId,
        version,
        contentHash: hashFor(version),
        approvedAt: NOW,
        scheduledAt: null,
        state: 'Invalidated' as const,
        invalidatedAt: NOW,
      };
    });
    const insertedHistorical = await db
      .insert(approvals)
      .values(historicalApprovals)
      .returning({ approvalId: approvals.approvalId, version: approvals.version });

    await db
      .update(reviewItems)
      .set({ version: 100, contentHash: hashFor(100), state: 'Approved', updatedAt: NOW })
      .where(eq(reviewItems.itemId, seeded.itemId));
    const [activeApproval] = await db
      .insert(approvals)
      .values({
        projectId: PROJECT_A,
        itemId: seeded.itemId,
        version: 100,
        contentHash: hashFor(100),
        approvedAt: NOW,
        scheduledAt: null,
        state: 'Active',
        invalidatedAt: null,
      })
      .returning({ approvalId: approvals.approvalId });
    expect(activeApproval).toBeDefined();

    const allApprovalRows = [
      { approvalId: firstApproval.approvalId, version: 1 },
      ...insertedHistorical,
      { approvalId: activeApproval!.approvalId, version: 100 },
    ];
    await db.insert(authorizations).values(
      allApprovalRows.map((row) => ({
        projectId: PROJECT_A,
        approvalId: row.approvalId,
        contentHash: hashFor(row.version),
        action: 'reply' as const,
        subjectId: 'history-100',
        amountMinor: null,
        version: row.version,
        expiresAt: new Date(NOW.getTime() + AUTHORIZATION_TTL_MS),
        singleUse: true,
        consumedAt: null,
      })),
    );

    const approvalRows = await db
      .select()
      .from(approvals)
      .where(eq(approvals.itemId, seeded.itemId));
    expect(approvalRows).toHaveLength(100);
    expect(new Set(approvalRows.map((row) => row.version)).size).toBe(100);
    expect(approvalRows.filter((row) => row.state === 'Active')).toHaveLength(1);
    expect(approvalRows.find((row) => row.state === 'Active')?.version).toBe(100);

    const authRows = await db
      .select()
      .from(authorizations)
      .where(
        and(
          eq(authorizations.projectId, PROJECT_A),
          eq(authorizations.subjectId, 'history-100'),
        ),
      );
    expect(authRows).toHaveLength(100);

    expect((await getApproval(db, PROJECT_A, firstApproval.approvalId))?.state).toBe(
      'Invalidated',
    );
    const historyAuths = await listAuthorizationsForApproval(
      db,
      PROJECT_A,
      firstApproval.approvalId,
    );
    expect(historyAuths).toHaveLength(1);

    const duplicate = await refusal(
      db.insert(approvals).values({
        projectId: PROJECT_A,
        itemId: seeded.itemId,
        version: 100,
        contentHash: hashFor(100),
        approvedAt: NOW,
        scheduledAt: null,
        state: 'Active',
        invalidatedAt: null,
      }),
    );
    expect(duplicate).toMatch(/approval_active_unique|duplicate key/i);

    const issued = await authorize(
      db,
      OWNER_ID,
      {
        projectId: PROJECT_A,
        approvalId: activeApproval!.approvalId,
        contentHash: hashFor(100),
        action: 'reply',
        subjectId: 'history-100',
      },
      { now: () => NOW },
    );
    expect(issued.version).toBe(100);
    const consumed = await consumeAuthorization(
      db,
      OWNER_ID,
      issued.authorizationId,
      {
        projectId: PROJECT_A,
        approvalId: activeApproval!.approvalId,
        contentHash: hashFor(100),
        action: 'reply',
        subjectId: 'history-100',
        version: 100,
      },
      { now: () => new Date(NOW.getTime() + 60_000) },
    );
    expect(consumed.consumedAt).not.toBeNull();
  });

  it('NFR18.5: keeps previews under 200 KB and refuses an oversized preview', async () => {
    const underLimit = await submitReviewItem(
      db,
      PROJECT_A,
      {
        kind: 'quality_override',
        subjectId: 'preview-under',
        preview: { detail: 'x'.repeat(180_000) },
      },
      { now: () => NOW },
    );
    expect(
      Buffer.byteLength(JSON.stringify(underLimit.preview), 'utf8'),
    ).toBeLessThanOrEqual(PREVIEW_MAX_BYTES);

    const error = await expectContentError(
      submitReviewItem(
        db,
        PROJECT_A,
        {
          kind: 'quality_override',
          subjectId: 'preview-over',
          preview: { detail: 'x'.repeat(PREVIEW_MAX_BYTES) },
        },
        { now: () => NOW },
      ),
      'PREVIEW_TOO_LARGE',
    );
    expect(error.message).not.toContain('x'.repeat(100));

    const hugeItem: ContentItem = {
      contentItemId: '00000000-0000-4000-8000-000000000001',
      projectId: PROJECT_A,
      planId: '00000000-0000-4000-8000-000000000002',
      briefId: '00000000-0000-4000-8000-000000000003',
      objective: 'Oversized preview check',
      format: 'single_image',
      caption: 'y'.repeat(PREVIEW_MAX_BYTES),
      firstComment: null,
      locationId: null,
      isAffiliate: false,
      disclosure: null,
      media: [{ mediaId: 'media-1', order: 0 }],
      linkUrl: null,
      version: 1,
      contentHash: 'a'.repeat(64),
      state: 'Draft',
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    };
    await expectContentError(
      Promise.resolve().then(() => validateContentItemPreview(hugeItem)),
      'PREVIEW_TOO_LARGE',
    );
  });
});

/* -------------------------------------------------------------------------- *
 * NFR19 — reliability and security edge cases.
 * -------------------------------------------------------------------------- */

describe('NFR19 reliability and security edges', () => {
  it('NFR19.1/19.2/19.3/19.7: stale approval, atomic edit invalidation, stale-after-edit, pause and resume', async () => {
    const submitted = await submittedContent({ caption: 'NFR edge caption' });
    const { item, review } = submitted;

    await expectContentError(
      approveItem(
        db,
        OWNER_ID,
        PROJECT_A,
        review.itemId,
        review.version + 1,
        review.contentHash,
        undefined,
        { now: () => NOW },
      ),
      'APPROVAL_STALE',
    );
    expect((await getReviewItem(db, PROJECT_A, review.itemId))?.state).toBe('Waiting');

    const approval = await approveItem(
      db,
      OWNER_ID,
      PROJECT_A,
      review.itemId,
      review.version,
      review.contentHash,
      undefined,
      { now: () => NOW },
    );
    expect((await getItem(db, PROJECT_A, item.contentItemId))?.state).toBe('Approved');
    const firstAuth = await authorize(db, OWNER_ID, publishRequest(item, approval), {
      now: () => NOW,
    });
    expect(firstAuth.consumedAt).toBeNull();

    const edited = await editReviewItem(
      db,
      OWNER_ID,
      PROJECT_A,
      review.itemId,
      { caption: 'NFR edge caption edited' },
      { now: () => new Date(NOW.getTime() + 1000) },
    );
    expect(edited.version).toBe(review.version + 1);
    expect(edited.contentHash).not.toBe(review.contentHash);
    expect(edited.state).toBe('Waiting');
    const invalidated = await getApproval(db, PROJECT_A, approval.approvalId);
    expect(invalidated?.state).toBe('Invalidated');
    expect(invalidated?.invalidatedAt).not.toBeNull();
    const itemAfterEdit = await getItem(db, PROJECT_A, item.contentItemId);
    expect(itemAfterEdit?.version).toBe(edited.version);
    expect(itemAfterEdit?.contentHash).toBe(edited.contentHash);
    expect(itemAfterEdit?.caption).toBe('NFR edge caption edited');
    expect(itemAfterEdit?.state).toBe('InReview');

    await expectContentError(
      consumeAuthorization(db, OWNER_ID, firstAuth.authorizationId, publishTuple(item, approval), {
        now: () => new Date(NOW.getTime() + 2000),
      }),
      ['APPROVAL_STALE', 'APPROVAL_NOT_ACTIVE'],
    );
    expect((await getAuthorization(db, PROJECT_A, firstAuth.authorizationId))?.consumedAt).toBeNull();

    // An edited content version needs a fresh passed evaluation for its new
    // version/hash before it can be queued, approved, authorized or consumed.
    const queueBeforeEval = await listApprovalQueue(db, OWNER_ID, { limit: 50 });
    expect(
      queueBeforeEval.items.find((entry) => entry.itemId === review.itemId),
    ).toBeUndefined();
    await expectContentError(
      approveItem(
        db,
        OWNER_ID,
        PROJECT_A,
        review.itemId,
        edited.version,
        edited.contentHash,
        undefined,
        { now: () => new Date(NOW.getTime() + 2500) },
      ),
      'EVALUATION_REQUIRED',
    );
    const reEvalHub = stubHub(() =>
      hubResponse('openai', 'gpt-eval', {
        hook: 0.8,
        relevance: 0.8,
        brand: 0.8,
        quality: 0.8,
        cta: 0.8,
      }),
    );
    await evaluateItem(db, PROJECT_A, item.contentItemId, reEvalHub, {
      now: () => new Date(NOW.getTime() + 2600),
    });
    const queueAfterEval = await listApprovalQueue(db, OWNER_ID, { limit: 50 });
    expect(
      queueAfterEval.items.find((entry) => entry.itemId === review.itemId),
    ).toBeDefined();

    const approval2 = await approveItem(
      db,
      OWNER_ID,
      PROJECT_A,
      review.itemId,
      edited.version,
      edited.contentHash,
      undefined,
      { now: () => new Date(NOW.getTime() + 3000) },
    );
    const auth2 = await authorize(
      db,
      OWNER_ID,
      {
        projectId: PROJECT_A,
        approvalId: approval2.approvalId,
        contentHash: edited.contentHash,
        action: 'publish',
        subjectId: item.contentItemId,
      },
      { now: () => new Date(NOW.getTime() + 3000) },
    );

    await setLifecycle(PROJECT_A, 'Paused');
    const paused = await onProjectPaused(db, PROJECT_A, {
      now: () => new Date(NOW.getTime() + 4000),
    });
    expect(paused.heldCount).toBeGreaterThanOrEqual(1);
    expect((await getReviewItem(db, PROJECT_A, review.itemId))?.held).toBe(true);

    const tuple2: ConsumeTuple = {
      projectId: PROJECT_A,
      approvalId: approval2.approvalId,
      contentHash: edited.contentHash,
      action: 'publish',
      subjectId: item.contentItemId,
      version: edited.version,
    };
    await expectContentError(
      consumeAuthorization(db, OWNER_ID, auth2.authorizationId, tuple2, {
        now: () => new Date(NOW.getTime() + 5000),
      }),
      'PROJECT_PAUSED',
    );
    expect((await getAuthorization(db, PROJECT_A, auth2.authorizationId))?.consumedAt).toBeNull();
    await expectContentError(
      authorize(
        db,
        OWNER_ID,
        {
          projectId: PROJECT_A,
          approvalId: approval2.approvalId,
          contentHash: edited.contentHash,
          action: 'publish',
          subjectId: item.contentItemId,
        },
        { now: () => new Date(NOW.getTime() + 5000) },
      ),
      'PROJECT_PAUSED',
    );

    await setLifecycle(PROJECT_A, 'Active');
    const resumed = await onProjectResumed(db, PROJECT_A, {
      now: () => new Date(NOW.getTime() + 6000),
    });
    expect(resumed.releasedCount).toBeGreaterThanOrEqual(1);
    expect(resumed.returnedToWaiting).toBeGreaterThanOrEqual(1);
    const afterResume = await getReviewItem(db, PROJECT_A, review.itemId);
    expect(afterResume?.state).toBe('Waiting');
    expect(afterResume?.held).toBe(false);
    expect((await getApproval(db, PROJECT_A, approval2.approvalId))?.state).toBe(
      'Invalidated',
    );

    await expectContentError(
      consumeAuthorization(db, OWNER_ID, auth2.authorizationId, tuple2, {
        now: () => new Date(NOW.getTime() + 7000),
      }),
      ['APPROVAL_NOT_ACTIVE', 'APPROVAL_STALE'],
    );
    expect((await getAuthorization(db, PROJECT_A, auth2.authorizationId))?.consumedAt).toBeNull();
  });

  it('NFR19.3: two concurrent consumes allow exactly one, then consumed and expired are refused', async () => {
    const { item, approval } = await approvedContent({ caption: 'Concurrent consume' });
    const auth = await authorize(db, OWNER_ID, publishRequest(item, approval), {
      now: () => NOW,
    });
    const tuple = publishTuple(item, approval);
    const consumeAt = new Date(NOW.getTime() + 60_000);
    const results = await Promise.allSettled([
      consumeAuthorization(db, OWNER_ID, auth.authorizationId, tuple, { now: () => consumeAt }),
      consumeAuthorization(db, OWNER_ID, auth.authorizationId, tuple, { now: () => consumeAt }),
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    if (rejected[0]?.status === 'rejected') {
      expect(rejected[0].reason).toBeInstanceOf(ContentError);
      expect((rejected[0].reason as ContentError).code).toBe('AUTHORIZATION_CONSUMED');
    }
    const consumed = await getAuthorization(db, PROJECT_A, auth.authorizationId);
    expect(consumed?.consumedAt).toBe(consumeAt.toISOString());

    await expectContentError(
      consumeAuthorization(db, OWNER_ID, auth.authorizationId, tuple, {
        now: () => new Date(NOW.getTime() + 70_000),
      }),
      'AUTHORIZATION_CONSUMED',
    );

    const expiring = await authorize(db, OWNER_ID, publishRequest(item, approval), {
      now: () => NOW,
    });
    await expectContentError(
      consumeAuthorization(db, OWNER_ID, expiring.authorizationId, tuple, {
        now: () => new Date(NOW.getTime() + AUTHORIZATION_TTL_MS + 1),
      }),
      'AUTHORIZATION_EXPIRED',
    );
    expect((await getAuthorization(db, PROJECT_A, expiring.authorizationId))?.consumedAt).toBeNull();
  });

  it('NFR19.4/19.6: evaluation gate refuses unreviewed items; reject needs one line and redraft reads it', async () => {
    const noEval = await draftItem({ caption: 'No evaluation yet' });
    await expectContentError(
      submitForReview(db, PROJECT_A, noEval.item.contentItemId, { now: () => NOW }),
      'EVALUATION_REQUIRED',
    );
    expect(await latestPassedEvaluation(db, PROJECT_A, noEval.item.contentItemId)).toBeNull();
    expect(await listReviewItems(db, PROJECT_A)).toHaveLength(0);

    const failing = await draftItem({ caption: 'Fails the rubric' });
    const failingHub = stubHub(() =>
      hubResponse('openai', 'gpt-eval', {
        hook: 0.3,
        relevance: 0.8,
        brand: 0.8,
        quality: 0.8,
        cta: 0.8,
      }),
    );
    await expectContentError(
      evaluateItem(db, PROJECT_A, failing.item.contentItemId, failingHub, {
        now: () => NOW,
      }),
      'EVALUATION_FAILED',
    );
    expect((await getItem(db, PROJECT_A, failing.item.contentItemId))?.state).toBe('Draft');
    expect(await latestPassedEvaluation(db, PROJECT_A, failing.item.contentItemId)).toBeNull();
    await expectContentError(
      submitForReview(db, PROJECT_A, failing.item.contentItemId, { now: () => NOW }),
      'EVALUATION_FAILED',
    );

    await evaluateItem(db, PROJECT_A, failing.item.contentItemId, passingHub(), {
      now: () => new Date(NOW.getTime() + 1000),
    });
    const review = await submitForReview(db, PROJECT_A, failing.item.contentItemId, {
      now: () => new Date(NOW.getTime() + 2000),
    });
    await expectContentError(
      rejectItem(
        db,
        OWNER_ID,
        PROJECT_A,
        review.itemId,
        review.version,
        review.contentHash,
        '   ',
      ),
      'INVALID_INPUT',
    );
    await expectContentError(
      rejectItem(
        db,
        OWNER_ID,
        PROJECT_A,
        review.itemId,
        review.version,
        review.contentHash,
        'line one\nline two',
      ),
      'INVALID_INPUT',
    );

    const rejected = await rejectItem(
      db,
      OWNER_ID,
      PROJECT_A,
      review.itemId,
      review.version,
      review.contentHash,
      'Too salesy for this audience',
      { now: () => new Date(NOW.getTime() + 3000) },
    );
    expect(rejected.state).toBe('Rejected');
    expect(rejected.rejectionReason).toBe('Too salesy for this audience');
    expect((await getItem(db, PROJECT_A, failing.item.contentItemId))?.state).toBe('Rejected');

    const redraft = await listRejectedForRedraft(db, PROJECT_A, { kind: 'content' });
    expect(redraft).toHaveLength(1);
    expect(redraft[0]?.itemId).toBe(review.itemId);
    expect(redraft[0]?.rejectionReason).toBe('Too salesy for this audience');

    const audits = await auditRows(db, PROJECT_A);
    const rejectedAudit = audits.find((row) => row.action === 'review.rejected');
    expect(rejectedAudit?.details).toMatchObject({ reasonCode: 'OWNER_REJECTED' });
    expect(JSON.stringify(audits)).not.toContain('Too salesy for this audience');
  });

  it('NFR19.5: local rendering produces a valid H.264 MP4 reel and PNG carousel with Canva disabled', async () => {
    const carousel = await createLocalRenderer().render({
      format: 'carousel',
      caption: 'Carousel slides',
      slideCount: 2,
    });
    expect(carousel.media).toHaveLength(2);
    for (const slide of carousel.media) {
      expect(slide.contentType).toBe('image/png');
      expect(pngDimensions(slide.bytes)).toEqual({ width: 1080, height: 1080 });
    }

    const draft = await draftItem({ format: 'reel', caption: 'NFR reel caption' });
    const captured = captureLogger();
    let renderedMetadata: RenderResult['metadata'] | null = null;
    const wrappedLocal: ContentRenderer = {
      async render(request) {
        const result = await localRenderer.render(request);
        renderedMetadata = result.metadata;
        return result;
      },
    };
    const started = await startRender(db, PROJECT_A, draft.item.contentItemId, {
      rendererKind: 'local',
      canvaHealthy: false,
      now: () => NOW,
      logger: captured.logger,
    });
    const finished = await runRenderJob(db, PROJECT_A, started.renderId, {
      renderer: wrappedLocal,
      canvaHealthy: false,
      now: () => NOW,
      logger: captured.logger,
    });
    expect(finished.status).toBe('Succeeded');
    expect(finished.renderer).toBe('local');
    expect(finished.outputMediaIds).toHaveLength(1);
    expect(renderedMetadata).toEqual({
      width: 1080,
      height: 1920,
      fps: 24,
      frames: 24,
      durationMs: 1000,
    });

    const mediaId = finished.outputMediaIds[0]!;
    const stored = await getMedia(db, PROJECT_A, mediaId);
    expect(stored.media.contentType).toBe('video/mp4');
    expect(stored.bytes).toBeInstanceOf(Uint8Array);
    const firstSix = Buffer.from(stored.bytes.slice(0, 6)).toString('ascii');
    expect(firstSix).not.toBe('GIF87a');
    expect(firstSix).not.toBe('GIF89a');
    expect(isValidH264Mp4(stored.bytes)).toBe(true);
    const info = inspectMp4(stored.bytes);
    expect(info).toMatchObject({
      isMp4: true,
      hasFtyp: true,
      hasMoov: true,
      hasAvc1: true,
      videoCodec: 'avc1',
      width: 1080,
      height: 1920,
    });
    expect(info.frameCount ?? 0).toBeGreaterThanOrEqual(24);
    expect(info.durationMs ?? 0).toBeGreaterThanOrEqual(1000);
    await expect(getMedia(db, PROJECT_B, mediaId)).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const renderEvent = captured.lines.find(
      (line) => line.event === 'content.render' && line.fields['status'] === 'Succeeded',
    );
    expect(renderEvent?.fields).toMatchObject({
      projectId: PROJECT_A,
      format: 'reel',
      renderer: 'local',
      mediaCount: 1,
    });
  });

  it('NFR19.8/19.9: refund and DM hashes, scope mismatches and inactive approvals are refused', async () => {
    const dm = await submitReviewItem(
      db,
      PROJECT_A,
      {
        kind: 'dm_reply',
        subjectId: 'dm-hash-nfr',
        preview: { to: 'ig-user-dm', text: 'First DM text' },
      },
      { now: () => NOW },
    );
    expect(dm.contentHash).toBe(dmContentHash({ to: 'ig-user-dm', text: 'First DM text' }));
    const dmApproval = await approveItem(
      db,
      OWNER_ID,
      PROJECT_A,
      dm.itemId,
      dm.version,
      dm.contentHash,
      undefined,
      { now: () => NOW },
    );
    const dmEdited = await editReviewItem(
      db,
      OWNER_ID,
      PROJECT_A,
      dm.itemId,
      { text: 'Updated DM text' },
      { now: () => new Date(NOW.getTime() + 1000) },
    );
    expect(dmEdited.version).toBe(dm.version + 1);
    expect(dmEdited.contentHash).toBe(
      dmContentHash({ to: 'ig-user-dm', text: 'Updated DM text' }),
    );
    expect((await getApproval(db, PROJECT_A, dmApproval.approvalId))?.state).toBe(
      'Invalidated',
    );
    await expectContentError(
      authorize(db, OWNER_ID, {
        projectId: PROJECT_A,
        approvalId: dmApproval.approvalId,
        contentHash: dm.contentHash,
        action: 'reply',
        subjectId: 'dm-hash-nfr',
      }),
      'APPROVAL_NOT_ACTIVE',
    );

    const refund = await submitReviewItem(
      db,
      PROJECT_A,
      {
        kind: 'refund',
        subjectId: 'sale-hash-nfr',
        preview: { saleId: 'sale-hash-nfr', amountMinor: 12_345 },
      },
      { now: () => NOW },
    );
    expect(refund.contentHash).toBe(refundContentHash('sale-hash-nfr', 12_345));
    const refundApproval = await approveItem(
      db,
      OWNER_ID,
      PROJECT_A,
      refund.itemId,
      refund.version,
      refund.contentHash,
      undefined,
      { now: () => NOW },
    );
    const refundReq: AuthorityRequest = {
      projectId: PROJECT_A,
      approvalId: refundApproval.approvalId,
      contentHash: refund.contentHash,
      action: 'refund',
      subjectId: 'sale-hash-nfr',
      amountMinor: 12_345,
    };
    const issued = await authorize(db, OWNER_ID, refundReq, { now: () => NOW });
    expect(issued.amountMinor).toBe(12_345);
    await expectContentError(
      authorize(db, OWNER_ID, { ...refundReq, amountMinor: 12_346 }),
      'APPROVAL_SCOPE_MISMATCH',
    );
    await expectContentError(
      authorize(db, OWNER_ID, {
        projectId: PROJECT_A,
        approvalId: refundApproval.approvalId,
        contentHash: refund.contentHash,
        action: 'refund',
        subjectId: 'sale-hash-nfr',
      }),
      'APPROVAL_SCOPE_MISMATCH',
    );

    const approved = await approvedContent({ caption: 'Scope checks' });
    const base = publishRequest(approved.item, approved.approval);
    await expectContentError(
      authorize(db, OWNER_ID, { ...base, contentHash: 'f'.repeat(64) }),
      'APPROVAL_STALE',
    );
    await expectContentError(
      authorize(db, OWNER_ID, { ...base, subjectId: 'some-other-subject' }),
      'APPROVAL_SCOPE_MISMATCH',
    );
    await expectContentError(
      authorize(db, OWNER_ID, {
        ...base,
        projectId: PROJECT_B,
      }),
      'APPROVAL_SCOPE_MISMATCH',
    );
    await expectContentError(authorize(db, OTHER_OWNER_ID, base), 'NOT_FOUND');
  });
});

/* -------------------------------------------------------------------------- *
 * NFR20 / NFR21 — structural guarantees, tenancy, media, XSS and secrets.
 * -------------------------------------------------------------------------- */

describe('NFR20/NFR21 structural and security guarantees', () => {
  it('NFR20.1-20.3/21.7: no public-action, direct-provider, network or filesystem imports/calls in U4', () => {
    for (const { file, source } of U4_SOURCES) {
      expect(source, `${file} imports a public-action unit`).not.toMatch(
        /from\s+['"][^'"]*(?:foundation\/(?:voice|shop|mind|queue|rules|clock|face)|\.\.\/(?:voice|shop|mind|queue|rules|clock|face)\/|instagram|razorpay|\/dm\/)/i,
      );
      expect(source, `${file} imports a provider client`).not.toMatch(
        /from\s+['"][^'"]*(?:provider\/clients|provider\/razorpay|openai|openrouter|anthropic|gemini)/i,
      );
      expect(source, `${file} makes a network call`).not.toMatch(
        /\bfetch\s*\(|XMLHttpRequest|from\s+['"]node:https?['"]|from\s+['"]https?['"]/,
      );
      expect(source, `${file} calls a public action`).not.toMatch(
        /\b(?:publishItem|createCheckout|createRazorpayProvider|sendDm|refundSale|verifySignature)\s*\(/,
      );
      expect(source, `${file} writes HTML directly`).not.toMatch(/dangerouslySetInnerHTML/);
      expect(source, `${file} touches the filesystem`).not.toMatch(
        /from\s+['"]node:fs['"]|from\s+['"]fs['"]|\b(?:writeFile|appendFile|createWriteStream)\s*\(/,
      );
    }
    for (const required of ['contentRepo.ts', 'reviewDesk.ts', 'approvalGate.ts', 'renderService.ts', 'evaluator.ts']) {
      const source = U4_SOURCES.find((entry) => entry.file.endsWith(`/${required}`))?.source ?? '';
      expect(source, `${required} does not scope its queries`).toContain('scope(');
    }
    const evaluator = U4_SOURCES.find((entry) => entry.file.endsWith('/evaluator.ts'))?.source ?? '';
    expect(evaluator).toContain('hub.complete(');
    const renderService = U4_SOURCES.find((entry) => entry.file.endsWith('/renderService.ts'))?.source ?? '';
    expect(renderService).toContain('hub.generate(');
    expect(renderService).toContain("from '../media/store'");
    expect(renderService).toContain('putMedia(');
    const contentRoute = U4_SOURCES.find((entry) => entry.file.endsWith('api/content/route.ts'))?.source ?? '';
    const reviewRoute = U4_SOURCES.find((entry) => entry.file.endsWith('api/review/route.ts'))?.source ?? '';
    expect(contentRoute).toContain('guard(request, { write: true })');
    expect(reviewRoute).toContain('guard(request, { write: true })');
    expect(JSON.stringify(U4_SOURCES.map((entry) => entry.source))).not.toMatch(/\bsignup\b/i);
  });

  it('NFR21.1/21.5: every repository read/write is project-scoped and media is isolated by project', async () => {
    const submitted = await submittedContent({ caption: 'Tenant isolation caption' });
    const approval = await approveItem(
      db,
      OWNER_ID,
      PROJECT_A,
      submitted.review.itemId,
      submitted.review.version,
      submitted.review.contentHash,
      undefined,
      { now: () => NOW },
    );
    const auth = await authorize(db, OWNER_ID, publishRequest(submitted.item, approval), {
      now: () => NOW,
    });
    const renderJob = await createRenderJob(db, PROJECT_A, {
      contentItemId: submitted.item.contentItemId,
      renderer: 'local',
    });

    expect(await getPlan(db, PROJECT_B, submitted.planId)).toBeNull();
    expect(await listPlans(db, PROJECT_B)).toEqual([]);
    expect(await getItem(db, PROJECT_B, submitted.item.contentItemId)).toBeNull();
    expect(await listItems(db, PROJECT_B)).toEqual([]);
    await expectContentError(
      requireItem(db, PROJECT_B, submitted.item.contentItemId),
      'NOT_FOUND',
    );
    await expectContentError(
      editItem(db, PROJECT_B, submitted.item.contentItemId, { caption: 'Cross project edit' }),
      'NOT_FOUND',
    );
    await expectContentError(
      createPlan(
        db,
        PROJECT_B,
        { strategyId: fx.strategyA, objective: 'Cross project plan' },
        { now: () => NOW },
      ),
      'NOT_FOUND',
    );
    await expectContentError(
      createItem(
        db,
        PROJECT_B,
        {
          planId: submitted.planId,
          briefId: fx.briefB,
          objective: 'Cross project item',
          format: 'single_image',
          caption: 'Cross project item',
          media: [{ mediaId: submitted.mediaId, order: 0 }],
        },
        { now: () => NOW },
      ),
      'NOT_FOUND',
    );
    expect(await latestPassedEvaluation(db, PROJECT_B, submitted.item.contentItemId)).toBeNull();
    expect(await getRenderJob(db, PROJECT_B, renderJob.renderId)).toBeNull();
    await expectContentError(
      createRenderJob(db, PROJECT_B, { contentItemId: submitted.item.contentItemId }),
      'NOT_FOUND',
    );
    await expectContentError(
      submitForReview(db, PROJECT_B, submitted.item.contentItemId, { now: () => NOW }),
      'NOT_FOUND',
    );

    expect(await getReviewItem(db, PROJECT_B, submitted.review.itemId)).toBeNull();
    expect(await listReviewItems(db, PROJECT_B)).toEqual([]);
    await expectContentError(
      approveItem(
        db,
        OWNER_ID,
        PROJECT_B,
        submitted.review.itemId,
        submitted.review.version,
        submitted.review.contentHash,
        undefined,
        { now: () => NOW },
      ),
      'NOT_FOUND',
    );
    await expectContentError(
      editReviewItem(db, OWNER_ID, PROJECT_B, submitted.review.itemId, {
        caption: 'Cross project review edit',
      }),
      'NOT_FOUND',
    );
    await expectContentError(
      rejectItem(
        db,
        OWNER_ID,
        PROJECT_B,
        submitted.review.itemId,
        submitted.review.version,
        submitted.review.contentHash,
        'cross project',
      ),
      'NOT_FOUND',
    );
    await expectContentError(
      approveItem(
        db,
        OTHER_OWNER_ID,
        PROJECT_A,
        submitted.review.itemId,
        submitted.review.version,
        submitted.review.contentHash,
        undefined,
        { now: () => NOW },
      ),
      'NOT_FOUND',
    );

    expect(await getApproval(db, PROJECT_B, approval.approvalId)).toBeNull();
    expect(await getAuthorization(db, PROJECT_B, auth.authorizationId)).toBeNull();
    expect(
      await listAuthorizationsForApproval(db, PROJECT_B, approval.approvalId),
    ).toEqual([]);
    await expectContentError(
      authorize(db, OTHER_OWNER_ID, publishRequest(submitted.item, approval)),
      'NOT_FOUND',
    );
    await expectContentError(
      consumeAuthorization(db, OTHER_OWNER_ID, auth.authorizationId, {
        projectId: PROJECT_A,
        approvalId: approval.approvalId,
        contentHash: approval.contentHash,
        action: 'publish',
        subjectId: submitted.item.contentItemId,
        version: approval.version,
      }),
      'NOT_FOUND',
    );

    const otherMedia = await putMedia(db, PROJECT_OTHER, 'image', pngBytes(), {
      contentType: 'image/png',
      ownerKind: 'content_item',
      ownerId: 'fixture',
    });
    await expectContentError(
      createItem(
        db,
        PROJECT_A,
        {
          planId: submitted.planId,
          briefId: fx.briefA,
          objective: 'Foreign media item',
          format: 'single_image',
          caption: 'Foreign media caption',
          media: [{ mediaId: otherMedia.mediaId, order: 0 }],
        },
        { now: () => NOW },
      ),
      'NOT_FOUND',
    );
    await expect(getMedia(db, PROJECT_A, otherMedia.mediaId)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    const otherPlan = await createPlan(
      db,
      PROJECT_OTHER,
      { strategyId: fx.otherStrategyId, objective: 'Other project plan' },
      { now: () => NOW },
    );
    const otherItem = await createItem(
      db,
      PROJECT_OTHER,
      {
        planId: otherPlan.planId,
        briefId: fx.otherBriefId,
        objective: 'Other project item',
        format: 'single_image',
        caption: 'Other project caption',
        media: [{ mediaId: otherMedia.mediaId, order: 0 }],
      },
      { now: () => NOW },
    );
    expect(otherItem.projectId).toBe(PROJECT_OTHER);
  });

  it('NFR21.6: an XSS-shaped caption stays plain data and is escaped for rendering', async () => {
    const rawCaption = `<script>alert("xss")</script><img src=x onerror="alert(1)"> & "quoted"`;
    const escaped = escapeText(rawCaption);
    expect(escaped).not.toContain('<script>');
    expect(escaped).not.toContain('<img');
    expect(escaped).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
    expect(escaped).toContain('&amp; &quot;quoted&quot;');

    const submitted = await submittedContent({ caption: rawCaption });
    expect(submitted.item.caption).toBe(rawCaption);
    expect(submitted.review.preview['caption']).toBe(rawCaption);
    expect(buildContentPreview(submitted.item)['caption']).toBe(rawCaption);
    expect(JSON.stringify(submitted.review.preview)).not.toContain('onerror=alert');
    for (const { file, source } of U4_SOURCES) {
      expect(source, `${file} renders raw HTML`).not.toContain('dangerouslySetInnerHTML');
    }
  });

  it('NFR21.3: captions, DM text, rejection reasons, media bytes and a planted key never reach logs or audit', async () => {
    const plantedKey = 'sbp_PLANTEDPROVIDERKEY123456';
    const secretCaption = `PLANTED_CAPTION_BODY_9f3a ${plantedKey}`;
    const secretFirstComment = 'PLANTED_FIRST_COMMENT_5a';
    const secretDmText = 'PLANTED_DM_TEXT_7b2c';
    const secretRejectReason = 'PLANTED_REJECT_REASON_4d1e';
    const secretMediaMarker = 'PLANTED_MEDIA_BYTES_MARKER_6c';
    const captured = captureLogger();

    // Direct logger redaction proof for a planted provider key.
    const redactionLines: CapturedLine[] = [];
    const redactionLogger = createLogger((line) => redactionLines.push(line as CapturedLine), () => NOW);
    redactionLogger.info('test.redact', {
      apiKey: plantedKey,
      token: 'Bearer planted-token',
      note: `failed with ${plantedKey}`,
    });
    expect(JSON.stringify(redactionLines)).not.toContain(plantedKey);
    expect(JSON.stringify(redactionLines)).not.toContain('Bearer planted-token');

    const draft = await draftItem({
      caption: secretCaption,
      firstComment: secretFirstComment,
    });
    const markerBytes = pngBytes(secretMediaMarker);
    const rendererStub: ContentRenderer = {
      async render(): Promise<RenderResult> {
        return {
          media: [{ bytes: markerBytes, contentType: 'image/png', kind: 'image' }],
          metadata: { width: 1080, height: 1080, fps: 0, frames: 1, durationMs: 0 },
        };
      },
    };
    const started = await startRender(db, PROJECT_A, draft.item.contentItemId, {
      renderer: rendererStub,
      now: () => NOW,
      logger: captured.logger,
    });
    const rendered = await runRenderJob(db, PROJECT_A, started.renderId, {
      renderer: rendererStub,
      now: () => NOW,
      logger: captured.logger,
    });
    expect(rendered.status).toBe('Succeeded');

    const evaluated = await evaluateItem(
      db,
      PROJECT_A,
      draft.item.contentItemId,
      passingHub(13),
      { now: () => new Date(NOW.getTime() + 1000), logger: captured.logger },
    );
    expect(evaluated.passed).toBe(true);

    const review = await submitForReview(db, PROJECT_A, draft.item.contentItemId, {
      now: () => new Date(NOW.getTime() + 2000),
      logger: captured.logger,
    });
    expect(review.preview['caption']).toBe(secretCaption);
    const approval = await approveItem(
      db,
      OWNER_ID,
      PROJECT_A,
      review.itemId,
      review.version,
      review.contentHash,
      undefined,
      { now: () => new Date(NOW.getTime() + 3000), logger: captured.logger },
    );
    await expectContentError(
      approveItem(
        db,
        OWNER_ID,
        PROJECT_A,
        review.itemId,
        review.version,
        '0'.repeat(64),
        undefined,
        { now: () => new Date(NOW.getTime() + 3500), logger: captured.logger },
      ),
      'APPROVAL_STALE',
    );
    expect(approval.state).toBe('Active');

    const edited = await editReviewItem(
      db,
      OWNER_ID,
      PROJECT_A,
      review.itemId,
      { caption: `${secretCaption} edited` },
      { now: () => new Date(NOW.getTime() + 4000), logger: captured.logger },
    );
    expect(edited.preview['caption']).toContain('PLANTED_CAPTION_BODY');
    const rejected = await rejectItem(
      db,
      OWNER_ID,
      PROJECT_A,
      review.itemId,
      edited.version,
      edited.contentHash,
      secretRejectReason,
      { now: () => new Date(NOW.getTime() + 5000), logger: captured.logger },
    );
    expect(rejected.rejectionReason).toBe(secretRejectReason);

    const dm = await submitReviewItem(
      db,
      PROJECT_A,
      {
        kind: 'dm_reply',
        subjectId: 'dm-log-nfr',
        preview: { to: 'ig-user-log', text: secretDmText },
      },
      { now: () => new Date(NOW.getTime() + 6000), logger: captured.logger },
    );
    expect(dm.preview['text']).toBe(secretDmText);
    const dmApproval = await approveItem(
      db,
      OWNER_ID,
      PROJECT_A,
      dm.itemId,
      dm.version,
      dm.contentHash,
      undefined,
      { now: () => new Date(NOW.getTime() + 7000), logger: captured.logger },
    );
    const issued = await authorize(
      db,
      OWNER_ID,
      {
        projectId: PROJECT_A,
        approvalId: dmApproval.approvalId,
        contentHash: dm.contentHash,
        action: 'reply',
        subjectId: 'dm-log-nfr',
      },
      { now: () => new Date(NOW.getTime() + 8000), logger: captured.logger },
    );
    await expectContentError(
      consumeAuthorization(
        db,
        OWNER_ID,
        issued.authorizationId,
        {
          projectId: PROJECT_A,
          approvalId: dmApproval.approvalId,
          contentHash: dm.contentHash,
          action: 'refund',
          subjectId: 'dm-log-nfr',
        },
        { now: () => new Date(NOW.getTime() + 9000), logger: captured.logger },
      ),
      'APPROVAL_SCOPE_MISMATCH',
    );
    const consumed = await consumeAuthorization(
      db,
      OWNER_ID,
      issued.authorizationId,
      {
        projectId: PROJECT_A,
        approvalId: dmApproval.approvalId,
        contentHash: dm.contentHash,
        action: 'reply',
        subjectId: 'dm-log-nfr',
        version: dm.version,
      },
      { now: () => new Date(NOW.getTime() + 10_000), logger: captured.logger },
    );
    expect(consumed.consumedAt).not.toBeNull();

    const events = new Set(captured.lines.map((line) => line.event));
    for (const expected of [
      'content.render',
      'content.evaluate',
      'review.item_submitted',
      'review.approved',
      'review.edited',
      'review.rejected',
      'review.authorization_issued',
      'review.authorization_consumed',
      'review.refused',
      'review.authorization_refused',
    ]) {
      expect(events.has(expected), `missing log event ${expected}`).toBe(true);
    }

    const logText = JSON.stringify(captured.lines);
    const auditText = JSON.stringify(await auditRows(db, PROJECT_A));
    for (const secret of [
      plantedKey,
      secretCaption,
      secretFirstComment,
      secretDmText,
      secretRejectReason,
      secretMediaMarker,
    ]) {
      expect(logText).not.toContain(secret);
      expect(auditText).not.toContain(secret);
    }
  });
});

/* -------------------------------------------------------------------------- *
 * NFR22 — observability log shapes, refusal visibility and cost.
 * -------------------------------------------------------------------------- */

describe('NFR22 observability', () => {
  it('NFR22.1-22.4: logs render, evaluation, review lifecycle and refusal codes with audit counts', async () => {
    const captured = captureLogger();

    const renderItem = await draftItem({ caption: 'Render shape caption' });
    const renderStub: ContentRenderer = {
      async render(): Promise<RenderResult> {
        return {
          media: [{ bytes: pngBytes(), contentType: 'image/png', kind: 'image' }],
          metadata: { width: 1080, height: 1080, fps: 0, frames: 1, durationMs: 0 },
        };
      },
    };
    const started = await startRender(db, PROJECT_A, renderItem.item.contentItemId, {
      renderer: renderStub,
      now: () => NOW,
      logger: captured.logger,
    });
    const rendered = await runRenderJob(db, PROJECT_A, started.renderId, {
      renderer: renderStub,
      now: () => NOW,
      logger: captured.logger,
    });
    expect(rendered.status).toBe('Succeeded');
    const renderEvent = captured.lines.find(
      (line) => line.event === 'content.render' && line.fields['status'] === 'Succeeded',
    );
    expect(renderEvent?.fields).toMatchObject({
      projectId: PROJECT_A,
      contentItemId: renderItem.item.contentItemId,
      format: 'single_image',
      renderer: 'local',
      status: 'Succeeded',
      mediaCount: 1,
    });
    expect(typeof renderEvent?.fields['durationMs']).toBe('number');

    const failedReel = await draftItem({ format: 'reel', caption: 'Failing reel caption' });
    const gifStub: ContentRenderer = {
      async render(): Promise<RenderResult> {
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
    const failedStart = await startRender(db, PROJECT_A, failedReel.item.contentItemId, {
      renderer: gifStub,
      now: () => NOW,
      logger: captured.logger,
    });
    const failedRender = await runRenderJob(db, PROJECT_A, failedStart.renderId, {
      renderer: gifStub,
      now: () => NOW,
      logger: captured.logger,
    });
    expect(failedRender.status).toBe('Failed');
    expect(failedRender.failureReason).toBe('RENDER_FAILED');
    const failedRenderEvent = captured.lines
      .filter((line) => line.event === 'content.render' && line.fields['status'] === 'Failed')
      .at(-1);
    expect(failedRenderEvent?.fields).toMatchObject({
      projectId: PROJECT_A,
      contentItemId: failedReel.item.contentItemId,
      format: 'reel',
      renderer: 'local',
      status: 'Failed',
      mediaCount: 0,
      failureReason: 'RENDER_FAILED',
      code: 'RENDER_FAILED',
    });
    expect(typeof failedRenderEvent?.fields['durationMs']).toBe('number');

    const evalDraft = await draftItem({ caption: 'Evaluation shape caption' });
    const evalHub = passingHub(7);
    await evaluateItem(db, PROJECT_A, evalDraft.item.contentItemId, evalHub, {
      now: () => NOW,
      logger: captured.logger,
    });
    const evalItem = await requireItem(db, PROJECT_A, evalDraft.item.contentItemId);
    const evaluateEvent = captured.lines.find(
      (line) => line.event === 'content.evaluate' && line.fields['passed'] === true,
    );
    expect(evaluateEvent?.fields).toMatchObject({
      projectId: PROJECT_A,
      contentItemId: evalItem.contentItemId,
      version: 1,
      contentHash: evalItem.contentHash,
      passed: true,
      hook: 0.8,
      relevance: 0.8,
      brand: 0.8,
      quality: 0.8,
      cta: 0.8,
      failureReasons: [],
      provider: 'openai',
      model: 'gpt-eval',
      costActualMinor: 7,
    });
    expect(typeof evaluateEvent?.fields['durationMs']).toBe('number');

    const failingEval = await draftItem({ caption: 'Failing evaluation shape caption' });
    const lowHub = stubHub(() =>
      hubResponse(
        'openai',
        'gpt-eval',
        { hook: 0.4, relevance: 0.8, brand: 0.8, quality: 0.8, cta: 0.8 },
        { costActualMinor: 3 },
      ),
    );
    await expectContentError(
      evaluateItem(db, PROJECT_A, failingEval.item.contentItemId, lowHub, {
        now: () => NOW,
        logger: captured.logger,
      }),
      'EVALUATION_FAILED',
    );
    const failedEvalEvent = captured.lines
      .filter((line) => line.event === 'content.evaluate' && line.fields['passed'] === false)
      .at(-1);
    expect(failedEvalEvent?.fields).toMatchObject({
      projectId: PROJECT_A,
      contentItemId: failingEval.item.contentItemId,
      version: 1,
      passed: false,
      code: 'EVALUATION_FAILED',
      failureReasons: ['LOW_HOOK'],
      provider: 'openai',
      model: 'gpt-eval',
      costActualMinor: 3,
    });

    const review = await submitForReview(db, PROJECT_A, evalItem.contentItemId, {
      now: () => new Date(NOW.getTime() + 1000),
      logger: captured.logger,
    });
    const submitEvent = captured.lines.find((line) => line.event === 'review.item_submitted');
    expect(submitEvent?.fields).toMatchObject({
      projectId: PROJECT_A,
      itemId: review.itemId,
      kind: 'content',
      version: 1,
      contentHash: review.contentHash,
      actor: 'owner',
    });
    expect(typeof submitEvent?.fields['evaluationId']).toBe('string');

    await expectContentError(
      approveItem(
        db,
        OWNER_ID,
        PROJECT_A,
        review.itemId,
        review.version,
        'f'.repeat(64),
        undefined,
        { now: () => NOW, logger: captured.logger },
      ),
      'APPROVAL_STALE',
    );
    const reviewRefusal = captured.lines.find(
      (line) => line.event === 'review.refused' && line.fields['code'] === 'APPROVAL_STALE',
    );
    expect(reviewRefusal?.fields).toMatchObject({
      operation: 'approve',
      code: 'APPROVAL_STALE',
      projectId: PROJECT_A,
      itemId: review.itemId,
    });

    const approved = await approveItem(
      db,
      OWNER_ID,
      PROJECT_A,
      review.itemId,
      review.version,
      review.contentHash,
      undefined,
      { now: () => new Date(NOW.getTime() + 2000), logger: captured.logger },
    );
    const approveEvent = captured.lines.find(
      (line) => line.event === 'review.approved' && line.fields['itemId'] === review.itemId,
    );
    expect(approveEvent?.fields).toMatchObject({
      projectId: PROJECT_A,
      itemId: review.itemId,
      kind: 'content',
      version: 1,
      contentHash: review.contentHash,
      approvalId: approved.approvalId,
      scheduled: false,
      actor: 'owner',
    });

    const edited = await editReviewItem(
      db,
      OWNER_ID,
      PROJECT_A,
      review.itemId,
      { caption: 'Shape edited caption' },
      { now: () => new Date(NOW.getTime() + 3000), logger: captured.logger },
    );
    const editEvent = captured.lines.find((line) => line.event === 'review.edited');
    expect(editEvent?.fields).toMatchObject({
      projectId: PROJECT_A,
      itemId: review.itemId,
      kind: 'content',
      previousVersion: 1,
      newVersion: 2,
      newContentHash: edited.contentHash,
      invalidatedApprovalId: approved.approvalId,
      actor: 'owner',
    });

    await expectContentError(
      authorize(
        db,
        OWNER_ID,
        {
          projectId: PROJECT_A,
          approvalId: approved.approvalId,
          contentHash: review.contentHash,
          action: 'publish',
          subjectId: evalItem.contentItemId,
        },
        { now: () => NOW, logger: captured.logger },
      ),
      'APPROVAL_NOT_ACTIVE',
    );
    const notActiveRefusal = captured.lines.find(
      (line) =>
        line.event === 'review.authorization_refused' &&
        line.fields['code'] === 'APPROVAL_NOT_ACTIVE',
    );
    expect(notActiveRefusal?.fields).toMatchObject({
      operation: 'authorize',
      code: 'APPROVAL_NOT_ACTIVE',
      projectId: PROJECT_A,
      approvalId: approved.approvalId,
    });

    const rejected = await rejectItem(
      db,
      OWNER_ID,
      PROJECT_A,
      review.itemId,
      edited.version,
      edited.contentHash,
      'Shape reject reason',
      { now: () => new Date(NOW.getTime() + 4000), logger: captured.logger },
    );
    expect(rejected.state).toBe('Rejected');
    const rejectEvent = captured.lines.find(
      (line) => line.event === 'review.rejected' && line.fields['itemId'] === review.itemId,
    );
    expect(rejectEvent?.fields).toMatchObject({
      projectId: PROJECT_A,
      itemId: review.itemId,
      kind: 'content',
      version: edited.version,
      contentHash: edited.contentHash,
      reasonCode: 'OWNER_REJECTED',
      reasonLength: 'Shape reject reason'.length,
      actor: 'owner',
    });

    const dm = await submitReviewItem(
      db,
      PROJECT_A,
      {
        kind: 'dm_reply',
        subjectId: 'shape-dm',
        preview: { to: 'ig-user-shape', text: 'Shape DM text' },
      },
      { now: () => new Date(NOW.getTime() + 5000), logger: captured.logger },
    );
    const dmApproval = await approveItem(
      db,
      OWNER_ID,
      PROJECT_A,
      dm.itemId,
      dm.version,
      dm.contentHash,
      undefined,
      { now: () => new Date(NOW.getTime() + 6000), logger: captured.logger },
    );

    await expectContentError(
      authorize(
        db,
        OWNER_ID,
        {
          projectId: PROJECT_A,
          approvalId: dmApproval.approvalId,
          contentHash: dm.contentHash,
          action: 'reply',
          subjectId: 'wrong-subject',
        },
        { now: () => NOW, logger: captured.logger },
      ),
      'APPROVAL_SCOPE_MISMATCH',
    );
    const scopeRefusal = captured.lines.find(
      (line) =>
        line.event === 'review.authorization_refused' &&
        line.fields['operation'] === 'authorize' &&
        line.fields['code'] === 'APPROVAL_SCOPE_MISMATCH',
    );
    expect(scopeRefusal?.fields).toMatchObject({
      projectId: PROJECT_A,
      approvalId: dmApproval.approvalId,
    });

    const issued = await authorize(
      db,
      OWNER_ID,
      {
        projectId: PROJECT_A,
        approvalId: dmApproval.approvalId,
        contentHash: dm.contentHash,
        action: 'reply',
        subjectId: 'shape-dm',
      },
      { now: () => NOW, logger: captured.logger },
    );
    const issuedEvent = captured.lines.find(
      (line) =>
        line.event === 'review.authorization_issued' &&
        line.fields['authorizationId'] === issued.authorizationId,
    );
    expect(issuedEvent?.fields).toMatchObject({
      projectId: PROJECT_A,
      authorizationId: issued.authorizationId,
      approvalId: dmApproval.approvalId,
      action: 'reply',
      subjectId: 'shape-dm',
      version: dm.version,
      expiresAt: issued.expiresAt,
      actor: 'owner',
    });

    const tuple: ConsumeTuple = {
      projectId: PROJECT_A,
      approvalId: dmApproval.approvalId,
      contentHash: dm.contentHash,
      action: 'reply',
      subjectId: 'shape-dm',
      version: dm.version,
    };
    await expectContentError(
      consumeAuthorization(db, OWNER_ID, issued.authorizationId, { ...tuple, action: 'refund' }, {
        now: () => NOW,
        logger: captured.logger,
      }),
      'APPROVAL_SCOPE_MISMATCH',
    );
    const consumeScopeRefusal = captured.lines.find(
      (line) =>
        line.event === 'review.authorization_refused' &&
        line.fields['operation'] === 'consume' &&
        line.fields['code'] === 'APPROVAL_SCOPE_MISMATCH',
    );
    expect(consumeScopeRefusal?.fields).toMatchObject({
      authorizationId: issued.authorizationId,
    });

    const consumed = await consumeAuthorization(
      db,
      OWNER_ID,
      issued.authorizationId,
      tuple,
      { now: () => new Date(NOW.getTime() + 60_000), logger: captured.logger },
    );
    const consumedEvent = captured.lines.find(
      (line) =>
        line.event === 'review.authorization_consumed' &&
        line.fields['authorizationId'] === issued.authorizationId,
    );
    expect(consumedEvent?.fields).toMatchObject({
      projectId: PROJECT_A,
      authorizationId: issued.authorizationId,
      approvalId: dmApproval.approvalId,
      action: 'reply',
      subjectId: 'shape-dm',
      consumedAt: consumed.consumedAt,
      actor: 'worker',
    });

    await expectContentError(
      consumeAuthorization(db, OWNER_ID, issued.authorizationId, tuple, {
        now: () => new Date(NOW.getTime() + 70_000),
        logger: captured.logger,
      }),
      'AUTHORIZATION_CONSUMED',
    );
    const consumedRefusal = captured.lines.find(
      (line) =>
        line.event === 'review.authorization_refused' &&
        line.fields['operation'] === 'consume' &&
        line.fields['code'] === 'AUTHORIZATION_CONSUMED',
    );
    expect(consumedRefusal).toBeDefined();

    const expiring = await authorize(
      db,
      OWNER_ID,
      {
        projectId: PROJECT_A,
        approvalId: dmApproval.approvalId,
        contentHash: dm.contentHash,
        action: 'reply',
        subjectId: 'shape-dm',
      },
      { now: () => NOW, logger: captured.logger },
    );
    await expectContentError(
      consumeAuthorization(db, OWNER_ID, expiring.authorizationId, tuple, {
        now: () => new Date(NOW.getTime() + AUTHORIZATION_TTL_MS + 1),
        logger: captured.logger,
      }),
      'AUTHORIZATION_EXPIRED',
    );
    const expiredRefusal = captured.lines.find(
      (line) =>
        line.event === 'review.authorization_refused' &&
        line.fields['operation'] === 'consume' &&
        line.fields['code'] === 'AUTHORIZATION_EXPIRED',
    );
    expect(expiredRefusal).toBeDefined();

    // Paused project refusal for both a review decision and an authorization.
    await setLifecycle(PROJECT_A, 'Paused');
    const pausedReview = await submitReviewItem(
      db,
      PROJECT_A,
      {
        kind: 'dm_reply',
        subjectId: 'paused-dm',
        preview: { to: 'ig-user-shape', text: 'Paused DM text' },
      },
      { now: () => new Date(NOW.getTime() + 80_000), logger: captured.logger },
    );
    await expectContentError(
      approveItem(
        db,
        OWNER_ID,
        PROJECT_A,
        pausedReview.itemId,
        pausedReview.version,
        pausedReview.contentHash,
        undefined,
        { now: () => new Date(NOW.getTime() + 90_000), logger: captured.logger },
      ),
      'PROJECT_PAUSED',
    );
    const pausedRefusal = captured.lines.find(
      (line) => line.event === 'review.refused' && line.fields['code'] === 'PROJECT_PAUSED',
    );
    expect(pausedRefusal?.fields).toMatchObject({
      operation: 'approve',
      projectId: PROJECT_A,
      itemId: pausedReview.itemId,
    });

    const audits = await auditRows(db, PROJECT_A);
    const hasRefusalAudit = (action: string, code: string): boolean =>
      audits.some(
        (row) =>
          row.action === action &&
          (row.details as Record<string, unknown> | null)?.['code'] === code,
      );
    expect(hasRefusalAudit('review.refused', 'APPROVAL_STALE')).toBe(true);
    expect(hasRefusalAudit('review.refused', 'PROJECT_PAUSED')).toBe(true);
    expect(hasRefusalAudit('review.authorization_refused', 'APPROVAL_NOT_ACTIVE')).toBe(true);
    expect(hasRefusalAudit('review.authorization_refused', 'APPROVAL_SCOPE_MISMATCH')).toBe(true);
    expect(hasRefusalAudit('review.authorization_refused', 'AUTHORIZATION_CONSUMED')).toBe(true);
    expect(hasRefusalAudit('review.authorization_refused', 'AUTHORIZATION_EXPIRED')).toBe(true);
    expect(
      audits.some(
        (row) =>
          row.action === 'content.render_finished' &&
          (row.details as Record<string, unknown> | null)?.['failureReason'] === 'RENDER_FAILED',
      ),
    ).toBe(true);
    expect(
      audits.some(
        (row) =>
          row.action === 'content.evaluation_failed' &&
          Array.isArray((row.details as Record<string, unknown> | null)?.['failureReasons']) &&
          ((row.details as Record<string, unknown>)['failureReasons'] as unknown[]).includes(
            'LOW_HOOK',
          ),
      ),
    ).toBe(true);
  });

  it('NFR22.5: provider, model and actual cost are visible for evaluation and Gemini render', async () => {
    const captured = captureLogger();
    const evalDraft = await draftItem({ caption: 'Cost evaluation caption' });
    const hub = stubHub(() =>
      hubResponse('anthropic', 'claude-eval', passingScores(), { costActualMinor: 42 }),
    );
    await evaluateItem(db, PROJECT_A, evalDraft.item.contentItemId, hub, {
      now: () => NOW,
      logger: captured.logger,
    });
    const evalEvent = captured.lines.find(
      (line) => line.event === 'content.evaluate' && line.fields['costActualMinor'] === 42,
    );
    expect(evalEvent?.fields).toMatchObject({
      provider: 'anthropic',
      model: 'claude-eval',
      costActualMinor: 42,
    });

    const renderDraft = await draftItem({ caption: 'Cost render caption' });
    const renderHub = stubHub(() =>
      hubResponse(
        'gemini',
        'gemini-omni',
        {
          media: [
            { bytes: pngBytes(), contentType: 'image/png', kind: 'image' },
          ],
        },
        { costActualMinor: 17 },
      ),
    );
    const started = await startRender(db, PROJECT_A, renderDraft.item.contentItemId, {
      rendererKind: 'gemini_omni',
      geminiBudgetApproved: true,
      hub: renderHub,
      now: () => NOW,
      logger: captured.logger,
    });
    const finished = await runRenderJob(db, PROJECT_A, started.renderId, {
      hub: renderHub,
      geminiBudgetApproved: true,
      now: () => NOW,
      logger: captured.logger,
    });
    expect(finished.status).toBe('Succeeded');
    expect(finished.renderer).toBe('gemini_omni');
    expect(renderHub.requests).toHaveLength(1);
    const renderEvent = captured.lines.find(
      (line) => line.event === 'content.render' && line.fields['renderer'] === 'gemini_omni',
    );
    expect(renderEvent?.fields).toMatchObject({
      status: 'Succeeded',
      provider: 'gemini',
      model: 'gemini-omni',
      costActualMinor: 17,
    });
  });
});

/* -------------------------------------------------------------------------- *
 * Cross-unit publish hash compatibility vector and fixed digests.
 * -------------------------------------------------------------------------- */

describe('Cross-unit publish hash compatibility', () => {
  it('matches the fixed C10/C9 vectors U5 and U6 must reuse', () => {
    expect(PUBLISH_HASH_VECTOR_V1).toBe(CONTRACT_HASH_VECTORS_V1.publishCarousel);
    expect(PUBLISH_HASH_VECTOR_V1.hash).toBe(
      'b83fa2c27dae92b165b5d38cdb2e8f644bca717525440c6389b86a574e8bf318',
    );
    expect(publishContentHash(PUBLISH_HASH_VECTOR_V1.input)).toBe(PUBLISH_HASH_VECTOR_V1.hash);
    expect(canonicalPublishInput(PUBLISH_HASH_VECTOR_V1.input)).toEqual(
      JSON.parse(PUBLISH_HASH_VECTOR_V1.canonical),
    );
    expect(JSON.stringify(canonicalPublishInput(PUBLISH_HASH_VECTOR_V1.input))).toBe(
      PUBLISH_HASH_VECTOR_V1.canonical,
    );
    expect(
      computeItemContentHash({
        format: PUBLISH_HASH_VECTOR_V1.input.format,
        caption: PUBLISH_HASH_VECTOR_V1.input.caption,
        media: PUBLISH_HASH_VECTOR_V1.input.media,
        firstComment: PUBLISH_HASH_VECTOR_V1.input.firstComment,
        locationId: PUBLISH_HASH_VECTOR_V1.input.locationId,
      }),
    ).toBe(PUBLISH_HASH_VECTOR_V1.hash);

    expect(formatToPublishKind.single_image).toBe('image');
    expect(PUBLISH_SINGLE_IMAGE_HASH_VECTOR_V1.hash).toBe(
      '45481d3b751fb43a4f8e931485f80f8aeac5ddf428af80690643f975b8aa6860',
    );
    expect(publishContentHash(PUBLISH_SINGLE_IMAGE_HASH_VECTOR_V1.input)).toBe(
      PUBLISH_SINGLE_IMAGE_HASH_VECTOR_V1.hash,
    );
    expect(PUBLISH_SINGLE_IMAGE_HASH_VECTOR_V1.canonical).toContain('"kind":"image"');
    expect(PUBLISH_SINGLE_IMAGE_HASH_VECTOR_V1.canonical).not.toContain('single_image');

    expect(DM_HASH_VECTOR_V1.hash).toBe(
      '676698b04b4bdaddf5fcda81141e3d4c57d7826f85352cd72a687a73f90effbf',
    );
    expect(dmContentHash(DM_HASH_VECTOR_V1.input)).toBe(DM_HASH_VECTOR_V1.hash);
    expect(REFUND_HASH_VECTOR_V1.hash).toBe(
      '18838dd38bd49425b1600dfa1f64395f45ab4edda310bc6f37f62300bb6275a8',
    );
    expect(
      refundContentHash(REFUND_HASH_VECTOR_V1.saleId, REFUND_HASH_VECTOR_V1.amountMinor),
    ).toBe(REFUND_HASH_VECTOR_V1.hash);
    expect(PLAN_CHANGE_HASH_VECTOR_V1.hash).toBe(
      '9774e2c8f1bd96dc7fbed2c3472e80a1b1637c5063f148a6bd84c6a934f71957',
    );
    expect(
      reviewContentHash(PLAN_CHANGE_HASH_VECTOR_V1.kind, PLAN_CHANGE_HASH_VECTOR_V1.preview),
    ).toBe(PLAN_CHANGE_HASH_VECTOR_V1.hash);

    const before = JSON.stringify(PUBLISH_HASH_VECTOR_V1.input);
    canonicalPublishInput(PUBLISH_HASH_VECTOR_V1.input);
    canonicalStringify(PUBLISH_HASH_VECTOR_V1.input);
    expect(JSON.stringify(PUBLISH_HASH_VECTOR_V1.input)).toBe(before);
    expect(canonicalStringify({ b: 1, a: { c: 2, b: 3 } })).toBe(
      '{"a":{"b":3,"c":2},"b":1}',
    );
  });
});
