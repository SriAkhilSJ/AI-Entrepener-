/**
 * C3: `factsSince(since)`.
 *
 * Each kind is queried on its **own** timestamp column — `seenAt`, `capturedAt`,
 * `at` — because two of the five do not have a shared `at`. A shared column would
 * silently return nothing for comments and reach, which is the kind of bug that
 * looks like "the AI has no data".
 */

import { and, asc, eq, gt } from 'drizzle-orm';
import type { Db } from '../../db/client';
import {
  comments,
  queueItems,
  reachSnapshots,
  salesFacts,
  usageFacts,
  visitFacts,
  type SalesFactRow,
} from '../../db/schema';
import { failWith, ok, type Result } from '../../shared/result';

export type Facts = {
  visits: { postRef: string; visits: number; at: Date }[];
  money: {
    eventId: string;
    kind: SalesFactRow['kind'];
    saleId?: string;
    productRef?: string;
    postRef?: string;
    platform?: string;
    amount: number;
    deliveryState?: 'delivered' | 'undelivered';
    at: Date;
  }[];
  comments: { commentId: string; postRef: string; author: string; body: string; seenAt: Date }[];
  reach: {
    snapshotId: string;
    postRef: string;
    views: number;
    likes: number;
    comments: number;
    follows: number;
    clicks: number;
    saves: number;
    capturedAt: Date;
  }[];
  usage: { eventId: string; tokensIn: number; tokensOut: number; at: Date }[];
};

export const FACTS_PAGE_LIMIT = 500;

export async function factsSince(
  db: Db,
  since: Date,
  options: { limit?: number } = {},
): Promise<Result<Facts>> {
  const limit = Math.min(options.limit ?? FACTS_PAGE_LIMIT, FACTS_PAGE_LIMIT);
  try {
    const visits = await db
      .select({ postRef: visitFacts.postRef, visits: visitFacts.visits, at: visitFacts.at })
      .from(visitFacts)
      .where(gt(visitFacts.at, since))
      .orderBy(asc(visitFacts.at))
      .limit(limit);

    const money = await db
      .select()
      .from(salesFacts)
      .where(gt(salesFacts.at, since))
      .orderBy(asc(salesFacts.at))
      .limit(limit);

    const seen = await db
      .select({
        commentId: comments.commentId,
        postRef: comments.postRef,
        author: comments.author,
        body: comments.body,
        seenAt: comments.seenAt,
      })
      .from(comments)
      .where(gt(comments.seenAt, since))
      .orderBy(asc(comments.seenAt))
      .limit(limit);

    const reach = await db
      .select({
        snapshotId: reachSnapshots.snapshotId,
        postRef: reachSnapshots.postRef,
        views: reachSnapshots.views,
        likes: reachSnapshots.likes,
        comments: reachSnapshots.commentsCount,
        follows: reachSnapshots.follows,
        clicks: reachSnapshots.clicks,
        saves: reachSnapshots.saves,
        capturedAt: reachSnapshots.capturedAt,
      })
      .from(reachSnapshots)
      .where(gt(reachSnapshots.capturedAt, since))
      .orderBy(asc(reachSnapshots.capturedAt))
      .limit(limit);

    const usage = await db
      .select({
        eventId: usageFacts.eventId,
        tokensIn: usageFacts.tokensIn,
        tokensOut: usageFacts.tokensOut,
        at: usageFacts.at,
      })
      .from(usageFacts)
      .where(gt(usageFacts.at, since))
      .orderBy(asc(usageFacts.at))
      .limit(limit);

    return ok({
      visits,
      money: money.map((row) => ({
        eventId: row.eventId,
        kind: row.kind,
        saleId: row.saleIdRef ?? undefined,
        productRef: row.productRef ?? undefined,
        postRef: row.postRef ?? undefined,
        platform: row.platform ?? undefined,
        amount: row.amount,
        deliveryState: row.deliveryState ?? undefined,
        at: row.at,
      })),
      comments: seen,
      reach,
      usage,
    });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The facts could not be read.', true);
  }
}

/** C15: approved plan changes, carrying the approved body. */
export async function approvedPlanChangesSince(
  db: Db,
  since: Date,
): Promise<Result<{
  changes: { queueItemId: string; body: string; planChange: unknown; approvedAt: Date }[];
  cursor: Date;
}>> {
  try {
    const rows = await db
      .select()
      .from(queueItems)
      .where(
        and(
          eq(queueItems.kind, 'plan_change'),
          eq(queueItems.state, 'applied'),
          gt(queueItems.scheduledFor, since),
        ),
      )
      .orderBy(asc(queueItems.scheduledFor));

    return ok({
      changes: rows.map((row) => ({
        queueItemId: row.queueItemId,
        body: row.body,
        planChange: row.planChange,
        approvedAt: row.scheduledFor ?? row.createdAt,
      })),
      cursor: new Date(),
    });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The plan changes could not be read.', true);
  }
}
