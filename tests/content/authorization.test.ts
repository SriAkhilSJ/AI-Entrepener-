/**
 * ApprovalGate (plan Step 7): authorization tuple/single-use/expiry/refund and
 * transactional consume revalidation, stale-after-edit, stale-after-pause,
 * concurrent consume, edit-racing-consume, unordered race and retry validation.
 *
 * Concurrency limitation: the suite uses the single-process PGlite instance
 * from tests/setup.ts (one connection), so the race tests verify serialisation
 * order, stale refusals, retry revalidation and the absence of deadlock errors
 * rather than true multi-session row-lock waits. The global lock order itself
 * (lifecycle_state -> content_item -> review_item -> approval -> authorization)
 * is enforced by construction in reviewDesk/approvalGate and verified by code
 * inspection; a real multi-connection Postgres race is a deployment-check item.
 */

import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../src/db/client';
import { lifecycleStates } from '../../src/foundation/db/schema';
import {
  approvals,
  authorizations,
  contentItems,
  reviewItems,
} from '../../src/foundation/db/u4-schema';
import { putMedia } from '../../src/foundation/media/store';
import { createLogger } from '../../src/shared/logger';
import {
  publishContentHash,
  refundContentHash,
  type MediaRef,
} from '../../src/shared/contracts/v1';
import {
  ContentError,
  createItem,
  createPlan,
  editItem,
  requireItem,
  type ContentErrorCode,
  type ContentItem,
} from '../../src/foundation/content/contentRepo';
import { evaluateItem } from '../../src/foundation/content/evaluator';
import {
  approveItem,
  editReviewItem,
  onProjectPaused,
  onProjectResumed,
  submitForReview,
  submitReviewItem,
  type ReviewItem,
} from '../../src/foundation/content/reviewDesk';
import {
  AUTHORIZATION_TTL_MS,
  authorize,
  consumeAuthorization,
  type AuthorityRequest,
  type ConsumeTuple,
} from '../../src/foundation/content/approvalGate';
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

async function approvedContentItem(
  caption = 'SECRET_AUTH_CAPTION approved content',
  at: Date = NOW,
): Promise<{
  item: ContentItem;
  review: ReviewItem;
  approval: Awaited<ReturnType<typeof approveItem>>;
}> {
  const projectId = fx.projectA;
  const plan = await createPlan(
    db,
    projectId,
    { strategyId: fx.strategyA, objective: 'Grow saves with a one-page budget' },
    { now: () => at },
  );
  const mediaId = await storedImage(projectId);
  const created = await createItem(
    db,
    projectId,
    {
      planId: plan.planId,
      briefId: fx.briefA,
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
  });
  const approval = await approveItem(
    db,
    OWNER_ID,
    projectId,
    review.itemId,
    review.version,
    review.contentHash,
    undefined,
    { now: () => at },
  );
  const item = await requireItem(db, projectId, created.contentItemId);
  return { item, review, approval };
}

function publishRequest(
  item: ContentItem,
  approval: Awaited<ReturnType<typeof approveItem>>,
  overrides: Partial<AuthorityRequest> = {},
): AuthorityRequest {
  return {
    projectId: fx.projectA,
    approvalId: approval.approvalId,
    contentHash: approval.contentHash,
    action: 'publish',
    subjectId: item.contentItemId,
    ...overrides,
  };
}

function publishTuple(
  item: ContentItem,
  approval: Awaited<ReturnType<typeof approveItem>>,
  overrides: Partial<ConsumeTuple> = {},
): ConsumeTuple {
  return {
    projectId: fx.projectA,
    approvalId: approval.approvalId,
    contentHash: approval.contentHash,
    action: 'publish',
    subjectId: item.contentItemId,
    version: approval.version,
    ...overrides,
  };
}

describe('authorize', () => {
  it('issues a single-use 15-minute Authorization for the exact approved tuple, with audit and safe log', async () => {
    const captured = captureLogger();
    const { item, approval } = await approvedContentItem();
    const auth = await authorize(db, OWNER_ID, publishRequest(item, approval), {
      now: () => NOW,
      logger: captured.logger,
    });

    expect(auth.projectId).toBe(fx.projectA);
    expect(auth.approvalId).toBe(approval.approvalId);
    expect(auth.contentHash).toBe(approval.contentHash);
    expect(auth.action).toBe('publish');
    expect(auth.subjectId).toBe(item.contentItemId);
    expect(auth.amountMinor).toBeNull();
    expect(auth.version).toBe(approval.version);
    expect(auth.singleUse).toBe(true);
    expect(auth.consumedAt).toBeNull();
    expect(new Date(auth.expiresAt).getTime() - NOW.getTime()).toBe(AUTHORIZATION_TTL_MS);
    expect(AUTHORIZATION_TTL_MS).toBe(15 * 60 * 1000);

    const rows = await db
      .select()
      .from(authorizations)
      .where(eq(authorizations.authorizationId, auth.authorizationId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.singleUse).toBe(true);

    const audits = await auditRows(db, fx.projectA);
    expect(
      audits.some(
        (row) =>
          row.action === 'review.authorization_issued' && row.subjectId === auth.authorizationId,
      ),
    ).toBe(true);
    expect(JSON.stringify(audits)).not.toContain('SECRET_AUTH_CAPTION');

    const event = captured.lines.find((line) => line.event === 'review.authorization_issued');
    expect(event?.fields).toMatchObject({
      projectId: fx.projectA,
      authorizationId: auth.authorizationId,
      approvalId: approval.approvalId,
      action: 'publish',
      subjectId: item.contentItemId,
      version: approval.version,
      expiresAt: auth.expiresAt,
    });
    expect(JSON.stringify(captured.lines)).not.toContain('SECRET_AUTH_CAPTION');
  });

  it('refuses stale hashes, wrong project/action/subject, non-approved items and a paused project with exact codes', async () => {
    const { item, review, approval } = await approvedContentItem();
    const base = publishRequest(item, approval);

    await expectContentError(
      authorize(db, OWNER_ID, { ...base, contentHash: 'f'.repeat(64) }),
      'APPROVAL_STALE',
    );
    await expectContentError(
      authorize(db, OWNER_ID, { ...base, subjectId: 'not-the-subject' }),
      'APPROVAL_SCOPE_MISMATCH',
    );
    await expectContentError(
      authorize(db, OWNER_ID, { ...base, action: 'delete' as never }),
      'APPROVAL_SCOPE_MISMATCH',
    );
    await expectContentError(
      authorize(db, OWNER_ID, { ...base, projectId: fx.projectB }),
      'APPROVAL_SCOPE_MISMATCH',
    );
    await expectContentError(
      authorize(db, OTHER_OWNER_ID, base),
      'NOT_FOUND',
    );

    // Independent stale content: the content item changes after approval.
    const changed = await editItem(db, fx.projectA, item.contentItemId, {
      caption: 'Changed directly',
    });
    expect(changed.contentHash).not.toBe(review.contentHash);
    await expectContentError(
      authorize(db, OWNER_ID, base),
      'APPROVAL_STALE',
    );

    // Non-approved / invalidated approval.
    const second = await approvedContentItem('Second approved');
    await editReviewItem(db, OWNER_ID, fx.projectA, second.review.itemId, {
      caption: 'Edited after approval',
    });
    await expectContentError(
      authorize(
        db,
        OWNER_ID,
        publishRequest(second.item, second.approval, {
          contentHash: second.approval.contentHash,
        }),
      ),
      'APPROVAL_NOT_ACTIVE',
    );

    // Paused project.
    const third = await approvedContentItem('Third approved');
    await db
      .update(lifecycleStates)
      .set({ state: 'Paused' })
      .where(eq(lifecycleStates.projectId, fx.projectA));
    await expectContentError(
      authorize(db, OWNER_ID, publishRequest(third.item, third.approval)),
      'PROJECT_PAUSED',
    );
  });

  it('recomputes and checks the refund hash and requires the exact amountMinor', async () => {
    await expectContentError(
      submitReviewItem(db, fx.projectA, {
        kind: 'refund',
        subjectId: 'sale-1',
        preview: { saleId: 'sale-1', amountMinor: 49_900 },
      }).then(async (review) => {
        const approval = await approveItem(
          db,
          OWNER_ID,
          fx.projectA,
          review.itemId,
          review.version,
          review.contentHash,
        );
        return authorize(db, OWNER_ID, {
          projectId: fx.projectA,
          approvalId: approval.approvalId,
          contentHash: approval.contentHash,
          action: 'refund',
          subjectId: 'sale-1',
        });
      }),
      'APPROVAL_SCOPE_MISMATCH',
    );

    const refundReview = await submitReviewItem(db, fx.projectA, {
      kind: 'refund',
      subjectId: 'sale-1',
      preview: { saleId: 'sale-1', amountMinor: 49_900 },
    });
    expect(refundReview.contentHash).toBe(refundContentHash('sale-1', 49_900));
    const refundApproval = await approveItem(
      db,
      OWNER_ID,
      fx.projectA,
      refundReview.itemId,
      refundReview.version,
      refundReview.contentHash,
    );

    const ok = await authorize(
      db,
      OWNER_ID,
      {
        projectId: fx.projectA,
        approvalId: refundApproval.approvalId,
        contentHash: refundApproval.contentHash,
        action: 'refund',
        subjectId: 'sale-1',
        amountMinor: 49_900,
      },
      { now: () => NOW },
    );
    expect(ok.action).toBe('refund');
    expect(ok.amountMinor).toBe(49_900);

    // Amount changed after approval: hash mismatch -> scope mismatch.
    await expectContentError(
      authorize(db, OWNER_ID, {
        projectId: fx.projectA,
        approvalId: refundApproval.approvalId,
        contentHash: refundApproval.contentHash,
        action: 'refund',
        subjectId: 'sale-1',
        amountMinor: 50_000,
      }),
      'APPROVAL_SCOPE_MISMATCH',
    );
    // Missing amount is refused.
    await expectContentError(
      authorize(db, OWNER_ID, {
        projectId: fx.projectA,
        approvalId: refundApproval.approvalId,
        contentHash: refundApproval.contentHash,
        action: 'refund',
        subjectId: 'sale-1',
      }),
      'APPROVAL_SCOPE_MISMATCH',
    );
    // Wrong hash presented is stale.
    await expectContentError(
      authorize(db, OWNER_ID, {
        projectId: fx.projectA,
        approvalId: refundApproval.approvalId,
        contentHash: refundContentHash('sale-1', 50_000),
        action: 'refund',
        subjectId: 'sale-1',
        amountMinor: 50_000,
      }),
      'APPROVAL_STALE',
    );
  });

  it('binds over_cap authorization to a numeric approved amountMinor and refuses missing, non-numeric or unequal amounts', async () => {
    await expectContentError(
      submitReviewItem(db, fx.projectA, {
        kind: 'quality_override',
        subjectId: 'op-overcap-missing-submit',
        preview: { action: 'over_cap' },
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      submitReviewItem(db, fx.projectA, {
        kind: 'quality_override',
        subjectId: 'op-overcap-string-submit',
        preview: { action: 'over_cap', amountMinor: '500' },
      }),
      'INVALID_INPUT',
    );

    // An approved item whose preview lacks amountMinor can never authorize over_cap.
    const missingReview = await submitReviewItem(db, fx.projectA, {
      kind: 'quality_override',
      subjectId: 'op-overcap-missing',
      preview: { detail: 'no amount field' },
    });
    const missingApproval = await approveItem(
      db,
      OWNER_ID,
      fx.projectA,
      missingReview.itemId,
      missingReview.version,
      missingReview.contentHash,
    );
    await expectContentError(
      authorize(db, OWNER_ID, {
        projectId: fx.projectA,
        approvalId: missingApproval.approvalId,
        contentHash: missingApproval.contentHash,
        action: 'over_cap',
        subjectId: 'op-overcap-missing',
        amountMinor: 500,
      }),
      'APPROVAL_SCOPE_MISMATCH',
    );

    const overReview = await submitReviewItem(db, fx.projectA, {
      kind: 'quality_override',
      subjectId: 'op-overcap-exact',
      preview: { action: 'over_cap', amountMinor: 500 },
    });
    const overApproval = await approveItem(
      db,
      OWNER_ID,
      fx.projectA,
      overReview.itemId,
      overReview.version,
      overReview.contentHash,
    );
    await expectContentError(
      authorize(db, OWNER_ID, {
        projectId: fx.projectA,
        approvalId: overApproval.approvalId,
        contentHash: overApproval.contentHash,
        action: 'over_cap',
        subjectId: 'op-overcap-exact',
        amountMinor: 600,
      }),
      'APPROVAL_SCOPE_MISMATCH',
    );
    const exact = await authorize(
      db,
      OWNER_ID,
      {
        projectId: fx.projectA,
        approvalId: overApproval.approvalId,
        contentHash: overApproval.contentHash,
        action: 'over_cap',
        subjectId: 'op-overcap-exact',
        amountMinor: 500,
      },
      { now: () => NOW },
    );
    expect(exact.action).toBe('over_cap');
    expect(exact.amountMinor).toBe(500);
  });
});

describe('consumeAuthorization', () => {
  it('consumes once with the exact tuple, refuses reuse and expired authorizations leaving consumedAt null', async () => {
    const captured = captureLogger();
    const { item, approval } = await approvedContentItem();
    const auth = await authorize(db, OWNER_ID, publishRequest(item, approval), {
      now: () => NOW,
      logger: captured.logger,
    });

    // Wrong tuple variations are scope mismatches.
    const wrongTuples: Array<Partial<ConsumeTuple>> = [
      { projectId: fx.projectB },
      { approvalId: item.contentItemId },
      { contentHash: 'e'.repeat(64) },
      { action: 'sell' },
      { subjectId: 'someone-else' },
      { version: auth.version + 1 },
      { amountMinor: 12 },
    ];
    for (const wrong of wrongTuples) {
      await expectContentError(
        consumeAuthorization(
          db,
          OWNER_ID,
          auth.authorizationId,
          publishTuple(item, approval, wrong),
          { now: () => new Date(NOW.getTime() + 60_000), logger: captured.logger },
        ),
        'APPROVAL_SCOPE_MISMATCH',
      );
    }
    await expectContentError(
      consumeAuthorization(db, OTHER_OWNER_ID, auth.authorizationId, publishTuple(item, approval), {
        now: () => new Date(NOW.getTime() + 60_000),
      }),
      'NOT_FOUND',
    );

    const consumed = await consumeAuthorization(
      db,
      OWNER_ID,
      auth.authorizationId,
      publishTuple(item, approval),
      { now: () => new Date(NOW.getTime() + 60_000), logger: captured.logger },
    );
    expect(consumed.consumedAt).toBe(new Date(NOW.getTime() + 60_000).toISOString());
    expect(consumed.authorizationId).toBe(auth.authorizationId);

    await expectContentError(
      consumeAuthorization(db, OWNER_ID, auth.authorizationId, publishTuple(item, approval), {
        now: () => new Date(NOW.getTime() + 120_000),
      }),
      'AUTHORIZATION_CONSUMED',
    );
    const [row] = await db
      .select()
      .from(authorizations)
      .where(eq(authorizations.authorizationId, auth.authorizationId));
    expect(row?.consumedAt?.toISOString()).toBe(consumed.consumedAt ?? undefined);

    // Expired authorization is refused and consumedAt stays null.
    const expiredAuth = await authorize(db, OWNER_ID, publishRequest(item, approval), {
      now: () => NOW,
    });
    const exactlyExpired = new Date(NOW.getTime() + AUTHORIZATION_TTL_MS);
    await expectContentError(
      consumeAuthorization(db, OWNER_ID, expiredAuth.authorizationId, publishTuple(item, approval), {
        now: () => exactlyExpired,
      }),
      'AUTHORIZATION_EXPIRED',
    );
    const [expiredRow] = await db
      .select()
      .from(authorizations)
      .where(eq(authorizations.authorizationId, expiredAuth.authorizationId));
    expect(expiredRow?.consumedAt).toBeNull();

    const audits = await auditRows(db, fx.projectA);
    expect(
      audits.some(
        (row) =>
          row.action === 'review.authorization_consumed' &&
          row.subjectId === auth.authorizationId,
      ),
    ).toBe(true);
    expect(JSON.stringify(audits)).not.toContain('SECRET_AUTH_CAPTION');
    const event = captured.lines.find((line) => line.event === 'review.authorization_consumed');
    expect(event?.fields).toMatchObject({
      projectId: fx.projectA,
      authorizationId: auth.authorizationId,
      approvalId: approval.approvalId,
      action: 'publish',
      subjectId: item.contentItemId,
    });
  });

  it('allows exactly one of two concurrent consumes', async () => {
    const { item, approval } = await approvedContentItem();
    const auth = await authorize(db, OWNER_ID, publishRequest(item, approval), {
      now: () => NOW,
    });
    const tuple = publishTuple(item, approval);
    const results = await Promise.allSettled([
      consumeAuthorization(db, OWNER_ID, auth.authorizationId, tuple, {
        now: () => new Date(NOW.getTime() + 60_000),
      }),
      consumeAuthorization(db, OWNER_ID, auth.authorizationId, tuple, {
        now: () => new Date(NOW.getTime() + 60_000),
      }),
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    if (rejected[0]?.status === 'rejected') {
      expect(rejected[0].reason).toBeInstanceOf(ContentError);
      expect((rejected[0].reason as ContentError).code).toBe('AUTHORIZATION_CONSUMED');
    }
    const [row] = await db
      .select()
      .from(authorizations)
      .where(eq(authorizations.authorizationId, auth.authorizationId));
    expect(row?.consumedAt).not.toBeNull();
  });

  it('refuses a stale authorization after an edit and leaves consumedAt null', async () => {
    const { item, review, approval } = await approvedContentItem();
    const auth = await authorize(db, OWNER_ID, publishRequest(item, approval), {
      now: () => NOW,
    });
    const edited = await editReviewItem(db, OWNER_ID, fx.projectA, review.itemId, {
      caption: 'Edited after authorization',
    });
    expect(edited.version).toBe(review.version + 1);
    expect(edited.state).toBe('Waiting');

    await expectContentError(
      consumeAuthorization(
        db,
        OWNER_ID,
        auth.authorizationId,
        publishTuple(item, approval),
        { now: () => new Date(NOW.getTime() + 60_000) },
      ),
      ['APPROVAL_STALE', 'APPROVAL_NOT_ACTIVE'],
    );
    const [row] = await db
      .select()
      .from(authorizations)
      .where(eq(authorizations.authorizationId, auth.authorizationId));
    expect(row?.consumedAt).toBeNull();
  });

  it('refuses a stale authorization when the content item changes even if the review/approval were not touched', async () => {
    const { item, approval } = await approvedContentItem();
    const auth = await authorize(db, OWNER_ID, publishRequest(item, approval), {
      now: () => NOW,
    });
    await editItem(db, fx.projectA, item.contentItemId, { caption: 'Direct edit after auth' });
    await expectContentError(
      consumeAuthorization(
        db,
        OWNER_ID,
        auth.authorizationId,
        publishTuple(item, approval),
        { now: () => new Date(NOW.getTime() + 60_000) },
      ),
      'APPROVAL_STALE',
    );
    const [row] = await db
      .select()
      .from(authorizations)
      .where(eq(authorizations.authorizationId, auth.authorizationId));
    expect(row?.consumedAt).toBeNull();
  });

  it('refuses a stale authorization after pause and after resume, leaving consumedAt null', async () => {
    const { item, approval } = await approvedContentItem();
    const auth = await authorize(db, OWNER_ID, publishRequest(item, approval), {
      now: () => NOW,
    });
    const tuple = publishTuple(item, approval);

    await db
      .update(lifecycleStates)
      .set({ state: 'Paused' })
      .where(eq(lifecycleStates.projectId, fx.projectA));
    await onProjectPaused(db, fx.projectA, { now: () => new Date(NOW.getTime() + 1000) });

    await expectContentError(
      consumeAuthorization(db, OWNER_ID, auth.authorizationId, tuple, {
        now: () => new Date(NOW.getTime() + 60_000),
      }),
      'PROJECT_PAUSED',
    );
    let [row] = await db
      .select()
      .from(authorizations)
      .where(eq(authorizations.authorizationId, auth.authorizationId));
    expect(row?.consumedAt).toBeNull();

    await db
      .update(lifecycleStates)
      .set({ state: 'Active' })
      .where(eq(lifecycleStates.projectId, fx.projectA));
    await onProjectResumed(db, fx.projectA, { now: () => new Date(NOW.getTime() + 2000) });

    await expectContentError(
      consumeAuthorization(db, OWNER_ID, auth.authorizationId, tuple, {
        now: () => new Date(NOW.getTime() + 60_000),
      }),
      ['APPROVAL_STALE', 'APPROVAL_NOT_ACTIVE'],
    );
    [row] = await db
      .select()
      .from(authorizations)
      .where(eq(authorizations.authorizationId, auth.authorizationId));
    expect(row?.consumedAt).toBeNull();
  });

  it('edit racing consume: edit holds the lock, consume waits, edit commits, consume refuses stale with consumedAt null and no deadlock', async () => {
    const { item, review, approval } = await approvedContentItem('Racing caption');
    const auth = await authorize(db, OWNER_ID, publishRequest(item, approval), {
      now: () => NOW,
    });

    let editHoldsLocks!: () => void;
    const holding = new Promise<void>((resolve) => {
      editHoldsLocks = resolve;
    });
    let releaseEdit!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseEdit = resolve;
    });

    const editAt = new Date(NOW.getTime() + 30_000);
    const editPromise = db.transaction(async (tx) => {
      await tx
        .select()
        .from(lifecycleStates)
        .where(eq(lifecycleStates.projectId, fx.projectA))
        .for('share');
      const [content] = await tx
        .select()
        .from(contentItems)
        .where(eq(contentItems.contentItemId, item.contentItemId))
        .for('update');
      const [reviewRow] = await tx
        .select()
        .from(reviewItems)
        .where(eq(reviewItems.itemId, review.itemId))
        .for('update');
      await tx
        .select()
        .from(approvals)
        .where(eq(approvals.itemId, review.itemId))
        .orderBy(asc(approvals.approvalId))
        .for('update');
      editHoldsLocks();
      await gate;
      if (!content || !reviewRow) throw new Error('fixture missing rows');
      const newCaption = 'Racing edit committed';
      const newHash = publishContentHash({
        format: content.format,
        caption: newCaption,
        media: content.media as MediaRef[],
        ...(content.firstComment === null ? {} : { firstComment: content.firstComment }),
        ...(content.locationId === null ? {} : { locationId: content.locationId }),
      });
      await tx
        .update(contentItems)
        .set({
          caption: newCaption,
          version: content.version + 1,
          contentHash: newHash,
          state: 'InReview',
          updatedAt: editAt,
        })
        .where(eq(contentItems.contentItemId, content.contentItemId));
      await tx
        .update(reviewItems)
        .set({
          version: reviewRow.version + 1,
          contentHash: newHash,
          state: 'Waiting',
          updatedAt: editAt,
        })
        .where(eq(reviewItems.itemId, reviewRow.itemId));
      await tx
        .update(approvals)
        .set({ state: 'Invalidated', invalidatedAt: editAt })
        .where(and(eq(approvals.itemId, reviewRow.itemId), eq(approvals.state, 'Active')));
    });

    await holding;
    const consumePromise = consumeAuthorization(
      db,
      OWNER_ID,
      auth.authorizationId,
      publishTuple(item, approval),
      { now: () => new Date(NOW.getTime() + 60_000) },
    );
    await new Promise((resolve) => setTimeout(resolve, 25));
    releaseEdit();

    const results = await Promise.allSettled([editPromise, consumePromise]);
    expect(results[0]?.status).toBe('fulfilled');
    expect(results[1]?.status).toBe('rejected');
    if (results[1]?.status === 'rejected') {
      expect(results[1].reason).toBeInstanceOf(ContentError);
      expect(['APPROVAL_STALE', 'APPROVAL_NOT_ACTIVE']).toContain(
        (results[1].reason as ContentError).code,
      );
    }
    const [row] = await db
      .select()
      .from(authorizations)
      .where(eq(authorizations.authorizationId, auth.authorizationId));
    expect(row?.consumedAt).toBeNull();
  });

  it('unordered edit/consume race never deadlocks or leaks a serialization error', async () => {
    const { item, review, approval } = await approvedContentItem('Race caption');
    const auth = await authorize(db, OWNER_ID, publishRequest(item, approval), {
      now: () => NOW,
    });
    const raceAt = new Date(NOW.getTime() + 60_000);
    const [editResult, consumeResult] = await Promise.allSettled([
      editReviewItem(
        db,
        OWNER_ID,
        fx.projectA,
        review.itemId,
        { caption: 'Race edit won or lost' },
        { now: () => raceAt },
      ),
      consumeAuthorization(db, OWNER_ID, auth.authorizationId, publishTuple(item, approval), {
        now: () => raceAt,
      }),
    ]);

    expect(editResult.status).toBe('fulfilled');
    if (consumeResult.status === 'rejected') {
      expect(consumeResult.reason).toBeInstanceOf(ContentError);
      const code = (consumeResult.reason as ContentError).code;
      expect(['APPROVAL_STALE', 'APPROVAL_NOT_ACTIVE', 'AUTHORIZATION_CONSUMED']).toContain(code);
      const [row] = await db
        .select()
        .from(authorizations)
        .where(eq(authorizations.authorizationId, auth.authorizationId));
      expect(row?.consumedAt).toBeNull();
    } else {
      expect(consumeResult.value.consumedAt).not.toBeNull();
    }
    const finalReview = await db
      .select()
      .from(reviewItems)
      .where(eq(reviewItems.itemId, review.itemId));
    expect(finalReview[0]?.version).toBeGreaterThanOrEqual(2);
  });

  it('a simulated transaction retry revalidates from scratch and cannot consume a stale authorization', async () => {
    const captured = captureLogger();
    const { item, review, approval } = await approvedContentItem('Retry caption');
    const auth = await authorize(db, OWNER_ID, publishRequest(item, approval), {
      now: () => NOW,
    });
    const tuple = publishTuple(item, approval);

    let transactionCalls = 0;
    let editPromise: Promise<unknown> | null = null;
    const proxied = new Proxy(db, {
      get(target, property) {
        if (property === 'transaction') {
          return async (work: (tx: unknown) => Promise<unknown>) => {
            transactionCalls += 1;
            if (transactionCalls === 1) {
              // Let the full validation + update run, then roll it back with a
              // serialization failure to simulate a concurrent conflict.
              return target.transaction(async (tx) => {
                await work(tx);
                const error = Object.assign(
                  new Error('could not serialize access due to concurrent update'),
                  { code: '40001' },
                );
                throw error;
              });
            }
            if (transactionCalls === 2) {
              // State changes between attempts; the non-locking read for
              // attempt 2 may still see the old state, so the transaction must
              // revalidate after taking its locks.
              editPromise = editReviewItem(db, OWNER_ID, fx.projectA, review.itemId, {
                caption: 'Edited between retry attempts',
              });
              await editPromise;
            }
            return target.transaction(async (tx) => work(tx));
          };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as unknown as Db;

    await expectContentError(
      consumeAuthorization(proxied, OWNER_ID, auth.authorizationId, tuple, {
        now: () => new Date(NOW.getTime() + 60_000),
        logger: captured.logger,
      }),
      ['APPROVAL_STALE', 'APPROVAL_NOT_ACTIVE'],
    );
    expect(transactionCalls).toBeGreaterThanOrEqual(2);
    expect(editPromise).not.toBeNull();

    const [row] = await db
      .select()
      .from(authorizations)
      .where(eq(authorizations.authorizationId, auth.authorizationId));
    expect(row?.consumedAt).toBeNull();
    expect(
      captured.lines.some(
        (line) =>
          line.event === 'review.authorization_refused' &&
          typeof line.fields['code'] === 'string',
      ),
    ).toBe(true);
  });
});
