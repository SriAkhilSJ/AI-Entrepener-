/**
 * The tick: order, pause, the one-hour rule, the missed run and pending work.
 *
 * Each case seeds the queue by hand and registers handlers, because the tick's
 * whole job is calling what is registered — a test with the real handlers would
 * be testing u2, u3 and u4 instead.
 */

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearQueue, closeTestDb, freshDb, HOUR, MINUTE, NOW, openTestDb, ownerSession } from '../setup';
import type { Db } from '../../src/db/client';
import { activityEntries, decisions, findings, heartbeats, pendingTriggers, products, queueItems } from '../../src/db/schema';
import { createRegistry, registerJob, type Registry } from '../../src/foundation/clock/registry';
import { istParts, maintenancePass, runMissedCheck, startRun, tick, triggerManufacture } from '../../src/foundation/clock/tick';
import { storePendingTrigger } from '../../src/foundation/clock/pending';
import { approve, reapprove } from '../../src/foundation/queue/decide';
import { hold } from '../../src/foundation/queue/sweep';
import { recordProduct, recordPublishResult } from '../../src/foundation/queue/take';
import { pause, resume } from '../../src/foundation/workspace/settings';
import { failWith } from '../../src/shared/result';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearQueue(db);
  await db.delete(heartbeats);
  // The seed's own activity lines include a run; these cases need a clean day.
  await db.delete(activityEntries);
});

type Spec = {
  kind?: string;
  state?: string;
  scheduledFor?: Date | null;
  createdAt?: Date;
  body?: string;
  claims?: { text: string; sourceRef: string }[];
};

async function makeItem(spec: Spec = {}): Promise<string> {
  const [row] = await db
    .insert(queueItems)
    .values({
      kind: (spec.kind ?? 'post') as 'post',
      state: (spec.state ?? 'approved') as 'approved',
      body: spec.body ?? 'the draft',
      imageRef: 'r2://images/x.png',
      scheduledFor: spec.scheduledFor === undefined ? new Date(NOW.getTime() - MINUTE) : spec.scheduledFor,
      scheduleConsumed: false,
      claims: spec.claims ?? [],
      planChange: spec.kind === 'plan_change' ? { moreOf: 'a', stopDoing: 'b', tryInstead: 'c', evidence: 'd' } : null,
      createdAt: spec.createdAt ?? NOW,
    })
    .returning({ id: queueItems.queueItemId });
  const id = row!.id;
  await db.insert(decisions).values({
    queueItemId: id,
    action: 'approve',
    actor: 'owner',
    body: spec.body ?? 'the draft',
    scheduledFor: spec.scheduledFor ?? null,
    decidedAt: new Date(NOW.getTime() - 5 * MINUTE),
  });
  return id;
}

async function stateOf(id: string): Promise<string> {
  const [row] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
  return row!.state;
}

/** A publish handler that reports success through C2, the way u2 will. */
function publishingRegistry(onPublish?: (queueItemId: string) => Promise<void>): Registry {
  const registry = createRegistry();
  void registerJob(registry, 'publish', async (payload) => {
    const item = payload.item as { queueItemId: string };
    const attemptId = payload.attemptId as string;
    if (onPublish) await onPublish(item.queueItemId);
    await recordPublishResult(db, {
      queueItemId: item.queueItemId,
      attemptId,
      ok: true,
      platformPostId: 'ig-post-1',
      at: NOW,
    });
    return { ok: true, value: { ok: true } };
  });
  return registry;
}

describe('a due item', () => {
  it('publishes once, and the second tick finds nothing (A9)', async () => {
    const id = await makeItem();
    const registry = publishingRegistry();

    const first = await tick({ db, registry, now: NOW });
    expect(first.ok).toBe(true);
    expect(first.ok && first.value.published).toBe(1);
    expect(await stateOf(id)).toBe('published');

    const second = await tick({ db, registry, now: new Date(NOW.getTime() + 5 * MINUTE) });
    expect(second.ok && second.value.published).toBe(0);

    const rows = await db.select().from(decisions).where(eq(decisions.queueItemId, id));
    expect(rows.filter((row) => row.action === 'publish_ok')).toHaveLength(1);
  });

  it('writes a heartbeat on every tick', async () => {
    const registry = createRegistry();
    await tick({ db, registry, now: NOW });
    await tick({ db, registry, now: new Date(NOW.getTime() + 5 * MINUTE) });
    expect(await db.select().from(heartbeats)).toHaveLength(2);
  });

  it('does not publish when no publish handler is registered, and leaves the item approved', async () => {
    const id = await makeItem();
    const result = await tick({ db, registry: createRegistry(), now: NOW });
    expect(result.ok && result.value.notReady).toBe(1);
    expect(await stateOf(id)).toBe('approved');
  });
});

describe('the one-hour rule (A10, TM2)', () => {
  it('marks an item past its hour as missed and never publishes it', async () => {
    const id = await makeItem({ scheduledFor: new Date(NOW.getTime() - 2 * HOUR) });
    const registry = publishingRegistry();

    const result = await tick({ db, registry, now: NOW });
    expect(result.ok && result.value.missed).toBe(1);
    expect(result.ok && result.value.published).toBe(0);
    expect(await stateOf(id)).toBe('missed');
  });

  it('still publishes an item inside its hour', async () => {
    const id = await makeItem({ scheduledFor: new Date(NOW.getTime() - 50 * MINUTE) });
    const result = await tick({ db, registry: publishingRegistry(), now: NOW });
    expect(result.ok && result.value.published).toBe(1);
    expect(await stateOf(id)).toBe('published');
  });
});

describe('while paused (A12, T4)', () => {
  it('runs expiry and nothing else', async () => {
    const oldId = await makeItem({ state: 'waiting', scheduledFor: null, createdAt: new Date(NOW.getTime() - 3 * 24 * HOUR) });
    const dueId = await makeItem();
    await pause(db, { by: 'ai', reason: 'the model key looks wrong', now: NOW });

    const result = await tick({ db, registry: publishingRegistry(), now: NOW });
    expect(result.ok && result.value.paused).toBe(true);
    expect(result.ok && result.value.expired).toBe(1);
    expect(result.ok && result.value.published).toBe(0);
    expect(await stateOf(oldId)).toBe('expired');
    expect(await stateOf(dueId)).toBe('approved');
  });

  it('does not ask for a run or a read', async () => {
    await pause(db, { by: 'ai', reason: 'stopping', now: NOW });
    const calls: string[] = [];
    const registry = createRegistry();
    await registerJob(registry, 'run', async () => {
      calls.push('run');
      return { ok: true, value: { ok: true } };
    });
    await registerJob(registry, 'read', async () => {
      calls.push('read');
      return { ok: true, value: { ok: true } };
    });

    const runHour = new Date('2026-12-10T04:01:00.000+05:30');
    await tick({ db, registry, now: runHour });
    expect(calls).toEqual([]);
  });
});

describe('the missed run (A22, T3)', () => {
  it('records exactly one line a day, after 05:00 and only when no run started', async () => {
    const at0510 = new Date('2026-12-10T05:10:00.000+05:30');
    const first = await tick({ db, registry: createRegistry(), now: at0510 });
    expect(first.ok && first.value.runMissed).toBe(true);

    const second = await tick({ db, registry: createRegistry(), now: new Date(at0510.getTime() + 5 * MINUTE) });
    expect(second.ok && second.value.runMissed).toBe(false);

    const rows = await db.select().from(activityEntries);
    expect(rows.filter((row) => row.action === 'run_missed')).toHaveLength(1);
  });

  it('says nothing before 05:00', async () => {
    const at0430 = new Date('2026-12-10T04:30:00.000+05:30');
    const check = await runMissedCheck(db, at0430);
    expect(check.shouldRecord).toBe(false);
  });

  it('says nothing when a run did start today', async () => {
    await db.insert(activityEntries).values({
      at: new Date('2026-12-10T04:02:00.000+05:30'),
      actor: 'clock',
      action: 'run_started',
      reason: 'The 04:00 run started.',
    });
    const check = await runMissedCheck(db, new Date('2026-12-10T05:10:00.000+05:30'));
    expect(check.shouldRecord).toBe(false);
  });
});

describe('the 04:00 run', () => {
  it('starts once inside that hour, not on every tick of it', async () => {
    const calls: string[] = [];
    const registry = createRegistry();
    await registerJob(registry, 'run', async () => {
      calls.push('run');
      return { ok: true, value: { ok: true } };
    });

    const at0401 = new Date('2026-12-10T04:01:00.000+05:30');
    await tick({ db, registry, now: at0401 });
    await tick({ db, registry, now: new Date(at0401.getTime() + 5 * MINUTE) });

    expect(calls).toHaveLength(1);
  });
});

describe('pending manufacture across a pause (A27, P3)', () => {
  it('is stored while paused and drained on the first tick after resume', async () => {
    const id = await makeItem({ kind: 'listing' });
    const owner = await ownerSession(db);
    await pause(db, { by: 'ai', reason: 'stopping for the night', now: NOW });

    await storePendingTrigger(db, {
      queueItemId: id,
      decisionId: '00000000-0000-4000-8000-000000000001',
      contentHash: 'hash-1',
      approvedBody: 'the kit',
      format: 'prompt_pack',
      title: 'The Friday Invoice Kit',
      price: 9900,
      brief: 'templates',
      claims: [],
      at: NOW,
    });

    const manufactured: string[] = [];
    const registry = createRegistry();
    await registerJob(registry, 'manufacture', async (payload) => {
      manufactured.push(payload.queueItemId as string);
      return { ok: true, value: { ok: true } };
    });

    const paused = await tick({ db, registry, now: NOW });
    expect(paused.ok && paused.value.drained).toBe(0);
    expect(manufactured).toEqual([]);

    await resume(db, { session: owner, now: NOW });
    const afterResume = await tick({ db, registry, now: new Date(NOW.getTime() + 5 * MINUTE) });

    expect(afterResume.ok && afterResume.value.drained).toBe(1);
    expect(manufactured).toEqual([id]);
    expect(await db.select().from(pendingTriggers)).toHaveLength(0);
  });
});

describe('the hourly read', () => {
  it('calls the read handler at the top of the hour and not again five minutes later', async () => {
    const calls: string[] = [];
    const registry = createRegistry();
    await registerJob(registry, 'read', async () => {
      calls.push('read');
      return { ok: true, value: { ok: true } };
    });

    await tick({ db, registry, now: new Date('2026-12-10T11:01:00.000+05:30') });
    await tick({ db, registry, now: new Date('2026-12-10T11:06:00.000+05:30') });
    expect(calls).toHaveLength(1);
  });
});

describe('what a tick reports', () => {
  it('holds an item whose readiness check fails, and says why', async () => {
    const id = await makeItem();
    await db.update(queueItems).set({ imageRef: null }).where(eq(queueItems.queueItemId, id));

    const result = await tick({ db, registry: publishingRegistry(), now: NOW });
    expect(result.ok && result.value.held).toBe(1);
    expect(await stateOf(id)).toBe('held');
  });

  it('is safe to repeat: a second tick at the same instant writes no second decision', async () => {
    const id = await makeItem();
    const registry = publishingRegistry();
    await tick({ db, registry, now: NOW });
    await tick({ db, registry, now: NOW });

    const rows = await db.select().from(decisions).where(eq(decisions.queueItemId, id));
    expect(rows.filter((row) => row.action === 'publish_ok')).toHaveLength(1);
  });
});

describe('IST arithmetic', () => {
  it('reads the hour and the date the owner sees', () => {
    const parts = istParts(new Date('2026-12-10T04:05:00.000+05:30'));
    expect(parts.hour).toBe(4);
    expect(parts.minute).toBe(5);
    expect(parts.dateKey).toBe('2026-12-10');
  });

  it('turns 23:00 UTC into the next IST morning', () => {
    const parts = istParts(new Date('2026-12-09T23:00:00.000Z'));
    expect(parts.hour).toBe(4);
    expect(parts.minute).toBe(30);
    expect(parts.dateKey).toBe('2026-12-10');
  });
});

describe('approving and ticking end to end', () => {
  it('takes an approved item at its time, exactly once (A5, A9)', async () => {
    const owner = await ownerSession(db);
    const [row] = await db
      .insert(queueItems)
      .values({ kind: 'post', state: 'waiting', body: 'the draft', imageRef: 'r2://x.png', claims: [] })
      .returning({ id: queueItems.queueItemId });
    const id = row!.id;
    const soon = new Date(NOW.getTime() + MINUTE);

    await approve(db, { session: owner, queueItemId: id, scheduledFor: soon, now: NOW });

    const before = await tick({ db, registry: publishingRegistry(), now: NOW });
    expect(before.ok && before.value.published).toBe(0);
    expect(await stateOf(id)).toBe('approved');

    const atTime = await tick({ db, registry: publishingRegistry(), now: new Date(soon.getTime() + 30_000) });
    expect(atTime.ok && atTime.value.published).toBe(1);
    expect(await stateOf(id)).toBe('published');
  });
});

describe('the conductor surface (§5b)', () => {
  it('triggerManufacture fires the registered handler once', async () => {
    const id = await makeItem({ kind: 'listing' });
    const fired: string[] = [];
    const registry = createRegistry();
    await registerJob(registry, 'manufacture', async (payload) => {
      fired.push(payload.queueItemId as string);
      return { ok: true, value: { ok: true } };
    });

    const result = await triggerManufacture(db, { registry, queueItemId: id, now: NOW });
    expect(result.ok && result.value.fired).toBe(true);
    expect(fired).toEqual([id]);
  });

  it('triggerManufacture does nothing while paused, so the caller stores the trigger', async () => {
    const id = await makeItem({ kind: 'listing' });
    await pause(db, { by: 'ai', reason: 'stopped', now: NOW });
    const registry = createRegistry();
    await registerJob(registry, 'manufacture', async () => ({ ok: true, value: { ok: true } }));

    const result = await triggerManufacture(db, { registry, queueItemId: id, now: NOW });
    expect(result.ok && result.value.fired).toBe(false);
  });

  it('triggerManufacture does nothing with no handler registered', async () => {
    const id = await makeItem({ kind: 'listing' });
    const result = await triggerManufacture(db, { registry: createRegistry(), queueItemId: id, now: NOW });
    expect(result.ok && result.value.fired).toBe(false);
  });

  it('startRun calls the run handler and records one line, and refuses while paused', async () => {
    const calls: string[] = [];
    const registry = createRegistry();
    await registerJob(registry, 'run', async (payload) => {
      calls.push(payload.trigger as string);
      return { ok: true, value: { ok: true } };
    });

    const started = await startRun(db, { registry, trigger: 'on_demand', now: NOW });
    expect(started.ok && started.value.started).toBe(true);
    expect(calls).toEqual(['on_demand']);

    const lines = await db.select().from(activityEntries);
    expect(lines.filter((line) => line.action === 'run_started')).toHaveLength(1);

    await pause(db, { by: 'ai', reason: 'stopped', now: NOW });
    const refused = await startRun(db, { registry, trigger: 'on_demand', now: NOW });
    expect(refused.ok && refused.value.started).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it('a maintenance pass expires and misses without publishing anything', async () => {
    const old = await makeItem({ state: 'waiting', scheduledFor: null, createdAt: new Date(NOW.getTime() - 3 * 24 * HOUR) });
    const late = await makeItem({ scheduledFor: new Date(NOW.getTime() - 2 * HOUR) });

    const result = await maintenancePass(db, NOW);
    expect(result.ok && result.value.expired).toBe(1);
    expect(result.ok && result.value.missed).toBe(1);
    expect(await stateOf(old)).toBe('expired');
    expect(await stateOf(late)).toBe('missed');
  });
});

describe('C11 at the publish moment (R-01, §3 "guardrail refuses at publish")', () => {
  it('holds a draft that breaks a rule instead of publishing it, and records the finding', async () => {
    const id = await makeItem({ body: 'You can make a guaranteed ₹50,000 in 30 days with this routine.' });
    let called = 0;
    const registry = createRegistry();
    await registerJob(registry, 'publish', async () => {
      called += 1;
      return { ok: true, value: { ok: true } };
    });

    const result = await tick({ db, registry, now: NOW });
    expect(result.ok).toBe(true);
    expect(result.ok && result.value.held).toBe(1);
    expect(result.ok && result.value.published).toBe(0);

    // Held, with the rule named the way §3 spells it.
    expect(await stateOf(id)).toBe('held');
    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
    expect(item?.errorMessage).toBe('refused at publish: R2');

    // The platform was never called.
    expect(called).toBe(0);

    // And the refusal is a finding naming the moment.
    const rows = await db.select().from(findings).where(eq(findings.subjectRef, id));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.moment).toBe('publish');
    expect(rows[0]?.rule).toBe('R2');

    // The schedule was not consumed: a held item can be re-timed.
    expect(item?.scheduleConsumed).toBe(false);
  });

  it('lets a clean draft through the same gate', async () => {
    const id = await makeItem({ body: 'A late invoice is a cash-flow problem, not a client problem.' });
    const result = await tick({ db, registry: publishingRegistry(), now: NOW });
    expect(result.ok && result.value.published).toBe(1);
    expect(await stateOf(id)).toBe('published');
    expect(await db.select().from(findings)).toHaveLength(0);
  });
});

describe('a publish handler that gives no answer (R-02)', () => {
  it('records an unknown outcome, not a retry, when the handler throws after posting', async () => {
    const id = await makeItem();
    const registry = createRegistry();
    await registerJob(registry, 'publish', async () => {
      // The post went out, then the process died before C2.
      throw new Error('the connection dropped after the call');
    });

    const result = await tick({ db, registry, now: NOW });
    expect(result.ok && result.value.published).toBe(1);

    expect(await stateOf(id)).toBe('unknown');
    const rows = await db.select().from(decisions).where(eq(decisions.queueItemId, id));
    const unknowns = rows.filter((row) => row.action === 'publish_unknown');
    expect(unknowns).toHaveLength(1);
    // Never a retryable failure: acting on this would post twice.
    expect(rows.filter((row) => row.action === 'publish_failed')).toHaveLength(0);
  });

  it('records an unknown outcome when the handler returns a failure without reporting', async () => {
    const id = await makeItem();
    const registry = createRegistry();
    await registerJob(registry, 'publish', async () => failWith('PLATFORM_500', 'Instagram said no.', true));

    await tick({ db, registry, now: NOW });

    // A reported 5xx that never reached C2 is still "we do not know".
    expect(await stateOf(id)).toBe('unknown');
  });

  it('absorbs the handler that did report, rather than overwriting it', async () => {
    const id = await makeItem();
    const registry = publishingRegistry();
    await tick({ db, registry, now: NOW });

    expect(await stateOf(id)).toBe('published');
    const rows = await db.select().from(decisions).where(eq(decisions.queueItemId, id));
    expect(rows.filter((row) => row.action === 'publish_ok')).toHaveLength(1);
    expect(rows.filter((row) => row.action === 'publish_unknown')).toHaveLength(0);
  });
});

describe('the order of the passes (R-03, §5b)', () => {
  it('runs startRun, then the drain, then the consume, then the publish, then the read', async () => {
    const runHour = new Date('2026-12-10T04:01:00.000+05:30');
    const id = await makeItem({ scheduledFor: new Date(runHour.getTime() - MINUTE) });
    const listing = await makeItem({ kind: 'listing', scheduledFor: null, state: 'approved' });

    await storePendingTrigger(db, {
      queueItemId: listing,
      decisionId: '00000000-0000-4000-8000-000000000001',
      contentHash: 'hash-order',
      approvedBody: 'the kit',
      format: 'prompt_pack',
      title: 'The Friday Invoice Kit',
      price: 9900,
      brief: 'templates',
      claims: [],
      at: NOW,
    });

    const order: string[] = [];
    let stateWhenRunCalled: string | null = null;
    const registry = createRegistry();

    await registerJob(registry, 'run', async () => {
      order.push('run');
      // The item must not have been consumed yet: the run comes first.
      stateWhenRunCalled = await stateOf(id);
      return { ok: true, value: { ok: true } };
    });
    await registerJob(registry, 'manufacture', async () => {
      order.push('manufacture');
      return { ok: true, value: { ok: true } };
    });
    await registerJob(registry, 'publish', async (payload) => {
      order.push('publish');
      await recordPublishResult(db, {
        queueItemId: (payload.item as { queueItemId: string }).queueItemId,
        attemptId: payload.attemptId as string,
        ok: true,
        platformPostId: 'ig-post-1',
        at: runHour,
      });
      return { ok: true, value: { ok: true } };
    });
    await registerJob(registry, 'read', async () => {
      order.push('read');
      return { ok: true, value: { ok: true } };
    });

    const result = await tick({ db, registry, now: runHour });
    expect(result.ok).toBe(true);

    expect(order).toEqual(['run', 'manufacture', 'publish', 'read']);
    expect(stateWhenRunCalled).toBe('approved');
    expect(await stateOf(id)).toBe('published');
    // The run's own line is written before the publish decision.
    const lines = await db.select().from(activityEntries);
    expect(lines.filter((line) => line.action === 'run_started')).toHaveLength(1);
  });

  it('calls missed_run where checkRunMissed sits — before the run and the drain', async () => {
    const at0510 = new Date('2026-12-10T05:10:00.000+05:30');
    const order: string[] = [];
    const registry = createRegistry();
    await registerJob(registry, 'missed_run', async () => {
      order.push('missed_run');
      return { ok: true, value: { ok: true } };
    });
    await registerJob(registry, 'read', async () => {
      order.push('read');
      return { ok: true, value: { ok: true } };
    });

    const result = await tick({ db, registry, now: at0510 });
    expect(result.ok && result.value.runMissed).toBe(true);
    // 05:10 is past the read's five-minute window, so only the missed run fires.
    expect(order).toEqual(['missed_run']);
  });
});

describe('the pause fails closed (R-09)', () => {
  it('treats an unreadable pause state as paused, and does no work', async () => {
    const id = await makeItem();
    let called = 0;
    const registry = createRegistry();
    await registerJob(registry, 'publish', async () => {
      called += 1;
      return { ok: true, value: { ok: true } };
    });

    const result = await tick({
      db,
      registry,
      now: NOW,
      readPause: async () => failWith('DB_UNAVAILABLE', 'the settings could not be read', true),
    });

    expect(result.ok).toBe(true);
    expect(result.ok && result.value.paused).toBe(true);
    expect(result.ok && result.value.published).toBe(0);
    expect(called).toBe(0);
    // Nothing consumed, nothing moved.
    expect(await stateOf(id)).toBe('approved');
  });

  it('still runs maintenance when the pause state is unreadable', async () => {
    const old = await makeItem({ state: 'waiting', scheduledFor: null, createdAt: new Date(NOW.getTime() - 3 * 24 * HOUR) });

    const result = await tick({
      db,
      registry: createRegistry(),
      now: NOW,
      readPause: async () => failWith('DB_UNAVAILABLE', 'the settings could not be read', true),
    });

    expect(result.ok && result.value.paused).toBe(true);
    expect(result.ok && result.value.expired).toBe(1);
    expect(await stateOf(old)).toBe('expired');
  });

  it('startRun does not start a run when the pause cannot be read', async () => {
    const calls: string[] = [];
    const registry = createRegistry();
    await registerJob(registry, 'run', async () => {
      calls.push('run');
      return { ok: true, value: { ok: true } };
    });

    const started = await startRun(db, {
      registry,
      trigger: 'on_demand',
      now: NOW,
      readPause: async () => failWith('DB_UNAVAILABLE', 'the settings could not be read', true),
    });

    expect(started.ok && started.value.started).toBe(false);
    expect(calls).toEqual([]);

    // No run line either: the clock did nothing at all.
    const lines = await db.select().from(activityEntries);
    expect(lines.filter((line) => line.action === 'run_started')).toHaveLength(0);
  });

  it('triggerManufacture does not manufacture when the pause cannot be read', async () => {
    const id = await makeItem({ kind: 'listing' });
    const manufactured: string[] = [];
    const registry = createRegistry();
    await registerJob(registry, 'manufacture', async (payload) => {
      manufactured.push(payload.queueItemId as string);
      return { ok: true, value: { ok: true } };
    });

    const fired = await triggerManufacture(db, {
      registry,
      queueItemId: id,
      now: NOW,
      readPause: async () => failWith('DB_UNAVAILABLE', 'the settings could not be read', true),
    });

    expect(fired.ok && fired.value.fired).toBe(false);
    expect(manufactured).toEqual([]);
  });

  it('the same two still act when the pause is readable and off', async () => {
    const id = await makeItem({ kind: 'listing' });
    const calls: string[] = [];
    const registry = createRegistry();
    await registerJob(registry, 'run', async () => {
      calls.push('run');
      return { ok: true, value: { ok: true } };
    });
    await registerJob(registry, 'manufacture', async () => {
      calls.push('manufacture');
      return { ok: true, value: { ok: true } };
    });

    const started = await startRun(db, { registry, trigger: 'on_demand', now: NOW });
    const fired = await triggerManufacture(db, { registry, queueItemId: id, now: NOW });

    expect(started.ok && started.value.started).toBe(true);
    expect(fired.ok && fired.value.fired).toBe(true);
    expect(calls).toEqual(['run', 'manufacture']);
  });
});

describe('a held listing and its manufacture (A19, A26)', () => {
  it('re-fires manufacture on re-time, and publishes once the buy link exists', async () => {
    const owner = await ownerSession(db);
    const id = await makeItem({ kind: 'listing', body: 'the kit', scheduledFor: null });

    // A19: a refused manufacture holds the listing.
    await hold(db, { queueItemId: id, reason: 'refused at manufacture: R2', at: NOW });
    expect(await stateOf(id)).toBe('held');

    // A19: re-timing it fires manufacture exactly once.
    let manufactured = 0;
    const registry = createRegistry();
    await registerJob(registry, 'manufacture', async () => {
      manufactured += 1;
      return { ok: true, value: { ok: true } };
    });
    const retimed = await reapprove(db, {
      session: owner,
      queueItemId: id,
      scheduledFor: new Date(NOW.getTime() + MINUTE),
      now: NOW,
      triggerManufacture: async (queueItemId) => triggerManufacture(db, { registry, queueItemId, now: NOW }),
    });
    expect(retimed.ok && retimed.value.manufactureFired).toBe(true);
    expect(manufactured).toBe(1);
    expect(await stateOf(id)).toBe('approved');

    // With no buy link yet, the publish path holds it rather than publishing it.
    const beforeLink = await tick({ db, registry: publishingRegistry(), now: new Date(NOW.getTime() + 2 * MINUTE) });
    expect(beforeLink.ok && beforeLink.value.held).toBe(1);
    expect(await stateOf(id)).toBe('held');

    // A26: once the product record has the buy link, it publishes.
    await recordProduct(db, {
      queueItemId: id,
      productId: 'prod-a26',
      fileRef: 'r2://kit.pdf',
      buyUrl: 'https://example.org/buy/kit',
      title: 'The Friday Invoice Kit',
      format: 'prompt_pack',
      price: 9900,
      guardrailPassed: true,
    });
    await reapprove(db, {
      session: owner,
      queueItemId: id,
      scheduledFor: new Date(NOW.getTime() + MINUTE),
      now: NOW,
    });
    expect(await stateOf(id)).toBe('approved');
    expect(await db.select().from(products)).toHaveLength(1);

    const afterLink = await tick({ db, registry: publishingRegistry(), now: new Date(NOW.getTime() + 2 * MINUTE) });
    expect(afterLink.ok && afterLink.value.published).toBe(1);
    expect(await stateOf(id)).toBe('published');
  });
});
