/**
 * /api/content and /api/review — owner, project and validation boundaries on
 * real requests, plus the full plan -> item -> render -> evaluate -> submit ->
 * queue -> approve -> authorize lifecycle. No live provider is called; the
 * runtime seam is stubbed.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../src/db/client';
import {
  GET as getContent,
  POST as postContent,
} from '../../src/app/api/content/route';
import {
  GET as getReview,
  POST as postReview,
} from '../../src/app/api/review/route';
import { SESSION_COOKIE, sealCookieValue } from '../../src/foundation/auth/session';
import {
  createItem,
  createPlan,
  getItem,
  type ContentItem,
} from '../../src/foundation/content/contentRepo';
import { evaluateItem } from '../../src/foundation/content/evaluator';
import {
  getApproval,
  getReviewItem,
  submitForReview,
  type ReviewItem,
} from '../../src/foundation/content/reviewDesk';
import {
  authorize,
  consumeAuthorization,
  getAuthorization,
} from '../../src/foundation/content/approvalGate';
import {
  configureContentDepsForTests,
  type ContentRuntimeDeps,
} from '../../src/foundation/content/runtime';
import { POST as tickPost } from '../../src/app/api/tick/route';
import { POST as changeLifecycle } from '../../src/app/api/projects/[id]/lifecycle/route';
import { putMedia } from '../../src/foundation/media/store';
import { projectRepo } from '../../src/foundation/project/repo';
import { sessionStore } from '../../src/foundation/session/store';
import { createLogger } from '../../src/shared/logger';
import { auditRows } from '../fixtures/u1';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  OWNER_ID,
  OTHER_OWNER_ID,
  PROJECT_A,
  PROJECT_B,
  PROJECT_OTHER,
  hubResponse,
  seedContent,
  stubHub,
  stubRenderer,
  type ContentFixture,
} from '../content/helpers';

const ORIGIN = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100';
const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret-0123456789abcdef';

let db: Db;
let fx: ContentFixture;
let captured: Array<{ level: string; event: string; fields: Record<string, unknown>; at: string }>;
let runtimeLogger: ReturnType<typeof createLogger>;
let runtimeHub: ReturnType<typeof stubHub>;
let runtimeRenderer: ReturnType<typeof stubRenderer>;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  configureContentDepsForTests(null);
  await closeTestDb();
});

afterEach(() => {
  configureContentDepsForTests(null);
});

beforeEach(async () => {
  fx = await seedContent(db);
  captured = [];
  runtimeLogger = createLogger((line) => {
    captured.push(line);
  }, () => NOW);
  runtimeHub = stubHub(() =>
    hubResponse('openai', 'gpt-eval', {
      hook: 0.8,
      relevance: 0.8,
      brand: 0.8,
      quality: 0.8,
      cta: 0.8,
    }),
  );
  runtimeRenderer = stubRenderer();
  const deps: ContentRuntimeDeps = {
    hub: runtimeHub,
    renderer: runtimeRenderer,
    canvaHealth: false,
    now: () => NOW,
    logger: runtimeLogger,
  };
  configureContentDepsForTests(deps);
});

async function cookieFor(owner: string = OWNER_ID): Promise<string> {
  const session = await sessionStore(db).issue(owner, { now: NOW });
  const sealed = await sealCookieValue(session.sessionId, SECRET);
  return `${SESSION_COOKIE}=${sealed}`;
}

function request(
  path: string,
  options: { method?: string; body?: unknown; cookie?: string | null; origin?: string | null } = {},
): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.origin = origin;
  if (options.cookie) headers.cookie = options.cookie;
  return new Request(`http://127.0.0.1:3100${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

async function jsonOf<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

async function storedImage(projectId: string): Promise<string> {
  const record = await putMedia(
    db,
    projectId,
    'image',
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]),
    { contentType: 'image/png', ownerKind: 'content_item', ownerId: 'fixture' },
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

async function waitingItem(
  caption = 'Waiting item',
  projectId: string = PROJECT_A,
  at: Date = NOW,
): Promise<{ item: ContentItem; review: ReviewItem }> {
  const plan = await createPlan(
    db,
    projectId,
    { strategyId: strategyFor(projectId), objective: 'Grow saves' },
    { now: () => at },
  );
  const mediaId = await storedImage(projectId);
  const created = await createItem(
    db,
    projectId,
    {
      planId: plan.planId,
      briefId: briefFor(projectId),
      objective: 'Get saves',
      format: 'single_image',
      caption,
      media: [{ mediaId, order: 0 }],
    },
    { now: () => at },
  );
  const hub = stubHub(() =>
    hubResponse('openai', 'gpt-eval', {
      hook: 0.8,
      relevance: 0.8,
      brand: 0.8,
      quality: 0.8,
      cta: 0.8,
    }),
  );
  await evaluateItem(db, projectId, created.contentItemId, hub, { now: () => at });
  const review = await submitForReview(db, projectId, created.contentItemId, {
    now: () => at,
    logger: runtimeLogger,
  });
  return {
    item: (await getItem(db, projectId, created.contentItemId))!,
    review,
  };
}

describe('/api/content', () => {
  it('refuses no session, cross-origin, unknown fields and another owner project', async () => {
    const noSessionPlan = await postContent(
      request('/api/content', {
        method: 'POST',
        body: { action: 'create_plan', projectId: PROJECT_A, strategyId: fx.strategyA, objective: 'o' },
      }),
    );
    expect(noSessionPlan.status).toBe(401);
    expect((await jsonOf<{ error: { code: string } }>(noSessionPlan)).error.code).toBe(
      'UNAUTHENTICATED',
    );
    expect((await getContent(request(`/api/content?projectId=${PROJECT_A}`))).status).toBe(401);

    const cookie = await cookieFor();
    const crossOrigin = await postContent(
      request('/api/content', {
        method: 'POST',
        cookie,
        origin: 'https://evil.example',
        body: { action: 'create_plan', projectId: PROJECT_A, strategyId: fx.strategyA, objective: 'o' },
      }),
    );
    expect(crossOrigin.status).toBe(403);

    const unknownField = await postContent(
      request('/api/content', {
        method: 'POST',
        cookie,
        body: {
          action: 'create_plan',
          projectId: PROJECT_A,
          strategyId: fx.strategyA,
          objective: 'o',
          surprise: true,
        },
      }),
    );
    expect(unknownField.status).toBe(400);

    const badAction = await postContent(
      request('/api/content', {
        method: 'POST',
        cookie,
        body: { action: 'publish_now', projectId: PROJECT_A },
      }),
    );
    expect(badAction.status).toBe(400);

    const missingProject = await getContent(request('/api/content', { cookie }));
    expect(missingProject.status).toBe(400);
    expect((await jsonOf<{ error: { code: string } }>(missingProject)).error.code).toBe(
      'MISSING_PROJECT_SCOPE',
    );

    const otherOwnerProject = await postContent(
      request('/api/content', {
        method: 'POST',
        cookie,
        body: {
          action: 'create_plan',
          projectId: PROJECT_OTHER,
          strategyId: fx.otherStrategyId,
          objective: 'Should not reach',
        },
      }),
    );
    expect(otherOwnerProject.status).toBe(404);

    const otherOwnerGet = await getContent(
      request(`/api/content?projectId=${PROJECT_OTHER}`, { cookie }),
    );
    expect(otherOwnerGet.status).toBe(404);
  });

  it('runs the full plan -> item -> render -> evaluate -> submit -> queue -> approve -> authorize lifecycle', async () => {
    const cookie = await cookieFor();
    const planResponse = await postContent(
      request('/api/content', {
        method: 'POST',
        cookie,
        body: {
          action: 'create_plan',
          projectId: PROJECT_A,
          strategyId: fx.strategyA,
          objective: 'Grow saves with a one-page budget',
          pillars: [{ name: 'Budgeting', description: 'First salary month' }],
          calendar: [{ date: '2026-12-15', format: 'single_image' }],
          campaigns: [{ campaignId: 'c1', objective: 'Launch the budget kit' }],
        },
      }),
    );
    expect(planResponse.status).toBe(201);
    const planBody = await jsonOf<{ ok: boolean; plan: { planId: string } }>(planResponse);
    expect(planBody.ok).toBe(true);

    const mediaId = await storedImage(PROJECT_A);
    const itemResponse = await postContent(
      request('/api/content', {
        method: 'POST',
        cookie,
        body: {
          action: 'create_item',
          projectId: PROJECT_A,
          planId: planBody.plan.planId,
          briefId: fx.briefA,
          objective: 'Get saves',
          format: 'single_image',
          caption: 'ROUTE_LIFECYCLE_CAPTION',
          media: [{ mediaId, order: 0 }],
        },
      }),
    );
    expect(itemResponse.status).toBe(201);
    const itemBody = await jsonOf<{ ok: boolean; item: ContentItem }>(itemResponse);
    expect(itemBody.item.state).toBe('Draft');

    const renderResponse = await postContent(
      request('/api/content', {
        method: 'POST',
        cookie,
        body: {
          action: 'render',
          projectId: PROJECT_A,
          contentItemId: itemBody.item.contentItemId,
        },
      }),
    );
    expect(renderResponse.status).toBe(202);
    const renderBody = await jsonOf<{ renderId: string; jobId: string }>(renderResponse);
    expect(renderBody.renderId).toBeTruthy();
    expect(renderBody.jobId).toBeTruthy();
    // The production cron path (POST /api/tick) claims the queued content_render
    // U2 job and runs it through runNextContentRenderJob -> runRenderJob.
    const tickResponse = await tickPost(
      new Request('http://127.0.0.1:3100/api/tick', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-tick-token': process.env.TICK_SECRET ?? 'test-tick-secret-0123456789abcdef',
        },
      }),
    );
    expect(tickResponse.status).toBe(200);
    const tickBody = await jsonOf<{ ok: boolean; contentRenderJobs: number }>(tickResponse);
    expect(tickBody.ok).toBe(true);
    expect(tickBody.contentRenderJobs).toBeGreaterThanOrEqual(1);

    const evaluateResponse = await postContent(
      request('/api/content', {
        method: 'POST',
        cookie,
        body: {
          action: 'evaluate',
          projectId: PROJECT_A,
          contentItemId: itemBody.item.contentItemId,
        },
      }),
    );
    expect(evaluateResponse.status).toBe(200);
    const evaluateBody = await jsonOf<{ evaluation: { passed: boolean; version: number } }>(
      evaluateResponse,
    );
    expect(evaluateBody.evaluation.passed).toBe(true);
    expect(evaluateBody.evaluation.version).toBe(2);

    const submitResponse = await postContent(
      request('/api/content', {
        method: 'POST',
        cookie,
        body: {
          action: 'submit',
          projectId: PROJECT_A,
          contentItemId: itemBody.item.contentItemId,
        },
      }),
    );
    expect(submitResponse.status).toBe(201);
    const submitBody = await jsonOf<{ reviewItem: ReviewItem }>(submitResponse);
    const reviewItem = submitBody.reviewItem;
    expect(reviewItem.state).toBe('Waiting');
    expect(reviewItem.version).toBe(2);

    const contentGet = await getContent(request(`/api/content?projectId=${PROJECT_A}`, { cookie }));
    expect(contentGet.status).toBe(200);
    const contentBody = await jsonOf<{
      plan: { planId: string };
      items: ContentItem[];
    }>(contentGet);
    expect(contentBody.plan.planId).toBe(planBody.plan.planId);
    expect(contentBody.items[0]?.contentItemId).toBe(itemBody.item.contentItemId);

    const queue = await getReview(request('/api/review', { cookie }));
    expect(queue.status).toBe(200);
    const queueBody = await jsonOf<{
      items: Array<{ itemId: string; projectName: string; held: boolean; preview: unknown }>;
    }>(queue);
    const queued = queueBody.items.find((entry) => entry.itemId === reviewItem.itemId);
    expect(queued?.projectName).toBe('Alpha');
    expect(queued?.held).toBe(false);
    expect(queued?.preview).toBeTruthy();

    const approveResponse = await postReview(
      request('/api/review', {
        method: 'POST',
        cookie,
        body: {
          action: 'approve',
          projectId: PROJECT_A,
          itemId: reviewItem.itemId,
          version: reviewItem.version,
          contentHash: reviewItem.contentHash,
        },
      }),
    );
    expect(approveResponse.status).toBe(200);
    const approveBody = await jsonOf<{ approval: { approvalId: string; state: string } }>(
      approveResponse,
    );
    expect(approveBody.approval.state).toBe('Active');

    const authorization = await authorize(
      db,
      OWNER_ID,
      {
        projectId: PROJECT_A,
        approvalId: approveBody.approval.approvalId,
        contentHash: reviewItem.contentHash,
        action: 'publish',
        subjectId: itemBody.item.contentItemId,
      },
      { now: () => NOW, logger: runtimeLogger },
    );
    expect(authorization.singleUse).toBe(true);
    const consumed = await consumeAuthorization(
      db,
      OWNER_ID,
      authorization.authorizationId,
      {
        projectId: PROJECT_A,
        approvalId: approveBody.approval.approvalId,
        contentHash: reviewItem.contentHash,
        action: 'publish',
        subjectId: itemBody.item.contentItemId,
        version: reviewItem.version,
      },
      { now: () => new Date(NOW.getTime() + 60_000), logger: runtimeLogger },
    );
    expect(consumed.consumedAt).not.toBeNull();

    const events = captured.map((line) => line.event);
    expect(events).toContain('content.render');
    expect(events).toContain('content.evaluate');
    expect(events).toContain('review.item_submitted');
    expect(events).toContain('review.approved');
    expect(events).toContain('review.authorization_issued');
    expect(events).toContain('review.authorization_consumed');
    expect(JSON.stringify(captured)).not.toContain('ROUTE_LIFECYCLE_CAPTION');

    const audits = await auditRows(db, PROJECT_A);
    expect(audits.some((row) => row.action === 'review.item_submitted')).toBe(true);
    expect(audits.some((row) => row.action === 'review.approved')).toBe(true);
    expect(audits.some((row) => row.action === 'review.authorization_issued')).toBe(true);
    expect(audits.some((row) => row.action === 'review.authorization_consumed')).toBe(true);
  });
});

describe('/api/review', () => {
  it('requires a session and same-origin for decisions, validates bodies, and isolates ownership', async () => {
    const { review } = await waitingItem('Route isolation item', PROJECT_A);

    const noSessionGet = await getReview(request('/api/review'));
    expect(noSessionGet.status).toBe(401);
    const noSessionPost = await postReview(
      request('/api/review', {
        method: 'POST',
        body: {
          action: 'approve',
          projectId: PROJECT_A,
          itemId: review.itemId,
          version: review.version,
          contentHash: review.contentHash,
        },
      }),
    );
    expect(noSessionPost.status).toBe(401);

    const cookie = await cookieFor();
    const crossOrigin = await postReview(
      request('/api/review', {
        method: 'POST',
        cookie,
        origin: 'https://evil.example',
        body: {
          action: 'approve',
          projectId: PROJECT_A,
          itemId: review.itemId,
          version: review.version,
          contentHash: review.contentHash,
        },
      }),
    );
    expect(crossOrigin.status).toBe(403);

    const unknownField = await postReview(
      request('/api/review', {
        method: 'POST',
        cookie,
        body: {
          action: 'approve',
          projectId: PROJECT_A,
          itemId: review.itemId,
          version: review.version,
          contentHash: review.contentHash,
          extra: 1,
        },
      }),
    );
    expect(unknownField.status).toBe(400);

    const stale = await postReview(
      request('/api/review', {
        method: 'POST',
        cookie,
        body: {
          action: 'approve',
          projectId: PROJECT_A,
          itemId: review.itemId,
          version: review.version + 1,
          contentHash: review.contentHash,
        },
      }),
    );
    expect(stale.status).toBe(409);
    expect((await jsonOf<{ error: { code: string } }>(stale)).error.code).toBe('APPROVAL_STALE');

    const otherCookie = await cookieFor(OTHER_OWNER_ID);
    const otherOwnerApprove = await postReview(
      request('/api/review', {
        method: 'POST',
        cookie: otherCookie,
        body: {
          action: 'approve',
          projectId: PROJECT_A,
          itemId: review.itemId,
          version: review.version,
          contentHash: review.contentHash,
        },
      }),
    );
    expect(otherOwnerApprove.status).toBe(404);
    const otherOwnerQueue = await getReview(request('/api/review', { cookie: otherCookie }));
    expect(otherOwnerQueue.status).toBe(200);
    expect((await jsonOf<{ items: unknown[] }>(otherOwnerQueue)).items).toEqual([]);

    const invalidLimit = await getReview(request('/api/review?limit=zero', { cookie }));
    expect(invalidLimit.status).toBe(400);
    const invalidCursor = await getReview(request('/api/review?cursor=bad', { cookie }));
    expect(invalidCursor.status).toBe(400);
  });

  it('lists the owner cross-project queue with cursor pagination and no other-owner leak', async () => {
    const a = await waitingItem('A queue item', PROJECT_A, new Date(NOW.getTime() + 1000));
    const b = await waitingItem('B queue item', PROJECT_B, new Date(NOW.getTime() + 2000));
    const other = await waitingItem(
      'Other queue item',
      PROJECT_OTHER,
      new Date(NOW.getTime() + 3000),
    );
    const cookie = await cookieFor();

    const firstPage = await getReview(request('/api/review?limit=1', { cookie }));
    expect(firstPage.status).toBe(200);
    const firstBody = await jsonOf<{
      items: Array<{ itemId: string; projectName: string }>;
      nextCursor: string | null;
    }>(firstPage);
    expect(firstBody.items).toHaveLength(1);
    expect(firstBody.items[0]?.itemId).toBe(b.review.itemId);
    expect(firstBody.items[0]?.projectName).toBe('Beta');
    expect(firstBody.nextCursor).toBeTruthy();

    const secondPage = await getReview(
      request(`/api/review?limit=1&cursor=${encodeURIComponent(firstBody.nextCursor ?? '')}`, {
        cookie,
      }),
    );
    expect(secondPage.status).toBe(200);
    const secondBody = await jsonOf<{
      items: Array<{ itemId: string }>;
      nextCursor: string | null;
    }>(secondPage);
    expect(secondBody.items[0]?.itemId).toBe(a.review.itemId);

    const all = await getReview(request('/api/review', { cookie }));
    const allBody = await jsonOf<{ items: Array<{ itemId: string }> }>(all);
    const ids = allBody.items.map((entry) => entry.itemId);
    expect(ids).toContain(a.review.itemId);
    expect(ids).toContain(b.review.itemId);
    expect(ids).not.toContain(other.review.itemId);

    const otherCookie = await cookieFor(OTHER_OWNER_ID);
    const otherQueue = await jsonOf<{ items: Array<{ itemId: string }> }>(
      await getReview(request('/api/review', { cookie: otherCookie })),
    );
    expect(otherQueue.items.map((entry) => entry.itemId)).toEqual([other.review.itemId]);
  });

  it('approves, edits and rejects through the route with safe responses and log events', async () => {
    const cookie = await cookieFor();
    const { review } = await waitingItem('ROUTE_SECRET_EDIT_CAPTION');

    const approveResponse = await postReview(
      request('/api/review', {
        method: 'POST',
        cookie,
        body: {
          action: 'approve',
          projectId: PROJECT_A,
          itemId: review.itemId,
          version: review.version,
          contentHash: review.contentHash,
        },
      }),
    );
    expect(approveResponse.status).toBe(200);
    const approved = await jsonOf<{ approval: { approvalId: string; state: string } }>(
      approveResponse,
    );
    expect(approved.approval.state).toBe('Active');

    const editResponse = await postReview(
      request('/api/review', {
        method: 'POST',
        cookie,
        body: {
          action: 'edit',
          projectId: PROJECT_A,
          itemId: review.itemId,
          patch: { caption: 'ROUTE_SECRET_EDIT_CAPTION updated' },
        },
      }),
    );
    expect(editResponse.status).toBe(200);
    const edited = await jsonOf<{ reviewItem: ReviewItem }>(editResponse);
    expect(edited.reviewItem.state).toBe('Waiting');
    expect(edited.reviewItem.version).toBe(review.version + 1);
    expect(edited.reviewItem.preview['caption']).toBe('ROUTE_SECRET_EDIT_CAPTION updated');

    const flatEditResponse = await postReview(
      request('/api/review', {
        method: 'POST',
        cookie,
        body: {
          action: 'edit',
          projectId: PROJECT_A,
          itemId: review.itemId,
          caption: 'Flat route edit',
        },
      }),
    );
    expect(flatEditResponse.status).toBe(200);
    const flatEdited = await jsonOf<{ reviewItem: ReviewItem }>(flatEditResponse);
    expect(flatEdited.reviewItem.version).toBe(review.version + 2);
    expect(flatEdited.reviewItem.preview['caption']).toBe('Flat route edit');

    const blankReject = await postReview(
      request('/api/review', {
        method: 'POST',
        cookie,
        body: {
          action: 'reject',
          projectId: PROJECT_A,
          itemId: review.itemId,
          version: flatEdited.reviewItem.version,
          contentHash: flatEdited.reviewItem.contentHash,
          reason: '   ',
        },
      }),
    );
    expect(blankReject.status).toBe(400);

    const multilineReject = await postReview(
      request('/api/review', {
        method: 'POST',
        cookie,
        body: {
          action: 'reject',
          projectId: PROJECT_A,
          itemId: review.itemId,
          version: flatEdited.reviewItem.version,
          contentHash: flatEdited.reviewItem.contentHash,
          reason: 'line one\nline two',
        },
      }),
    );
    expect(multilineReject.status).toBe(400);

    const rejectResponse = await postReview(
      request('/api/review', {
        method: 'POST',
        cookie,
        body: {
          action: 'reject',
          projectId: PROJECT_A,
          itemId: review.itemId,
          version: flatEdited.reviewItem.version,
          contentHash: flatEdited.reviewItem.contentHash,
          reason: 'ROUTE_SECRET_REASON needs a stronger hook',
        },
      }),
    );
    expect(rejectResponse.status).toBe(200);
    const rejected = await jsonOf<{ reviewItem: ReviewItem }>(rejectResponse);
    expect(rejected.reviewItem.state).toBe('Rejected');
    expect(rejected.reviewItem.rejectionReason).toBe('ROUTE_SECRET_REASON needs a stronger hook');
    const stored = await getReviewItem(db, PROJECT_A, review.itemId);
    expect(stored?.state).toBe('Rejected');

    const events = captured.map((line) => line.event);
    expect(events).toContain('review.approved');
    expect(events).toContain('review.edited');
    expect(events).toContain('review.rejected');
    expect(JSON.stringify(captured)).not.toContain('ROUTE_SECRET_EDIT_CAPTION');
    expect(JSON.stringify(captured)).not.toContain('ROUTE_SECRET_REASON');
  });

  it('wires real lifecycle pause/resume route into ReviewDesk holds, approval invalidation and ContentItem state', async () => {
    const waiting = await waitingItem('Real pause waiting');
    const unscheduled = await waitingItem('Real pause approved unscheduled');
    const cookie = await cookieFor();
    const approveResponse = await postReview(
      request('/api/review', {
        method: 'POST',
        cookie,
        body: {
          action: 'approve',
          projectId: PROJECT_A,
          itemId: unscheduled.review.itemId,
          version: unscheduled.review.version,
          contentHash: unscheduled.review.contentHash,
        },
      }),
    );
    expect(approveResponse.status).toBe(200);
    const approveBody = await jsonOf<{ approval: { approvalId: string } }>(approveResponse);
    const auth = await authorize(
      db,
      OWNER_ID,
      {
        projectId: PROJECT_A,
        approvalId: approveBody.approval.approvalId,
        contentHash: unscheduled.review.contentHash,
        action: 'publish',
        subjectId: unscheduled.item.contentItemId,
      },
      { now: () => NOW },
    );
    const tuple = {
      projectId: PROJECT_A,
      approvalId: approveBody.approval.approvalId,
      contentHash: unscheduled.review.contentHash,
      action: 'publish' as const,
      subjectId: unscheduled.item.contentItemId,
      version: unscheduled.review.version,
    };
    const lifecycleCall = (state: string, reason?: string) =>
      changeLifecycle(
        request(`/api/projects/${PROJECT_A}/lifecycle`, {
          method: 'POST',
          cookie,
          body: { state, ...(reason === undefined ? {} : { reason }) },
        }),
        { params: Promise.resolve({ id: PROJECT_A }) },
      );

    const paused = await lifecycleCall('Paused', 'owner paused');
    expect(paused.status).toBe(200);
    expect((await getReviewItem(db, PROJECT_A, waiting.review.itemId))?.held).toBe(true);
    expect((await getReviewItem(db, PROJECT_A, unscheduled.review.itemId))?.held).toBe(true);
    expect((await getItem(db, PROJECT_A, unscheduled.item.contentItemId))?.state).toBe('Approved');

    const pausedConsume = await consumeAuthorization(db, OWNER_ID, auth.authorizationId, tuple, {
      now: () => new Date(NOW.getTime() + 60_000),
    }).then(
      () => null,
      (error: unknown) => error,
    );
    expect((pausedConsume as { code?: string }).code).toBe('PROJECT_PAUSED');

    const resumed = await lifecycleCall('Active', 'owner resumed');
    expect(resumed.status).toBe(200);
    const after = await getReviewItem(db, PROJECT_A, unscheduled.review.itemId);
    expect(after?.state).toBe('Waiting');
    expect(after?.held).toBe(false);
    expect((await getItem(db, PROJECT_A, unscheduled.item.contentItemId))?.state).toBe('InReview');
    expect((await getApproval(db, PROJECT_A, approveBody.approval.approvalId))?.state).toBe(
      'Invalidated',
    );

    const resumedConsume = await consumeAuthorization(db, OWNER_ID, auth.authorizationId, tuple, {
      now: () => new Date(NOW.getTime() + 120_000),
    }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(['APPROVAL_STALE', 'APPROVAL_NOT_ACTIVE']).toContain(
      (resumedConsume as { code?: string }).code,
    );
    expect((await getAuthorization(db, PROJECT_A, auth.authorizationId))?.consumedAt).toBeNull();
  });

  it('rolls back the lifecycle transition when the atomic hook fails, leaving state and holds unchanged', async () => {
    const { review } = await waitingItem('Atomic rollback item');
    const repo = projectRepo(OWNER_ID, { db, now: () => NOW });
    const before = await repo.get(PROJECT_A as never);
    expect(before?.lifecycle).toBe('Active');

    await expect(
      repo.setLifecycle(PROJECT_A as never, 'Paused', 'pause attempt', {
        onTransition: async () => {
          throw new Error('hook failed');
        },
      }),
    ).rejects.toThrow('hook failed');

    const after = await repo.get(PROJECT_A as never);
    expect(after?.lifecycle).toBe('Active');
    expect((await getReviewItem(db, PROJECT_A, review.itemId))?.held).toBe(false);
  });

  it('clears holds and invalidates approved-unscheduled items on Paused -> Error -> Active, refusing the old authorization', async () => {
    const waiting = await waitingItem('Error path waiting');
    const unscheduled = await waitingItem('Error path unscheduled');
    const cookie = await cookieFor();
    const approveResponse = await postReview(
      request('/api/review', {
        method: 'POST',
        cookie,
        body: {
          action: 'approve',
          projectId: PROJECT_A,
          itemId: unscheduled.review.itemId,
          version: unscheduled.review.version,
          contentHash: unscheduled.review.contentHash,
        },
      }),
    );
    expect(approveResponse.status).toBe(200);
    const approveBody = await jsonOf<{ approval: { approvalId: string } }>(approveResponse);
    const auth = await authorize(
      db,
      OWNER_ID,
      {
        projectId: PROJECT_A,
        approvalId: approveBody.approval.approvalId,
        contentHash: unscheduled.review.contentHash,
        action: 'publish',
        subjectId: unscheduled.item.contentItemId,
      },
      { now: () => NOW },
    );
    const tuple = {
      projectId: PROJECT_A,
      approvalId: approveBody.approval.approvalId,
      contentHash: unscheduled.review.contentHash,
      action: 'publish' as const,
      subjectId: unscheduled.item.contentItemId,
      version: unscheduled.review.version,
    };
    const lifecycleCall = (state: string, reason?: string) =>
      changeLifecycle(
        request(`/api/projects/${PROJECT_A}/lifecycle`, {
          method: 'POST',
          cookie,
          body: { state, ...(reason === undefined ? {} : { reason }) },
        }),
        { params: Promise.resolve({ id: PROJECT_A }) },
      );

    expect((await lifecycleCall('Paused', 'owner paused')).status).toBe(200);
    expect((await lifecycleCall('Error', 'clock handler failed')).status).toBe(200);
    expect((await getReviewItem(db, PROJECT_A, waiting.review.itemId))?.held).toBe(true);
    expect((await lifecycleCall('Active', 'owner retried')).status).toBe(200);

    expect((await getReviewItem(db, PROJECT_A, waiting.review.itemId))?.held).toBe(false);
    const after = await getReviewItem(db, PROJECT_A, unscheduled.review.itemId);
    expect(after?.held).toBe(false);
    expect(after?.state).toBe('Waiting');
    expect((await getItem(db, PROJECT_A, unscheduled.item.contentItemId))?.state).toBe('InReview');
    expect((await getApproval(db, PROJECT_A, approveBody.approval.approvalId))?.state).toBe(
      'Invalidated',
    );
    const refused = await consumeAuthorization(db, OWNER_ID, auth.authorizationId, tuple, {
      now: () => new Date(NOW.getTime() + 60_000),
    }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(['APPROVAL_STALE', 'APPROVAL_NOT_ACTIVE']).toContain((refused as { code?: string }).code);
    expect((await getAuthorization(db, PROJECT_A, auth.authorizationId))?.consumedAt).toBeNull();
  });

  it('a consume racing the resume route never succeeds on the pre-pause authorization', async () => {
    const unscheduled = await waitingItem('Race resume unscheduled');
    const cookie = await cookieFor();
    const approveResponse = await postReview(
      request('/api/review', {
        method: 'POST',
        cookie,
        body: {
          action: 'approve',
          projectId: PROJECT_A,
          itemId: unscheduled.review.itemId,
          version: unscheduled.review.version,
          contentHash: unscheduled.review.contentHash,
        },
      }),
    );
    expect(approveResponse.status).toBe(200);
    const approveBody = await jsonOf<{ approval: { approvalId: string } }>(approveResponse);
    const auth = await authorize(
      db,
      OWNER_ID,
      {
        projectId: PROJECT_A,
        approvalId: approveBody.approval.approvalId,
        contentHash: unscheduled.review.contentHash,
        action: 'publish',
        subjectId: unscheduled.item.contentItemId,
      },
      { now: () => NOW },
    );
    const tuple = {
      projectId: PROJECT_A,
      approvalId: approveBody.approval.approvalId,
      contentHash: unscheduled.review.contentHash,
      action: 'publish' as const,
      subjectId: unscheduled.item.contentItemId,
      version: unscheduled.review.version,
    };
    const lifecycleCall = (state: string, reason?: string) =>
      changeLifecycle(
        request(`/api/projects/${PROJECT_A}/lifecycle`, {
          method: 'POST',
          cookie,
          body: { state, ...(reason === undefined ? {} : { reason }) },
        }),
        { params: Promise.resolve({ id: PROJECT_A }) },
      );
    expect((await lifecycleCall('Paused', 'owner paused')).status).toBe(200);

    const [resumeResult, consumeResult] = await Promise.allSettled([
      lifecycleCall('Active', 'owner resumed'),
      consumeAuthorization(db, OWNER_ID, auth.authorizationId, tuple, {
        now: () => new Date(NOW.getTime() + 60_000),
      }),
    ]);
    expect(resumeResult.status).toBe('fulfilled');
    if (resumeResult.status === 'fulfilled') {
      expect(resumeResult.value.status).toBe(200);
    }
    expect(consumeResult.status).toBe('rejected');
    if (consumeResult.status === 'rejected') {
      expect(['PROJECT_PAUSED', 'APPROVAL_STALE', 'APPROVAL_NOT_ACTIVE']).toContain(
        (consumeResult.reason as { code?: string }).code,
      );
    }
    expect((await getAuthorization(db, PROJECT_A, auth.authorizationId))?.consumedAt).toBeNull();
  });

  it('refuses approving a paused project with PROJECT_PAUSED through the route', async () => {
    const { review } = await waitingItem('Paused route item');
    // Pause the project directly in the lifecycle row.
    const { lifecycleStates } = await import('../../src/foundation/db/schema');
    const { eq } = await import('drizzle-orm');
    await db
      .update(lifecycleStates)
      .set({ state: 'Paused' })
      .where(eq(lifecycleStates.projectId, PROJECT_A));
    const cookie = await cookieFor();
    const response = await postReview(
      request('/api/review', {
        method: 'POST',
        cookie,
        body: {
          action: 'approve',
          projectId: PROJECT_A,
          itemId: review.itemId,
          version: review.version,
          contentHash: review.contentHash,
        },
      }),
    );
    expect(response.status).toBe(409);
    expect((await jsonOf<{ error: { code: string } }>(response)).error.code).toBe(
      'PROJECT_PAUSED',
    );
  });
});
