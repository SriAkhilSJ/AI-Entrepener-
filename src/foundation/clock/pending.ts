/**
 * Pending manufacture triggers (P3, A27).
 *
 * When the manufacture handler is absent, or the workspace is paused, the
 * trigger is stored whole — the full C6 payload — and drained by the tick after
 * resume. Nothing is lost by pausing, and nothing is manufactured while paused.
 */

import { eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { pendingTriggers, type PendingTriggerRow } from '../../db/schema';
import { failWith, ok, type Result } from '../../shared/result';
import type { Claim } from '../../shared/schemas';
import { callJob, hasJob, type Registry } from './registry';

export type PendingTriggerInput = {
  queueItemId: string;
  decisionId: string;
  contentHash: string;
  approvedBody: string;
  format: string;
  title: string;
  price: number;
  brief: string;
  imageRef?: string;
  claims: Claim[];
  reason?: string;
  at: Date;
};

export async function storePendingTrigger(
  db: Db,
  input: PendingTriggerInput,
): Promise<Result<{ triggerId: string }>> {
  try {
    const [row] = await db
      .insert(pendingTriggers)
      .values({
        queueItemId: input.queueItemId,
        decisionId: input.decisionId,
        contentHash: input.contentHash,
        approvedBody: input.approvedBody,
        format: input.format,
        title: input.title,
        price: input.price,
        brief: input.brief,
        imageRef: input.imageRef ?? null,
        claims: input.claims,
        reason: input.reason ?? null,
        at: input.at,
      })
      .returning({ triggerId: pendingTriggers.triggerId });
    if (!row) return failWith('DB_UNAVAILABLE', 'The trigger could not be stored.', true);
    return ok({ triggerId: row.triggerId });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The trigger could not be stored.', true);
  }
}

export async function listPendingTriggers(db: Db): Promise<Result<PendingTriggerRow[]>> {
  try {
    const rows = await db.select().from(pendingTriggers).orderBy(pendingTriggers.at);
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'Pending triggers could not be read.', true);
  }
}

export type DrainReport = { drained: number; remaining: number };

/**
 * Runs on every tick, before publishing. While paused it does nothing at all,
 * so the same rows wait for the first tick after resume.
 */
export async function drainPendingTriggers(
  db: Db,
  options: { registry: Registry; now: Date; paused: boolean },
): Promise<Result<DrainReport>> {
  if (options.paused) return ok({ drained: 0, remaining: 0 });

  const pending = await listPendingTriggers(db);
  if (!pending.ok) return pending;
  if (pending.value.length === 0) return ok({ drained: 0, remaining: 0 });
  if (!hasJob(options.registry, 'manufacture')) {
    return ok({ drained: 0, remaining: pending.value.length });
  }

  let drained = 0;
  for (const trigger of pending.value) {
    const result = await callJob(options.registry, 'manufacture', {
      queueItemId: trigger.queueItemId,
      decisionId: trigger.decisionId,
      contentHash: trigger.contentHash,
      approvedBody: trigger.approvedBody,
      format: trigger.format,
      title: trigger.title,
      price: trigger.price,
      brief: trigger.brief,
      imageRef: trigger.imageRef,
      claims: trigger.claims,
      triggerId: trigger.triggerId,
    });
    if (!result.ok) continue;
    await db.delete(pendingTriggers).where(eq(pendingTriggers.triggerId, trigger.triggerId));
    drained += 1;
  }

  return ok({ drained, remaining: pending.value.length - drained });
}
