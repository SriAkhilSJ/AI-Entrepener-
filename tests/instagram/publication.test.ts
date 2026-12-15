/**
 * Publication lifecycle: version binding, authorization gate, idempotent
 * reconciliation through C10 listRecentMedia, no automatic resend for uncertain
 * outcomes, ManualReview owner resolution and concurrency-safe claims.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { lifecycleStates } from '../../src/foundation/db/schema';
import { authorizations, contentItems } from '../../src/foundation/db/u4-schema';
import { publications, type PublicationRow } from '../../src/foundation/db/u5-schema';
import { getJobStatus } from '../../src/foundation/jobs/store';
import {
  configureInstagramDepsForTests,
  resolveInstagramDeps,
} from '../../src/foundation/instagram/runtime';
import {
  confirmManualReviewPublished,
  publicationRecoveryInstructions,
  resolveManualReviewNewAttempt,
  retryPublication,
  runNextPublishJob,
  startPublication,
} from '../../src/foundation/instagram/publication';
import { reconcilePublication } from '../../src/foundation/instagram/publication';
import { InstagramClientError } from '../../src/foundation/instagram/client';
import { InstagramError } from '../../src/foundation/instagram/errors';
import { evaluateItem } from '../../src/foundation/content/evaluator';
import { editItem, requireItem } from '../../src/foundation/content/contentRepo';
import { approveItem, submitForReview } from '../../src/foundation/content/reviewDesk';
import { dmContentHash } from '../../src/shared/contracts/v1';
import { auditRows } from '../fixtures/u1';
import { closeTestDb, openTestDb } from '../setup';
import { hubResponse, stubHub } from '../content/helpers';
import {
  NOW,
  PROJECT_A,
  PROJECT_B,
  approvedContentItem,
  captureLogger,
  makeFakeClient,
  seedInstagram,
  type InstagramFixture,
} from './helpers';

let db: Db;
let fx: InstagramFixture;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  configureInstagramDepsForTests(null);
  await closeTestDb();
});
afterEach(() => {
  configureInstagramDepsForTests(null);
});
beforeEach(async () => {
  fx = await seedInstagram(db);
});

function configure(client: ReturnType<typeof makeFakeClient>, at: Date = NOW) {
  const captured = captureLogger(at);
  configureInstagramDepsForTests({ client, now: () => at, logger: captured.logger });
  return captured;
}

function startInput(
  approved: Awaited<ReturnType<typeof approvedContentItem>>,
  overrides: Partial<Parameters<typeof startPublication>[1]> = {},
) {
  return {
    projectId: PROJECT_A,
    ownerId: fx.ownerId,
    reviewItemId: approved.reviewItemId,
    approvalId: approved.approvalId,
    contentHash: approved.contentHash,
    version: approved.version,
    ...overrides,
  };
}

async function runPublish(at: Date = NOW) {
  return runNextPublishJob(db, { now: () => at });
}

async function publicationById(id: string): Promise<PublicationRow> {
  const [row] = await db.select().from(publications).where(eq(publications.publicationId, id));
  if (!row) throw new Error('publication missing');
  return row;
}

describe('publication lifecycle', () => {
  it('creates a Pending intent + job, is idempotent on replay, and binds version/contentHash', async () => {
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A });
    const first = await startPublication(db, startInput(approved), { now: () => NOW });
    expect(first.created).toBe(true);
    expect(first.publication.state).toBe('Pending');
    expect(first.publication.version).toBe(approved.version);
    expect(first.publication.contentHash).toBe(approved.contentHash);
    expect(first.publication.operationRef).toContain(approved.reviewItemId);
    expect(first.job?.kind).toBe('instagram_publish');
    expect(first.publication.platformPostId).toBeNull();
    const replay = await startPublication(db, startInput(approved), { now: () => NOW });
    expect(replay.created).toBe(false);
    expect(replay.job).toBeNull();
    expect(replay.publication.publicationId).toBe(first.publication.publicationId);
    // A v1 request with a stale hash is refused.
    await expect(
      startPublication(
        db,
        startInput(approved, { contentHash: 'deadbeef' }),
        { now: () => NOW },
      ),
    ).rejects.toMatchObject({ code: 'APPROVAL_STALE' });

    // Edit the content item to v2 through U4 and approve the new version.
    await editItem(
      db,
      PROJECT_A,
      approved.contentItemId,
      { caption: 'Version two caption' },
      { actor: 'owner', now: () => NOW },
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
    await evaluateItem(db, PROJECT_A, approved.contentItemId, hub, { now: () => NOW });
    const review = await submitForReview(db, PROJECT_A, approved.contentItemId, { now: () => NOW });
    const approval = await approveItem(db, fx.ownerId, PROJECT_A, review.itemId, review.version, review.contentHash, undefined, { now: () => NOW });
    const v2 = await startPublication(
      db,
      {
        projectId: PROJECT_A,
        ownerId: fx.ownerId,
        reviewItemId: review.itemId,
        approvalId: approval.approvalId,
        contentHash: review.contentHash,
        version: review.version,
      },
      { now: () => NOW },
    );
    expect(v2.created).toBe(true);
    expect(v2.publication.publicationId).not.toBe(first.publication.publicationId);
    expect(v2.publication.version).toBe(2);
    expect(v2.publication.operationRef).not.toBe(first.publication.operationRef);
    const old = await publicationById(first.publication.publicationId);
    expect(old.version).toBe(1);
    expect(old.contentHash).toBe(approved.contentHash);
    // Trying to start under a different version creates a new row, never reuses the old one.
    const fresh = await publicationById(v2.publication.publicationId);
    expect(fresh.operationRef).toContain(review.itemId);
  });

  it('publishes once through the job worker and records provider id/permalink', async () => {
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A });
    const client = makeFakeClient();
    configure(client);
    const started = await startPublication(db, startInput(approved), { now: () => NOW });
    const result = await runPublish();
    expect(result?.outcome).toBe('succeeded');
    expect(client.calls.publish).toHaveLength(1);
    expect(client.calls.publish[0]).toMatchObject({
      projectId: PROJECT_A,
      operationRef: started.publication.operationRef,
    });
    const after = await publicationById(started.publication.publicationId);
    expect(after.state).toBe('Published');
    expect(after.platformPostId).toBe('ig-post-1');
    expect(after.permalink).toContain('instagram.com');
    expect(after.publishedAt).not.toBeNull();
    expect(after.payload).toEqual(approved.payload);
    const jobs = await db
      .select()
      .from(authorizations)
      .where(and(eq(authorizations.projectId, PROJECT_A), eq(authorizations.action, 'publish')));
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.consumedAt).not.toBeNull();
    const audits = await auditRows(db, PROJECT_A);
    expect(audits.some((a) => a.action === 'instagram.published')).toBe(true);
    // Running the worker again finds no job and does not repost.
    expect(await runPublish()).toBeNull();
    expect(client.calls.publish).toHaveLength(1);
  });

  it('refuses to call Instagram when authorization fails (paused project) and marks Failed', async () => {
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A });
    const client = makeFakeClient();
    configure(client);
    const started = await startPublication(db, startInput(approved), { now: () => NOW });
    await db
      .update(lifecycleStates)
      .set({ state: 'Paused', reason: 'owner paused', changedAt: NOW })
      .where(eq(lifecycleStates.projectId, PROJECT_A));
    await runPublish();
    expect(client.calls.publish).toHaveLength(0);
    const after = await publicationById(started.publication.publicationId);
    expect(after.state).toBe('Failed');
    expect(after.failureCode).toBe('PROJECT_PAUSED');
    expect(after.failureReason).toBeTruthy();
    expect(after.platformPostId).toBeNull();
  });

  it('schedules rate limits, blocks early retry, then retries with fresh authorization', async () => {
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A });
    const limitedClient = makeFakeClient({
      async publish() {
        throw new InstagramClientError('RATE_LIMITED', 'slow down', { retryAfterSeconds: 30 });
      },
    });
    configure(limitedClient);
    const started = await startPublication(db, startInput(approved), { now: () => NOW });
    await runPublish();
    const limited = await publicationById(started.publication.publicationId);
    expect(limited.state).toBe('RateLimited');
    expect(limited.failureCode).toBe('RATE_LIMITED');
    expect(limited.nextAttemptAt?.getTime()).toBe(NOW.getTime() + 30_000);
    await expect(
      retryPublication(
        db,
        {
          projectId: PROJECT_A,
          publicationId: started.publication.publicationId,
          ownerId: fx.ownerId,
          approvalId: approved.approvalId,
        },
        { now: () => NOW },
      ),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    // After delay: fresh authorization consumed on the new call.
    const later = new Date(NOW.getTime() + 31_000);
    const successClient = makeFakeClient();
    configure(successClient, later);
    const retried = await retryPublication(
      db,
      {
        projectId: PROJECT_A,
        publicationId: started.publication.publicationId,
        ownerId: fx.ownerId,
        approvalId: approved.approvalId,
      },
      { now: () => later },
    );
    expect(retried.publication.attempt).toBe(2);
    await runNextPublishJob(db, { now: () => later });
    const after = await publicationById(started.publication.publicationId);
    expect(after.state).toBe('Published');
    expect(successClient.calls.publish).toHaveLength(1);
    const auths = await db
      .select()
      .from(authorizations)
      .where(and(eq(authorizations.projectId, PROJECT_A), eq(authorizations.action, 'publish')));
    expect(auths).toHaveLength(2);
    expect(auths.every((row) => row.consumedAt !== null)).toBe(true);
  });

  it('reconciles a unique unclaimed provider match without resending', async () => {
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A });
    const client = makeFakeClient({
      async publish() {
        client.calls.publish.push({ projectId: PROJECT_A, content: approved.payload, auth: null, operationRef: 'x' });
        throw new InstagramClientError('TIMEOUT', 'timed out');
      },
      async listRecentMedia(projectId, since, until, after) {
        client.calls.listRecentMedia.push({ projectId, since, until, ...(after === undefined ? {} : { after }) });
        return {
          items: [
            {
              providerMediaId: 'ig-existing',
              caption: approved.caption,
              mediaType: 'IMAGE',
              mediaProductType: null,
              permalink: 'https://www.instagram.com/p/ig-existing/',
              timestamp: NOW.toISOString(),
            },
          ],
          nextCursor: null,
          complete: true,
        };
      },
    });
    configure(client);
    const started = await startPublication(db, startInput(approved), { now: () => NOW });
    await runPublish();
    const after = await publicationById(started.publication.publicationId);
    expect(after.state).toBe('Published');
    expect(after.platformPostId).toBe('ig-existing');
    expect(after.permalink).toContain('ig-existing');
    expect(client.calls.publish).toHaveLength(1);
    expect(client.calls.listRecentMedia).toHaveLength(1);
    expect(auditRows(db, PROJECT_A)).resolves.toEqual(
      expect.arrayContaining([expect.objectContaining({ action: 'instagram.publication_reconciled' })]),
    );
  });

  it('enters ManualReview (OUTCOME_UNKNOWN) when complete clean listing finds nothing, with no automatic resend', async () => {
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A });
    let publishCalls = 0;
    const client = makeFakeClient({
      async publish() {
        publishCalls += 1;
        throw new InstagramClientError('TIMEOUT', 'timed out');
      },
    });
    configure(client);
    const started = await startPublication(db, startInput(approved), { now: () => NOW });
    await runPublish();
    const after = await publicationById(started.publication.publicationId);
    expect(after.state).toBe('ManualReview');
    expect(after.failureCode).toBe('OUTCOME_UNKNOWN');
    expect(publishCalls).toBe(1);
    expect(publicationRecoveryInstructions(after)).toContain('never resent automatically');
    expect(await runPublish()).toBeNull();
    expect(publishCalls).toBe(1);
  });

  it('keeps Reconciling RECONCILIATION_UNAVAILABLE when listing fails/incomplete and ManualReview AMBIGUOUS when multiple/claimed', async () => {
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A });
    let unavailablePublishCalls = 0;
    const unavailable = makeFakeClient({
      async publish() {
        unavailablePublishCalls += 1;
        throw new InstagramClientError('UNKNOWN_OUTCOME', 'unknown');
      },
      async listRecentMedia() {
        throw new InstagramClientError('RECONCILIATION_UNAVAILABLE', 'listing failed');
      },
    });
    configure(unavailable);
    const a = await startPublication(db, startInput(approved), { now: () => NOW });
    await runPublish();
    const rowA = await publicationById(a.publication.publicationId);
    expect(rowA.state).toBe('Reconciling');
    expect(rowA.failureCode).toBe('RECONCILIATION_UNAVAILABLE');
    expect(unavailablePublishCalls).toBe(1);

    // Fresh project B for a separate ambiguous publication.
    const approvedB = await approvedContentItem(db, fx, { projectId: PROJECT_B, caption: 'B post' });
    const ambiguous = makeFakeClient({
      async publish() {
        throw new InstagramClientError('TIMEOUT', 'timed out');
      },
      async listRecentMedia() {
        return {
          items: [
            {
              providerMediaId: 'ig-dup-1',
              caption: 'B post',
              mediaType: 'IMAGE',
              permalink: 'https://instagram.example/1',
              timestamp: NOW.toISOString(),
            },
            {
              providerMediaId: 'ig-dup-2',
              caption: 'B post',
              mediaType: 'IMAGE',
              permalink: 'https://instagram.example/2',
              timestamp: NOW.toISOString(),
            },
          ],
          nextCursor: null,
          complete: true,
        };
      },
    });
    configure(ambiguous);
    const b = await startPublication(
      db,
      {
        projectId: PROJECT_B,
        ownerId: fx.ownerId,
        reviewItemId: approvedB.reviewItemId,
        approvalId: approvedB.approvalId,
        contentHash: approvedB.contentHash,
        version: approvedB.version,
      },
      { now: () => NOW },
    );
    await runPublish();
    const rowB = await publicationById(b.publication.publicationId);
    expect(rowB.state).toBe('ManualReview');
    expect(rowB.failureCode).toBe('RECONCILIATION_AMBIGUOUS');
  });

  it('resolves ManualReview atomically under concurrent owner requests: one winner, one job, one auth/call', async () => {
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A });
    const timeoutClient = makeFakeClient({
      async publish() {
        throw new InstagramClientError('TIMEOUT', 'timed out');
      },
    });
    configure(timeoutClient);
    const started = await startPublication(db, startInput(approved), { now: () => NOW });
    await runPublish();
    const manual = await publicationById(started.publication.publicationId);
    expect(manual.state).toBe('ManualReview');

    const successClient = makeFakeClient();
    configure(successClient);
    const results = await Promise.allSettled([
      resolveManualReviewNewAttempt(
        db,
        {
          projectId: PROJECT_A,
          publicationId: manual.publicationId,
          ownerId: fx.ownerId,
          approvalId: approved.approvalId,
        },
        { now: () => NOW },
      ),
      resolveManualReviewNewAttempt(
        db,
        {
          projectId: PROJECT_A,
          publicationId: manual.publicationId,
          ownerId: fx.ownerId,
          approvalId: approved.approvalId,
        },
        { now: () => NOW },
      ),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: 'MANUAL_REVIEW_ALREADY_RESOLVED' });
    const claimed = await publicationById(manual.publicationId);
    expect(claimed.state).toBe('Publishing');
    expect(claimed.attempt).toBe(2);
    // Exactly one new publish job (the initial one + the claimed retry) exists.
    const job2 = (fulfilled[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof resolveManualReviewNewAttempt>>>).value.job;
    expect(job2!.kind).toBe('instagram_publish');
    expect((await getJobStatus(db, PROJECT_A, job2!.jobId))?.status).toBe('queued');
    await runPublish();
    const final = await publicationById(manual.publicationId);
    expect(final.state).toBe('Published');
    expect(successClient.calls.publish).toHaveLength(1);
    const auths = await db
      .select()
      .from(authorizations)
      .where(and(eq(authorizations.projectId, PROJECT_A), eq(authorizations.action, 'publish')));
    // first attempt consumed one; winner consumed one; loser consumed none.
    expect(auths).toHaveLength(2);
    expect(auths.every((row) => row.consumedAt !== null)).toBe(true);
  });

  it('confirms existing provider post under ManualReview without a call and refuses duplicate platformPostId claim', async () => {
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A });
    const client = makeFakeClient({
      async publish() {
        throw new InstagramClientError('TIMEOUT', 'timed out');
      },
    });
    configure(client);
    const started = await startPublication(db, startInput(approved), { now: () => NOW });
    await runPublish();
    const callsBefore = client.calls.publish.length;
    const confirmed = await confirmManualReviewPublished(
      db,
      {
        projectId: PROJECT_A,
        publicationId: started.publication.publicationId,
        platformPostId: 'ig-confirmed-1',
        permalink: 'https://www.instagram.com/p/ig-confirmed-1/',
      },
      { now: () => NOW },
    );
    expect(confirmed.state).toBe('Published');
    expect(confirmed.platformPostId).toBe('ig-confirmed-1');
    expect(client.calls.publish.length).toBe(callsBefore);
    // Second ManualReview publication cannot claim the same provider post id.
    const [second] = await db
      .insert(publications)
      .values({
        projectId: PROJECT_A,
        operationRef: 'manual-2',
        reviewItemId: approved.reviewItemId,
        version: 2,
        contentHash: 'other-hash',
        kind: 'image',
        payload: { kind: 'image', caption: 'c', media: [{ mediaId: 'm', order: 0 }] },
        operationMarker: 'marker-2',
        state: 'ManualReview',
        attempt: 1,
        failureCode: 'OUTCOME_UNKNOWN',
        failureReason: 'unknown',
        createdAt: NOW,
        updatedAt: NOW,
      })
      .returning();
    await expect(
      confirmManualReviewPublished(
        db,
        {
          projectId: PROJECT_A,
          publicationId: second!.publicationId,
          platformPostId: 'ig-confirmed-1',
        },
        { now: () => NOW },
      ),
    ).rejects.toMatchObject({ code: 'PLATFORM_POST_ALREADY_CLAIMED' });
  });

  it('follows reconciliation cursor pages even when an intermediate page has complete=false and nextCursor', async () => {
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A, caption: 'paged caption' });
    let pageCalls = 0;
    const client = makeFakeClient({
      async publish() {
        throw new InstagramClientError('TIMEOUT', 'timed out');
      },
      async listRecentMedia(_projectId, _since, _until, after) {
        pageCalls += 1;
        if (!after) {
          return {
            items: [
              {
                providerMediaId: 'other-media',
                caption: 'not our caption',
                mediaType: 'IMAGE',
                permalink: 'https://instagram.example/other',
                timestamp: NOW.toISOString(),
              },
            ],
            nextCursor: 'page-2',
            complete: false,
          };
        }
        expect(after).toBe('page-2');
        return {
          items: [
            {
              providerMediaId: 'ig-paged-match',
              caption: 'paged caption',
              mediaType: 'IMAGE',
              mediaProductType: null,
              permalink: 'https://www.instagram.com/p/ig-paged-match/',
              timestamp: NOW.toISOString(),
            },
          ],
          nextCursor: null,
          complete: true,
        };
      },
    });
    configure(client);
    const started = await startPublication(db, startInput(approved), { now: () => NOW });
    await runPublish();
    const after = await publicationById(started.publication.publicationId);
    expect(after.state).toBe('Published');
    expect(after.platformPostId).toBe('ig-paged-match');
    expect(pageCalls).toBe(2);
  });

  it('handles a publish success whose provider post id is already claimed as ManualReview RECONCILIATION_AMBIGUOUS, without resending', async () => {
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A, caption: 'fresh caption' });
    // Another Publication in the same project already claimed the id the provider will return.
    await db.insert(publications).values({
      projectId: PROJECT_A,
      operationRef: 'existing-claim-op',
      reviewItemId: approved.reviewItemId,
      version: 99,
      contentHash: 'existing-claim-hash',
      kind: 'image',
      payload: { kind: 'image', caption: 'old', media: [{ mediaId: 'm', order: 0 }] },
      operationMarker: 'existing-claim-marker',
      state: 'Published',
      attempt: 1,
      platformPostId: 'ig-post-1',
      permalink: 'https://www.instagram.com/p/ig-post-1/',
      publishedAt: NOW,
      createdAt: NOW,
      updatedAt: NOW,
    });
    const client = makeFakeClient(); // default publish returns ig-post-1
    configure(client);
    const started = await startPublication(db, startInput(approved), { now: () => NOW });
    await runPublish();
    const after = await publicationById(started.publication.publicationId);
    expect(after.state).toBe('ManualReview');
    expect(after.failureCode).toBe('RECONCILIATION_AMBIGUOUS');
    expect(after.failureReason).toContain('already claimed');
    expect(after.platformPostId).toBeNull();
    expect(client.calls.publish).toHaveLength(1);
    expect(client.calls.listRecentMedia).toHaveLength(0);
    const audits = await auditRows(db, PROJECT_A);
    expect(audits.some((a) => a.action === 'instagram.publication_manual_review')).toBe(true);
  });
});
