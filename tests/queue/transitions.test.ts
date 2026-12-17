/**
 * Every row of the state table in functional-spec.md §3.
 *
 * Each case builds an item where that row starts, drives the event through the
 * real function (never through the transition table directly), and asserts both
 * where the item ended and which decisions the move wrote. A row added to the
 * spec without a case here is a row nobody has tested.
 */

import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearQueue, closeTestDb, freshDb, HOUR, MINUTE, NOW, openTestDb, ownerSession } from '../setup';
import type { Db } from '../../src/db/client';
import { attempts, decisions, findings, queueItems } from '../../src/db/schema';
import type { OwnerSession } from '../../src/foundation/auth/guard';
import { approve, edit, enqueue, reapprove, reject, rejectionsSince, resolveUnknown } from '../../src/foundation/queue/decide';
import { ruleRefusalSchema } from '../../src/shared/schemas';
import { TRANSITIONS, type TransitionRow } from '../../src/foundation/queue/transitions';
import { applyPlanChanges, hold, recoverStranded, sweepExpired, sweepMissed } from '../../src/foundation/queue/sweep';
import { beginAttempt, recordPublishResult, takeApproved } from '../../src/foundation/queue/take';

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

type SeedSpec = {
  state: string;
  kind: string;
  scheduledFor?: Date | null;
  createdAt?: Date;
  consumed?: boolean;
  approvedBody?: string;
};

async function makeItem(spec: SeedSpec): Promise<string> {
  const [row] = await db
    .insert(queueItems)
    .values({
      kind: spec.kind as 'post',
      state: spec.state as 'waiting',
      body: 'the draft text',
      imageRef: 'r2://images/draft.png',
      commentRef: null,
      scheduledFor: spec.scheduledFor ?? null,
      scheduleConsumed: spec.consumed ?? false,
      createdAt: spec.createdAt ?? NOW,
      claims: [],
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
  if (spec.approvedBody !== undefined || spec.state !== 'waiting') {
    await db.insert(decisions).values({
      queueItemId: id,
      action: 'approve',
      actor: 'owner',
      body: spec.approvedBody ?? 'the draft text',
      scheduledFor: spec.scheduledFor ?? null,
      decidedAt: new Date(NOW.getTime() - 5 * MINUTE),
    });
  }
  return id;
}

async function stateOf(queueItemId: string): Promise<string> {
  const [row] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, queueItemId));
  return row!.state;
}

/** Only the decisions this event wrote: setup history is stamped five minutes earlier. */
async function decisionsWrittenByAction(queueItemId: string): Promise<string[]> {
  const rows = await db.select().from(decisions).where(eq(decisions.queueItemId, queueItemId));
  return rows
    .filter((row) => row.decidedAt.getTime() >= NOW.getTime())
    .sort((a, b) => a.decidedAt.getTime() - b.decidedAt.getTime())
    .map((row) => row.action);
}

function scheduledForFor(row: TransitionRow): Date | null {
  if (row.event === 'due') return new Date(NOW.getTime() - MINUTE);
  if (row.event === 'late') return new Date(NOW.getTime() - 2 * HOUR);
  if (row.event === 'expire') return null;
  return new Date(NOW.getTime() + 2 * HOUR);
}

/**
 * Rows that start from `publishing` need a real attempt, so those items are built
 * `approved` and taken the app's way: beginAttempt, then C1.
 */
const PUBLISHING_EVENTS = ['publish_ok', 'publish_failed', 'publish_unknown', 'stranded'];

/** Drives one row's event through the same functions the app uses. */
async function drive(row: TransitionRow): Promise<{ itemId: string; state: string }> {
  const kind = row.kinds?.[0] ?? 'post';

  if (row.from === null) {
    const created = await enqueue(
      db,
      {
        kind: 'post',
        body: 'a brand new draft',
        hashtags: [],
        reason: 'the reason',
        claims: [],
        imageRef: 'r2://images/new.png',
        testingNew: true,
      } as never,
      NOW,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error('enqueue failed');
    const newId = created.value.queueItemId;
    return { itemId: newId, state: await stateOf(newId) };
  }

  const needsAttempt = PUBLISHING_EVENTS.includes(row.event);

  const id = await makeItem({
    state: needsAttempt ? 'approved' : row.from,
    kind,
    scheduledFor: needsAttempt ? new Date(NOW.getTime() - MINUTE) : scheduledForFor(row),
    createdAt: row.event === 'expire' ? new Date(NOW.getTime() - 3 * 24 * HOUR) : NOW,
  });

  switch (row.event) {
    case 'approve': {
      const result = await approve(db, { session: owner, queueItemId: id, scheduledFor: new Date(NOW.getTime() + 2 * HOUR), now: NOW });
      expect(result.ok, 'approve refused').toBe(true);
      break;
    }
    case 'edit': {
      const result = await edit(db, { session: owner, queueItemId: id, body: 'an edited draft', now: NOW });
      expect(result.ok, 'edit refused').toBe(true);
      break;
    }
    case 'reject': {
      const result = await reject(db, { session: owner, queueItemId: id, reason: 'not this one', now: NOW });
      expect(result.ok, 'reject refused').toBe(true);
      break;
    }
    case 'expire': {
      const result = await sweepExpired(db, NOW);
      expect(result.ok).toBe(true);
      break;
    }
    case 'due': {
      if (kind === 'plan_change') {
        const result = await applyPlanChanges(db, NOW);
        expect(result.ok).toBe(true);
      } else {
        const taken = await takeApproved(db, { queueItemId: id, now: NOW });
        expect(taken.ok).toBe(true);
        if (taken.ok) expect(taken.value).not.toBeNull();
      }
      break;
    }
    case 'late': {
      const result = await sweepMissed(db, NOW);
      expect(result.ok).toBe(true);
      break;
    }
    case 'manufacture_refused':
    case 'guardrail_refused': {
      const result = await hold(db, { queueItemId: id, reason: 'refused', at: NOW });
      expect(result.ok).toBe(true);
      break;
    }
    case 'publish_ok':
    case 'publish_failed':
    case 'publish_unknown': {
      const attempt = await beginAttempt(db, id, NOW);
      expect(attempt.ok).toBe(true);
      if (!attempt.ok) break;
      const taken = await takeApproved(db, { queueItemId: id, now: NOW });
      expect(taken.ok && taken.value !== null).toBe(true);
      const result = await recordPublishResult(db, {
        queueItemId: id,
        attemptId: attempt.value.attemptId,
        ok: row.event === 'publish_ok',
        platformPostId: row.event === 'publish_ok' ? 'ig-post-1' : undefined,
        failure:
          row.event === 'publish_ok'
            ? undefined
            : row.event === 'publish_failed'
              ? { code: 'PLATFORM_500', message: 'Instagram said no.', retryable: row.retryable === true }
              : { code: 'UNKNOWN_OUTCOME', message: 'We could not tell whether it posted.', retryable: false },
        at: NOW,
      });
      expect(result.ok).toBe(true);
      break;
    }
    case 'stranded': {
      const attempt = await beginAttempt(db, id, NOW);
      expect(attempt.ok).toBe(true);
      await takeApproved(db, { queueItemId: id, now: NOW });
      await db
        .update(attempts)
        .set({ startedAt: new Date(NOW.getTime() - 16 * MINUTE) })
        .where(eq(attempts.queueItemId, id));
      const result = await recoverStranded(db, NOW);
      expect(result.ok).toBe(true);
      break;
    }
    case 'confirm_posted': {
      const result = await resolveUnknown(db, { session: owner, queueItemId: id, posted: true, now: NOW });
      expect(result.ok, 'resolveUnknown refused').toBe(true);
      break;
    }
    case 'confirm_not_posted': {
      const result = await resolveUnknown(db, {
        session: owner,
        queueItemId: id,
        posted: false,
        scheduledFor: new Date(NOW.getTime() + 2 * HOUR),
        now: NOW,
      });
      expect(result.ok, 'resolveUnknown refused').toBe(true);
      break;
    }
    case 'reapprove': {
      const result = await reapprove(db, {
        session: owner,
        queueItemId: id,
        scheduledFor: new Date(NOW.getTime() + 2 * HOUR),
        now: NOW,
      });
      expect(result.ok, 'reapprove refused').toBe(true);
      break;
    }
    case 'enqueue':
    default:
      throw new Error(`no driver for ${row.event}`);
  }

  return { itemId: id, state: await stateOf(id) };
}

/**
 * The expectations, written by hand from functional-spec.md §3 — a second copy on
 * purpose. Reading them off `row.to` would let a table that disagrees with the
 * spec pass its own test; this copy is what catches that.
 */
const EXPECTED: Record<string, { state: string; decisions: string[] }> = {
  'enqueue-to-waiting': { state: 'waiting', decisions: ['enqueue'] },
  'waiting-approve-to-approved': { state: 'approved', decisions: ['approve'] },
  'waiting-edit-stays-waiting': { state: 'waiting', decisions: ['edit'] },
  'approved-edit-revokes': { state: 'waiting', decisions: ['edit'] },
  'waiting-reject-to-rejected': { state: 'rejected', decisions: ['reject'] },
  'approved-reject-to-rejected': { state: 'rejected', decisions: ['reject'] },
  'waiting-expire': { state: 'expired', decisions: ['expire'] },
  'rejected-edit-to-waiting': { state: 'waiting', decisions: ['edit'] },
  'expired-edit-to-waiting': { state: 'waiting', decisions: ['edit'] },
  'due-publishes': { state: 'publishing', decisions: [] },
  'due-plan-change-applies': { state: 'applied', decisions: ['publish_ok'] },
  'late-becomes-missed': { state: 'missed', decisions: ['publish_missed'] },
  'manufacture-refused-holds': { state: 'held', decisions: ['hold'] },
  'guardrail-refused-holds': { state: 'held', decisions: ['hold'] },
  'publish-ok': { state: 'published', decisions: ['publish_ok'] },
  'publish-failed-retryable': { state: 'reschedule_required', decisions: ['publish_failed'] },
  'publish-failed-terminal': { state: 'held', decisions: ['publish_failed'] },
  'publish-unknown': { state: 'unknown', decisions: ['publish_unknown'] },
  'stranded-to-unknown': { state: 'unknown', decisions: ['publish_unknown'] },
  'confirm-posted': { state: 'published', decisions: ['publish_ok'] },
  'confirm-not-posted': { state: 'approved', decisions: ['publish_unknown', 'reschedule'] },
  'reapprove-to-approved': { state: 'approved', decisions: ['reschedule'] },
  'reapprove-from-held': { state: 'approved', decisions: ['reschedule'] },
  'reapprove-from-missed': { state: 'approved', decisions: ['reschedule'] },
  'held-edit-to-waiting': { state: 'waiting', decisions: ['edit'] },
  'missed-edit-to-waiting': { state: 'waiting', decisions: ['edit'] },
  'reschedule-required-edit-to-waiting': { state: 'waiting', decisions: ['edit'] },
  'unknown-edit-to-waiting': { state: 'waiting', decisions: ['edit'] },
};

describe('the state table, one case per row', () => {
  for (const row of TRANSITIONS) {
    it(`${row.id}: ${row.note}`, async () => {
      const expected = EXPECTED[row.id];
      expect(expected, `${row.id} has no hand-written expectation`).toBeDefined();
      if (!expected) return;

      const result = await drive(row);

      // The move, against the hand-written target — not against the table's own copy.
      expect(result.state).toBe(expected.state);

      // And the table the code runs on must say the same thing as the spec copy.
      expect(row.to, `${row.id} disagrees with §3`).toBe(expected.state);

      const written = await decisionsWrittenByAction(result.itemId);
      for (const action of expected.decisions) {
        expect(written, `${row.id} should record ${action}`).toContain(action);
      }
      if (expected.decisions.length === 0) {
        // Taking a schedule writes no decision of its own; only setup history is there.
        expect(written).toEqual([]);
      }
    });
  }
});

describe('what the table refuses', () => {
  it('refuses to approve an item that is already approved', async () => {
    const id = await makeItem({ state: 'approved', kind: 'post', scheduledFor: new Date(NOW.getTime() + HOUR) });
    const result = await approve(db, {
      session: owner,
      queueItemId: id,
      scheduledFor: new Date(NOW.getTime() + 3 * HOUR),
      now: NOW,
    });
    expect(result.ok).toBe(false);
    expect(await stateOf(id)).toBe('approved');
  });

  it('refuses a reject without a reason', async () => {
    const id = await makeItem({ state: 'waiting', kind: 'post' });
    const result = await reject(db, { session: owner, queueItemId: id, reason: '   ', now: NOW });
    expect(result.ok).toBe(false);
    expect(await stateOf(id)).toBe('waiting');
  });

  it('refuses an edit that would empty the draft', async () => {
    const id = await makeItem({ state: 'waiting', kind: 'post' });
    const result = await edit(db, { session: owner, queueItemId: id, body: '  ', now: NOW });
    expect(result.ok).toBe(false);
  });

  it('refuses an approval time that has already passed', async () => {
    const id = await makeItem({ state: 'waiting', kind: 'post' });
    const result = await approve(db, {
      session: owner,
      queueItemId: id,
      scheduledFor: new Date(NOW.getTime() - MINUTE),
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('SCHEDULE_MISSED');
  });

  it('refuses a re-time on an item that was edited after approval (A8)', async () => {
    const id = await makeItem({ state: 'held', kind: 'post', scheduledFor: null });
    const refused = await reapprove(db, {
      session: owner,
      queueItemId: id,
      scheduledFor: new Date(NOW.getTime() + 2 * HOUR),
      now: NOW,
    });
    expect(refused.ok).toBe(true);

    // Approve, hold, then edit: approval is gone, so re-timing must fail.
    await db.update(queueItems).set({ state: 'waiting' }).where(eq(queueItems.queueItemId, id));
    await approve(db, { session: owner, queueItemId: id, scheduledFor: new Date(NOW.getTime() + HOUR), now: NOW });
    await hold(db, { queueItemId: id, reason: 'refused', at: NOW });
    await edit(db, { session: owner, queueItemId: id, body: 'a different draft', now: NOW });

    const result = await reapprove(db, {
      session: owner,
      queueItemId: id,
      scheduledFor: new Date(NOW.getTime() + 3 * HOUR),
      now: NOW,
    });
    expect(result.ok).toBe(false);
  });
});

describe('the queue ceiling (Q1)', () => {
  it('refuses an eleventh waiting item and says why', async () => {
    for (let index = 0; index < 10; index += 1) {
      await makeItem({ state: 'waiting', kind: 'post' });
    }
    const result = await enqueue(
      db,
      {
        kind: 'post',
        body: 'the eleventh',
        hashtags: [],
        reason: 'a reason',
        claims: [],
        imageRef: 'r2://images/x.png',
        testingNew: true,
      } as never,
      NOW,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('QUEUE_FULL');
      expect(result.error.message).toBe('The queue is full — approve or reject something first.');
    }
  });

  it('refuses a post with no image and a reply with no comment', async () => {
    const post = await enqueue(
      db,
      { kind: 'post', body: 'no image', hashtags: [], reason: 'r', claims: [], testingNew: true } as never,
      NOW,
    );
    expect(post.ok).toBe(false);

    const reply = await enqueue(
      db,
      { kind: 'reply', body: 'no comment', hashtags: [], reason: 'r', claims: [], testingNew: true } as never,
      NOW,
    );
    expect(reply.ok).toBe(false);
  });

  it('holds the ceiling under concurrency by counting inside the locking transaction', async () => {
    // The lock is what makes this hold on Postgres: the count and the insert are
    // in one transaction behind `pg_advisory_xact_lock`, so two drafts arriving
    // together queue up instead of both seeing nine. (The single-connection test
    // engine cannot reproduce the race; see `code-summary.md`.)
    for (let index = 0; index < 9; index += 1) {
      await makeItem({ state: 'waiting', kind: 'post' });
    }
    const tenth = await enqueue(
      db,
      { kind: 'post', body: 'the tenth', hashtags: [], reason: 'r', claims: [], imageRef: 'r2://x.png', testingNew: true } as never,
      NOW,
    );
    expect(tenth.ok).toBe(true);

    const eleventh = await enqueue(
      db,
      { kind: 'post', body: 'the eleventh', hashtags: [], reason: 'r', claims: [], imageRef: 'r2://x.png', testingNew: true } as never,
      NOW,
    );
    expect(eleventh.ok).toBe(false);
    if (!eleventh.ok) expect(eleventh.error.code).toBe('QUEUE_FULL');
  });
});

describe('the draft moment (R-01, §7)', () => {
  it('refuses a draft that breaks a rule before it reaches the queue', async () => {
    const result = await enqueue(
      db,
      {
        kind: 'post',
        body: 'The new government has ruined everything for small businesses.',
        hashtags: [],
        reason: 'a reason',
        claims: [],
        imageRef: 'r2://images/x.png',
        testingNew: true,
      } as never,
      NOW,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      // C4's agreed shape, field for field — not just "a message exists".
      const parsed = ruleRefusalSchema.safeParse(result.error);
      expect(parsed.success, `refusal was ${JSON.stringify(result.error)}`).toBe(true);
      if (parsed.success) {
        expect(parsed.data.refused).toBe(true);
        expect(parsed.data.rule).toBe('R1');
        expect(parsed.data.plainReason).toBe(
          'That takes a position on politics or religion, which is off limits.',
        );
        // The Failure a caller that only knows `Failure` reads says the same words.
        expect(parsed.data.message).toBe(parsed.data.plainReason);
      }
    }

    // Nothing was queued, and the refusal is a finding naming the draft moment.
    const rows = await db.select().from(queueItems);
    expect(rows).toHaveLength(0);
    const refused = await db.select().from(findings);
    expect(refused).toHaveLength(1);
    expect(refused[0]?.moment).toBe('draft');
    expect(refused[0]?.rule).toBe('R1');
  });

  it('refuses a draft whose factual claim has no source', async () => {
    const result = await enqueue(
      db,
      {
        kind: 'post',
        body: '87% of freelancers quit in their first year.',
        hashtags: [],
        reason: 'a reason',
        claims: [],
        imageRef: 'r2://images/x.png',
        testingNew: true,
      } as never,
      NOW,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const parsed = ruleRefusalSchema.safeParse(result.error);
      expect(parsed.success).toBe(true);
      if (parsed.success) expect(parsed.data.rule).toBe('R6');
    }
  });

  it('queues a clean draft, with its reason and its enqueue decision', async () => {
    const result = await enqueue(
      db,
      {
        kind: 'post',
        body: 'A late invoice is a cash-flow problem, not a client problem.',
        hashtags: ['#cashflow'],
        reason: 'cash-flow posts draw the most saves',
        claims: [],
        imageRef: 'r2://images/x.png',
        testingNew: true,
      } as never,
      NOW,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const rows = await db.select().from(decisions).where(eq(decisions.queueItemId, result.value.queueItemId));
    expect(rows.map((row) => row.action)).toContain('enqueue');
    expect(await db.select().from(findings)).toHaveLength(0);
  });
});

describe('an approval that is edited away', () => {
  it('returns the item to waiting with no time and no standing approval (A7)', async () => {
    const id = await makeItem({ state: 'waiting', kind: 'post' });
    await approve(db, { session: owner, queueItemId: id, scheduledFor: new Date(NOW.getTime() + HOUR), now: NOW });
    await edit(db, { session: owner, queueItemId: id, body: 'new text', now: NOW });

    const [row] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
    expect(row?.state).toBe('waiting');
    expect(row?.scheduledFor).toBeNull();
    expect(row?.body).toBe('new text');

    const [approval] = await db
      .select()
      .from(decisions)
      .where(and(eq(decisions.queueItemId, id), eq(decisions.action, 'approve')));
    expect(approval?.body).toBe('the draft text');
  });
});

describe('rejectionsSince (C5)', () => {
  it('returns the owner’s exact words, oldest first, and a cursor to resume from', async () => {
    const first = await makeItem({ state: 'waiting', kind: 'post' });
    const second = await makeItem({ state: 'waiting', kind: 'post' });

    await reject(db, { session: owner, queueItemId: first, reason: 'too salesy for a Tuesday', now: NOW });
    await reject(db, {
      session: owner,
      queueItemId: second,
      reason: '  the same idea again, and twice this week  ',
      now: new Date(NOW.getTime() + MINUTE),
    });

    const result = await rejectionsSince(db, new Date(NOW.getTime() - HOUR));
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.rejections.map((row) => row.queueItemId)).toEqual([first, second]);
    // Unparaphrased: the owner's words, spaces and all.
    expect(result.value.rejections[0]?.reason).toBe('too salesy for a Tuesday');
    expect(result.value.rejections[1]?.reason).toBe('  the same idea again, and twice this week  ');
    expect(result.value.cursor.getTime()).toBe(NOW.getTime() + MINUTE);
  });

  it('returns nothing after a cursor that has already been read', async () => {
    const id = await makeItem({ state: 'waiting', kind: 'post' });
    await reject(db, { session: owner, queueItemId: id, reason: 'no', now: NOW });

    const after = await rejectionsSince(db, new Date(NOW.getTime() + MINUTE));
    expect(after.ok && after.value.rejections).toEqual([]);
    // An empty page keeps the cursor it was given.
    expect(after.ok && after.value.cursor.getTime()).toBe(NOW.getTime() + MINUTE);
  });

  it('leaves approvals out of the rejection list', async () => {
    const id = await makeItem({ state: 'waiting', kind: 'post' });
    await approve(db, { session: owner, queueItemId: id, scheduledFor: new Date(NOW.getTime() + HOUR), now: NOW });

    const result = await rejectionsSince(db, new Date(NOW.getTime() - HOUR));
    expect(result.ok && result.value.rejections).toEqual([]);
  });
});
