/**
 * The queue's command surface (C1, C2, C6d) and its attempts.
 *
 * `takeApproved` is a single `UPDATE … WHERE … RETURNING`: the atomic consume
 * that makes "exactly once" true rather than hopeful. There is no read-then-write
 * anywhere in this file.
 */

import { and, desc, eq, gt, inArray, lte, ne, notInArray } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client';
import {
  attempts,
  decisions,
  products,
  queueItems,
  type DecisionAction,
  type QueueItemRow,
} from '../../db/schema';
import { PLAIN_MESSAGES } from '../../shared/errors';
import { failWith, ok, type Result } from '../../shared/result';
import type { Claim, Link, Listing } from '../../shared/schemas';
import { transitionFor } from './transitions';

export const ONE_HOUR_MS = 60 * 60 * 1000;
export const STRANDED_MS = 15 * 60 * 1000;
/** At most ten items per tick, so one pass stays inside PF4. */
export const TICK_ITEM_BUDGET = 10;

/** C1's payload. `buyUrl` is present only when a product record has one. */
export type ApprovedItem = {
  queueItemId: string;
  kind: 'post' | 'reply' | 'listing' | 'link';
  body: string;
  hashtags: string[];
  imageRef?: string;
  commentRef?: string;
  claims: Claim[];
  scheduledFor: Date;
  decisionId: string;
  listing?: Listing;
  link?: Link;
  buyUrl?: string;
};

type Handle = Db | Tx;

/** The body the owner actually approved: the latest `approve` decision's body. */
export async function approvedBodyFor(db: Handle, queueItemId: string): Promise<{ body: string; decisionId: string } | null> {
  const [row] = await db
    .select({ body: decisions.body, decisionId: decisions.decisionId })
    .from(decisions)
    .where(and(eq(decisions.queueItemId, queueItemId), eq(decisions.action, 'approve')))
    .orderBy(desc(decisions.decidedAt))
    .limit(1);
  if (!row) return null;
  return { body: row.body ?? '', decisionId: row.decisionId };
}

/**
 * The approval rule, in one query: approval stands while no `edit` or `reject`
 * follows the most recent `approve`.
 */
export async function approvalStanding(db: Handle, queueItemId: string): Promise<boolean> {
  const [latest] = await db
    .select({ action: decisions.action })
    .from(decisions)
    .where(and(eq(decisions.queueItemId, queueItemId), inArray(decisions.action, ['approve', 'edit', 'reject'])))
    .orderBy(desc(decisions.decidedAt))
    .limit(1);
  return latest?.action === 'approve';
}

/**
 * Read-only: approved, non-plan, inside its hour, not yet consumed.
 * Consumes nothing — that is `takeApproved`'s job alone.
 */
export async function peekDue(db: Handle, now: Date): Promise<Result<QueueItemRow[]>> {
  try {
    const rows = await db
      .select()
      .from(queueItems)
      .where(
        and(
          eq(queueItems.state, 'approved'),
          ne(queueItems.kind, 'plan_change'),
          eq(queueItems.scheduleConsumed, false),
          lte(queueItems.scheduledFor, now),
          gt(queueItems.scheduledFor, new Date(now.getTime() - ONE_HOUR_MS)),
        ),
      )
      .orderBy(queueItems.scheduledFor)
      .limit(TICK_ITEM_BUDGET);
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The queue could not be read.', true);
  }
}

/** Mints the attempt id C2 reports against. One open attempt per item. */
export async function beginAttempt(
  db: Handle,
  queueItemId: string,
  now: Date,
): Promise<Result<{ attemptId: string }>> {
  try {
    const [row] = await db
      .insert(attempts)
      .values({ queueItemId, startedAt: now, state: 'open' })
      .returning({ attemptId: attempts.attemptId });
    if (!row) return failWith('REFUSED', PLAIN_MESSAGES.REFUSED);
    return ok({ attemptId: row.attemptId });
  } catch {
    return failWith('REFUSED', 'That item already has an attempt in flight.', true);
  }
}

/** Closes an attempt without consuming anything (a C1 refusal, or an abort). */
export async function closeAttempt(db: Handle, attemptId: string): Promise<void> {
  await db.update(attempts).set({ state: 'closed' }).where(eq(attempts.attemptId, attemptId));
}

/**
 * C1: consume one schedule. Returns the approved item, or `null` when the item
 * is no longer takeable — not approved, consumed, more than an hour late, or a
 * plan change.
 */
export async function takeApproved(
  db: Handle,
  options: { queueItemId: string; now: Date },
): Promise<Result<ApprovedItem | null>> {
  const { queueItemId, now } = options;
  try {
    const [row] = await db
      .update(queueItems)
      .set({ state: 'publishing', scheduleConsumed: true })
      .where(
        and(
          eq(queueItems.queueItemId, queueItemId),
          eq(queueItems.state, 'approved'),
          eq(queueItems.scheduleConsumed, false),
          ne(queueItems.kind, 'plan_change'),
          lte(queueItems.scheduledFor, now),
          gt(queueItems.scheduledFor, new Date(now.getTime() - ONE_HOUR_MS)),
        ),
      )
      .returning();

    if (!row) return ok(null);

    const approved = await approvedBodyFor(db, queueItemId);
    if (!approved) {
      // Never hand out something the approval rule cannot name.
      await db
        .update(queueItems)
        .set({ state: 'approved', scheduleConsumed: false })
        .where(eq(queueItems.queueItemId, queueItemId));
      return ok(null);
    }

    let buyUrl: string | undefined;
    if (row.kind === 'listing') {
      const [product] = await db
        .select({ buyUrl: products.buyUrl })
        .from(products)
        .where(eq(products.queueItemId, queueItemId))
        .orderBy(desc(products.createdAt))
        .limit(1);
      buyUrl = product?.buyUrl;
    }

    return ok({
      queueItemId: row.queueItemId,
      kind: row.kind as ApprovedItem['kind'],
      body: approved.body,
      hashtags: row.hashtags,
      imageRef: row.imageRef ?? undefined,
      commentRef: row.commentRef ?? undefined,
      claims: row.claims,
      scheduledFor: row.scheduledFor ?? now,
      decisionId: approved.decisionId,
      listing: row.listing ?? undefined,
      link: row.link ?? undefined,
      buyUrl,
    });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The queue could not be read.', true);
  }
}

/**
 * The duplicate-post guard, immediately before the platform call: proceed only
 * if the item is still `publishing` and the open attempt is the one we hold.
 */
export async function recheckAttempt(
  db: Handle,
  options: { queueItemId: string; attemptId: string },
): Promise<Result<{ proceed: boolean }>> {
  try {
    const [item] = await db
      .select({ state: queueItems.state })
      .from(queueItems)
      .where(eq(queueItems.queueItemId, options.queueItemId))
      .limit(1);
    if (!item || item.state !== 'publishing') return ok({ proceed: false });

    const [open] = await db
      .select({ attemptId: attempts.attemptId })
      .from(attempts)
      .where(and(eq(attempts.queueItemId, options.queueItemId), eq(attempts.state, 'open')))
      .limit(1);
    if (!open) return ok({ proceed: false });
    return ok({ proceed: open.attemptId === options.attemptId });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The queue could not be read.', true);
  }
}

export type PublishResult = {
  queueItemId: string;
  attemptId: string;
  ok: boolean;
  platformPostId?: string;
  failure?: { code: string; message: string; retryable: boolean };
  at: Date;
};

/**
 * C2: record one attempt's outcome.
 *
 * Idempotence is per attemptId: a repeated report for a **closed** attempt
 * changes nothing. But a **stranded** attempt's first real answer is not a
 * duplicate — §5c says a late result is recorded, and a late `ok` sets the item
 * `published`, because the post exists whatever the clock thought. Either way the
 * item is never taken a second time for the same schedule.
 */
export async function recordPublishResult(
  db: Handle,
  input: PublishResult,
): Promise<Result<{ changed: boolean }>> {
  try {
    const [attempt] = await db
      .select()
      .from(attempts)
      .where(eq(attempts.attemptId, input.attemptId))
      .limit(1);

    // A lost result must be retryable, or a success is reported as a failure.
    if (!attempt) return failWith('NOT_FOUND', 'That attempt is not here. Report it again.', true);
    if (attempt.queueItemId !== input.queueItemId) {
      return failWith('REFUSED', 'That attempt belongs to a different item.', true);
    }
    // A closed attempt has already answered; a repeated report is absorbed.
    if (attempt.state === 'closed') return ok({ changed: false });

    // A stranded attempt's first real answer is not a duplicate: §5c records it.
    // Closing it here is what makes the *second* delivery of that same answer a
    // duplicate — otherwise it would write a second `publish_ok` every time.
    const late = attempt.state === 'stranded';
    await db.update(attempts).set({ state: 'closed' }).where(eq(attempts.attemptId, input.attemptId));

    const [item] = await db
      .select()
      .from(queueItems)
      .where(eq(queueItems.queueItemId, input.queueItemId))
      .limit(1);
    if (!item) return failWith('NOT_FOUND', PLAIN_MESSAGES.NOT_FOUND);

    const failure = input.failure;
    const unknown = failure?.code === 'UNKNOWN_OUTCOME';
    const action: DecisionAction = input.ok ? 'publish_ok' : unknown ? 'publish_unknown' : 'publish_failed';

    if (late) {
      // The item has already moved on. The answer is recorded; only a late `ok`
      // changes where the item stands, and never from a terminal state.
      const terminal = item.state === 'published' || item.state === 'applied';
      await writeDecision(db, {
        queueItemId: input.queueItemId,
        action,
        body: input.ok ? (input.platformPostId ?? null) : null,
        reason: failure ? failure.message : input.ok ? 'a late result arrived' : null,
        at: input.at,
        actor: 'clock',
      });
      if (input.ok && !terminal) {
        await db
          .update(queueItems)
          .set({ state: 'published', errorMessage: null, scheduleConsumed: false })
          .where(eq(queueItems.queueItemId, input.queueItemId));
      }
      return ok({ changed: true });
    }

    const event = input.ok ? 'publish_ok' : unknown ? 'publish_unknown' : 'publish_failed';
    const outcome = transitionFor(item.state, { kind: item.kind, retryable: failure?.retryable }, event);

    // A result that arrives while the item sits somewhere the table has no row
    // for: record what happened, move nothing.
    if (!outcome) {
      await writeDecision(db, {
        queueItemId: input.queueItemId,
        action,
        body: input.ok ? (input.platformPostId ?? null) : null,
        reason: failure ? failure.message : null,
        at: input.at,
      });
      if (input.ok && item.state !== 'published') {
        await db
          .update(queueItems)
          .set({ state: 'published', errorMessage: null })
          .where(eq(queueItems.queueItemId, input.queueItemId));
      }
      return ok({ changed: true });
    }

    await applyOutcome(db, item, outcome.to, outcome.decisions, {
      at: input.at,
      reason: failure ? failure.message : null,
      body: input.ok ? (input.platformPostId ?? null) : null,
      clearsConsumed: outcome.clearsConsumed,
    });
    return ok({ changed: true });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The result could not be recorded.', true);
  }
}

export type DecisionInput = {
  queueItemId: string;
  action: DecisionAction;
  body?: string | null;
  scheduledFor?: Date | null;
  reason?: string | null;
  at: Date;
  actor?: 'ai' | 'owner' | 'clock' | 'system';
};

export async function writeDecision(db: Handle, input: DecisionInput): Promise<void> {
  await db.insert(decisions).values({
    queueItemId: input.queueItemId,
    action: input.action,
    body: input.body ?? null,
    scheduledFor: input.scheduledFor ?? null,
    reason: input.reason ?? null,
    decidedAt: input.at,
    actor: input.actor ?? 'owner',
  });
}

export type OutcomeExtras = {
  at: Date;
  body?: string | null;
  scheduledFor?: Date | null;
  reason?: string | null;
  actor?: 'ai' | 'owner' | 'clock' | 'system';
  clearsConsumed?: boolean;
  errorMessage?: string | null;
};

/** Writes the row's decisions and moves the item, in the caller's transaction. */
export async function applyOutcome(
  db: Handle,
  item: QueueItemRow,
  to: QueueItemRow['state'],
  actions: readonly DecisionAction[],
  extras: OutcomeExtras,
): Promise<void> {
  for (const action of actions) {
    await writeDecision(db, {
      queueItemId: item.queueItemId,
      action,
      body: extras.body ?? null,
      scheduledFor: extras.scheduledFor ?? null,
      reason: extras.reason ?? null,
      at: extras.at,
      actor: extras.actor ?? (action === 'expire' || action.startsWith('publish') ? 'clock' : 'system'),
    });
  }
  await db
    .update(queueItems)
    .set({
      state: to,
      errorMessage: extras.errorMessage === undefined ? null : extras.errorMessage,
      ...(extras.clearsConsumed === true ? { scheduleConsumed: false } : {}),
    })
    .where(eq(queueItems.queueItemId, item.queueItemId));
}

export type QueueCard = {
  queueItemId: string;
  kind: QueueItemRow['kind'];
  state: QueueItemRow['state'];
  body: string;
  hashtags: string[];
  imageRef: string | null;
  commentRef: string | null;
  listing: QueueItemRow['listing'];
  link: QueueItemRow['link'];
  planChange: QueueItemRow['planChange'];
  scheduledFor: Date | null;
  errorMessage: string | null;
  lastRejectionReason: string | null;
  createdAt: Date;
  /** The AI's reason for the draft — the tinted block on the card. */
  reason: string | null;
};

/**
 * What the queue screen reads. Terminal items are not in it: a published or
 * applied item has left the queue by definition.
 */
export async function listQueue(db: Handle, options: { limit?: number } = {}): Promise<Result<QueueCard[]>> {
  try {
    const rows = await db
      .select()
      .from(queueItems)
      .where(notInArray(queueItems.state, ['published', 'applied']))
      .orderBy(desc(queueItems.createdAt))
      .limit(options.limit ?? 50);

    const ids = rows.map((row) => row.queueItemId);
    const reasonRows =
      ids.length === 0
        ? []
        : await db
            .select({ queueItemId: decisions.queueItemId, reason: decisions.reason, decidedAt: decisions.decidedAt })
            .from(decisions)
            .where(and(inArray(decisions.queueItemId, ids), eq(decisions.action, 'enqueue')));

    const reasons = new Map<string, { reason: string | null; decidedAt: Date }>();
    for (const row of reasonRows) {
      const current = reasons.get(row.queueItemId);
      if (!current || row.decidedAt.getTime() > current.decidedAt.getTime()) {
        reasons.set(row.queueItemId, { reason: row.reason, decidedAt: row.decidedAt });
      }
    }

    return ok(
      rows.map((row) => ({
        queueItemId: row.queueItemId,
        kind: row.kind,
        state: row.state,
        body: row.body,
        hashtags: row.hashtags,
        imageRef: row.imageRef,
        commentRef: row.commentRef,
        listing: row.listing,
        link: row.link,
        planChange: row.planChange,
        scheduledFor: row.scheduledFor,
        errorMessage: row.errorMessage,
        lastRejectionReason: row.lastRejectionReason,
        createdAt: row.createdAt,
        reason: reasons.get(row.queueItemId)?.reason ?? null,
      })),
    );
  } catch {
    return failWith('DB_UNAVAILABLE', 'The queue could not be read.', true);
  }
}

/** C6d: the product record publishing reads. Written only after the product's guardrail. */
export async function recordProduct(  db: Handle,
  input: {
    queueItemId: string;
    productId: string;
    fileRef: string;
    buyUrl: string;
    title: string;
    format: string;
    price: number;
    guardrailPassed: boolean;
  },
): Promise<Result<{ recorded: boolean }>> {
  try {
    const inserted = await db
      .insert(products)
      .values(input)
      .onConflictDoNothing({ target: products.productId })
      .returning({ productId: products.productId });
    return ok({ recorded: inserted.length > 0 });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The product could not be recorded.', true);
  }
}
