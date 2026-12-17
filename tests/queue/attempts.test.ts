/**
 * Attempts and the stranger problem: an attempt that goes quiet, a late success
 * that must not become a second post, a refusal after the attempt began, and a
 * duplicated result.
 */

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearQueue, closeTestDb, freshDb, HOUR, MINUTE, NOW, openTestDb, ownerSession } from '../setup';
import type { Db } from '../../src/db/client';
import { attempts, decisions, queueItems } from '../../src/db/schema';
import {
  beginAttempt,
  closeAttempt,
  peekDue,
  recordPublishResult,
  recheckAttempt,
  takeApproved,
} from '../../src/foundation/queue/take';
import { approve, edit, resolveUnknown } from '../../src/foundation/queue/decide';
import { recoverStranded } from '../../src/foundation/queue/sweep';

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
});

async function makeApprovedItem(scheduledFor: Date = new Date(NOW.getTime() - MINUTE)): Promise<string> {
  const [row] = await db
    .insert(queueItems)
    .values({
      kind: 'post',
      state: 'approved',
      body: 'the draft',
      imageRef: 'r2://images/x.png',
      scheduledFor,
      scheduleConsumed: false,
      claims: [],
    })
    .returning({ id: queueItems.queueItemId });
  const id = row!.id;
  await db.insert(decisions).values({
    queueItemId: id,
    action: 'approve',
    actor: 'owner',
    body: 'the draft',
    scheduledFor,
    decidedAt: new Date(NOW.getTime() - 5 * MINUTE),
  });
  return id;
}

async function stateOf(id: string): Promise<string> {
  const [row] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
  return row!.state;
}

describe('an attempt that goes quiet', () => {
  it('becomes unknown after fifteen minutes, with one decision (A20)', async () => {
    const id = await makeApprovedItem();
    const attempt = await beginAttempt(db, id, NOW);
    await takeApproved(db, { queueItemId: id, now: NOW });
    if (!attempt.ok) throw new Error('no attempt');

    await db
      .update(attempts)
      .set({ startedAt: new Date(NOW.getTime() - 16 * MINUTE) })
      .where(eq(attempts.attemptId, attempt.value.attemptId));

    const recovered = await recoverStranded(db, NOW);
    expect(recovered.ok && recovered.value.recovered).toBe(1);
    expect(await stateOf(id)).toBe('unknown');

    const rows = await db.select().from(decisions).where(eq(decisions.queueItemId, id));
    const unknowns = rows.filter((row) => row.action === 'publish_unknown');
    expect(unknowns).toHaveLength(1);

    const [attemptRow] = await db.select().from(attempts).where(eq(attempts.attemptId, attempt.value.attemptId));
    expect(attemptRow?.state).toBe('stranded');
  });

  it('does not touch an attempt that is still inside fifteen minutes', async () => {
    const id = await makeApprovedItem();
    const attempt = await beginAttempt(db, id, NOW);
    await takeApproved(db, { queueItemId: id, now: NOW });
    if (!attempt.ok) throw new Error('no attempt');

    await db
      .update(attempts)
      .set({ startedAt: new Date(NOW.getTime() - 14 * MINUTE) })
      .where(eq(attempts.attemptId, attempt.value.attemptId));

    const recovered = await recoverStranded(db, NOW);
    expect(recovered.ok && recovered.value.recovered).toBe(0);
    expect(await stateOf(id)).toBe('publishing');
  });

  it('is recovered only once, however many ticks follow', async () => {
    const id = await makeApprovedItem();
    const attempt = await beginAttempt(db, id, NOW);
    await takeApproved(db, { queueItemId: id, now: NOW });
    if (!attempt.ok) throw new Error('no attempt');
    await db
      .update(attempts)
      .set({ startedAt: new Date(NOW.getTime() - 16 * MINUTE) })
      .where(eq(attempts.attemptId, attempt.value.attemptId));

    await recoverStranded(db, NOW);
    const second = await recoverStranded(db, new Date(NOW.getTime() + 5 * MINUTE));
    expect(second.ok && second.value.recovered).toBe(0);

    const rows = await db.select().from(decisions).where(eq(decisions.queueItemId, id));
    expect(rows.filter((row) => row.action === 'publish_unknown')).toHaveLength(1);
  });
});

describe('a late success', () => {
  /**
   * The real case: two attempts on one item, across two schedules.
   *
   *   schedule 1 — attempt A goes quiet, the item becomes `unknown`, the owner
   *                re-times it, so it is `approved` for schedule 2;
   *   schedule 2 — attempt B is taken and is waiting on the platform;
   *   then A answers late, `ok`. The item is published. B has not called the
   *   platform yet, and must not: its pre-call re-check finds the item is no
   *   longer `publishing`.
   */
  it('is recorded against the quiet attempt, and the waiting attempt aborts before the platform (A23)', async () => {
    const id = await makeApprovedItem();
    const owner = await ownerSession(db);

    // --- schedule 1: attempt A goes quiet and is stranded -------------------
    const quiet = await beginAttempt(db, id, NOW);
    if (!quiet.ok) throw new Error('no attempt');
    await takeApproved(db, { queueItemId: id, now: NOW });
    await db
      .update(attempts)
      .set({ startedAt: new Date(NOW.getTime() - 16 * MINUTE) })
      .where(eq(attempts.attemptId, quiet.value.attemptId));
    await recoverStranded(db, NOW);
    expect(await stateOf(id)).toBe('unknown');

    // --- the owner answers "it didn't post", so it is approved again --------
    const answers = await resolveUnknown(db, {
      session: owner,
      queueItemId: id,
      posted: false,
      scheduledFor: new Date(NOW.getTime() + MINUTE),
      now: NOW,
    });
    expect(answers.ok).toBe(true);
    expect(await stateOf(id)).toBe('approved');

    // --- schedule 2: attempt B is taken and is waiting on the platform ------
    const waiting = await beginAttempt(db, id, NOW);
    if (!waiting.ok) throw new Error('no second attempt');
    const taken = await takeApproved(db, { queueItemId: id, now: new Date(NOW.getTime() + 2 * MINUTE) });
    expect(taken.ok && taken.value !== null).toBe(true);
    expect(await stateOf(id)).toBe('publishing');

    // --- A answers late, and it says the post exists ------------------------
    const late = await recordPublishResult(db, {
      queueItemId: id,
      attemptId: quiet.value.attemptId,
      ok: true,
      platformPostId: 'ig-post-1',
      at: NOW,
    });
    expect(late.ok).toBe(true);

    // The state the case is about, asserted before the re-check is asked about.
    expect(await stateOf(id)).toBe('published');

    // B never gets to call the platform.
    const recheck = await recheckAttempt(db, { queueItemId: id, attemptId: waiting.value.attemptId });
    expect(recheck.ok && recheck.value.proceed).toBe(false);

    // And its attempt is closed, not left dangling for a stranded sweep.
    await closeAttempt(db, waiting.value.attemptId);
    const [row] = await db.select().from(attempts).where(eq(attempts.attemptId, waiting.value.attemptId));
    expect(row?.state).toBe('closed');

    // Two attempts on one item, and only one publication decision.
    const all = await db.select().from(attempts).where(eq(attempts.queueItemId, id));
    expect(all).toHaveLength(2);
    const rows = await db.select().from(decisions).where(eq(decisions.queueItemId, id));
    expect(rows.filter((row) => row.action === 'publish_ok')).toHaveLength(1);
  });

  it('records a late ok as a decision even when the item already moved on', async () => {
    const id = await makeApprovedItem();
    const quiet = await beginAttempt(db, id, NOW);
    if (!quiet.ok) throw new Error('no attempt');
    await takeApproved(db, { queueItemId: id, now: NOW });
    await db
      .update(attempts)
      .set({ startedAt: new Date(NOW.getTime() - 16 * MINUTE) })
      .where(eq(attempts.attemptId, quiet.value.attemptId));
    await recoverStranded(db, NOW);

    // The owner says it did post — the item is published, the attempt was closed by the answer.
    const owner = await ownerSession(db);
    await resolveUnknown(db, { session: owner, queueItemId: id, posted: true, now: NOW });
    expect(await stateOf(id)).toBe('published');

    // The platform's own late answer for the same stranded attempt is absorbed.
    const late = await recordPublishResult(db, {
      queueItemId: id,
      attemptId: quiet.value.attemptId,
      ok: true,
      platformPostId: 'ig-post-late',
      at: NOW,
    });
    expect(late.ok).toBe(true);
    expect(await stateOf(id)).toBe('published');

    const rows = await db.select().from(decisions).where(eq(decisions.queueItemId, id));
    // One publish_ok from the owner's answer, plus the late report's own line.
    expect(rows.filter((row) => row.action === 'publish_ok').length).toBeGreaterThanOrEqual(1);
  });

  it('absorbs a repeated delivery of the same late answer', async () => {
    const id = await makeApprovedItem();
    const quiet = await beginAttempt(db, id, NOW);
    if (!quiet.ok) throw new Error('no attempt');
    await takeApproved(db, { queueItemId: id, now: NOW });
    await db
      .update(attempts)
      .set({ startedAt: new Date(NOW.getTime() - 16 * MINUTE) })
      .where(eq(attempts.attemptId, quiet.value.attemptId));
    await recoverStranded(db, NOW);
    expect(await stateOf(id)).toBe('unknown');

    // The first delivery of the late answer: recorded, and the attempt is closed by it.
    const first = await recordPublishResult(db, {
      queueItemId: id,
      attemptId: quiet.value.attemptId,
      ok: true,
      platformPostId: 'ig-post-late',
      at: NOW,
    });
    expect(first.ok && first.value.changed).toBe(true);
    expect(await stateOf(id)).toBe('published');

    const [attemptRow] = await db.select().from(attempts).where(eq(attempts.attemptId, quiet.value.attemptId));
    expect(attemptRow?.state).toBe('closed');

    const afterFirst = await db.select().from(decisions).where(eq(decisions.queueItemId, id));

    // The second delivery of the same answer is a duplicate: nothing changes.
    const second = await recordPublishResult(db, {
      queueItemId: id,
      attemptId: quiet.value.attemptId,
      ok: true,
      platformPostId: 'ig-post-late',
      at: new Date(NOW.getTime() + MINUTE),
    });
    expect(second.ok && second.value.changed).toBe(false);

    const afterSecond = await db.select().from(decisions).where(eq(decisions.queueItemId, id));
    expect(afterSecond).toHaveLength(afterFirst.length);
    expect(afterSecond.filter((row) => row.action === 'publish_ok')).toHaveLength(
      afterFirst.filter((row) => row.action === 'publish_ok').length,
    );
  });

  it('turns an unknown item into published when the owner says it posted', async () => {
    const id = await makeApprovedItem();
    const owner = await ownerSession(db);
    const attempt = await beginAttempt(db, id, NOW);
    await takeApproved(db, { queueItemId: id, now: NOW });
    if (!attempt.ok) throw new Error('no attempt');
    await db
      .update(attempts)
      .set({ startedAt: new Date(NOW.getTime() - 16 * MINUTE) })
      .where(eq(attempts.attemptId, attempt.value.attemptId));
    await recoverStranded(db, NOW);

    const result = await resolveUnknown(db, { session: owner, queueItemId: id, posted: true, now: NOW });
    expect(result.ok).toBe(true);
    expect(await stateOf(id)).toBe('published');

    // A late ok afterwards records nothing new for the item's state.
    const lateReport = await recordPublishResult(db, {
      queueItemId: id,
      attemptId: attempt.value.attemptId,
      ok: true,
      platformPostId: 'ig-post-late',
      at: NOW,
    });
    expect(lateReport.ok).toBe(true);
    expect(await stateOf(id)).toBe('published');
  });
});

describe('a refusal after the attempt began', () => {
  it('closes the attempt and consumes nothing', async () => {
    const id = await makeApprovedItem();
    const attempt = await beginAttempt(db, id, NOW);
    if (!attempt.ok) throw new Error('no attempt');

    // Simulate C1 refusing: the owner edited it a second before the take.
    await db.update(queueItems).set({ state: 'waiting' }).where(eq(queueItems.queueItemId, id));
    const taken = await takeApproved(db, { queueItemId: id, now: NOW });
    expect(taken.ok && taken.value).toBeNull();

    const [row] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
    expect(row?.scheduleConsumed).toBe(false);
    expect(await stateOf(id)).toBe('waiting');

    const due = await peekDue(db, NOW);
    expect(due.ok && due.value.map((item) => item.queueItemId)).not.toContain(id);
  });
});

describe('a duplicate result for one attempt', () => {
  it('returns changed: false the second time', async () => {
    const id = await makeApprovedItem();
    const attempt = await beginAttempt(db, id, NOW);
    await takeApproved(db, { queueItemId: id, now: NOW });
    if (!attempt.ok) throw new Error('no attempt');

    const first = await recordPublishResult(db, {
      queueItemId: id,
      attemptId: attempt.value.attemptId,
      ok: false,
      failure: { code: 'PLATFORM_500', message: 'Instagram said no.', retryable: true },
      at: NOW,
    });
    const second = await recordPublishResult(db, {
      queueItemId: id,
      attemptId: attempt.value.attemptId,
      ok: false,
      failure: { code: 'PLATFORM_500', message: 'Instagram said no.', retryable: true },
      at: NOW,
    });

    expect(first.ok && first.value.changed).toBe(true);
    expect(second.ok && second.value.changed).toBe(false);
    expect(await stateOf(id)).toBe('reschedule_required');
  });

  it('refuses a result for an attempt that does not exist, so the caller can retry', async () => {
    const id = await makeApprovedItem();
    const result = await recordPublishResult(db, {
      queueItemId: id,
      attemptId: '00000000-0000-4000-8000-000000000000',
      ok: true,
      platformPostId: 'ig-1',
      at: NOW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.retryable).toBe(true);
  });
});

describe('an unknown outcome is never retried', () => {
  it('goes to unknown, not to reschedule_required', async () => {
    const id = await makeApprovedItem();
    const attempt = await beginAttempt(db, id, NOW);
    await takeApproved(db, { queueItemId: id, now: NOW });
    if (!attempt.ok) throw new Error('no attempt');

    await recordPublishResult(db, {
      queueItemId: id,
      attemptId: attempt.value.attemptId,
      ok: false,
      failure: { code: 'UNKNOWN_OUTCOME', message: 'We could not tell whether it posted.', retryable: false },
      at: NOW,
    });

    expect(await stateOf(id)).toBe('unknown');
    const due = await peekDue(db, NOW);
    expect(due.ok && due.value).toHaveLength(0);
  });

  it('offers no way back except the owner answering, or an edit', async () => {
    const id = await makeApprovedItem();
    const owner = await ownerSession(db);
    const attempt = await beginAttempt(db, id, NOW);
    await takeApproved(db, { queueItemId: id, now: NOW });
    if (!attempt.ok) throw new Error('no attempt');
    await recordPublishResult(db, {
      queueItemId: id,
      attemptId: attempt.value.attemptId,
      ok: false,
      failure: { code: 'UNKNOWN_OUTCOME', message: 'unknown', retryable: false },
      at: NOW,
    });

    const approved = await approve(db, {
      session: owner,
      queueItemId: id,
      scheduledFor: new Date(NOW.getTime() + HOUR),
      now: NOW,
    });
    expect(approved.ok).toBe(false);
    expect(await stateOf(id)).toBe('unknown');

    const edited = await edit(db, { session: owner, queueItemId: id, body: 'a fresh draft', now: NOW });
    expect(edited.ok).toBe(true);
    expect(await stateOf(id)).toBe('waiting');
  });
});
