import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, DAY, freshDb, HOUR, NOW, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { queueItems } from '../../src/db/schema';
import { approvedPlanChangesSince, factsSince } from '../../src/foundation/facts/read';
import { publishFact, publishSaleFact, publishUsage, publishVisitFact } from '../../src/foundation/facts/write';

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

describe('factsSince', () => {
  it('reads each kind on its own timestamp column', async () => {
    // A comment seen ten days ago: old by `seenAt`.
    await publishFact(db, {
      eventId: 'evt-old-comment',
      kind: 'comment',
      payload: { platformCommentId: 'ig-old', postRef: 'post-1', author: '@a', body: 'old', seenAt: new Date(NOW.getTime() - 10 * DAY) },
      at: NOW,
    });
    // A reach reading captured an hour ago: new by `capturedAt`.
    await publishFact(db, {
      eventId: 'evt-new-reach',
      kind: 'reach_snapshot',
      payload: {
        postRef: 'post-1',
        views: 5,
        likes: 0,
        comments: 0,
        follows: 0,
        clicks: 0,
        saves: 0,
        capturedAt: new Date(NOW.getTime() - HOUR),
      },
      at: NOW,
    });

    const facts = await factsSince(db, new Date(NOW.getTime() - DAY));
    expect(facts.ok).toBe(true);
    if (!facts.ok) return;

    // The comment is excluded by `seenAt`, the reach by `capturedAt`.
    expect(facts.value.comments.map((row) => row.body)).not.toContain('old');
    expect(facts.value.reach.map((row) => row.postRef)).toContain('post-1');
  });

  it('returns nothing for a cut-off in the future, and that is a valid answer', async () => {
    const facts = await factsSince(db, new Date(NOW.getTime() + DAY));
    expect(facts.ok).toBe(true);
    if (!facts.ok) return;
    expect(facts.value.visits).toEqual([]);
    expect(facts.value.money).toEqual([]);
    expect(facts.value.comments).toEqual([]);
    expect(facts.value.reach).toEqual([]);
  });

  it('returns only the money that changed since the cursor', async () => {
    await publishSaleFact(db, {
      eventId: 'evt-old-sale',
      kind: 'sale',
      saleId: 'sale-old',
      amount: 100,
      at: new Date(NOW.getTime() - 5 * DAY),
    });
    await publishSaleFact(db, {
      eventId: 'evt-new-sale',
      kind: 'sale',
      saleId: 'sale-new',
      amount: 200,
      at: new Date(NOW.getTime() - HOUR),
    });

    const facts = await factsSince(db, new Date(NOW.getTime() - DAY));
    expect(facts.ok).toBe(true);
    if (!facts.ok) return;
    const saleIds = facts.value.money.map((row) => row.saleId);
    expect(saleIds).toContain('sale-new');
    expect(saleIds).not.toContain('sale-old');
  });

  it('returns visits and usage on their own clocks too', async () => {
    await publishVisitFact(db, { eventId: 'evt-v-new', postRef: 'post-2', visits: 3, at: new Date(NOW.getTime() - HOUR) });
    await publishUsage(db, { eventId: 'evt-u-new', at: new Date(NOW.getTime() - HOUR), tokensIn: 100, tokensOut: 50 });

    const facts = await factsSince(db, new Date(NOW.getTime() - DAY));
    expect(facts.ok).toBe(true);
    if (!facts.ok) return;
    expect(facts.value.visits.map((row) => row.postRef)).toContain('post-2');
    expect(facts.value.usage.map((row) => row.tokensIn)).toContain(100);
  });

  it('caps a page rather than reading the whole store', async () => {
    for (let index = 0; index < 6; index += 1) {
      await publishVisitFact(db, {
        eventId: `evt-many-${index}`,
        postRef: 'post-3',
        visits: index,
        at: new Date(NOW.getTime() - HOUR + index * 1000),
      });
    }
    const facts = await factsSince(db, new Date(NOW.getTime() - DAY), { limit: 3 });
    expect(facts.ok && facts.value.visits).toHaveLength(3);
  });
});

describe('approvedPlanChangesSince (C15)', () => {
  it('returns only approved changes, carrying the approved body', async () => {
    const [applied] = await db
      .insert(queueItems)
      .values({
        kind: 'plan_change',
        state: 'applied',
        body: 'the approved change',
        scheduledFor: new Date(NOW.getTime() - HOUR),
        planChange: { moreOf: 'a', stopDoing: 'b', tryInstead: 'c', evidence: 'd' },
        claims: [],
      })
      .returning({ id: queueItems.queueItemId });

    const [waiting] = await db
      .insert(queueItems)
      .values({
        kind: 'plan_change',
        state: 'waiting',
        body: 'not approved yet',
        planChange: { moreOf: 'a', stopDoing: 'b', tryInstead: 'c', evidence: 'd' },
        claims: [],
      })
      .returning({ id: queueItems.queueItemId });

    const changes = await approvedPlanChangesSince(db, new Date(NOW.getTime() - DAY));
    expect(changes.ok).toBe(true);
    if (!changes.ok) return;

    const ids = changes.value.changes.map((change) => change.queueItemId);
    expect(ids).toContain(applied?.id);
    expect(ids).not.toContain(waiting?.id);
    const found = changes.value.changes.find((change) => change.queueItemId === applied?.id);
    expect(found?.body).toBe('the approved change');
    expect(found?.approvedAt.getTime()).toBe(NOW.getTime() - HOUR);
  });
});
