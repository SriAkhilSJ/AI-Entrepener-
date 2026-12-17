/**
 * Chronicle (C12, C23): the append-only record and the heartbeat.
 *
 * There is no update and no delete here on purpose. A correction is a new entry
 * naming the old one with `supersedesEntryId`; the old line stays readable
 * (NFR7 D1: no record is ever pruned).
 */

import { and, desc, gte, lt, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { activityEntries, heartbeats, type ActorKind, type ActivityEntryRow } from '../../db/schema';
import { failWith, ok, type Result } from '../../shared/result';

export type ActivityInput = {
  at: Date;
  actor: ActorKind;
  action: string;
  runId?: string;
  itemRef?: string;
  reason?: string;
  supersedesEntryId?: string;
};

export async function append(db: Db, input: ActivityInput): Promise<Result<{ entryId: string }>> {
  try {
    const [row] = await db
      .insert(activityEntries)
      .values({
        at: input.at,
        actor: input.actor,
        action: input.action,
        runId: input.runId ?? null,
        itemRef: input.itemRef ?? null,
        reason: input.reason ?? null,
        supersedesEntryId: input.supersedesEntryId ?? null,
      })
      .returning({ entryId: activityEntries.entryId });
    if (!row) return failWith('DB_UNAVAILABLE', 'The activity line could not be written.', true);
    return ok({ entryId: row.entryId });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The activity line could not be written.', true);
  }
}

/**
 * Every tick writes one row, in its own autocommit statement and *before* the
 * tick's transaction opens — so a rollback cannot erase the proof that the
 * ticker ran (performance-design, "Heartbeat").
 */
export async function recordHeartbeat(db: Db, at: Date): Promise<Result<{ at: Date }>> {
  try {
    await db.insert(heartbeats).values({ at });
    return ok({ at });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The heartbeat could not be written.', true);
  }
}

export const HEARTBEAT_GAP_MS = 30 * 60 * 1000;

/**
 * C23: `{lastAt, healthy}`. Healthy means a heartbeat within 30 minutes; the
 * dashboard shows HB1's banner otherwise.
 */
export async function heartbeatStatus(
  db: Db,
  now: Date,
): Promise<Result<{ lastAt: Date | null; healthy: boolean }>> {
  try {
    const rows = await db
      .select({ at: heartbeats.at })
      .from(heartbeats)
      .orderBy(desc(heartbeats.at))
      .limit(1);
    const lastAt = rows[0]?.at ?? null;
    const healthy = lastAt !== null && now.getTime() - lastAt.getTime() <= HEARTBEAT_GAP_MS;
    return ok({ lastAt, healthy });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The scheduler status could not be read.', true);
  }
}

export type ActivityQuery = {
  limit?: number;
  /** Newest first from this instant; used for a keyset page. */
  before?: Date;
  since?: Date;
};

export async function readActivity(
  db: Db,
  query: ActivityQuery = {},
): Promise<Result<ActivityEntryRow[]>> {
  const limit = Math.min(query.limit ?? 100, 500);
  const filters = [];
  if (query.before) filters.push(lt(activityEntries.at, query.before));
  if (query.since) filters.push(gte(activityEntries.at, query.since));
  try {
    const rows = await db
      .select()
      .from(activityEntries)
      .where(filters.length > 0 ? and(...filters) : undefined)
      .orderBy(desc(activityEntries.at))
      .limit(limit);
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The activity could not be read.', true);
  }
}

/** Today's line for one action, in IST — used by the once-a-day run check. */
export async function hasActionSince(db: Db, action: string, since: Date): Promise<Result<boolean>> {
  try {
    const [row] = await db
      .select({ entryId: activityEntries.entryId })
      .from(activityEntries)
      .where(and(gte(activityEntries.at, since), sql`${activityEntries.action} = ${action}`))
      .limit(1);
    return ok(row !== undefined);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The activity could not be read.', true);
  }
}
