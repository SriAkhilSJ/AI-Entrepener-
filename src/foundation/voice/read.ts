/**
 * Reading what the platform says back (u2-voice, functional-spec §5, BR3.1).
 *
 * Four things happen, in this order, on every invocation:
 *
 *   1. **Reconcile** any Publication still `pending` whose attempt has closed:
 *      this unit owns that table, and u1 cannot close a row it does not have
 *      (BR2.6). Doing it first means a crash mid-publish leaves a resolved row
 *      within one tick.
 *   2. **Stop** if the connection is not `connected`. A failed read changes
 *      nothing in the queue and stores nothing.
 *   3. **Comments** newer than the cursor, one fact per platform comment id, then
 *      the cursor moves. A 429 leaves the cursor exactly where it was.
 *   4. **Reach** for published posts on the 6-hour-then-daily cadence, at most 20
 *      per invocation. An owner-confirmed post has no platform id and is skipped.
 *
 * There is one read in flight per process: two at once would double the app's
 * exposure to the platform's rate limit for no gain (performance-design §3).
 */

import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { attempts, queueItems, type PublicationRow } from '../../db/schema';
import { PLAIN_MESSAGES } from '../../shared/errors';
import { logger } from '../../shared/logger';
import { ok, type Result } from '../../shared/result';
import { append } from '../chronicle/append';
import { publishFact } from '../facts/write';
import type { JobHandler } from '../clock/registry';
import { markNeedsReauthorisation, stateOf, tokenFor } from './connection';
import type { VoiceContext } from './publish';
import {
  confirmFailedByOwner,
  confirmPostedByOwner,
  getAccountLink,
  listAwaitingOwnerAnswer,
  listPendingPublications,
  listPostedForReach,
  markPublicationUnknown,
  markReachRead,
  recordOwnerAnswer,
  saveCommentCursor,
} from './store';

export const COMMENT_CADENCE_MS = 55 * 60 * 1000;
export const REACH_FRESH_MS = 6 * 60 * 60 * 1000;
export const REACH_OLD_MS = 24 * 60 * 60 * 1000;
export const REACH_WINDOW_MS = 48 * 60 * 60 * 1000;
/** At most this many posts' figures per invocation (PF9). */
export const REACH_BATCH = 20;

export type ReadReport = {
  commentsRead: number;
  postsRead: number;
  reconciled: number;
  skipped: boolean;
};

const SKIPPED: ReadReport = { commentsRead: 0, postsRead: 0, reconciled: 0, skipped: true };

/**
 * BR2.6: a `pending` row whose attempt is closed, or whose item has moved on, is
 * closed as `unknown` with the sentence u1 already recorded. This unit is the
 * writer of last resort for its own table.
 */
export async function reconcilePending(ctx: VoiceContext): Promise<Result<{ closed: number }>> {
  const pending = await listPendingPublications(ctx.db);
  if (!pending.ok) return pending;

  let closed = 0;
  for (const row of pending.value) {
    const [attempt] = await ctx.db
      .select({ state: attempts.state })
      .from(attempts)
      .where(eq(attempts.attemptId, row.attemptId))
      .limit(1);
    const [item] = await ctx.db
      .select({ state: queueItems.state, errorMessage: queueItems.errorMessage })
      .from(queueItems)
      .where(eq(queueItems.queueItemId, row.queueItemId))
      .limit(1);

    const attemptClosed = attempt === undefined || attempt.state !== 'open';
    const itemMovedOn = item !== undefined && item.state !== 'publishing';
    if (!attemptClosed && !itemMovedOn) continue;

    const reason = item?.errorMessage ?? PLAIN_MESSAGES.UNKNOWN_OUTCOME;
    const updated = await markPublicationUnknown(ctx.db, {
      publicationId: row.publicationId,
      failureReason: reason,
      resolvedAt: ctx.now,
    });
    if (!updated.ok) continue;

    await append(ctx.db, {
      at: ctx.now,
      actor: 'clock',
      action: 'publication_reconciled',
      itemRef: row.queueItemId,
      reason: `A publish record needed closing: ${reason}`,
    });
    closed += 1;
  }

  return ok({ closed });
}

/**
 * The owner answered "did it post?". u1 moves the queue item; this closes the
 * Publication, because u1 holds no such table and an `unknown` row left behind
 * would keep asking a question that has been answered (BR2.3, entities.md).
 *
 * The answer is written down first and applied second. If applying fails, the row
 * keeps the answer (`owner_answer`) and the next read pass applies it, so a seam
 * failure is a delay and never a stranded row (repair finding 4).
 *
 * A `posted` answer records `confirmedByOwner` with no platform id, so reach is
 * skipped for that post — there is nothing to read it for.
 */
export type OwnerAnswerApplier = (
  ctx: { db: Db; now: Date },
  input: { queueItemId?: string },
) => Promise<Result<{ resolved: number }>>;

export async function applyOwnerAnswers(
  ctx: { db: Db; now: Date },
  input: { queueItemId?: string } = {},
): Promise<Result<{ resolved: number }>> {
  const rows = await listAwaitingOwnerAnswer(ctx.db, input.queueItemId);
  if (!rows.ok) return rows;

  let resolved = 0;
  for (const row of rows.value) {
    const done =
      row.ownerAnswer === 'posted'
        ? await confirmPostedByOwner(ctx.db, { publicationId: row.publicationId, resolvedAt: ctx.now })
        : await confirmFailedByOwner(ctx.db, {
            publicationId: row.publicationId,
            failureReason: "The owner said it didn't post.",
            resolvedAt: ctx.now,
          });
    if (done.ok) resolved += 1;
  }
  return ok({ resolved });
}

let answerApplier: OwnerAnswerApplier = applyOwnerAnswers;

/** The seam a test uses to force the apply step to fail. `null` restores the real one. */
export function setOwnerAnswerApplier(next: OwnerAnswerApplier | null): void {
  answerApplier = next ?? applyOwnerAnswers;
}

export async function resolveOwnerAnswer(
  ctx: { db: Db; now: Date },
  input: { queueItemId: string; posted: boolean },
): Promise<Result<{ recorded: number; applied: boolean }>> {
  const recorded = await recordOwnerAnswer(ctx.db, input);
  if (!recorded.ok) return recorded;
  const applied = await answerApplier(ctx, { queueItemId: input.queueItemId });
  // A failed apply is not a failed answer: the marker is on the row, so the next
  // read pass finishes the job. Only the route needs to know it was deferred.
  return ok({ recorded: recorded.value.recorded, applied: applied.ok });
}

/** BR3.1: within 48 hours of publication, every 6 hours; after that, daily. */export function reachDue(publication: PublicationRow, now: Date): boolean {
  if (publication.platformPostId === null || publication.confirmedByOwner) return false;
  if (publication.lastReachReadAt === null || publication.reachReads === 0) return true;
  const age = now.getTime() - publication.attemptedAt.getTime();
  const window = age <= REACH_WINDOW_MS ? REACH_FRESH_MS : REACH_OLD_MS;
  return now.getTime() - publication.lastReachReadAt.getTime() > window;
}

let readInFlight = false;

export async function readPlatform(ctx: VoiceContext): Promise<Result<ReadReport>> {
  if (readInFlight) return ok(SKIPPED);
  readInFlight = true;
  const started = Date.now();
  let reconciled = 0;
  try {
    // An owner's answer recorded but not yet applied is applied first: it is the
    // one thing that must not be overtaken by "close it as unknown" (BR2.6).
    const answers = await applyOwnerAnswers(ctx);
    if (!answers.ok) return answers;

    const reconciliation = await reconcilePending(ctx);
    if (!reconciliation.ok) return reconciliation;
    reconciled = reconciliation.value.closed;

    const link = await getAccountLink(ctx.db);
    if (!link.ok) return link;
    if (link.value === null || stateOf(link.value, ctx.now) !== 'connected') {
      return ok({ ...SKIPPED, reconciled });
    }

    const token = await tokenFor(ctx, link.value);
    // `tokenFor` has already raised the banner and written the check.
    if (!token.ok) return ok({ ...SKIPPED, reconciled });

    const commentsRead = await readComments(ctx, {
      token: token.value,
      accountRef: link.value.accountRef,
      accountLinkId: link.value.accountLinkId,
      cursor: link.value.lastCommentReadAt,
    });
    if (!commentsRead.ok) {
      if (commentsRead.error.code === 'TOKEN_REJECTED') {
        await markNeedsReauthorisation(ctx, { outcome: 'revoked', detail: commentsRead.error.message });
      }
      logger.warn('platform.read.failed', { code: commentsRead.error.code, message: commentsRead.error.message });
      return ok({ commentsRead: 0, postsRead: 0, reconciled, skipped: false });
    }

    const postsRead = await readReach(ctx, token.value);

    logger.info('platform.read.ok', {
      commentsRead: commentsRead.value,
      postsRead,
      durationMs: Date.now() - started,
    });
    return ok({ commentsRead: commentsRead.value, postsRead, reconciled, skipped: false });
  } finally {
    readInFlight = false;
  }
}

/** The comment cursor moves only after a successful read; a 429 moves nothing (BR3.1). */
async function readComments(
  ctx: VoiceContext,
  input: { token: string; accountRef: string; accountLinkId: string; cursor: Date | null },
): Promise<Result<number>> {
  const due = input.cursor === null || ctx.now.getTime() - input.cursor.getTime() > COMMENT_CADENCE_MS;
  if (!due) return ok(0);

  const result = await ctx.client.readComments({
    token: input.token,
    accountRef: input.accountRef,
    since: input.cursor,
  });
  if (!result.ok) return result;

  let read = 0;
  let newest: Date | null = null;
  for (const comment of result.value.comments) {
    const parsed = new Date(comment.timestamp);
    const seenAt = Number.isNaN(parsed.getTime()) ? ctx.now : parsed;
    const postRef = comment.media?.id ?? comment.mediaId ?? 'unknown-post';

    const recorded = await publishFact(ctx.db, {
      eventId: comment.id,
      kind: 'comment',
      payload: {
        platformCommentId: comment.id,
        postRef,
        author: comment.username,
        body: comment.text,
        seenAt,
      },
      at: ctx.now,
    });
    if (recorded.ok && recorded.value.recorded) read += 1;
    if (newest === null || seenAt.getTime() > newest.getTime()) newest = seenAt;
  }

  if (newest !== null) {
    await saveCommentCursor(ctx.db, { accountLinkId: input.accountLinkId, at: newest });
  }
  return ok(read);
}

/** At most `REACH_BATCH` posts; a retryable refusal stops the pass so the rate limit is respected. */
async function readReach(ctx: VoiceContext, token: string): Promise<number> {
  const posted = await listPostedForReach(ctx.db, 50);
  if (!posted.ok) return 0;

  const due = posted.value.filter((row) => reachDue(row, ctx.now)).slice(0, REACH_BATCH);
  let read = 0;
  for (const publication of due) {
    const postRef = publication.platformPostId;
    if (postRef === null) continue;

    const insights = await ctx.client.readPostInsights({ token, postRef });
    if (!insights.ok) {
      if (insights.error.code === 'TOKEN_REJECTED') {
        await markNeedsReauthorisation(ctx, { outcome: 'revoked', detail: insights.error.message });
        return read;
      }
      if (insights.error.retryable) return read;
      continue;
    }

    const capturedAt = ctx.now;
    const eventId = createHash('sha256').update(`${postRef}|${capturedAt.toISOString()}`).digest('hex');
    await publishFact(ctx.db, {
      eventId,
      kind: 'reach_snapshot',
      payload: {
        postRef,
        views: insights.value.views,
        likes: insights.value.likes,
        comments: insights.value.comments,
        follows: insights.value.follows,
        clicks: insights.value.clicks,
        saves: insights.value.saves,
        capturedAt,
      },
      at: capturedAt,
    });
    await markReachRead(ctx.db, { publicationId: publication.publicationId, at: capturedAt });
    read += 1;
  }
  return read;
}

/**
 * The handler u1's clock calls as `read` (C10). It writes nothing when the
 * connection is down, and never touches a queue item.
 */
export function createReadHandler(options: {
  openDb: () => Promise<Db>;
  context: (db: Db, at: Date) => VoiceContext;
}): JobHandler {
  return async (payload) => {
    const at = typeof payload.at === 'string' ? new Date(payload.at) : new Date();
    const db = await options.openDb();
    const report = await readPlatform(options.context(db, at));
    if (!report.ok) return report;
    return ok({ ok: true });
  };
}
