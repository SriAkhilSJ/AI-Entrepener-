/**
 * ReviewDesk (plan Step 6): submit, approve, edit, reject, pause/resume and the
 * owner cross-project queue against the real PGlite database.
 */

import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../src/db/client';
import { lifecycleStates } from '../../src/foundation/db/schema';
import { approvals, reviewItems } from '../../src/foundation/db/u4-schema';
import { putMedia } from '../../src/foundation/media/store';
import { createLogger } from '../../src/shared/logger';
import { dmContentHash, publishContentHash } from '../../src/shared/contracts/v1';
import {
  ContentError,
  createItem,
  createPlan,
  editItem,
  recordEvaluation,
  requireItem,
  type ContentErrorCode,
  type ContentItem,
} from '../../src/foundation/content/contentRepo';
import { evaluateItem } from '../../src/foundation/content/evaluator';
import {
  approveItem,
  buildContentPreview,
  editReviewItem,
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
import { auditRows } from '../fixtures/u1';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  OWNER_ID,
  OTHER_OWNER_ID,
  hubResponse,
  seedContent,
  stubHub,
  type ContentFixture,
} from './helpers';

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

async function expectContentError(
  promise: Promise<unknown>,
  code: ContentErrorCode,
): Promise<ContentError> {
  let caught: unknown = null;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ContentError);
  const error = caught as ContentError;
  expect(error.code).toBe(code);
  return error;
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

type ReadyOptions = {
  projectId?: string;
  caption?: string;
  at?: Date;
  firstComment?: string;
  linkUrl?: string;
  isAffiliate?: boolean;
  disclosure?: string | null;
};

async function readyItem(options: ReadyOptions = {}): Promise<{
  item: ContentItem;
  planId: string;
}> {
  const projectId = options.projectId ?? fx.projectA;
  const at = options.at ?? NOW;
  const plan = await createPlan(
    db,
    projectId,
    { strategyId: strategyFor(projectId), objective: 'Grow saves with a one-page budget' },
    { now: () => at },
  );
  const mediaId = await storedImage(projectId);
  const isAffiliate = options.isAffiliate === true;
  const item = await createItem(
    db,
    projectId,
    {
      planId: plan.planId,
      briefId: briefFor(projectId),
      objective: 'Get saves',
      format: 'single_image',
      caption: options.caption ?? 'One page budget.',
      media: [{ mediaId, order: 0 }],
      isAffiliate,
      disclosure: isAffiliate ? (options.disclosure ?? '#ad') : null,
      ...(options.firstComment === undefined ? {} : { firstComment: options.firstComment }),
      ...(options.linkUrl === undefined ? {} : { linkUrl: options.linkUrl }),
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
  await evaluateItem(db, projectId, item.contentItemId, hub, { now: () => at });
  const ready = await requireItem(db, projectId, item.contentItemId);
  return { item: ready, planId: plan.planId };
}

async function submittedItem(
  options: ReadyOptions & { reviewAt?: Date; logger?: ReturnType<typeof createLogger> } = {},
): Promise<{ item: ContentItem; review: ReviewItem; reviewAt: Date }> {
  const projectId = options.projectId ?? fx.projectA;
  const { item } = await readyItem(options);
  const reviewAt = options.reviewAt ?? options.at ?? NOW;
  const review = await submitForReview(db, projectId, item.contentItemId, {
    now: () => reviewAt,
    ...(options.logger === undefined ? {} : { logger: options.logger }),
  });
  return { item: await requireItem(db, projectId, item.contentItemId), review, reviewAt };
}

async function approvedItem(
  options: ReadyOptions & { scheduledAt?: Date } = {},
): Promise<{
  item: ContentItem;
  review: ReviewItem;
  approvalId: string;
}> {
  const { item, review } = await submittedItem(options);
  const projectId = options.projectId ?? fx.projectA;
  const approval = await approveItem(
    db,
    OWNER_ID,
    projectId,
    review.itemId,
    review.version,
    review.contentHash,
    options.scheduledAt,
    { now: () => options.at ?? NOW },
  );
  return { item, review, approvalId: approval.approvalId };
}

describe('submitForReview', () => {
  it('requires a passed evaluation for the current version and refuses unevaluated or failed items', async () => {
    const projectId = fx.projectA;
    const plan = await createPlan(db, projectId, {
      strategyId: fx.strategyA,
      objective: 'Grow saves',
    });
    const mediaId = await storedImage(projectId);
    const item = await createItem(db, projectId, {
      planId: plan.planId,
      briefId: fx.briefA,
      objective: 'Get saves',
      format: 'single_image',
      caption: 'Unevaluated item',
      media: [{ mediaId, order: 0 }],
    });
    await expectContentError(
      submitForReview(db, projectId, item.contentItemId, { now: () => NOW }),
      'EVALUATION_REQUIRED',
    );

    await recordEvaluation(db, projectId, {
      contentItemId: item.contentItemId,
      version: item.version,
      contentHash: item.contentHash,
      hook: 0.2,
      relevance: 0.9,
      brand: 0.9,
      quality: 0.9,
      cta: 0.9,
    });
    await expectContentError(
      submitForReview(db, projectId, item.contentItemId, { now: () => NOW }),
      'EVALUATION_FAILED',
    );
    expect(await db.select().from(reviewItems)).toHaveLength(0);
    expect((await requireItem(db, projectId, item.contentItemId)).state).toBe('Draft');
  });

  it('creates a Waiting ReviewItem with a complete preview, sets InReview, and audits/logs safely', async () => {
    const captured = captureLogger();
    const { item, review } = await submittedItem({
      caption: 'SECRET_REVIEW_CAPTION',
      firstComment: 'First comment',
      linkUrl: '/go/abc',
      logger: captured.logger,
    });

    expect(review.kind).toBe('content');
    expect(review.subjectId).toBe(item.contentItemId);
    expect(review.state).toBe('Waiting');
    expect(review.version).toBe(item.version);
    expect(review.contentHash).toBe(item.contentHash);
    expect(review.held).toBe(false);
    expect(review.rejectionReason).toBeNull();
    expect(review.preview).toMatchObject({
      caption: 'SECRET_REVIEW_CAPTION',
      disclosure: null,
      linkUrl: '/go/abc',
      firstComment: 'First comment',
      format: 'single_image',
    });
    expect((review.preview['media'] as unknown[]).length).toBe(1);
    expect(item.state).toBe('InReview');

    expect(await getReviewItem(db, fx.projectA, review.itemId)).toEqual(review);
    expect(await getReviewItem(db, fx.projectB, review.itemId)).toBeNull();
    expect(await listReviewItems(db, fx.projectA, { state: 'Waiting' })).toHaveLength(1);

    const audits = await auditRows(db, fx.projectA);
    const audit = audits.find(
      (row) => row.action === 'review.item_submitted' && row.subjectId === review.itemId,
    );
    expect(audit).toBeTruthy();
    expect(audit?.details).toMatchObject({
      kind: 'content',
      version: review.version,
      contentHash: review.contentHash,
    });
    expect(JSON.stringify(audits)).not.toContain('SECRET_REVIEW_CAPTION');

    const event = captured.lines.find((line) => line.event === 'review.item_submitted');
    expect(event?.fields).toMatchObject({
      projectId: fx.projectA,
      itemId: review.itemId,
      kind: 'content',
      version: review.version,
      contentHash: review.contentHash,
    });
    expect(JSON.stringify(captured.lines)).not.toContain('SECRET_REVIEW_CAPTION');
  });

  it('accepts an affiliate item whose disclosure is line 1 and refuses an incomplete preview', async () => {
    const { review, item } = await submittedItem({
      caption: '#ad\nGrow your savings this month',
      isAffiliate: true,
      disclosure: '#ad',
    });
    expect(review.preview).toMatchObject({
      caption: '#ad\nGrow your savings this month',
      disclosure: '#ad',
      isAffiliate: true,
    });
    expect(validateContentItemPreview(item).caption).toBe(item.caption);

    const brokenAffiliate: ContentItem = {
      ...item,
      caption: 'Grow your savings\n#ad',
    };
    expect(() => validateContentItemPreview(brokenAffiliate)).toThrow(/line 1|disclosure/i);

    const missingMedia: ContentItem = { ...item, media: [] };
    expect(() => validateContentItemPreview(missingMedia)).toThrow(/media/i);

    const badLink: ContentItem = { ...item, linkUrl: 'javascript:alert(1)' };
    expect(() => validateContentItemPreview(badLink)).toThrow(/link/i);
  });

  it('requires a listing preview to include disclosure (null or valid affiliate line-1 disclosure)', async () => {
    const basePreview = {
      caption: 'Budget planner listing',
      linkUrl: '/buy/planner',
      price: 199,
      whatBuyerReceives: 'A printable budget planner',
    };
    await expectContentError(
      submitReviewItem(db, fx.projectA, {
        kind: 'listing',
        subjectId: 'listing-missing-disclosure',
        preview: basePreview,
      }),
      'INVALID_INPUT',
    );
    const listing = await submitReviewItem(db, fx.projectA, {
      kind: 'listing',
      subjectId: 'listing-with-disclosure',
      preview: { ...basePreview, disclosure: null },
    });
    expect(listing.kind).toBe('listing');

    await expectContentError(
      submitReviewItem(db, fx.projectA, {
        kind: 'listing',
        subjectId: 'listing-bad-affiliate-disclosure',
        preview: { ...basePreview, isAffiliate: true, disclosure: null },
      }),
      'INVALID_INPUT',
    );
  });

  it('enforces the 200 KB preview limit (accepting a 100 KB preview)', async () => {
    const hundredKb = 'x'.repeat(100_000);
    const accepted = await submittedItem({ caption: hundredKb });
    expect((accepted.review.preview['caption'] as string).length).toBe(100_000);

    const tooBig = 'y'.repeat(201 * 1024);
    const { item } = await readyItem({ caption: tooBig });
    await expectContentError(
      submitForReview(db, fx.projectA, item.contentItemId, { now: () => NOW }),
      'PREVIEW_TOO_LARGE',
    );
  });

  it('keeps submit project-scoped', async () => {
    const { item } = await readyItem();
    await expectContentError(
      submitForReview(db, fx.projectB, item.contentItemId, { now: () => NOW }),
      'NOT_FOUND',
    );
    expect(buildContentPreview(item).caption).toBe(item.caption);
  });
});

describe('approveItem', () => {
  it('approves the exact current tuple, records an Active Approval and is idempotent on replay', async () => {
    const captured = captureLogger();
    const { item, review } = await submittedItem({ logger: captured.logger });

    await expectContentError(
      approveItem(db, OWNER_ID, fx.projectA, review.itemId, review.version + 1, review.contentHash, undefined, {
        now: () => NOW,
        logger: captured.logger,
      }),
      'APPROVAL_STALE',
    );
    await expectContentError(
      approveItem(db, OWNER_ID, fx.projectA, review.itemId, review.version, 'f'.repeat(64), undefined, {
        now: () => NOW,
        logger: captured.logger,
      }),
      'APPROVAL_STALE',
    );

    const approval = await approveItem(
      db,
      OWNER_ID,
      fx.projectA,
      review.itemId,
      review.version,
      review.contentHash,
      undefined,
      { now: () => NOW, logger: captured.logger },
    );
    expect(approval.state).toBe('Active');
    expect(approval.itemId).toBe(review.itemId);
    expect(approval.version).toBe(review.version);
    expect(approval.contentHash).toBe(item.contentHash);
    expect(approval.scheduledAt).toBeNull();
    expect(approval.invalidatedAt).toBeNull();

    const replay = await approveItem(
      db,
      OWNER_ID,
      fx.projectA,
      review.itemId,
      review.version,
      review.contentHash,
      undefined,
      { now: () => NOW, logger: captured.logger },
    );
    expect(replay.approvalId).toBe(approval.approvalId);
    const rows = await db
      .select()
      .from(approvals)
      .where(eq(approvals.itemId, review.itemId));
    expect(rows).toHaveLength(1);

    const after = await getReviewItem(db, fx.projectA, review.itemId);
    expect(after?.state).toBe('Approved');
    expect(after?.held).toBe(false);

    const audits = await auditRows(db, fx.projectA);
    expect(
      audits.filter(
        (row) => row.action === 'review.approved' && row.subjectId === review.itemId,
      ),
    ).toHaveLength(1);
    const event = captured.lines.find((line) => line.event === 'review.approved');
    expect(event?.fields).toMatchObject({
      projectId: fx.projectA,
      itemId: review.itemId,
      approvalId: approval.approvalId,
      scheduled: false,
    });
  });

  it('refuses non-waiting/stale content and another owner or paused project', async () => {
    const { review } = await submittedItem();
    await expectContentError(
      approveItem(db, OTHER_OWNER_ID, fx.projectA, review.itemId, review.version, review.contentHash),
      'NOT_FOUND',
    );
    await expectContentError(
      approveItem(db, OWNER_ID, fx.projectB, review.itemId, review.version, review.contentHash),
      'NOT_FOUND',
    );

    await db
      .update(lifecycleStates)
      .set({ state: 'Paused' })
      .where(eq(lifecycleStates.projectId, fx.projectA));
    await expectContentError(
      approveItem(db, OWNER_ID, fx.projectA, review.itemId, review.version, review.contentHash),
      'PROJECT_PAUSED',
    );
    await db
      .update(lifecycleStates)
      .set({ state: 'Active' })
      .where(eq(lifecycleStates.projectId, fx.projectA));

    // The content item changed underneath the review version.
    const second = await submittedItem({ caption: 'Second item' });
    await editItem(db, fx.projectA, second.item.contentItemId, { caption: 'Changed after submit' });
    await expectContentError(
      approveItem(
        db,
        OWNER_ID,
        fx.projectA,
        second.review.itemId,
        second.review.version,
        second.review.contentHash,
      ),
      'APPROVAL_STALE',
    );

    // A rejected item cannot be approved.
    const third = await submittedItem({ caption: 'Third item' });
    await rejectItem(
      db,
      OWNER_ID,
      fx.projectA,
      third.review.itemId,
      third.review.version,
      third.review.contentHash,
      'Not good enough',
    );
    await expectContentError(
      approveItem(
        db,
        OWNER_ID,
        fx.projectA,
        third.review.itemId,
        third.review.version,
        third.review.contentHash,
      ),
      'APPROVAL_STALE',
    );
  });
});

describe('editReviewItem', () => {
  it('edits an approved content item: version+, new hash, approval invalidated, Waiting, history kept', async () => {
    const captured = captureLogger();
    const { item, review, approvalId } = await approvedItem({
      caption: 'Original caption',
    });
    const editedAt = new Date(NOW.getTime() + 120_000);
    const edited = await editReviewItem(
      db,
      OWNER_ID,
      fx.projectA,
      review.itemId,
      { caption: 'Edited caption', firstComment: 'New comment' },
      { now: () => editedAt, logger: captured.logger },
    );

    expect(edited.state).toBe('Waiting');
    expect(edited.version).toBe(review.version + 1);
    expect(edited.rejectionReason).toBeNull();
    expect(edited.preview['caption']).toBe('Edited caption');
    expect(edited.preview['firstComment']).toBe('New comment');

    const updatedItem = await requireItem(db, fx.projectA, item.contentItemId);
    expect(updatedItem.version).toBe(edited.version);
    expect(updatedItem.contentHash).toBe(edited.contentHash);
    expect(updatedItem.state).toBe('InReview');
    expect(updatedItem.contentHash).toBe(
      publishContentHash({
        format: 'single_image',
        caption: 'Edited caption',
        firstComment: 'New comment',
        media: updatedItem.media,
      }),
    );

    const approvalRows = await db
      .select()
      .from(approvals)
      .where(eq(approvals.itemId, review.itemId));
    const old = approvalRows.find((row) => row.approvalId === approvalId);
    expect(old).toBeTruthy();
    expect(old?.state).toBe('Invalidated');
    expect(old?.invalidatedAt).not.toBeNull();
    expect(approvalRows.filter((row) => row.state === 'Active')).toHaveLength(0);

    const event = captured.lines.find((line) => line.event === 'review.edited');
    expect(event?.fields).toMatchObject({
      itemId: review.itemId,
      kind: 'content',
      previousVersion: review.version,
      newVersion: edited.version,
      newContentHash: edited.contentHash,
      invalidatedApprovalId: approvalId,
    });
    expect(JSON.stringify(captured.lines)).not.toContain('Edited caption');

    const audits = await auditRows(db, fx.projectA);
    expect(
      audits.some((row) => row.action === 'review.edited' && row.subjectId === review.itemId),
    ).toBe(true);
    expect(JSON.stringify(audits)).not.toContain('Edited caption');
  });

  it('keeps an edited content version out of the queue and refuses approval until it is re-evaluated', async () => {
    const { item, review } = await approvedItem({ caption: 'Original before edit' });
    const edited = await editReviewItem(db, OWNER_ID, fx.projectA, review.itemId, {
      caption: 'Edited needs evaluation',
    });
    expect(edited.state).toBe('Waiting');

    const queue = await listApprovalQueue(db, OWNER_ID, { limit: 50 });
    expect(queue.items.find((entry) => entry.itemId === review.itemId)).toBeUndefined();

    await expectContentError(
      approveItem(
        db,
        OWNER_ID,
        fx.projectA,
        review.itemId,
        edited.version,
        edited.contentHash,
      ),
      'EVALUATION_REQUIRED',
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
    await evaluateItem(db, fx.projectA, item.contentItemId, hub, {
      now: () => new Date(NOW.getTime() + 5000),
    });
    const queueAfter = await listApprovalQueue(db, OWNER_ID, { limit: 50 });
    expect(queueAfter.items.find((entry) => entry.itemId === review.itemId)).toBeDefined();
    const approval = await approveItem(
      db,
      OWNER_ID,
      fx.projectA,
      review.itemId,
      edited.version,
      edited.contentHash,
      undefined,
      { now: () => new Date(NOW.getTime() + 6000) },
    );
    expect(approval.state).toBe('Active');
    expect(approval.version).toBe(edited.version);
    expect(approval.contentHash).toBe(edited.contentHash);
  });

  it('a newer failed evaluation supersedes the Waiting/Approved review item, invalidates approval and leaves item Draft', async () => {
    const { item, review, approvalId } = await approvedItem({ caption: 'Re-evaluate me' });
    const failingHub = stubHub(() =>
      hubResponse('openai', 'gpt-eval', {
        hook: 0.1,
        relevance: 0.8,
        brand: 0.8,
        quality: 0.8,
        cta: 0.8,
      }),
    );
    await expectContentError(
      evaluateItem(db, fx.projectA, item.contentItemId, failingHub, {
        now: () => new Date(NOW.getTime() + 5000),
      }),
      'EVALUATION_FAILED',
    );
    const queue = await listApprovalQueue(db, OWNER_ID, { limit: 50 });
    expect(queue.items.find((entry) => entry.itemId === review.itemId)).toBeUndefined();
    const afterReview = await getReviewItem(db, fx.projectA, review.itemId);
    expect(afterReview?.state).toBe('Superseded');
    expect((await requireItem(db, fx.projectA, item.contentItemId)).state).toBe('Draft');
    const approvalsForItem = await db
      .select()
      .from(approvals)
      .where(eq(approvals.itemId, review.itemId));
    expect(approvalsForItem.find((row) => row.approvalId === approvalId)?.state).toBe(
      'Invalidated',
    );
  });

  it('clears rejection on edit and keeps an affiliate disclosure valid', async () => {
    const affiliate = await submittedItem({
      caption: '#ad\nOriginal affiliate',
      isAffiliate: true,
      disclosure: '#ad',
    });
    await rejectItem(
      db,
      OWNER_ID,
      fx.projectA,
      affiliate.review.itemId,
      affiliate.review.version,
      affiliate.review.contentHash,
      'Try a better hook',
    );
    await expectContentError(
      editReviewItem(db, OWNER_ID, fx.projectA, affiliate.review.itemId, {
        caption: 'No disclosure now',
      }),
      'INVALID_INPUT',
    );
    const unchanged = await getReviewItem(db, fx.projectA, affiliate.review.itemId);
    expect(unchanged?.state).toBe('Rejected');
    expect(unchanged?.version).toBe(affiliate.review.version);

    const edited = await editReviewItem(db, OWNER_ID, fx.projectA, affiliate.review.itemId, {
      caption: '#sponsored\nNew hook',
      disclosure: '#sponsored',
    });
    expect(edited.state).toBe('Waiting');
    expect(edited.rejectionReason).toBeNull();
    expect(edited.version).toBe(affiliate.review.version + 1);
    expect(edited.preview['disclosure']).toBe('#sponsored');
  });

  it('refuses empty, unknown or cross-owner edits', async () => {
    const { review } = await submittedItem();
    await expectContentError(
      editReviewItem(db, OWNER_ID, fx.projectA, review.itemId, {}),
      'INVALID_INPUT',
    );
    await expectContentError(
      editReviewItem(db, OWNER_ID, fx.projectA, review.itemId, { surprise: 'x' }),
      'INVALID_INPUT',
    );
    await expectContentError(
      editReviewItem(db, OWNER_ID, fx.projectA, review.itemId, {
        caption: '',
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      editReviewItem(db, OTHER_OWNER_ID, fx.projectA, review.itemId, { caption: 'x' }),
      'NOT_FOUND',
    );
  });
});

describe('rejectItem', () => {
  it('requires one line, stores it, invalidates approvals, and feeds listRejectedForRedraft', async () => {
    const captured = captureLogger();
    const { review, item } = await submittedItem({ logger: captured.logger });
    const secretReason = 'SECRET_REJECTION_REASON too salesy on line 2';

    await expectContentError(
      rejectItem(
        db,
        OWNER_ID,
        fx.projectA,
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
        fx.projectA,
        review.itemId,
        review.version,
        review.contentHash,
        'line one\nline two',
      ),
      'INVALID_INPUT',
    );
    await expectContentError(
      rejectItem(
        db,
        OWNER_ID,
        fx.projectA,
        review.itemId,
        review.version + 1,
        review.contentHash,
        'Stale tuple',
      ),
      'APPROVAL_STALE',
    );

    const rejected = await rejectItem(
      db,
      OWNER_ID,
      fx.projectA,
      review.itemId,
      review.version,
      review.contentHash,
      secretReason,
      { now: () => NOW, logger: captured.logger },
    );
    expect(rejected.state).toBe('Rejected');
    expect(rejected.rejectionReason).toBe(secretReason);
    expect((await requireItem(db, fx.projectA, item.contentItemId)).state).toBe('Rejected');

    const audits = await auditRows(db, fx.projectA);
    expect(
      audits.some((row) => row.action === 'review.rejected' && row.subjectId === review.itemId),
    ).toBe(true);
    expect(JSON.stringify(audits)).not.toContain('SECRET_REJECTION_REASON');

    const event = captured.lines.find((line) => line.event === 'review.rejected');
    expect(event?.fields).toMatchObject({
      projectId: fx.projectA,
      itemId: review.itemId,
      reasonCode: 'OWNER_REJECTED',
      reasonLength: secretReason.length,
    });
    expect(JSON.stringify(captured.lines)).not.toContain('SECRET_REJECTION_REASON');

    const rejectedList = await listReviewItems(db, fx.projectA, { state: 'Rejected' });
    expect(rejectedList[0]?.rejectionReason).toBe(secretReason);
  });

  it('invalidates an active approval when rejecting an approved item', async () => {
    const { review, approvalId } = await approvedItem({ caption: 'Approved then rejected' });
    const rejected = await rejectItem(
      db,
      OWNER_ID,
      fx.projectA,
      review.itemId,
      review.version,
      review.contentHash,
      'Changed my mind',
    );
    expect(rejected.state).toBe('Rejected');
    const rows = await db
      .select()
      .from(approvals)
      .where(and(eq(approvals.itemId, review.itemId), eq(approvals.approvalId, approvalId)));
    expect(rows[0]?.state).toBe('Invalidated');
    expect(rows[0]?.invalidatedAt).not.toBeNull();
  });
});

describe('DM reply review items', () => {
  it('approves the whole response and an edit increments version with a dm:v1 hash and invalidated approval', async () => {
    const captured = captureLogger();
    const initialText = 'SECRET_DM_TEXT Here is the link: /go/abc';
    const review = await submitReviewItem(
      db,
      fx.projectA,
      {
        kind: 'dm_reply',
        subjectId: 'conversation-1',
        preview: { to: 'ig-user-1', text: initialText },
        version: 1,
      },
      { now: () => NOW, logger: captured.logger },
    );
    expect(review.kind).toBe('dm_reply');
    expect(review.state).toBe('Waiting');
    expect(review.contentHash).toBe(dmContentHash({ to: 'ig-user-1', text: initialText }));

    const approval = await approveItem(
      db,
      OWNER_ID,
      fx.projectA,
      review.itemId,
      review.version,
      review.contentHash,
      undefined,
      { now: () => NOW, logger: captured.logger },
    );
    expect(approval.state).toBe('Active');

    const nextText = 'SECRET_DM_TEXT_UPDATED Here is the link: /go/abc and more detail';
    const edited = await editReviewItem(
      db,
      OWNER_ID,
      fx.projectA,
      review.itemId,
      { text: nextText },
      { now: () => new Date(NOW.getTime() + 60_000), logger: captured.logger },
    );
    expect(edited.version).toBe(2);
    expect(edited.state).toBe('Waiting');
    expect(edited.preview).toMatchObject({ to: 'ig-user-1', text: nextText });
    expect(edited.contentHash).toBe(dmContentHash({ to: 'ig-user-1', text: nextText }));
    expect(edited.contentHash).not.toBe(review.contentHash);

    const approvalRows = await db
      .select()
      .from(approvals)
      .where(eq(approvals.itemId, review.itemId));
    expect(approvalRows).toHaveLength(1);
    expect(approvalRows[0]?.state).toBe('Invalidated');
    expect(approvalRows[0]?.invalidatedAt).not.toBeNull();

    expect(JSON.stringify(captured.lines)).not.toContain('SECRET_DM_TEXT');
    const audits = await auditRows(db, fx.projectA);
    expect(JSON.stringify(audits)).not.toContain('SECRET_DM_TEXT');
  });

  it('refuses an incomplete DM preview and unknown edits', async () => {
    await expectContentError(
      submitReviewItem(db, fx.projectA, {
        kind: 'dm_reply',
        subjectId: 'conversation-2',
        preview: { to: 'ig-user-1' },
      }),
      'INVALID_INPUT',
    );
    const review = await submitReviewItem(db, fx.projectA, {
      kind: 'dm_reply',
      subjectId: 'conversation-3',
      preview: { to: 'ig-user-1', text: 'Hello there' },
    });
    await expectContentError(
      editReviewItem(db, OWNER_ID, fx.projectA, review.itemId, { caption: 'not a DM field' }),
      'INVALID_INPUT',
    );
  });
});

describe('pause and resume hold semantics', () => {
  it('holds Waiting and approved-unscheduled items, leaves approved-scheduled alone, and returns to Waiting on resume', async () => {
    const waiting = await submittedItem({ caption: 'Waiting item', reviewAt: new Date(NOW.getTime() + 1000) });
    const unscheduled = await submittedItem({
      caption: 'Approved unscheduled',
      reviewAt: new Date(NOW.getTime() + 2000),
    });
    const scheduled = await submittedItem({
      caption: 'Approved scheduled',
      reviewAt: new Date(NOW.getTime() + 3000),
    });

    const unscheduledApproval = await approveItem(
      db,
      OWNER_ID,
      fx.projectA,
      unscheduled.review.itemId,
      unscheduled.review.version,
      unscheduled.review.contentHash,
      undefined,
      { now: () => new Date(NOW.getTime() + 4000) },
    );
    const scheduledAt = new Date(NOW.getTime() + 24 * 60 * 60 * 1000);
    const scheduledApproval = await approveItem(
      db,
      OWNER_ID,
      fx.projectA,
      scheduled.review.itemId,
      scheduled.review.version,
      scheduled.review.contentHash,
      scheduledAt,
      { now: () => new Date(NOW.getTime() + 4000) },
    );

    const paused = await onProjectPaused(db, fx.projectA, {
      now: () => new Date(NOW.getTime() + 5000),
    });
    expect(paused.heldCount).toBe(2);
    expect((await getReviewItem(db, fx.projectA, waiting.review.itemId))?.held).toBe(true);
    expect((await getReviewItem(db, fx.projectA, unscheduled.review.itemId))?.held).toBe(true);
    expect((await getReviewItem(db, fx.projectA, scheduled.review.itemId))?.held).toBe(false);

    // Idempotent second pause.
    await onProjectPaused(db, fx.projectA, { now: () => new Date(NOW.getTime() + 6000) });
    expect((await getReviewItem(db, fx.projectA, waiting.review.itemId))?.held).toBe(true);
    expect((await getReviewItem(db, fx.projectA, scheduled.review.itemId))?.held).toBe(false);

    // Approving while Paused is refused.
    await db
      .update(lifecycleStates)
      .set({ state: 'Paused' })
      .where(eq(lifecycleStates.projectId, fx.projectA));
    await expectContentError(
      approveItem(
        db,
        OWNER_ID,
        fx.projectA,
        waiting.review.itemId,
        waiting.review.version,
        waiting.review.contentHash,
      ),
      'PROJECT_PAUSED',
    );
    await db
      .update(lifecycleStates)
      .set({ state: 'Active' })
      .where(eq(lifecycleStates.projectId, fx.projectA));

    const resumed = await onProjectResumed(db, fx.projectA, {
      now: () => new Date(NOW.getTime() + 7000),
    });
    expect(resumed.returnedToWaiting).toBe(1);
    expect(resumed.invalidatedCount).toBe(1);

    const waitingAfter = await getReviewItem(db, fx.projectA, waiting.review.itemId);
    expect(waitingAfter?.state).toBe('Waiting');
    expect(waitingAfter?.held).toBe(false);

    const unscheduledAfter = await getReviewItem(db, fx.projectA, unscheduled.review.itemId);
    expect(unscheduledAfter?.state).toBe('Waiting');
    expect(unscheduledAfter?.held).toBe(false);
    expect((await requireItem(db, fx.projectA, unscheduled.item.contentItemId)).state).toBe(
      'InReview',
    );
    expect((await requireItem(db, fx.projectA, scheduled.item.contentItemId)).state).toBe(
      'Approved',
    );
    const unscheduledApprovals = await db
      .select()
      .from(approvals)
      .where(eq(approvals.itemId, unscheduled.review.itemId));
    expect(
      unscheduledApprovals.find((row) => row.approvalId === unscheduledApproval.approvalId)?.state,
    ).toBe('Invalidated');

    const scheduledAfter = await getReviewItem(db, fx.projectA, scheduled.review.itemId);
    expect(scheduledAfter?.state).toBe('Approved');
    expect(scheduledAfter?.held).toBe(false);
    const scheduledApprovals = await db
      .select()
      .from(approvals)
      .where(eq(approvals.itemId, scheduled.review.itemId));
    expect(
      scheduledApprovals.find((row) => row.approvalId === scheduledApproval.approvalId)?.state,
    ).toBe('Active');

    // Idempotent second resume.
    const resumedAgain = await onProjectResumed(db, fx.projectA);
    expect(resumedAgain).toEqual({ releasedCount: 0, returnedToWaiting: 0, invalidatedCount: 0 });

    const audits = await auditRows(db, fx.projectA);
    expect(audits.some((row) => row.action === 'review.project_paused')).toBe(true);
    expect(audits.some((row) => row.action === 'review.project_resumed')).toBe(true);
  });
});

describe('listApprovalQueue', () => {
  it('returns an owner-scoped cross-project Waiting queue with keyset cursor pagination and no leak', async () => {
    const t0 = new Date(NOW.getTime() + 10_000);
    const a1 = await submittedItem({ projectId: fx.projectA, caption: 'A one', reviewAt: t0 });
    const b1 = await submittedItem({
      projectId: fx.projectB,
      caption: 'B one',
      reviewAt: new Date(t0.getTime() + 60_000),
    });
    const a2 = await submittedItem({
      projectId: fx.projectA,
      caption: 'A two',
      reviewAt: new Date(t0.getTime() + 120_000),
    });
    const b2 = await submittedItem({
      projectId: fx.projectB,
      caption: 'B two',
      reviewAt: new Date(t0.getTime() + 180_000),
    });
    const other = await submittedItem({
      projectId: fx.otherProject,
      caption: 'Other owner item',
      reviewAt: new Date(t0.getTime() + 240_000),
    });

    const page1 = await listApprovalQueue(db, OWNER_ID, {
      limit: 2,
      now: () => new Date(t0.getTime() + 300_000),
    });
    expect(page1.items).toHaveLength(2);
    expect(page1.items.map((item) => item.itemId)).toEqual([b2.review.itemId, a2.review.itemId]);
    expect(page1.nextCursor).toBeTruthy();
    for (const entry of page1.items) {
      expect(entry.projectName === 'Alpha' || entry.projectName === 'Beta').toBe(true);
      expect(entry.kind).toBe('content');
      expect(entry.preview).toBeTruthy();
      expect(entry.ageMs).toBeGreaterThanOrEqual(0);
      expect(entry.age).toBe(entry.ageMs);
    }

    const page2 = await listApprovalQueue(db, OWNER_ID, {
      cursor: page1.nextCursor ?? undefined,
      limit: 2,
      now: () => new Date(t0.getTime() + 300_000),
    });
    expect(page2.items.map((item) => item.itemId)).toEqual([b1.review.itemId, a1.review.itemId]);
    expect(page2.nextCursor).toBeNull();

    const all = await listApprovalQueue(db, OWNER_ID, { limit: 50 });
    const ids = all.items.map((item) => item.itemId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([b2.review.itemId, a2.review.itemId, b1.review.itemId, a1.review.itemId]);
    expect(ids).not.toContain(other.review.itemId);

    const otherOwnerQueue = await listApprovalQueue(db, OTHER_OWNER_ID);
    expect(otherOwnerQueue.items.map((item) => item.itemId)).toEqual([other.review.itemId]);

    await expectContentError(
      listApprovalQueue(db, OWNER_ID, { cursor: 'not-a-cursor' }),
      'INVALID_INPUT',
    );
  });

  it('caps the page at 50, exposes held on a paused project, and hides Approved non-held items', async () => {
    const a = await submittedItem({ projectId: fx.projectA, caption: 'A item' });
    const b = await submittedItem({ projectId: fx.projectB, caption: 'B item' });
    const approved = await approvedItem({ projectId: fx.projectA, caption: 'Approved item' });

    await db
      .update(lifecycleStates)
      .set({ state: 'Paused' })
      .where(eq(lifecycleStates.projectId, fx.projectB));

    const queue = await listApprovalQueue(db, OWNER_ID, { limit: 999 });
    expect(queue.items.length).toBeLessThanOrEqual(50);
    const aEntry = queue.items.find((item) => item.itemId === a.review.itemId);
    const bEntry = queue.items.find((item) => item.itemId === b.review.itemId);
    expect(aEntry?.held).toBe(false);
    expect(bEntry?.held).toBe(true);
    expect(queue.items.find((item) => item.itemId === approved.review.itemId)).toBeUndefined();
  });
});
