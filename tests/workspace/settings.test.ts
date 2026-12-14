/**
 * Workspace (C13, C18): the niche, the token cap and the pause.
 *
 * Pause is stored, not remembered: the point of these cases is that a restart
 * cannot un-pause a stop-loss, and that only the owner can undo one.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, NOW, openTestDb, ownerSession } from '../setup';
import type { Db } from '../../src/db/client';
import {
  ensureSettings,
  getSettings,
  MIN_DAILY_TOKEN_CAP,
  pause,
  pauseState,
  resume,
  setDailyTokenCap,
  setNiche,
} from '../../src/foundation/workspace/settings';
import { requireOwner } from '../../src/foundation/auth/guard';
import { createSession } from '../../src/foundation/auth/session';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
});

describe('defaults and reads', () => {
  it('returns the settings the seed wrote, with the key masked (S7)', async () => {
    const owner = await ownerSession(db);
    const settings = await getSettings(db, { session: owner, now: NOW });
    expect(settings.ok).toBe(true);
    if (!settings.ok) return;
    expect(settings.value.niche).toContain('freelancers');
    expect(settings.value.dailyTokenCap).toBe(4000);
    expect(settings.value.paused).toBe(false);
  });

  it('refuses a read with no owner session (A25)', async () => {
    const created = await createSession(db, { secret: process.env.SESSION_SECRET ?? 'test-session-secret', now: NOW });
    if (!created.ok) throw new Error('no session');

    const result = await getSettings(db, {
      // @ts-expect-error a handler cannot produce an OwnerSession
      session: created.value.session,
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('FORBIDDEN');
  });

  it('creates the single row on a fresh database rather than failing', async () => {
    await db.execute('delete from workspace_settings');
    const owner = await ownerSession(db);
    const settings = await getSettings(db, { session: owner, now: NOW });
    expect(settings.ok).toBe(true);
    if (!settings.ok) return;
    expect(settings.value.dailyTokenCap).toBe(4000);
    expect(settings.value.niche).toBe('');
  });

  it('masks a key reference so the key itself never reaches a screen', async () => {
    await ensureSettings(db);
    await db.execute("update workspace_settings set key_ref = 'sk-live-1234567890abcdef'");
    const owner = await ownerSession(db);
    const settings = await getSettings(db, { session: owner, now: NOW });
    expect(settings.ok).toBe(true);
    if (!settings.ok) return;
    expect(settings.value.keyRef).not.toContain('sk-live');
    expect(settings.value.keyRef).toContain('•');
  });
});

describe('the niche (A24)', () => {
  it('stores a new niche and says it applies from the next run', async () => {
    const owner = await ownerSession(db);
    const result = await setNiche(db, { session: owner, niche: 'bookkeeping for cafes', now: NOW });
    expect(result.ok).toBe(true);

    const settings = await getSettings(db, { session: owner, now: NOW });
    expect(settings.ok && settings.value.niche).toBe('bookkeeping for cafes');
    expect(settings.ok && settings.value.nicheChangedAt?.getTime()).toBe(NOW.getTime());
  });

  it('refuses an empty niche', async () => {
    const owner = await ownerSession(db);
    const result = await setNiche(db, { session: owner, niche: '   ', now: NOW });
    expect(result.ok).toBe(false);
  });

  it('refuses a handler with no owner session (A25)', async () => {
    // A handler can hold a session *row* — it can never hold the brand.
    const created = await createSession(db, { secret: process.env.SESSION_SECRET ?? 'test-session-secret', now: NOW });
    if (!created.ok) throw new Error('no session');

    const result = await setNiche(db, {
      // @ts-expect-error a handler cannot produce an OwnerSession
      session: created.value.session,
      niche: 'anything',
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('FORBIDDEN');
  });

  it('mints an owner session from a live row and refuses one past its expiry', async () => {
    const owner = await ownerSession(db);
    expect(requireOwner(owner, NOW).ok).toBe(true);
    expect(requireOwner(owner, new Date(NOW.getTime() + 40 * 24 * 60 * 60 * 1000)).ok).toBe(false);
  });
});

describe('the daily token cap (CO3)', () => {
  it('stores a value above the floor', async () => {
    const owner = await ownerSession(db);
    const result = await setDailyTokenCap(db, { session: owner, dailyTokenCap: 6000, now: NOW });
    expect(result.ok).toBe(true);

    const settings = await getSettings(db, { session: owner, now: NOW });
    expect(settings.ok && settings.value.dailyTokenCap).toBe(6000);
  });

  it('refuses a value below one run', async () => {
    const owner = await ownerSession(db);
    const result = await setDailyTokenCap(db, { session: owner, dailyTokenCap: MIN_DAILY_TOKEN_CAP - 1, now: NOW });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('INVALID_INPUT');
  });

  it('refuses a value that is not a whole number', async () => {
    const owner = await ownerSession(db);
    const result = await setDailyTokenCap(db, { session: owner, dailyTokenCap: 1500.5, now: NOW });
    expect(result.ok).toBe(false);
  });
});

describe('pause and resume (A11, C18)', () => {
  it('lets the AI pause, and stores the reason', async () => {
    const result = await pause(db, { by: 'ai', reason: 'the model key looks wrong', now: NOW });
    expect(result.ok && result.value.paused).toBe(true);

    const state = await pauseState(db);
    expect(state.ok && state.value.paused).toBe(true);
    expect(state.ok && state.value.reason).toBe('the model key looks wrong');
  });

  it('lets the owner resume', async () => {
    const owner = await ownerSession(db);
    await pause(db, { by: 'ai', reason: 'stopped', now: NOW });

    const resumed = await resume(db, { session: owner, now: NOW });
    expect(resumed.ok && resumed.value.paused).toBe(false);

    const state = await pauseState(db);
    expect(state.ok && state.value.paused).toBe(false);
    expect(state.ok && state.value.reason).toBeNull();
  });

  it('refuses a resume with no owner session', async () => {
    await pause(db, { by: 'ai', reason: 'stopped', now: NOW });
    const state = await pauseState(db);
    const fake = { sessionId: state.ok ? 'nobody' : 'nobody', expiresAt: NOW } as never;

    const refused = await resume(db, { session: fake, now: NOW });
    expect(refused.ok).toBe(false);

    const after = await pauseState(db);
    expect(after.ok && after.value.paused).toBe(true);
  });
});
