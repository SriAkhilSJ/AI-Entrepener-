/**
 * The queue's decisions: the AI's `enqueue` and the owner's `approve`, `edit`,
 * `reject`, `reapprove` and `resolveUnknown`.
 *
 * Every owner function takes `session: OwnerSession`. That is the whole point of
 * S6b: a handler inside the tick holds no session value, so it cannot call one of
 * these even by mistake — the parameter is not there to give. `assertOwner` is
 * the runtime half of the same guarantee.
 *
 * All validation comes before the first write, and the write is one transaction,
 * so a refusal leaves nothing behind.
 */

import { and, desc, eq, gt, inArray, lte, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { withTransaction } from '../../db/client';
import { decisions, queueItems, type QueueItemRow } from '../../db/schema';
import { PLAIN_MESSAGES } from '../../shared/errors';
import { fail, failWith, ok, type Failure, type Result } from '../../shared/result';
import type { EnqueueInput } from '../../shared/schemas';
import { assertOwner, type OwnerSession } from '../auth/guard';
import { append } from '../chronicle/append';
import { check, refusedFailure, type RuleRefusal } from '../rules/check';
import { approvalStanding, applyOutcome, writeDecision } from './take';
import { transitionFor } from './transitions';
import { EXPIRY_MS, hold } from './sweep';
import { REAPPROVABLE_STATES, type State } from './states';

export const QUEUE_CEILING = 10;

/** C4's answer either way: a queued id, or a refusal in the agreed shape. */
export type EnqueueFailure = Failure & { rule?: string; plainReason?: string; refused?: true };

async function load(db: Db, queueItemId: string): Promise<Result<QueueItemRow>> {
  const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, queueItemId)).limit(1);
  if (!item) return failWith('NOT_FOUND', PLAIN_MESSAGES.NOT_FOUND);
  return ok(item);
}

function refused(message: string = PLAIN_MESSAGES.REFUSED): Result<never> {
  return failWith('REFUSED', message);
}

/**
 * C4: a draft arrives. Nothing can arrive already approved, every item carries a
 * reason, the draft-moment guardrail runs **before** anything is written (§7's
 * first moment), and the eleventh waiting item is refused (Q1).
 *
 * The ceiling holds under concurrency because the count and the insert share one
 * transaction that first takes an advisory lock: two drafts arriving together
 * queue up behind the lock instead of both seeing nine.
 */
export async function enqueue(
  db: Db,
  input: EnqueueInput,
  now: Date,
): Promise<Result<{ queueItemId: string }, EnqueueFailure>> {
  if (input.reason.trim() === '') return failWith('INVALID_INPUT', 'Every draft needs a reason.');
  if (input.kind === 'post' && !input.imageRef) {
    return failWith('INVALID_INPUT', 'A post needs an image before it can be queued.');
  }
  if (input.kind === 'reply' && !input.commentRef) {
    return failWith('INVALID_INPUT', 'A reply needs the comment it answers.');
  }
  for (const claim of input.claims) {
    if (claim.sourceRef.trim() === '') {
      return failWith('INVALID_INPUT', 'Every claim needs a source.');
    }
  }

  // §7, the draft moment. A refused draft is never queued, and the finding keeps
  // the rule that refused it.
  const draftText = input.kind === 'listing' ? (input.listing?.caption ?? input.body) : input.body;
  const verdict = await check(
    db,
    { text: draftText, claims: input.claims, moment: 'draft', subjectRef: 'draft' },
    { now: () => now },
  );
  if (!verdict.ok) {
    const refusal: RuleRefusal = refusedFailure(verdict);
    return fail(refusal);
  }

  try {
    return await withTransaction(db, async (tx) => {
      const handle = tx as unknown as Db;

      // The ceiling's lock: held to the end of this transaction.
      await handle.execute(sql`select pg_advisory_xact_lock(hashtext('u1.queue_ceiling'))`);

      const waiting = await handle
        .select({ id: queueItems.queueItemId })
        .from(queueItems)
        .where(eq(queueItems.state, 'waiting'));
      if (waiting.length >= QUEUE_CEILING) {
        return failWith('QUEUE_FULL', PLAIN_MESSAGES.QUEUE_FULL);
      }

      const alreadyApproved = await handle
        .select({ id: queueItems.queueItemId })
        .from(queueItems)
        .where(and(eq(queueItems.body, input.body), inArray(queueItems.state, ['approved', 'publishing', 'published'])))
        .limit(1);
      if (alreadyApproved.length > 0) {
        return failWith('REFUSED', 'That draft is already approved.');
      }

      const [row] = await handle
        .insert(queueItems)
        .values({
          kind: input.kind,
          state: 'waiting',
          body: input.body,
          hashtags: input.hashtags ?? [],
          imageRef: input.imageRef ?? null,
          commentRef: input.commentRef ?? null,
          claims: input.claims,
          listing: input.listing ?? null,
          link: input.link ?? null,
          planChange: input.planChange ?? null,
          createdAt: now,
        })
        .returning({ queueItemId: queueItems.queueItemId });

      if (!row) return failWith('DB_UNAVAILABLE', 'The draft could not be queued.', true);

      await writeDecision(handle, {
        queueItemId: row.queueItemId,
        action: 'enqueue',
        reason: input.reason,
        at: now,
        actor: 'ai',
      });
      await append(handle, {
        at: now,
        actor: 'ai',
        action: 'enqueued',
        itemRef: row.queueItemId,
        reason: input.reason,
      });

      return ok({ queueItemId: row.queueItemId });
    });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The draft could not be queued.', true);
  }
}

/** Q4: the owner approves with a time in the future; the approved body is stored on the decision. */
export async function approve(
  db: Db,
  options: { session: OwnerSession; queueItemId: string; scheduledFor: Date; now: Date },
): Promise<Result<{ changed: boolean }>> {
  const owner = assertOwner(options.session, options.now);
  if (!owner.ok) return owner;

  if (options.scheduledFor.getTime() <= options.now.getTime()) {
    return failWith('SCHEDULE_MISSED', 'That time has passed. Pick a new one.');
  }

  const loaded = await load(db, options.queueItemId);
  if (!loaded.ok) return loaded;

  const item = loaded.value;
  const outcome = transitionFor(item.state, { kind: item.kind }, 'approve');
  if (!outcome) return refused('This item cannot be approved from where it stands.');

  const approvedBody = item.body;
  await writeDecision(db, {
    queueItemId: item.queueItemId,
    action: 'approve',
    body: approvedBody,
    scheduledFor: options.scheduledFor,
    at: options.now,
    actor: 'owner',
  });
  await db
    .update(queueItems)
    .set({ state: 'approved', scheduledFor: options.scheduledFor, scheduleConsumed: false, errorMessage: null })
    .where(eq(queueItems.queueItemId, item.queueItemId));

  return ok({ changed: true });
}

/** Q5: an edit replaces the draft; after approval it ends the approval and clears the time. */
export async function edit(
  db: Db,
  options: { session: OwnerSession; queueItemId: string; body: string; now: Date },
): Promise<Result<{ changed: boolean }>> {
  const owner = assertOwner(options.session, options.now);
  if (!owner.ok) return owner;
  if (options.body.trim() === '') return failWith('INVALID_INPUT', 'The text cannot be empty.');

  const loaded = await load(db, options.queueItemId);
  if (!loaded.ok) return loaded;
  const item = loaded.value;

  const outcome = transitionFor(item.state, { kind: item.kind }, 'edit');
  if (!outcome) return refused('That item cannot be edited.');

  await writeDecision(db, {
    queueItemId: item.queueItemId,
    action: 'edit',
    body: options.body,
    at: options.now,
    actor: 'owner',
  });

  await db
    .update(queueItems)
    .set({
      state: outcome.to,
      body: options.body,
      editedAt: options.now,
      lastRejectionReason: null,
      ...(outcome.clearsTime ? { scheduledFor: null } : {}),
      ...(outcome.clearsConsumed ? { scheduleConsumed: false } : {}),
      // Q2: reviving an expired item resets its age; an edit alone does not.
      ...(item.state === 'expired' ? { createdAt: options.now } : {}),
    })
    .where(eq(queueItems.queueItemId, item.queueItemId));

  return ok({ changed: true });
}

/** Q3: reject needs a non-empty reason and applies only to waiting or approved. */
export async function reject(
  db: Db,
  options: { session: OwnerSession; queueItemId: string; reason: string; now: Date },
): Promise<Result<{ changed: boolean }>> {
  const owner = assertOwner(options.session, options.now);
  if (!owner.ok) return owner;
  if (options.reason.trim() === '') {
    return failWith('INVALID_INPUT', 'Say why in one line, so the AI learns from it.');
  }

  const loaded = await load(db, options.queueItemId);
  if (!loaded.ok) return loaded;
  const item = loaded.value;

  const outcome = transitionFor(item.state, { kind: item.kind }, 'reject');
  if (!outcome) return refused('Only a waiting or approved item can be rejected.');

  await writeDecision(db, {
    queueItemId: item.queueItemId,
    action: 'reject',
    reason: options.reason,
    at: options.now,
    actor: 'owner',
  });
  await db
    .update(queueItems)
    .set({
      state: 'rejected',
      lastRejectionReason: options.reason,
      scheduledFor: null,
      scheduleConsumed: false,
    })
    .where(eq(queueItems.queueItemId, item.queueItemId));

  await append(db, {
    at: options.now,
    actor: 'owner',
    action: 'rejected',
    itemRef: item.queueItemId,
    reason: options.reason,
  });

  return ok({ changed: true });
}

export type ReapproveOptions = {
  session: OwnerSession;
  queueItemId: string;
  scheduledFor: Date;
  now: Date;
  /** On a held listing, re-fire manufacture once the new time is recorded (C14). */
  triggerManufacture?: (queueItemId: string) => Promise<Result<{ fired: boolean }>>;
};

/**
 * C14: the owner sets a new time. Refused when the latest `approve`/`edit`/`reject`
 * is anything but an `approve` — which is exactly the case after an edit.
 */
export async function reapprove(
  db: Db,
  options: ReapproveOptions,
): Promise<Result<{ changed: boolean; manufactureFired: boolean }>> {
  const owner = assertOwner(options.session, options.now);
  if (!owner.ok) return owner;

  if (options.scheduledFor.getTime() <= options.now.getTime()) {
    return failWith('SCHEDULE_MISSED', 'That time has passed. Pick a new one.');
  }

  const loaded = await load(db, options.queueItemId);
  if (!loaded.ok) return loaded;
  const item = loaded.value;

  if (!REAPPROVABLE_STATES.includes(item.state as State)) {
    return refused('Re-timing works on a held, missed or failed item.');
  }
  if (!(await approvalStanding(db, item.queueItemId))) {
    return refused('This item was edited after approval, so it needs approving again.');
  }

  const outcome = transitionFor(item.state, { kind: item.kind }, 'reapprove');
  if (!outcome) return refused();

  await writeDecision(db, {
    queueItemId: item.queueItemId,
    action: 'reschedule',
    scheduledFor: options.scheduledFor,
    at: options.now,
    actor: 'owner',
  });
  await db
    .update(queueItems)
    .set({
      state: 'approved',
      scheduledFor: options.scheduledFor,
      scheduleConsumed: false,
      errorMessage: null,
    })
    .where(eq(queueItems.queueItemId, item.queueItemId));

  let manufactureFired = false;
  if (item.kind === 'listing' && item.state === 'held' && options.triggerManufacture) {
    const fired = await options.triggerManufacture(item.queueItemId);
    manufactureFired = fired.ok && fired.value.fired;
  }

  return ok({ changed: true, manufactureFired });
}

/**
 * The owner's answer to "did it post?". Posting is recorded as `publish_ok`;
 * not posting writes *two* decisions — the answer, then a new time — so the
 * record says what the owner saw, not only what was decided next.
 */
export async function resolveUnknown(
  db: Db,
  options: { session: OwnerSession; queueItemId: string; posted: boolean; scheduledFor?: Date; now: Date },
): Promise<Result<{ changed: boolean }>> {
  const owner = assertOwner(options.session, options.now);
  if (!owner.ok) return owner;

  const loaded = await load(db, options.queueItemId);
  if (!loaded.ok) return loaded;
  const item = loaded.value;

  if (!options.posted) {
    if (!options.scheduledFor) {
      return failWith('INVALID_INPUT', 'Pick a new time, so it can go out.');
    }
    if (options.scheduledFor.getTime() <= options.now.getTime()) {
      return failWith('SCHEDULE_MISSED', 'That time has passed. Pick a new one.');
    }
  }

  const outcome = transitionFor(item.state, { kind: item.kind }, options.posted ? 'confirm_posted' : 'confirm_not_posted');
  if (!outcome) return refused('That item is not waiting for an answer.');

  if (options.posted) {
    await applyOutcome(db, item, 'published', ['publish_ok'], {
      at: options.now,
      reason: 'The owner confirmed it posted.',
      actor: 'owner',
    });
    await append(db, {
      at: options.now,
      actor: 'owner',
      action: 'publish_ok',
      itemRef: item.queueItemId,
      reason: 'The owner confirmed it posted.',
    });
    return ok({ changed: true });
  }

  await writeDecision(db, {
    queueItemId: item.queueItemId,
    action: 'publish_unknown',
    reason: 'owner confirms not posted',
    at: options.now,
    actor: 'owner',
  });
  await writeDecision(db, {
    queueItemId: item.queueItemId,
    action: 'reschedule',
    scheduledFor: options.scheduledFor ?? null,
    at: options.now,
    actor: 'owner',
  });
  await db
    .update(queueItems)
    .set({
      state: 'approved',
      scheduledFor: options.scheduledFor ?? null,
      scheduleConsumed: false,
      errorMessage: null,
    })
    .where(eq(queueItems.queueItemId, item.queueItemId));

  return ok({ changed: true });
}

/**
 * A held listing whose manufacture failed: the reason is the user's to fix, the
 * item is the owner's to re-time. Exposed so a route can show it without guessing.
 */
export async function latestReason(db: Db, queueItemId: string): Promise<string | null> {
  const [row] = await db
    .select({ reason: queueItems.errorMessage })
    .from(queueItems)
    .where(eq(queueItems.queueItemId, queueItemId))
    .limit(1);
  return row?.reason ?? null;
}

/** The waiting count C8/C23 expose, computed rather than stored. */
export async function waitingItems(db: Db, now: Date): Promise<Result<QueueItemRow[]>> {
  try {
    const rows = await db
      .select()
      .from(queueItems)
      .where(and(eq(queueItems.state, 'waiting'), lte(queueItems.createdAt, now)))
      .orderBy(desc(queueItems.createdAt));
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The queue could not be read.', true);
  }
}

export type Rejection = {
  queueItemId: string;
  /** The owner's exact words, unparaphrased (C5). */
  reason: string;
  decidedAt: Date;
};

/**
 * C5: what the owner rejected since a cursor, oldest first, so u3 can redraft
 * from the owner's own words. A read error is a Failure, never an empty array —
 * an empty list means "nothing was rejected", and a broken read does not.
 */
export async function rejectionsSince(
  db: Db,
  cursor: Date,
  options: { limit?: number } = {},
): Promise<Result<{ rejections: Rejection[]; cursor: Date }>> {
  const limit = Math.min(options.limit ?? 200, 500);
  try {
    const rows = await db
      .select({ queueItemId: decisions.queueItemId, reason: decisions.reason, decidedAt: decisions.decidedAt })
      .from(decisions)
      .where(and(eq(decisions.action, 'reject'), gt(decisions.decidedAt, cursor)))
      .orderBy(decisions.decidedAt)
      .limit(limit);

    return ok({
      rejections: rows.map((row) => ({
        queueItemId: row.queueItemId,
        reason: row.reason ?? '',
        decidedAt: row.decidedAt,
      })),
      // The newest decision this page returned, or the cursor it was given.
      cursor: rows.length > 0 ? (rows[rows.length - 1]?.decidedAt ?? cursor) : cursor,
    });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The rejections could not be read.', true);
  }
}

/** Re-exported so a caller can hold an item without importing two modules. */
export { hold, EXPIRY_MS };
