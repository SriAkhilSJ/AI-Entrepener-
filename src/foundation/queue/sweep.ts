/**
 * The clock's maintenance passes (Q2, Q7, T5) and the two state mutations the
 * outside world asks for: `hold` (C6b) and the plan-change apply.
 *
 * Every pass is safe to repeat: a second run finds nothing to do. None of them
 * calls the platform; they only move rows the database already holds.
 */

import { and, eq, gt, inArray, lte, lt, ne } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { attempts, queueItems, type QueueItemRow } from '../../db/schema';
import { append } from '../chronicle/append';
import { failWith, ok, type Result } from '../../shared/result';
import { applyOutcome, ONE_HOUR_MS, STRANDED_MS } from './take';

export const EXPIRY_MS = 48 * 60 * 60 * 1000;

async function each(
  rows: QueueItemRow[],
  work: (row: QueueItemRow) => Promise<void>,
): Promise<void> {
  for (const row of rows) {
    await work(row);
  }
}

/** Q2: a waiting item older than two days expires, with one line. Runs while paused. */
export async function sweepExpired(db: Db, now: Date): Promise<Result<{ expired: number }>> {
  try {
    const cutoff = new Date(now.getTime() - EXPIRY_MS);
    const rows = await db
      .select()
      .from(queueItems)
      .where(and(eq(queueItems.state, 'waiting'), lt(queueItems.createdAt, cutoff)));

    await each(rows, async (row) => {
      await applyOutcome(db, row, 'expired', ['expire'], {
        at: now,
        reason: 'Two days waiting, so it expired.',
        actor: 'clock',
      });
      await append(db, {
        at: now,
        actor: 'clock',
        action: 'expired',
        itemRef: row.queueItemId,
        reason: 'A draft waited two days and expired.',
      });
    });

    return ok({ expired: rows.length });
  } catch {
    return failWith('DB_UNAVAILABLE', 'Expiry could not run.', true);
  }
}

/** Q7: an approved, non-plan item more than an hour past its time is missed. */
export async function sweepMissed(db: Db, now: Date): Promise<Result<{ missed: number }>> {
  try {
    const cutoff = new Date(now.getTime() - ONE_HOUR_MS);
    const rows = await db
      .select()
      .from(queueItems)
      .where(
        and(
          eq(queueItems.state, 'approved'),
          ne(queueItems.kind, 'plan_change'),
          lt(queueItems.scheduledFor, cutoff),
        ),
      );

    await each(rows, async (row) => {
      await applyOutcome(db, row, 'missed', ['publish_missed'], {
        at: now,
        reason: 'Its time passed by more than an hour.',
        actor: 'clock',
        clearsConsumed: true,
      });
      await append(db, {
        at: now,
        actor: 'clock',
        action: 'publish_missed',
        itemRef: row.queueItemId,
        reason: 'An approved item went more than an hour past its time.',
      });
    });

    return ok({ missed: rows.length });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The missed check could not run.', true);
  }
}

/**
 * T5: an open attempt older than 15 minutes is stranded, and its item — if it
 * is still `publishing` — becomes `unknown` with one decision.
 */
export async function recoverStranded(db: Db, now: Date): Promise<Result<{ recovered: number }>> {
  try {
    const cutoff = new Date(now.getTime() - STRANDED_MS);
    const stale = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.state, 'open'), lt(attempts.startedAt, cutoff)));

    let recovered = 0;
    for (const attempt of stale) {
      await db.update(attempts).set({ state: 'stranded' }).where(eq(attempts.attemptId, attempt.attemptId));
      const [item] = await db
        .select()
        .from(queueItems)
        .where(eq(queueItems.queueItemId, attempt.queueItemId))
        .limit(1);
      if (!item || item.state !== 'publishing') continue;
      await applyOutcome(db, item, 'unknown', ['publish_unknown'], {
        at: now,
        reason: 'Fifteen minutes with no result.',
        actor: 'clock',
      });
      await append(db, {
        at: now,
        actor: 'clock',
        action: 'publish_unknown',
        itemRef: attempt.queueItemId,
        reason: 'An attempt went quiet for fifteen minutes. Ask the owner whether it posted.',
      });
      recovered += 1;
    }

    return ok({ recovered });
  } catch {
    return failWith('DB_UNAVAILABLE', 'Stranded attempts could not be recovered.', true);
  }
}

/** The only executor of a plan change: due, approved, inside the hour → applied. */
export async function applyPlanChanges(db: Db, now: Date): Promise<Result<{ applied: number }>> {
  try {
    const rows = await db
      .select()
      .from(queueItems)
      .where(
        and(
          eq(queueItems.state, 'approved'),
          eq(queueItems.kind, 'plan_change'),
          lte(queueItems.scheduledFor, now),
          gt(queueItems.scheduledFor, new Date(now.getTime() - ONE_HOUR_MS)),
        ),
      );

    await each(rows, async (row) => {
      await applyOutcome(db, row, 'applied', ['publish_ok'], {
        at: now,
        reason: 'The approved plan change takes effect.',
        actor: 'clock',
        clearsConsumed: true,
      });
      await append(db, {
        at: now,
        actor: 'clock',
        action: 'plan_applied',
        itemRef: row.queueItemId,
        reason: 'An approved plan change took effect.',
      });
    });

    return ok({ applied: rows.length });
  } catch {
    return failWith('DB_UNAVAILABLE', 'Plan changes could not be applied.', true);
  }
}

/**
 * C6b: hold an item with a reason. A held item cannot publish; a late hold
 * cannot recall a published one.
 */
export async function hold(
  db: Db,
  input: { queueItemId: string; reason: string; at: Date },
): Promise<Result<{ changed: boolean }>> {
  try {
    const [item] = await db
      .select()
      .from(queueItems)
      .where(eq(queueItems.queueItemId, input.queueItemId))
      .limit(1);
    if (!item) return failWith('NOT_FOUND', 'That item is no longer here.');

    if (item.state === 'published' || item.state === 'applied') {
      return ok({ changed: false });
    }
    if (item.state !== 'approved' && item.state !== 'publishing') {
      return ok({ changed: false });
    }

    await applyOutcome(db, item, 'held', ['hold'], {
      at: input.at,
      reason: input.reason,
      actor: item.state === 'publishing' ? 'clock' : 'ai',
      clearsConsumed: true,
      errorMessage: input.reason,
    });
    await append(db, {
      at: input.at,
      actor: 'ai',
      action: 'hold',
      itemRef: input.queueItemId,
      reason: input.reason,
    });
    return ok({ changed: true });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The item could not be held.', true);
  }
}

/** Anything currently in flight — read by the pause banner and the tests. */
export async function publishingCount(db: Db): Promise<Result<number>> {
  try {
    const rows = await db
      .select({ id: queueItems.queueItemId })
      .from(queueItems)
      .where(inArray(queueItems.state, ['publishing', 'unknown']));
    return ok(rows.length);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The queue could not be read.', true);
  }
}
