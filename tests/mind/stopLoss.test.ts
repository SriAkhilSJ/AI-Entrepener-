/**
 * The stop-loss (u3-mind, plan Step 8; BR5.1–BR5.2, functional-spec §4).
 *
 * Four weeks with no delivered sale pauses the machine, once, through u1's
 * `pause()`. A week counts once however often it is read. A sale resets the
 * counter. And the AI cannot resume: `resume` is not imported by the module at
 * all, so there is no code path in which it restarts itself.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearFacts, clearQueue, closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { activityEntries } from '../../src/db/schema';
import { SESSION_COOKIE, createSession } from '../../src/foundation/auth/session';
import { POST as settingsPost } from '../../src/app/api/settings/route';
import {
  STOP_LOSS_SENTENCES,
  STOP_LOSS_WEEKS,
  countWeek,
  nextCounter,
  resetOnOwnerResume,
  stopLossState,
} from '../../src/foundation/mind/stopLoss';
import { runOnce } from '../../src/foundation/mind/run';
import { EMPTY_ANSWER, stubModel } from './stub-model';
import { NOW, clearMind, mindContext, settings } from './helpers';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearFacts(db);
  await clearQueue(db);
  await clearMind(db);
});

function weekStart(index: number): string {
  const start = new Date(Date.UTC(2026, 9, 5) + index * 7 * 24 * 60 * 60 * 1000);
  return start.toISOString().slice(0, 10);
}

async function lines() {
  return db.select().from(activityEntries);
}

describe('the counter', () => {
  it('counts a week with no sale and resets on a sale', () => {
    expect(nextCounter(0, false)).toBe(1);
    expect(nextCounter(3, false)).toBe(4);
    expect(nextCounter(3, true)).toBe(0);
  });

  it('counts four zero-sale weeks, then pauses through u1 and writes the summary', async () => {
    for (let index = 0; index < STOP_LOSS_WEEKS; index += 1) {
      const result = await countWeek(db, { weekStart: weekStart(index), hasDeliveredSale: false, now: NOW });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.counter).toBe(index + 1);
      expect(result.value.fired).toBe(index + 1 === STOP_LOSS_WEEKS);
    }

    const row = await settings(db);
    expect(row.paused).toBe(true);
    expect(row.pausedBy).toBe('ai');
    expect(row.pausedReason).toBe(STOP_LOSS_SENTENCES.paused);

    const state = await stopLossState(db, NOW);
    expect(state.ok && state.value.firedAt).toEqual(NOW);

    const paused = (await lines()).filter((line) => line.action === 'paused');
    expect(paused).toHaveLength(1);
    expect(paused[0]?.reason).toBe(STOP_LOSS_SENTENCES.paused);
  });

  it('warns once, one week before it fires', async () => {
    for (let index = 0; index < STOP_LOSS_WEEKS - 1; index += 1) {
      await countWeek(db, { weekStart: weekStart(index), hasDeliveredSale: false, now: NOW });
    }

    const warnings = (await lines()).filter((line) => line.action === 'stop_loss_warning');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.reason).toBe(STOP_LOSS_SENTENCES.warning);
    expect((await settings(db)).paused).toBe(false);
  });

  it('resets the counter on a week with a delivered sale', async () => {
    await countWeek(db, { weekStart: weekStart(0), hasDeliveredSale: false, now: NOW });
    await countWeek(db, { weekStart: weekStart(1), hasDeliveredSale: false, now: NOW });

    const withSale = await countWeek(db, { weekStart: weekStart(2), hasDeliveredSale: true, now: NOW });
    expect(withSale.ok && withSale.value.counter).toBe(0);
    expect((await settings(db)).paused).toBe(false);
  });

  it('counts the same week once, however often the reading runs', async () => {
    const first = await countWeek(db, { weekStart: weekStart(0), hasDeliveredSale: false, now: NOW });
    const second = await countWeek(db, { weekStart: weekStart(0), hasDeliveredSale: false, now: NOW });

    expect(first.ok && first.value.counter).toBe(1);
    expect(second.ok && second.value.counter).toBe(1);
    expect(second.ok && second.value.counted).toBe(false);
    expect(second.ok && second.value.fired).toBe(false);
  });

  it('does not fire twice when the same fourth week is counted again', async () => {
    for (let index = 0; index < STOP_LOSS_WEEKS; index += 1) {
      await countWeek(db, { weekStart: weekStart(index), hasDeliveredSale: false, now: NOW });
    }
    const again = await countWeek(db, { weekStart: weekStart(3), hasDeliveredSale: false, now: NOW });

    expect(again.ok && again.value.fired).toBe(false);
    const paused = (await lines()).filter((line) => line.action === 'paused');
    expect(paused).toHaveLength(1);
  });
});

describe('the AI cannot resume itself', () => {
  it('has no `resume` call in the module at all', () => {
    const source = readFileSync(join(process.cwd(), 'src', 'foundation', 'mind', 'stopLoss.ts'), 'utf8');
    // Prose may name the function; code may not reach it.
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

    expect(code).not.toMatch(/\bresume\s*\(/);
    expect(code).not.toMatch(/import[^;]*\bresume\b/);
    // The one write it may make to the pause is `pause`.
    expect(code).toMatch(/import \{ pause \} from '\.\.\/workspace\/settings'/);
  });

  it('leaves the run refusing to start after the stop-loss fired', async () => {
    for (let index = 0; index < STOP_LOSS_WEEKS; index += 1) {
      await countWeek(db, { weekStart: weekStart(index), hasDeliveredSale: false, now: NOW });
    }

    const model = stubModel(EMPTY_ANSWER);
    const result = await runOnce(mindContext(db, { model }), 'daily');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.started).toBe(false);
    expect(model.calls).toHaveLength(0);
  });
});

describe('the owner’s way back', () => {
  it('resets the counter and clears the receipt on an owner resume', async () => {
    for (let index = 0; index < STOP_LOSS_WEEKS; index += 1) {
      await countWeek(db, { weekStart: weekStart(index), hasDeliveredSale: false, now: NOW });
    }

    const reset = await resetOnOwnerResume(db, NOW);
    expect(reset.ok && reset.value.counter).toBe(0);

    const state = await stopLossState(db, NOW);
    expect(state.ok && state.value.consecutiveZeroSaleWeeks).toBe(0);
    expect(state.ok && state.value.firedAt).toBeNull();
    expect(state.ok && state.value.reason).toBeNull();

    const resumed = (await lines()).filter((line) => line.action === 'resumed');
    expect(resumed).toHaveLength(1);
    expect(resumed[0]?.actor).toBe('owner');
  });

  it('runs normally on the next tick once the owner has resumed', async () => {
    for (let index = 0; index < STOP_LOSS_WEEKS; index += 1) {
      await countWeek(db, { weekStart: weekStart(index), hasDeliveredSale: false, now: NOW });
    }
    await resetOnOwnerResume(db, NOW);

    // The route lifts the pause through C18 with the owner's session; here that is
    // the same row state, so the next run is a run again.
    const { resume } = await import('../../src/foundation/workspace/settings');
    const { ownerSession } = await import('../setup');
    const session = await ownerSession(db);
    const lifted = await resume(db, { session, now: NOW });
    expect(lifted.ok).toBe(true);

    const model = stubModel(EMPTY_ANSWER);
    const result = await runOnce(mindContext(db, { model }), 'daily');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.started).toBe(true);
    expect(model.calls).toHaveLength(1);
  });

  it('clears the counter when the owner resumes from Settings instead of the Weekly read', async () => {
    for (let index = 0; index < STOP_LOSS_WEEKS; index += 1) {
      await countWeek(db, { weekStart: weekStart(index), hasDeliveredSale: false, now: NOW });
    }
    expect((await settings(db)).paused).toBe(true);

    const created = await createSession(db, { secret: process.env.SESSION_SECRET ?? 'test-session-secret' });
    if (!created.ok) throw new Error('no session');

    const response = await settingsPost(
      new Request('http://127.0.0.1:3100/api/settings', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `${SESSION_COOKIE}=${created.value.cookieValue}`,
          origin: process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100',
        },
        body: JSON.stringify({ action: 'resume' }),
      }),
    );

    expect(response.status).toBe(200);
    expect((await settings(db)).paused).toBe(false);

    // The receipt is cleared too: the next reading counts a fresh streak rather
    // than a fifth zero-sale week the owner already answered.
    const state = await stopLossState(db, NOW);
    expect(state.ok && state.value.consecutiveZeroSaleWeeks).toBe(0);
    expect(state.ok && state.value.firedAt).toBeNull();
  });
});
