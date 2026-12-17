import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, MINUTE, NOW, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { comments, reachSnapshots, salesFacts, usageFacts, visitFacts } from '../../src/db/schema';
import {
  publishFact,
  publishSaleFact,
  publishUsage,
  publishVisitFact,
} from '../../src/foundation/facts/write';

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

describe('the fact store', () => {
  it('ignores a replayed comment for the same eventId', async () => {
    const payload = {
      platformCommentId: 'ig-1',
      postRef: 'post-1',
      author: '@a',
      body: 'hello',
      seenAt: NOW,
    };
    const first = await publishFact(db, { eventId: 'evt-comment-x', kind: 'comment', payload, at: NOW });
    const second = await publishFact(db, { eventId: 'evt-comment-x', kind: 'comment', payload, at: NOW });

    expect(first.ok && first.value.recorded).toBe(true);
    expect(second.ok && second.value.recorded).toBe(false);

    const rows = await db.select().from(comments).where(eq(comments.eventId, 'evt-comment-x'));
    expect(rows).toHaveLength(1);
  });

  it('ignores a replayed reach snapshot for the same eventId', async () => {
    const payload = {
      postRef: 'post-1',
      views: 10,
      likes: 1,
      comments: 0,
      follows: 0,
      clicks: 2,
      saves: 0,
      capturedAt: NOW,
    };
    await publishFact(db, { eventId: 'evt-reach-x', kind: 'reach_snapshot', payload, at: NOW });
    const second = await publishFact(db, { eventId: 'evt-reach-x', kind: 'reach_snapshot', payload, at: NOW });

    expect(second.ok && second.value.recorded).toBe(false);
    const rows = await db.select().from(reachSnapshots).where(eq(reachSnapshots.eventId, 'evt-reach-x'));
    expect(rows).toHaveLength(1);
  });

  it('refuses a comment with a missing field rather than storing a hole', async () => {
    const result = await publishFact(db, {
      eventId: 'evt-bad',
      kind: 'comment',
      payload: { postRef: 'post-1' },
      at: NOW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('INVALID_INPUT');
  });

  it('records one money fact per eventId', async () => {
    const sale = {
      eventId: 'evt-sale-x',
      kind: 'sale' as const,
      saleId: 'sale-x',
      amount: 9900,
      at: NOW,
    };
    const first = await publishSaleFact(db, sale);
    const second = await publishSaleFact(db, sale);
    expect(first.ok && first.value.recorded).toBe(true);
    expect(second.ok && second.value.recorded).toBe(false);
    expect(await db.select().from(salesFacts).where(eq(salesFacts.eventId, 'evt-sale-x'))).toHaveLength(1);
  });

  it('refuses a click-out that names a sale, and a sale that names none', async () => {
    const clickWithSale = await publishSaleFact(db, {
      eventId: 'evt-click-bad',
      kind: 'click_out',
      saleId: 'sale-1',
      postRef: 'post-1',
      platform: 'amazon',
      amount: 0,
      at: NOW,
    });
    expect(clickWithSale.ok).toBe(false);

    const saleWithoutId = await publishSaleFact(db, { eventId: 'evt-sale-bad', kind: 'sale', amount: 100, at: NOW });
    expect(saleWithoutId.ok).toBe(false);
  });

  it('refuses negative visits and stores one visit fact per eventId', async () => {
    const negative = await publishVisitFact(db, { eventId: 'evt-v-bad', postRef: 'post-1', visits: -1, at: NOW });
    expect(negative.ok).toBe(false);

    await publishVisitFact(db, { eventId: 'evt-v-1', postRef: 'post-1', visits: 4, at: NOW });
    const again = await publishVisitFact(db, { eventId: 'evt-v-1', postRef: 'post-1', visits: 4, at: NOW });
    expect(again.ok && again.value.recorded).toBe(false);
    expect(await db.select().from(visitFacts).where(eq(visitFacts.eventId, 'evt-v-1'))).toHaveLength(1);
  });

  it('records usage once per eventId', async () => {
    const first = await publishUsage(db, { eventId: 'evt-u-1', at: NOW, tokensIn: 10, tokensOut: 5 });
    const second = await publishUsage(db, { eventId: 'evt-u-1', at: NOW, tokensIn: 10, tokensOut: 5 });
    expect(first.ok && first.value.recorded).toBe(true);
    expect(second.ok && second.value.recorded).toBe(false);
    expect(await db.select().from(usageFacts).where(eq(usageFacts.eventId, 'evt-u-1'))).toHaveLength(1);
  });

  it('stamps a fact with the time it was given, not the time it was written', async () => {
    const written = new Date(NOW.getTime() - 3 * MINUTE);
    await publishVisitFact(db, { eventId: 'evt-v-stamped', postRef: 'post-1', visits: 1, at: written });
    const [row] = await db.select().from(visitFacts).where(eq(visitFacts.eventId, 'evt-v-stamped'));
    expect(row?.at.getTime()).toBe(written.getTime());
  });
});
