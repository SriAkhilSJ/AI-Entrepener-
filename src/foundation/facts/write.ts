/**
 * The fact store's writers (C7, C16, C21, C22).
 *
 * One fact per `eventId`, always: every insert is `ON CONFLICT DO NOTHING` on
 * that unique key, so a replayed webhook or a retried read is ignored rather
 * than counted twice. `recorded: false` means "we already had it", which is a
 * success, not a failure.
 *
 * `visits` is not written here (C21): site visits belong to u4, so the funnel
 * cannot be counted twice.
 */

import { z } from 'zod';
import type { Db, Tx } from '../../db/client';
import { comments, reachSnapshots, salesFacts, usageFacts, visitFacts } from '../../db/schema';
import { failWith, ok, type Result } from '../../shared/result';

type Handle = Db | Tx;

const commentPayload = z.object({
  commentId: z.string().min(1).optional(),
  platformCommentId: z.string().min(1),
  postRef: z.string().min(1),
  author: z.string().min(1),
  body: z.string(),
  seenAt: z.coerce.date(),
});

const reachPayload = z.object({
  postRef: z.string().min(1),
  views: z.number().int().min(0).default(0),
  likes: z.number().int().min(0).default(0),
  comments: z.number().int().min(0).default(0),
  follows: z.number().int().min(0).default(0),
  clicks: z.number().int().min(0).default(0),
  saves: z.number().int().min(0).default(0),
  capturedAt: z.coerce.date(),
});

export type PlatformFactInput = {
  eventId: string;
  kind: 'comment' | 'reach_snapshot';
  payload: Record<string, unknown>;
  at: Date;
};

/** C21: a comment or a reach snapshot read from the platform. */
export async function publishFact(
  db: Handle,
  input: PlatformFactInput,
): Promise<Result<{ recorded: boolean }>> {
  try {
    if (input.kind === 'comment') {
      const parsed = commentPayload.safeParse(input.payload);
      if (!parsed.success) return failWith('INVALID_INPUT', 'That comment is missing a field.');
      const inserted = await db
        .insert(comments)
        .values({
          eventId: input.eventId,
          platformCommentId: parsed.data.platformCommentId,
          postRef: parsed.data.postRef,
          author: parsed.data.author,
          body: parsed.data.body,
          seenAt: parsed.data.seenAt,
        })
        .onConflictDoNothing({ target: comments.eventId })
        .returning({ id: comments.commentId });
      return ok({ recorded: inserted.length > 0 });
    }

    const parsed = reachPayload.safeParse(input.payload);
    if (!parsed.success) return failWith('INVALID_INPUT', 'That reach reading is missing a field.');
    const inserted = await db
      .insert(reachSnapshots)
      .values({
        eventId: input.eventId,
        postRef: parsed.data.postRef,
        views: parsed.data.views,
        likes: parsed.data.likes,
        commentsCount: parsed.data.comments,
        follows: parsed.data.follows,
        clicks: parsed.data.clicks,
        saves: parsed.data.saves,
        capturedAt: parsed.data.capturedAt,
      })
      .onConflictDoNothing({ target: reachSnapshots.eventId })
      .returning({ id: reachSnapshots.snapshotId });
    return ok({ recorded: inserted.length > 0 });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The fact could not be stored.', true);
  }
}

export type SaleFactInput = {
  eventId: string;
  kind: 'sale' | 'delivery' | 'refund' | 'click_out';
  saleId?: string;
  productRef?: string;
  postRef?: string;
  platform?: string;
  /** Minor units (paise). A refund is negative. */
  amount: number;
  deliveryState?: 'delivered' | 'undelivered';
  at: Date;
};

/** C7: money. A sale and a refund name their sale; a click-out names its post. */
export async function publishSaleFact(
  db: Handle,
  input: SaleFactInput,
): Promise<Result<{ recorded: boolean }>> {
  if ((input.kind === 'sale' || input.kind === 'refund' || input.kind === 'delivery') && !input.saleId) {
    return failWith('INVALID_INPUT', 'That money fact must name the sale it belongs to.');
  }
  if (input.kind === 'click_out') {
    if (!input.postRef || !input.platform) {
      return failWith('INVALID_INPUT', 'A click-out needs its post and platform.');
    }
    if (input.saleId) {
      return failWith('INVALID_INPUT', 'A click-out is never a sale.');
    }
  }
  if (!Number.isInteger(input.amount)) {
    return failWith('INVALID_INPUT', 'Money is recorded in whole paise.');
  }

  try {
    const inserted = await db
      .insert(salesFacts)
      .values({
        eventId: input.eventId,
        saleIdRef: input.saleId ?? null,
        productRef: input.productRef ?? null,
        postRef: input.postRef ?? null,
        platform: input.platform ?? null,
        amount: input.amount,
        kind: input.kind,
        deliveryState: input.deliveryState ?? null,
        at: input.at,
      })
      .onConflictDoNothing({ target: salesFacts.eventId })
      .returning({ id: salesFacts.salesFactId });
    return ok({ recorded: inserted.length > 0 });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The money fact could not be stored.', true);
  }
}

/** C16: per-post visits. Never negative, never revenue. */
export async function publishVisitFact(
  db: Handle,
  input: { eventId: string; postRef: string; visits: number; at: Date },
): Promise<Result<{ recorded: boolean }>> {
  if (!Number.isInteger(input.visits) || input.visits < 0) {
    return failWith('INVALID_INPUT', 'Visits cannot be negative.');
  }
  try {
    const inserted = await db
      .insert(visitFacts)
      .values({ eventId: input.eventId, postRef: input.postRef, visits: input.visits, at: input.at })
      .onConflictDoNothing({ target: visitFacts.eventId })
      .returning({ id: visitFacts.visitFactId });
    return ok({ recorded: inserted.length > 0 });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The visit fact could not be stored.', true);
  }
}

/** C22: one row per model call. The daily cap is the sum for one date. */
export async function publishUsage(
  db: Handle,
  input: { eventId: string; at: Date; tokensIn: number; tokensOut: number; runId?: string },
): Promise<Result<{ recorded: boolean }>> {
  if (input.tokensIn < 0 || input.tokensOut < 0) {
    return failWith('INVALID_INPUT', 'Token counts cannot be negative.');
  }
  try {
    const inserted = await db
      .insert(usageFacts)
      .values({
        eventId: input.eventId,
        at: input.at,
        tokensIn: input.tokensIn,
        tokensOut: input.tokensOut,
        runId: input.runId ?? null,
      })
      .onConflictDoNothing({ target: usageFacts.eventId })
      .returning({ id: usageFacts.usageFactId });
    return ok({ recorded: inserted.length > 0 });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The usage fact could not be stored.', true);
  }
}
