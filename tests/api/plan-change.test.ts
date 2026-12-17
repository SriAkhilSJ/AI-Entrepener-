/**
 * POST /api/plan-change — the two choices, and the revert (u3-mind, plan Step 10).
 *
 * The revert is a *proposal*: one `plan_change` item in the queue and nothing
 * applied. The niche change is the documented way back — saved through u1, the
 * pause lifted through C18, the zero-sale counter reset. The stop records one line
 * and leaves the pause exactly where it is.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { clearQueue, closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { activityEntries, planChanges, queueItems } from '../../src/db/schema';
import { SESSION_COOKIE, createSession } from '../../src/foundation/auth/session';
import { ensureStopLoss, insertPlanChange, saveStopLoss, saveAnalysis } from '../../src/foundation/mind/store';
import { MIND_ACTION_SENTENCES, POST } from '../../src/app/api/plan-change/route';
import { NOW, analysisWrite, clearMind, setPaused, settings } from '../mind/helpers';

let db: Db;
const ORIGIN = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100';
const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret';

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearQueue(db);
  await clearMind(db);
});

async function cookieFor(): Promise<string> {
  const created = await createSession(db, { secret: SECRET });
  if (!created.ok) throw new Error('no session');
  return `${SESSION_COOKIE}=${created.value.cookieValue}`;
}

function request(body: unknown, options: { cookie?: string; origin?: string | null } = {}): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (options.cookie) headers.cookie = options.cookie;
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.origin = origin;
  return new Request('http://127.0.0.1:3100/api/plan-change', { method: 'POST', headers, body: JSON.stringify(body) });
}

/** A change that was applied and then measured as worse. */
async function aLosingChange(): Promise<string> {
  const analysis = await saveAnalysis(db, analysisWrite());
  if (!analysis.ok) throw new Error('the reading could not be saved');

  const change = await insertPlanChange(db, {
    analysisId: analysis.value.analysisId,
    queueItemId: null,
    weakestGate: 'clicks',
    options: [{ option: 'Put the link’s promise in the first line', why: 'the first line earns the tap' }],
    chosen: 'Put the link’s promise in the first line',
    expectedEffect: 'clicks above 20 in 100',
    baselineSalesCount: 8,
    baselineGateValue: 0.2,
  });
  if (!change.ok) throw new Error('the change could not be inserted');

  await db
    .update(planChanges)
    .set({ state: 'applied', appliedAt: NOW, outcome: 'worse', outcomeMeasuredAt: NOW })
    .where(eq(planChanges.planChangeId, change.value.planChangeId));

  return change.value.planChangeId;
}

describe('the session boundary', () => {
  it('refuses a request with no session', async () => {
    const response = await POST(request({ action: 'revert' }));
    expect(response.status).toBe(401);
    expect(await db.select().from(queueItems)).toHaveLength(0);
  });

  it('refuses another origin', async () => {
    const cookie = await cookieFor();
    const response = await POST(request({ action: 'revert' }, { cookie, origin: 'https://evil.example' }));
    expect(response.status).toBe(403);
  });

  it('refuses a choice the screen does not offer', async () => {
    const cookie = await cookieFor();
    const response = await POST(request({ action: 'resume' }, { cookie }));
    expect(response.status).toBe(400);
  });
});

describe('the revert', () => {
  it('proposes the revert as one queue item, and applies nothing', async () => {
    const planChangeId = await aLosingChange();
    const cookie = await cookieFor();

    const response = await POST(request({ action: 'revert', planChangeId }, { cookie }));
    expect(response.status).toBe(200);

    const body = (await response.json()) as { ok: boolean; proposed: boolean; applied: boolean; queueItemId: string };
    expect(body.ok).toBe(true);
    expect(body.proposed).toBe(true);
    expect(body.applied).toBe(false);

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, body.queueItemId));
    expect(item?.kind).toBe('plan_change');
    expect(item?.state).toBe('waiting');
    expect(item?.body).toBe('Put the previous approach back');
    expect(item?.planChange?.tryInstead).toBe('revert to the previous approach');

    // The losing change is still applied, with its measurement intact: nothing
    // was reverted by proposing it.
    const [original] = await db.select().from(planChanges).where(eq(planChanges.planChangeId, planChangeId));
    expect(original?.state).toBe('applied');
    expect(original?.outcome).toBe('worse');
    expect(original?.queueItemId).toBeNull();
  });

  it('proposes once when the owner asks twice', async () => {
    const planChangeId = await aLosingChange();
    const cookie = await cookieFor();

    const first = (await (await POST(request({ action: 'revert', planChangeId }, { cookie }))).json()) as {
      queueItemId: string;
    };
    const second = (await (await POST(request({ action: 'revert', planChangeId }, { cookie }))).json()) as {
      queueItemId: string;
    };

    expect(second.queueItemId).toBe(first.queueItemId);
    expect(await db.select().from(queueItems)).toHaveLength(1);
  });

  it('finds the losing change without being told which one', async () => {
    await aLosingChange();
    const cookie = await cookieFor();

    const response = await POST(request({ action: 'revert' }, { cookie }));
    expect(response.status).toBe(200);
    expect(await db.select().from(queueItems).where(eq(queueItems.kind, 'plan_change'))).toHaveLength(1);
  });

  it('refuses to revert a change the numbers do not call worse', async () => {
    const analysis = await saveAnalysis(db, analysisWrite());
    if (!analysis.ok) throw new Error('the reading could not be saved');
    const change = await insertPlanChange(db, {
      analysisId: analysis.value.analysisId,
      queueItemId: null,
      weakestGate: 'clicks',
      options: [],
      chosen: 'Add one clear call to action',
      expectedEffect: 'clicks above 20 in 100',
      baselineSalesCount: 0,
      baselineGateValue: 0.1,
    });
    if (!change.ok) throw new Error('the change could not be inserted');

    const cookie = await cookieFor();
    const response = await POST(request({ action: 'revert' }, { cookie }));

    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toBe(MIND_ACTION_SENTENCES.revertNotWorse);
    expect(await db.select().from(queueItems)).toHaveLength(0);
  });
});

describe('the way back: change the niche', () => {
  it('saves the niche, lifts the pause and resets the counter', async () => {
    await setPaused(db, true, 'Four weeks with no sale.');
    const stopLoss = await ensureStopLoss(db, NOW);
    expect(stopLoss.ok).toBe(true);
    await saveStopLoss(db, {
      consecutiveZeroSaleWeeks: 4,
      firedAt: NOW,
      reason: 'Four weeks with no sale.',
      lastCountedWeekStart: '2026-11-30',
      updatedAt: NOW,
    });

    const cookie = await cookieFor();
    const response = await POST(request({ action: 'changeNiche', niche: 'small-business finance for designers' }, { cookie }));

    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; resumed: boolean; counter: number };
    expect(body.ok).toBe(true);
    expect(body.resumed).toBe(true);
    expect(body.counter).toBe(0);

    const row = await settings(db);
    expect(row.niche).toBe('small-business finance for designers');
    expect(row.paused).toBe(false);

    const resumed = await db.select().from(activityEntries).where(eq(activityEntries.action, 'resumed'));
    expect(resumed).toHaveLength(1);
  });

  it('refuses a niche that says nothing, and changes nothing', async () => {
    await setPaused(db, true, 'paused');
    const cookie = await cookieFor();

    const response = await POST(request({ action: 'changeNiche', niche: 'ab' }, { cookie }));
    expect(response.status).toBe(400);

    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toBe(MIND_ACTION_SENTENCES.nicheTooShort);
    expect((await settings(db)).paused).toBe(true);
  });
});

describe('the other choice: stop', () => {
  it('records the owner’s one line and leaves the pause in place', async () => {
    await setPaused(db, true, 'Four weeks with no sale.');
    const cookie = await cookieFor();

    const response = await POST(request({ action: 'stop', reason: 'this niche is not for me' }, { cookie }));
    expect(response.status).toBe(200);

    const body = (await response.json()) as { ok: boolean; paused: boolean };
    expect(body.ok).toBe(true);
    expect(body.paused).toBe(true);

    const row = await settings(db);
    expect(row.paused).toBe(true);
    expect(row.pausedBy).toBe('owner');
    expect(row.pausedReason).toBe('this niche is not for me');

    const stopped = await db.select().from(activityEntries).where(eq(activityEntries.action, 'stopped'));
    expect(stopped).toHaveLength(1);
    expect(stopped[0]?.reason).toBe('this niche is not for me');

    // Nothing was deleted and nothing was published.
    expect(await db.select().from(queueItems)).toHaveLength(0);
  });

  it('asks for the one line before it records anything', async () => {
    await setPaused(db, true, 'paused');
    const cookie = await cookieFor();

    const response = await POST(request({ action: 'stop', reason: '   ' }, { cookie }));
    expect(response.status).toBe(400);

    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toBe(MIND_ACTION_SENTENCES.stopNeedsReason);
  });
});
