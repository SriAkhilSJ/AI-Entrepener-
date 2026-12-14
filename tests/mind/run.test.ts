/**
 * The run, end to end (u3-mind, plan Step 8; functional-spec §2).
 *
 * Order is the specification: pause → budget → facts → angle → drafts → checks →
 * queue → record. Every early stop is a recorded stop with one sentence, and every
 * refusal is proved by what did *not* happen: no model call, no queue item, no
 * second run.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { clearFacts, clearQueue, closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { activityEntries, queueItems, runs, usageFacts } from '../../src/db/schema';
import { RUN_SENTENCES, runOnce } from '../../src/foundation/mind/run';
import { upsertPlaybookEntry } from '../../src/foundation/mind/store';
import { acquireRunLease, releaseRunLease, runLeaseHolder } from '../../src/foundation/mind/store';
import { MODEL_NOT_CONFIGURED_SENTENCE } from '../../src/shared/env';
import {
  EMPTY_ANSWER,
  MALFORMED,
  MODEL_FAILURES,
  aClaim,
  aPost,
  aReply,
  answerWith,
  blockingModel,
  failingModel,
  stubModel,
} from './stub-model';
import {
  NOW,
  DAY,
  addComment,
  addUsage,
  clearMind,
  mindContext,
  setDailyCap,
  setPaused,
} from './helpers';
import { PUBLIC_ADDRESS, SOURCE_ANSWERS, createSourceStub } from './sources.fixture';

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

async function runRows() {
  return db.select().from(runs);
}

async function queueRows() {
  return db.select().from(queueItems);
}

async function lines(action: string) {
  const rows = await db.select().from(activityEntries).where(eq(activityEntries.action, action));
  return rows;
}

describe('before anything is drafted', () => {
  it('refuses a paused workspace without calling the model', async () => {
    await setPaused(db, true, 'Four weeks with no sale.');

    const model = stubModel(answerWith([aReply('x')]));
    const result = await runOnce(mindContext(db, { model }), 'daily');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.started).toBe(false);
    expect(result.value.note).toBe(RUN_SENTENCES.paused);
    expect(model.calls).toHaveLength(0);

    const rows = await runRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.note).toBe(RUN_SENTENCES.paused);
    expect(await lines('run_refused')).toHaveLength(1);
    expect(await queueRows()).toHaveLength(0);
  });

  it('refuses a day whose cap is already spent, and names the cap', async () => {
    await setDailyCap(db, 2_500);
    await addUsage(db, { tokensIn: 1_000, tokensOut: 0 });

    const model = stubModel(answerWith([]));
    const result = await runOnce(mindContext(db, { model }), 'daily');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.started).toBe(false);
    expect(result.value.note).toContain('2500-token daily cap');
    expect(model.calls).toHaveLength(0);
    expect(await queueRows()).toHaveLength(0);
  });

  it('starts, makes one call, and stops mid-run when the lifetime budget is used up (BR6.1)', async () => {
    await setDailyCap(db, 200_000);
    // ₹498 of the ₹500 is already spent, on an earlier day.
    await addUsage(db, { tokensIn: 1_992_000, tokensOut: 0, at: new Date(NOW.getTime() - 3 * DAY) });
    const commentId = await addComment(db);

    // The call itself costs 150 paise, which takes the lifetime total past the cap.
    const model = stubModel(answerWith([aReply(commentId)]), { tokensIn: 3_000, tokensOut: 3_000 });
    const result = await runOnce(mindContext(db, { model }), 'daily');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.started).toBe(true);
    expect(result.value.state).toBe('failed');
    expect(result.value.note).toBe(RUN_SENTENCES.lifetimeMidRun);
    expect(model.calls).toHaveLength(1);

    // What it had already drafted is kept, not thrown away.
    const queued = await queueRows();
    expect(queued).toHaveLength(1);
    expect(queued[0]?.kind).toBe('reply');

    const rows = await runRows();
    expect(rows[0]?.state).toBe('failed');
    expect(rows[0]?.tokensUsed).toBe(6_000);
  });
});

describe('the model’s answer', () => {
  it('records `nothing` for an empty answer, with the model’s own reason', async () => {
    const model = stubModel(EMPTY_ANSWER);
    const result = await runOnce(mindContext(db, { model }), 'daily');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.state).toBe('nothing');
    expect(result.value.note).toContain('nothing worth saying today');
    expect(await queueRows()).toHaveLength(0);
  });

  it('records `nothing` for an answer that is not the shape we asked for', async () => {
    const model = stubModel(MALFORMED);
    const result = await runOnce(mindContext(db, { model }), 'daily');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.state).toBe('nothing');
    expect(result.value.note).toBe(RUN_SENTENCES.nothing);
  });

  it('records `defect` when the model produced more than the limits allow', async () => {
    const commentId = await addComment(db);
    const drafts = Array.from({ length: 6 }, (_, index) =>
      aReply(commentId, { body: `Answer number ${['a', 'b', 'c', 'd', 'e', 'f'][index]} to the same question.` }),
    );
    const model = stubModel(answerWith(drafts));

    const result = await runOnce(mindContext(db, { model }), 'daily');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.state).toBe('defect');
    expect(result.value.note).toBe(RUN_SENTENCES.defect);
    expect(result.value.queued).toBe(5);

    const queued = await queueRows();
    expect(queued).toHaveLength(5);
    expect(queued.every((row) => row.kind === 'reply')).toBe(true);

    const rows = await runRows();
    expect(rows[0]?.refusedDrafts).toBe(0);
  });

  it('records `failed` when the model does not answer in 45 seconds', async () => {
    const model = failingModel(MODEL_FAILURES.timeout());
    const result = await runOnce(mindContext(db, { model }), 'daily');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.state).toBe('failed');
    expect(result.value.note).toContain('45 seconds');
    expect(await queueRows()).toHaveLength(0);
  });

  it('records one sentence when no model key is configured (infrastructure §6)', async () => {
    const model = failingModel(MODEL_FAILURES.notConfigured());
    const result = await runOnce(mindContext(db, { model }), 'daily');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.state).toBe('failed');
    expect(result.value.note).toBe(MODEL_NOT_CONFIGURED_SENTENCE);

    const rows = await runRows();
    expect(rows[0]?.note).toBe(MODEL_NOT_CONFIGURED_SENTENCE);
    expect(await lines('run_failed')).toHaveLength(1);
  });
});

describe('the hard stop', () => {
  it('stops before the first draft when the budget is already gone, and keeps nothing', async () => {
    const commentId = await addComment(db);
    const model = stubModel(answerWith([aReply(commentId)]));

    const result = await runOnce(mindContext(db, { model, hardStopMs: -1 }), 'daily');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.state).toBe('failed');
    expect(result.value.note).toBe(RUN_SENTENCES.hardStop);
    expect(await queueRows()).toHaveLength(0);
  });

  it('keeps what it had already queued when it stops between drafts', async () => {
    const commentId = await addComment(db);
    const model = stubModel(
      answerWith([
        // The first draft's source resolves slowly, which is the time the hard
        // stop is measured against; the second draft is reached after it.
        aReply(commentId, { claims: [aClaim()] }),
        aReply(commentId, { body: 'A second answer to the same question, for the queue.' }),
      ]),
    );

    const result = await runOnce(
      mindContext(db, {
        model,
        hardStopMs: 100,
        sourceFetch: createSourceStub(SOURCE_ANSWERS.ok).fetch,
        resolveHost: async () => {
          await new Promise((resolve) => setTimeout(resolve, 250));
          return PUBLIC_ADDRESS;
        },
      }),
      'daily',
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.state).toBe('failed');
    expect(result.value.note).toBe(RUN_SENTENCES.hardStop);
    expect(result.value.queued).toBe(1);

    const queued = await queueRows();
    expect(queued).toHaveLength(1);
    expect(queued[0]?.kind).toBe('reply');
  });
});

describe('the run’s own record', () => {
  it('records the angle, its basis, the counts and the tokens for a produced run', async () => {
    await upsertPlaybookEntry(db, {
      pattern: 'the topic #invoices',
      kind: 'topic',
      evidencePostRefs: ['post-12'],
      evidenceSummary: '6 posts, 9 clicks, 2 sales',
      confidence: 'strong',
      uses: 6,
      wins: 3,
      firstSeenAt: new Date(NOW.getTime() - 28 * DAY),
      lastUsedAt: NOW,
      retiredAt: null,
    });

    const model = stubModel(
      answerWith([
        {
          kind: 'post',
          caption: 'The Friday routine, in one line.',
          hashtags: ['#invoices'],
          imageBrief: 'THE FRIDAY ROUTINE',
          reason: 'The playbook says Friday works.',
          claims: [],
        },
      ]),
    );

    const result = await runOnce(mindContext(db, { model }), 'daily');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.state).toBe('produced');
    expect(result.value.queued).toBe(1);

    const rows = await runRows();
    expect(rows[0]?.state).toBe('produced');
    expect(rows[0]?.angleBasis).toContain('playbook entry: the topic #invoices');
    expect(rows[0]?.postDrafts).toBe(1);
    expect(rows[0]?.tokensUsed).toBe(1_200);
    expect(await lines('run_produced')).toHaveLength(1);
  });

  it('writes one activity line per run, and none for a run that never started', async () => {
    await setPaused(db, true, 'paused by the owner');
    const model = stubModel(EMPTY_ANSWER);
    await runOnce(mindContext(db, { model }), 'manual');

    expect(await lines('run_refused')).toHaveLength(1);
    expect(await lines('run_nothing')).toHaveLength(0);
  });
});

describe('two runs at once — the lock is in the database (repair finding 4)', () => {
  it('lets one run through and answers the second without drafting', async () => {
    const commentId = await addComment(db);
    const model = blockingModel(answerWith([aReply(commentId)]));

    const first = runOnce(mindContext(db, { model }), 'daily');
    await model.started;
    const second = await runOnce(mindContext(db, { model }), 'daily');

    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.started).toBe(false);
    expect(second.value.note).toBe('A run is already going.');

    model.release();
    const finished = await first;
    expect(finished.ok).toBe(true);
    if (!finished.ok) return;
    expect(finished.value.started).toBe(true);

    // One model call and one draft, not two of either.
    expect(model.calls).toHaveLength(1);
    expect(await queueRows()).toHaveLength(1);

    // The lease is released in the finally, so the next tick can run.
    const lease = await runLeaseHolder(db);
    expect(lease.ok && lease.value).toBeNull();
  });

  it('skips when another instance holds the lease, without calling the model', async () => {
    const elsewhere = await acquireRunLease(db, { holder: 'another-instance', now: NOW, ttlMs: 60_000 });
    expect(elsewhere.ok && elsewhere.value.acquired).toBe(true);

    const model = stubModel(answerWith([]));
    const result = await runOnce(mindContext(db, { model }), 'daily');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.started).toBe(false);
    expect(result.value.note).toBe('A run is already going.');
    expect(model.calls).toHaveLength(0);
    expect(await queueRows()).toHaveLength(0);

    // The live lease is untouched: the skip did not steal it.
    const lease = await runLeaseHolder(db);
    expect(lease.ok && lease.value?.holder).toBe('another-instance');

    await releaseRunLease(db, { holder: 'another-instance' });
  });

  it('takes over an expired lease, so a crashed run cannot lock the machine for ever', async () => {
    const stale = new Date(NOW.getTime() - 3 * 60 * 60 * 1000);
    const first = await acquireRunLease(db, { holder: 'crashed', now: stale, ttlMs: 60_000 });
    expect(first.ok && first.value.acquired).toBe(true);

    const model = stubModel(EMPTY_ANSWER);
    const result = await runOnce(mindContext(db, { model }), 'daily');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.started).toBe(true);
    expect(model.calls).toHaveLength(1);
  });
});

describe('spend is metered per call', () => {
  it('writes one usage fact per call, so a second run sees the spend', async () => {
    const commentId = await addComment(db);
    const model = stubModel(answerWith([aReply(commentId)]));

    await runOnce(mindContext(db, { model }), 'daily');
    const afterFirst = await db.select().from(usageFacts);
    expect(afterFirst).toHaveLength(1);
    expect(afterFirst[0]?.tokensIn).toBe(900);
    expect(afterFirst[0]?.tokensOut).toBe(300);

    const rows = await runRows();
    expect(rows[0]?.tokensUsed).toBe(1_200);

    await runOnce(mindContext(db, { model }), 'daily');
    expect(await db.select().from(usageFacts)).toHaveLength(2);
  });

  it('records a failed call as an attempt at zero tokens, not a bill (BR6.2)', async () => {
    const model = failingModel(MODEL_FAILURES.timeout());
    await runOnce(mindContext(db, { model }), 'daily');

    const facts = await db.select().from(usageFacts);
    expect(facts).toHaveLength(1);
    expect((facts[0]?.tokensIn ?? 0) + (facts[0]?.tokensOut ?? 0)).toBe(0);
  });
});

describe('the clock the run was given', () => {
  it('records the run at that instant, not at the wall clock', async () => {
    const late = new Date('2026-12-10T18:40:00.000Z');
    const model = stubModel(EMPTY_ANSWER);
    const result = await runOnce(mindContext(db, { model, now: late }), 'manual');

    expect(result.ok).toBe(true);
    const rows = await runRows();
    expect(rows[0]?.startedAt.toISOString()).toBe(late.toISOString());
    expect(rows[0]?.trigger).toBe('manual');
  });
});

describe('the capped path obeys the limits too (BR1.1, repair finding 2)', () => {
  it('queues three of five posts when the lifetime cap stops the run, and records a defect', async () => {
    await setDailyCap(db, 200_000);
    // ₹498 of the ₹500 is already spent, on an earlier day; the call takes it past.
    await addUsage(db, { tokensIn: 1_992_000, tokensOut: 0, at: new Date(NOW.getTime() - 3 * DAY) });

    const posts = ['first', 'second', 'third', 'fourth', 'fifth'].map((word) =>
      aPost({
        caption: `The ${word} invoice routine, in one line.`,
        hashtags: ['#invoices'],
        imageBrief: `THE ${word.toUpperCase()} ROUTINE`,
      }),
    );
    const model = stubModel(answerWith(posts), { tokensIn: 3_000, tokensOut: 3_000 });

    const result = await runOnce(mindContext(db, { model }), 'daily');
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // The run stopped on the cap, and *still* obeyed the post limit.
    expect(result.value.state).toBe('defect');
    expect(result.value.queued).toBe(3);
    expect(result.value.note).toContain('lifetime budget');
    expect(result.value.note).toContain('kept what fits');

    const queued = await queueRows();
    expect(queued).toHaveLength(3);
    expect(queued.every((row) => row.kind === 'post')).toBe(true);
    expect(queued.every((row) => (row.imageRef ?? '').startsWith('r2://posts/'))).toBe(true);

    const rows = await runRows();
    expect(rows[0]?.state).toBe('defect');
    expect(rows[0]?.postDrafts).toBe(3);
  });
});
