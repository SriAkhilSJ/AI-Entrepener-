/**
 * Workspace (C13, C18): the niche, the model block, the token cap and the pause.
 *
 * Pause is stored in the database, never in memory, because a restart must not
 * quietly un-pause a stop-loss. `pause` takes any actor; `resume` takes an owner
 * session and refuses without one.
 */

import { eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { workspaceSettings, type WorkspaceSettingsRow } from '../../db/schema';
import { PLAIN_MESSAGES } from '../../shared/errors';
import { failWith, ok, type Result } from '../../shared/result';
import { assertOwner, type OwnerSession } from '../auth/guard';

export const WORKSPACE_ID = 'primary';
export const MIN_DAILY_TOKEN_CAP = 1000;

/** The row exists from the install step; this makes a fresh database usable too. */
export async function ensureSettings(db: Db): Promise<Result<WorkspaceSettingsRow>> {
  try {
    const [existing] = await db
      .select()
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, WORKSPACE_ID))
      .limit(1);
    if (existing) return ok(existing);
    const [created] = await db
      .insert(workspaceSettings)
      .values({ workspaceId: WORKSPACE_ID })
      .onConflictDoNothing({ target: workspaceSettings.workspaceId })
      .returning();
    if (created) return ok(created);
    const [again] = await db
      .select()
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, WORKSPACE_ID))
      .limit(1);
    if (!again) return failWith('DB_UNAVAILABLE', PLAIN_MESSAGES.DB_UNAVAILABLE, true);
    return ok(again);
  } catch {
    return failWith('DB_UNAVAILABLE', PLAIN_MESSAGES.DB_UNAVAILABLE, true);
  }
}

export type Settings = {
  niche: string;
  nicheChangedAt: Date | null;
  modelBaseUrl: string;
  modelName: string;
  /** A masked reference — never the key itself (S7). */
  keyRef: string;
  dailyTokenCap: number;
  paused: boolean;
  pausedBy: 'ai' | 'owner' | 'clock' | 'system' | null;
  pausedReason: string | null;
};

/**
 * C13/A25: the owner's own settings. `getSettings` takes an `OwnerSession` for
 * the same reason `setNiche` does — a request without one cannot read the
 * workspace's configuration at all, and a handler has no session to pass.
 */
export async function getSettings(
  db: Db,
  options: { session: OwnerSession; now?: Date },
): Promise<Result<Settings>> {
  const owner = assertOwner(options.session, options.now);
  if (!owner.ok) return owner;

  const row = await ensureSettings(db);
  if (!row.ok) return row;
  const value = row.value;
  return ok({
    niche: value.niche,
    nicheChangedAt: value.nicheChangedAt,
    modelBaseUrl: value.modelBaseUrl,
    modelName: value.modelName,
    keyRef: value.keyRef === '' ? '' : `••••${value.keyRef.slice(-4)}`,
    dailyTokenCap: value.dailyTokenCap,
    paused: value.paused,
    pausedBy: value.pausedBy,
    pausedReason: value.pausedReason,
  });
}

/** C13: a niche change applies from the next run and never rewrites history. */
export async function setNiche(
  db: Db,
  options: { session: OwnerSession; niche: string; now: Date },
): Promise<Result<{ changed: boolean }>> {
  const owner = assertOwner(options.session, options.now);
  if (!owner.ok) return owner;
  if (options.niche.trim() === '') {
    return failWith('INVALID_INPUT', 'The niche cannot be empty.');
  }
  try {
    await ensureSettings(db);
    const [row] = await db
      .update(workspaceSettings)
      .set({ niche: options.niche.trim(), nicheChangedAt: options.now })
      .where(eq(workspaceSettings.workspaceId, WORKSPACE_ID))
      .returning({ niche: workspaceSettings.niche });
    return ok({ changed: row !== undefined });
  } catch {
    return failWith('DB_UNAVAILABLE', PLAIN_MESSAGES.DB_UNAVAILABLE, true);
  }
}

/** C13: refuses a cap below one run's typical usage (CO3: below 1,000). */
export async function setDailyTokenCap(
  db: Db,
  options: { session: OwnerSession; dailyTokenCap: number; now: Date },
): Promise<Result<{ changed: boolean }>> {
  const owner = assertOwner(options.session, options.now);
  if (!owner.ok) return owner;
  if (!Number.isInteger(options.dailyTokenCap) || options.dailyTokenCap < MIN_DAILY_TOKEN_CAP) {
    return failWith('INVALID_INPUT', `A daily cap below ${MIN_DAILY_TOKEN_CAP} tokens would stop one run.`);
  }
  try {
    await ensureSettings(db);
    const [row] = await db
      .update(workspaceSettings)
      .set({ dailyTokenCap: options.dailyTokenCap })
      .where(eq(workspaceSettings.workspaceId, WORKSPACE_ID))
      .returning({ cap: workspaceSettings.dailyTokenCap });
    return ok({ changed: row !== undefined });
  } catch {
    return failWith('DB_UNAVAILABLE', PLAIN_MESSAGES.DB_UNAVAILABLE, true);
  }
}

/** C18: any actor may pause — the stop-loss pauses with no owner present. */
export async function pause(
  db: Db,
  options: { by: 'ai' | 'owner'; reason: string; now: Date },
): Promise<Result<{ paused: boolean }>> {
  try {
    await ensureSettings(db);
    const [row] = await db
      .update(workspaceSettings)
      .set({ paused: true, pausedBy: options.by, pausedReason: options.reason })
      .where(eq(workspaceSettings.workspaceId, WORKSPACE_ID))
      .returning({ paused: workspaceSettings.paused });
    return ok({ paused: row?.paused ?? false });
  } catch {
    return failWith('DB_UNAVAILABLE', PLAIN_MESSAGES.DB_UNAVAILABLE, true);
  }
}

/** C18: only the owner resumes, and only with a live session (A11). */
export async function resume(
  db: Db,
  options: { session: OwnerSession; now: Date },
): Promise<Result<{ paused: boolean }>> {
  const owner = assertOwner(options.session, options.now);
  if (!owner.ok) return owner;
  try {
    await ensureSettings(db);
    const [row] = await db
      .update(workspaceSettings)
      .set({ paused: false, pausedBy: null, pausedReason: null })
      .where(eq(workspaceSettings.workspaceId, WORKSPACE_ID))
      .returning({ paused: workspaceSettings.paused });
    return ok({ paused: row?.paused ?? false });
  } catch {
    return failWith('DB_UNAVAILABLE', PLAIN_MESSAGES.DB_UNAVAILABLE, true);
  }
}

/** What the tick and the banner read, without a session. */
export async function pauseState(db: Db): Promise<Result<{ paused: boolean; reason: string | null }>> {
  const row = await ensureSettings(db);
  if (!row.ok) return row;
  return ok({ paused: row.value.paused, reason: row.value.pausedReason });
}
