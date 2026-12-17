/**
 * The dashboard's four reads (u5-face, plan Step 6; functional-spec §3–§4).
 *
 * The point of this suite is the *reading*, not the arithmetic: each of u1's
 * four functions is called exactly once, one view model comes out, and a read
 * that fails produces a failure — never a zero dressed as a quiet week.
 *
 * The fold itself is tested here too, because u1 gained one function
 * (`reachSummary`) for this screen and that function is what keeps the dashboard
 * and the weekly read from disagreeing in method.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { clearFacts, closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { queueItems } from '../../src/db/schema';
import { reset } from '../../src/db/seed';
import { failWith } from '../../src/shared/result';

vi.mock('../../src/foundation/facts/fold', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/foundation/facts/fold')>();
  return {
    ...actual,
    moneySummary: vi.fn(actual.moneySummary),
    reachSummary: vi.fn(actual.reachSummary),
    waitingCount: vi.fn(actual.waitingCount),
  };
});

vi.mock('../../src/foundation/workspace/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/foundation/workspace/settings')>();
  return { ...actual, pauseState: vi.fn(actual.pauseState) };
});

vi.mock('../../src/foundation/chronicle/append', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/foundation/chronicle/append')>();
  return { ...actual, readActivity: vi.fn(actual.readActivity) };
});

import * as activity from '../../src/foundation/chronicle/append';
import * as fold from '../../src/foundation/facts/fold';
import * as settings from '../../src/foundation/workspace/settings';
import { dashboardView, SEVEN_DAYS_MS, TODAY_LIMIT } from '../../src/foundation/face/dashboard';

const NOW = new Date('2026-12-10T09:00:00.000+05:30');

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db, NOW);
  vi.mocked(fold.moneySummary).mockClear();
  vi.mocked(fold.reachSummary).mockClear();
  vi.mocked(fold.waitingCount).mockClear();
  vi.mocked(settings.pauseState).mockClear();
  vi.mocked(activity.readActivity).mockClear();
});

describe('the four reads', () => {
  it('calls each read once and returns one view model', async () => {
    const expectedWaiting = (
      await db.select({ id: queueItems.queueItemId }).from(queueItems).where(eq(queueItems.state, 'waiting'))
    ).length;

    const result = await dashboardView(db, { now: NOW });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // Each read, once. A second call would be a waterfall or a duplicate query.
    expect(vi.mocked(fold.moneySummary)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fold.reachSummary)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fold.waitingCount)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(settings.pauseState)).toHaveBeenCalledTimes(1);

    // And the view model carries u1's own numbers, not recomputed ones.
    expect(result.value.waiting).toBe(expectedWaiting);
    expect(result.value.money.week).toBe(9900);
    expect(result.value.money.lifetime).toBe(9900);
    expect(result.value.money.salesCount).toBe(1);
    expect(result.value.money.refundedCount).toBe(1);

    // The window is the one the spec names: seven days, and the IST day.
    expect(result.value.window.since.getTime()).toBe(NOW.getTime() - SEVEN_DAYS_MS);
    expect(result.value.window.dayStart.toISOString()).toBe('2026-12-09T18:30:00.000Z');
  });

  it('reads the six reach figures from the stored snapshots', async () => {
    const result = await dashboardView(db, { now: NOW });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // post-12's 980 views and post-9's 120 — the newest snapshot per post.
    expect(result.value.reach.views).toBe(1100);
    expect(result.value.reach.likes).toBe(58);
    expect(result.value.reach.comments).toBe(7);
    expect(result.value.reach.follows).toBe(9);
    expect(result.value.reach.saves).toBe(12);
    // Clicks are the app's own click-outs, counted by u1's fold (functional-spec §3).
    expect(result.value.reach.clicks).toBe(1);
  });

  it('puts today’s lines newest last, one per action', async () => {
    const result = await dashboardView(db, { now: NOW });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.today).toHaveLength(4);

    // Newest last: the instants never go backwards down the list.
    const times = result.value.today.map((line) => line.at.getTime());
    expect([...times].sort((a, b) => a - b)).toEqual(times);

    // The two newest actions are last, and the seeded order is one line each.
    expect(result.value.today[3]?.action).toBe('publish_missed');
    expect(result.value.today.filter((line) => line.action === 'drafted')).toHaveLength(2);

    // The chronicle's own sentence is kept, not re-worded.
    expect(result.value.today[3]?.sentence).toContain('its time passed by more than an hour');
    expect(result.value.today.some((line) => line.sentence === 'The 04:00 run started.')).toBe(true);
  });

  it('asks the chronicle for today only, and for one page of it', async () => {
    await dashboardView(db, { now: NOW });
    expect(vi.mocked(activity.readActivity)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(activity.readActivity).mock.calls[0]?.[1]).toEqual({
      since: new Date('2026-12-09T18:30:00.000Z'),
      limit: TODAY_LIMIT,
    });
  });
});

describe('an install with nothing in it', () => {
  it('says the fold is empty only when the whole install is empty', async () => {
    // A truly fresh install: no account, no queue, no runs, no facts.
    await reset(db);

    const result = await dashboardView(db, { now: NOW });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.empty).toBe(true);
    expect(result.value.waiting).toBe(0);
    expect(result.value.money.week).toBe(0);
    expect(result.value.money.lifetime).toBe(0);
    expect(result.value.money.salesCount).toBe(0);
    expect(result.value.reach.views).toBe(0);
    expect(result.value.reach.capturedAt).toBeNull();
    expect(result.value.today).toHaveLength(0);
  });

  it('is not empty on a live install that has sold nothing yet (review finding 2)', async () => {
    // Money is zero, but the AI has drafted: three items are in the queue.
    await clearFacts(db);
    await resetActivity(db);

    const result = await dashboardView(db, { now: NOW });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // The honest numbers, and no "nothing has happened yet" over a real queue.
    expect(result.value.empty).toBe(false);
    expect(result.value.money.week).toBe(0);
    expect(result.value.money.salesCount).toBe(0);
    expect(result.value.waiting).toBeGreaterThan(0);
  });

  it('is not empty while a sale stands', async () => {
    const result = await dashboardView(db, { now: NOW });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.empty).toBe(false);
  });
});

/** Today's chronicle emptied by hand, so money is the only thing left at zero. */
async function resetActivity(db: Db): Promise<void> {
  await db.execute(sql`TRUNCATE TABLE activity_entry`);
}

describe('a read that fails', () => {
  it('surfaces as a failure, never as zeros', async () => {
    vi.mocked(fold.moneySummary).mockResolvedValueOnce(failWith('DB_UNAVAILABLE', 'Nothing to read.', true));

    const result = await dashboardView(db, { now: NOW });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('DB_UNAVAILABLE');
  });

  it('surfaces a reach read that fails', async () => {
    vi.mocked(fold.reachSummary).mockResolvedValueOnce(failWith('DB_UNAVAILABLE', 'Nothing to read.', true));

    const result = await dashboardView(db, { now: NOW });
    expect(result.ok).toBe(false);
  });

  it('surfaces a waiting count that fails', async () => {
    vi.mocked(fold.waitingCount).mockResolvedValueOnce(failWith('DB_UNAVAILABLE', 'Nothing to read.', true));

    const result = await dashboardView(db, { now: NOW });
    expect(result.ok).toBe(false);
  });

  it('surfaces a chronicle that fails, with one sentence about the day', async () => {
    vi.mocked(activity.readActivity).mockResolvedValueOnce(
      failWith('DB_UNAVAILABLE', 'The activity could not be read.', true),
    );

    const result = await dashboardView(db, { now: NOW });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain('activity could not be read');
  });

  it('treats an unreadable pause as paused, so the button cannot invite a run', async () => {
    vi.mocked(settings.pauseState).mockResolvedValueOnce(failWith('DB_UNAVAILABLE', 'Nothing to read.', true));

    const result = await dashboardView(db, { now: NOW });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.paused).toBe(true);
    expect(result.value.pausedReason).toContain('could not be read');
  });
});

describe('the reach fold (u1, added for this screen)', () => {
  const since = new Date('2026-12-03T00:00:00.000Z');
  const now = new Date('2026-12-10T00:00:00.000Z');

  function snapshot(postRef: string, capturedAt: string, views: number) {
    return { postRef, capturedAt: new Date(capturedAt), views, likes: 1, commentsCount: 2, follows: 3, saves: 4 };
  }

  it('takes the newest snapshot per post and adds the six figures', () => {
    const summary = fold.foldReach(
      [
        snapshot('post-1', '2026-12-05T00:00:00.000Z', 100),
        snapshot('post-1', '2026-12-08T00:00:00.000Z', 250),
        snapshot('post-2', '2026-12-06T00:00:00.000Z', 40),
      ],
      7,
      since,
      now,
    );

    expect(summary.views).toBe(290);
    expect(summary.posts).toBe(2);
    expect(summary.likes).toBe(2);
    expect(summary.comments).toBe(4);
    expect(summary.follows).toBe(6);
    expect(summary.saves).toBe(8);
    // Clicks come from the click-out count, never from the snapshots' own number.
    expect(summary.clicks).toBe(7);
    expect(summary.capturedAt?.toISOString()).toBe('2026-12-08T00:00:00.000Z');
  });

  it('leaves out a snapshot from before the window', () => {
    const summary = fold.foldReach(
      [snapshot('post-1', '2026-11-01T00:00:00.000Z', 500), snapshot('post-1', '2026-12-09T00:00:00.000Z', 10)],
      0,
      since,
      now,
    );
    expect(summary.views).toBe(10);
    expect(summary.posts).toBe(1);
  });

  it('says nothing rather than zero when there is no snapshot at all', () => {
    const summary = fold.foldReach([], 0, since, now);
    expect(summary).toMatchObject({ views: 0, posts: 0, clicks: 0, capturedAt: null });
  });

  it('reads the stored snapshots and the click-outs in one call', async () => {
    const result = await fold.reachSummary(db, { since: new Date(NOW.getTime() - SEVEN_DAYS_MS), now: NOW });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.views).toBe(1100);
    expect(result.value.clicks).toBe(1);
    expect(result.value.capturedAt).not.toBeNull();
  });
});
