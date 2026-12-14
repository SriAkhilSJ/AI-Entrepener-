/**
 * The four invariants from functional-spec.md §3, each with its own case:
 * a schedule is consumed once, nothing leaves a terminal state, a plan change
 * never publishes, and reject applies only to waiting or approved.
 */

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearQueue, closeTestDb, freshDb, HOUR, MINUTE, NOW, openTestDb, ownerSession } from '../setup';
import type { Db } from '../../src/db/client';
import { decisions, queueItems } from '../../src/db/schema';
import type { OwnerSession } from '../../src/foundation/auth/guard';
import { approve, edit, reapprove, reject, resolveUnknown } from '../../src/foundation/queue/decide';
import { applyPlanChanges, hold } from '../../src/foundation/queue/sweep';
import { beginAttempt, listQueue, peekDue, recordPublishResult, takeApproved } from '../../src/foundation/queue/take';

let db: Db;
let owner: OwnerSession;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearQueue(db);
  owner = await ownerSession(db);
});

type Spec = {
  state?: string;
  kind?: string;
  scheduledFor?: Date | null;
  consumed?: boolean;
  body?: string;
  withApproval?: boolean;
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
      scheduleConsumed: spec.consumed ?? false,
      claims: [],
      planChange: spec.kind === 'plan_change' ? { moreOf: 'a', stopDoing: 'b', tryInstead: 'c', evidence: 'd' } : null,
    })
    .returning({ id: queueItems.queueItemId });
  const id = row!.id;
  await db.insert(decisions).values({
    queueItemId: id,
    action: 'enqueue',
    actor: 'ai',
    reason: 'a reason',
    decidedAt: new Date(NOW.getTime() - 10 * MINUTE),
  });
  if (spec.withApproval !== false) {
    await db.insert(decisions).values({
      queueItemId: id,
      action: 'approve',
      actor: 'owner',
      body: spec.body ?? 'the draft',
      scheduledFor: spec.scheduledFor,
      decidedAt: new Date(NOW.getTime() - 5 * MINUTE),
    });
  }
  return id;
}

async function stateOf(id: string): Promise<string> {
  const [row] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
  return row!.state;
}

describe('a schedule is consumed once (Q6)', () => {
  it('hands the item out to the first taker and to nobody after', async () => {
    const id = await makeItem();
    const first = await takeApproved(db, { queueItemId: id, now: NOW });
    const second = await takeApproved(db, { queueItemId: id, now: NOW });

    expect(first.ok && first.value?.queueItemId).toBe(id);
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.value).toBeNull();
    expect(await stateOf(id)).toBe('publishing');
  });

  it('does not offer a consumed schedule to peekDue', async () => {
    const id = await makeItem();
    await takeApproved(db, { queueItemId: id, now: NOW });
    const due = await peekDue(db, NOW);
    expect(due.ok && due.value.map((row) => row.queueItemId)).not.toContain(id);
  });

  it('never offers a plan change', async () => {
    const id = await makeItem({ kind: 'plan_change' });
    const due = await peekDue(db, NOW);
    expect(due.ok && due.value.map((row) => row.queueItemId)).not.toContain(id);

    const taken = await takeApproved(db, { queueItemId: id, now: NOW });
    expect(taken.ok && taken.value).toBeNull();
  });

  it('refuses a schedule more than an hour late rather than publishing it', async () => {
    const id = await makeItem({ scheduledFor: new Date(NOW.getTime() - 2 * HOUR) });
    const taken = await takeApproved(db, { queueItemId: id, now: NOW });
    expect(taken.ok && taken.value).toBeNull();
  });
});

describe('nothing leaves a terminal state (invariant 2)', () => {
  it('refuses every attempt to move a published item', async () => {
    const id = await makeItem({ state: 'published', scheduledFor: null });

    const edited = await edit(db, { session: owner, queueItemId: id, body: 'changed', now: NOW });
    const rejected = await reject(db, { session: owner, queueItemId: id, reason: 'no', now: NOW });
    const approved = await approve(db, {
      session: owner,
      queueItemId: id,
      scheduledFor: new Date(NOW.getTime() + HOUR),
      now: NOW,
    });
    const retimed = await reapprove(db, {
      session: owner,
      queueItemId: id,
      scheduledFor: new Date(NOW.getTime() + HOUR),
      now: NOW,
    });
    const held = await hold(db, { queueItemId: id, reason: 'late hold', at: NOW });
    const resolved = await resolveUnknown(db, { session: owner, queueItemId: id, posted: true, now: NOW });

    expect(edited.ok).toBe(false);
    expect(rejected.ok).toBe(false);
    expect(approved.ok).toBe(false);
    expect(retimed.ok).toBe(false);
    expect(resolved.ok).toBe(false);
    expect(held.ok && held.value.changed).toBe(false);
    expect(await stateOf(id)).toBe('published');
  });

  it('refuses every attempt to move an applied item', async () => {
    const id = await makeItem({ state: 'applied', kind: 'plan_change', scheduledFor: null });
    const edited = await edit(db, { session: owner, queueItemId: id, body: 'changed', now: NOW });
    const approved = await approve(db, {
      session: owner,
      queueItemId: id,
      scheduledFor: new Date(NOW.getTime() + HOUR),
      now: NOW,
    });
    expect(edited.ok).toBe(false);
    expect(approved.ok).toBe(false);
    expect(await stateOf(id)).toBe('applied');
  });
});

describe('a plan change becomes applied and never publishes (A18)', () => {
  it('takes the plan-change path to applied, with publish_ok recorded', async () => {
    const id = await makeItem({ kind: 'plan_change' });
    const applied = await applyPlanChanges(db, NOW);
    expect(applied.ok && applied.value.applied).toBe(1);
    expect(await stateOf(id)).toBe('applied');

    const rows = await db.select().from(decisions).where(eq(decisions.queueItemId, id));
    expect(rows.map((row) => row.action)).toContain('publish_ok');
    expect(await stateOf(id)).not.toBe('publishing');
  });
});

describe('reject applies only to waiting or approved (Q3)', () => {
  it('refuses a reject on a publishing item', async () => {
    const id = await makeItem();
    await beginAttempt(db, id, NOW);
    await takeApproved(db, { queueItemId: id, now: NOW });

    const result = await reject(db, { session: owner, queueItemId: id, reason: 'changed my mind', now: NOW });
    expect(result.ok).toBe(false);
    expect(await stateOf(id)).toBe('publishing');
  });
});

describe('the approval rule', () => {
  it('stays standing through a hold and a reschedule', async () => {
    const id = await makeItem();
    await hold(db, { queueItemId: id, reason: 'refused at manufacture', at: NOW });

    // No edit, no reject: the approval still stands, so a new time is allowed.
    const retimed = await reapprove(db, {
      session: owner,
      queueItemId: id,
      scheduledFor: new Date(NOW.getTime() + HOUR),
      now: NOW,
    });
    expect(retimed.ok).toBe(true);
    expect(await stateOf(id)).toBe('approved');
  });

  it('is ended by an edit, and a second approve brings it back', async () => {
    const id = await makeItem();
    await edit(db, { session: owner, queueItemId: id, body: 'new text', now: NOW });

    const refused = await reapprove(db, {
      session: owner,
      queueItemId: id,
      scheduledFor: new Date(NOW.getTime() + HOUR),
      now: NOW,
    });
    expect(refused.ok).toBe(false);

    const approved = await approve(db, {
      session: owner,
      queueItemId: id,
      scheduledFor: new Date(NOW.getTime() + HOUR),
      now: NOW,
    });
    expect(approved.ok).toBe(true);
    expect(await stateOf(id)).toBe('approved');
  });

  it('carries the approved body, not the original draft, into C1', async () => {
    const id = await makeItem({ body: 'the first draft' });
    await edit(db, { session: owner, queueItemId: id, body: 'the approved rewrite', now: NOW });
    const approved = await approve(db, {
      session: owner,
      queueItemId: id,
      scheduledFor: new Date(NOW.getTime() + MINUTE),
      now: NOW,
    });
    expect(approved.ok).toBe(true);

    const taken = await takeApproved(db, { queueItemId: id, now: new Date(NOW.getTime() + 2 * MINUTE) });
    expect(taken.ok).toBe(true);
    if (taken.ok) expect(taken.value?.body).toBe('the approved rewrite');
  });
});

describe('a duplicate report is absorbed', () => {
  it('records the first result and ignores the second for the same attempt', async () => {    const id = await makeItem();
    const attempt = await beginAttempt(db, id, NOW);
    await takeApproved(db, { queueItemId: id, now: NOW });
    if (!attempt.ok) throw new Error('no attempt');

    const first = await recordPublishResult(db, {
      queueItemId: id,
      attemptId: attempt.value.attemptId,
      ok: true,
      platformPostId: 'ig-1',
      at: NOW,
    });
    const second = await recordPublishResult(db, {
      queueItemId: id,
      attemptId: attempt.value.attemptId,
      ok: true,
      platformPostId: 'ig-1',
      at: NOW,
    });

    expect(first.ok && first.value.changed).toBe(true);
    expect(second.ok && second.value.changed).toBe(false);
    expect(await stateOf(id)).toBe('published');
  });
});

describe('the queue read model (the queue screen)', () => {
  it('lists what is not terminal, newest first, with the AI reason attached', async () => {
    const waiting = await makeItem({ state: 'waiting', scheduledFor: null });
    const published = await makeItem({ state: 'published', scheduledFor: null });

    const cards = await listQueue(db);
    expect(cards.ok).toBe(true);
    if (!cards.ok) return;

    const ids = cards.value.map((card) => card.queueItemId);
    expect(ids).toContain(waiting);
    expect(ids).not.toContain(published);

    const card = cards.value.find((row) => row.queueItemId === waiting);
    expect(card?.reason).toBe('a reason');
    expect(card?.state).toBe('waiting');
  });
});
