/**
 * Money folding, M1–M5, one fixture per rule. A wrong number here is a wrong
 * number on the dashboard, so every branch has a case.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, HOUR, MINUTE, NOW, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { estimateCost, foldMoney, moneySummary, usageSummary, waitingCount } from '../../src/foundation/facts/fold';
import { publishSaleFact } from '../../src/foundation/facts/write';
import { queueItems, type SalesFactRow } from '../../src/db/schema';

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

function fact(partial: Partial<SalesFactRow> & Pick<SalesFactRow, 'kind'>): SalesFactRow {
  return {
    salesFactId: `fact-${Math.random().toString(16).slice(2)}`,
    eventId: `evt-${Math.random().toString(16).slice(2)}`,
    saleIdRef: null,
    productRef: null,
    postRef: null,
    platform: null,
    amount: 0,
    deliveryState: null,
    at: NOW,
    ...partial,
  } as SalesFactRow;
}

describe('M1 — revenue counts delivered sales only', () => {
  it('a sale alone is not revenue, and is undelivered after fifteen minutes', () => {
    const summary = foldMoney([fact({ kind: 'sale', saleIdRef: 's1', amount: 9_900, at: new Date(NOW.getTime() - 20 * MINUTE) })], NOW);
    expect(summary.lifetime).toBe(0);
    expect(summary.salesCount).toBe(0);
    expect(summary.undeliveredCount).toBe(1);
  });

  it('a sale with its delivery is revenue, counted once', () => {
    const summary = foldMoney(
      [
        fact({ kind: 'sale', saleIdRef: 's1', amount: 9_900 }),
        fact({ kind: 'delivery', saleIdRef: 's1', deliveryState: 'delivered', at: new Date(NOW.getTime() + MINUTE) }),
        fact({ kind: 'delivery', saleIdRef: 's1', deliveryState: 'delivered', at: new Date(NOW.getTime() + 2 * MINUTE) }),
      ],
      NOW,
    );
    expect(summary.lifetime).toBe(9_900);
    expect(summary.salesCount).toBe(1);
    expect(summary.undeliveredCount).toBe(0);
  });
});

describe('M2 — paid, not delivered', () => {
  it('is never revenue while inside the grace period either', () => {
    const summary = foldMoney([fact({ kind: 'sale', saleIdRef: 's2', amount: 500, at: new Date(NOW.getTime() - 5 * MINUTE) })], NOW);
    expect(summary.lifetime).toBe(0);
    expect(summary.undeliveredCount).toBe(0);
  });
});

describe('M3 — a late delivery moves the sale into revenue once', () => {
  it('counts a delivery that arrives long after the sale', () => {
    const summary = foldMoney(
      [
        fact({ kind: 'sale', saleIdRef: 's3', amount: 1_000, at: new Date(NOW.getTime() - 3 * HOUR) }),
        fact({ kind: 'delivery', saleIdRef: 's3', deliveryState: 'delivered', at: new Date(NOW.getTime() - 2 * HOUR) }),
      ],
      NOW,
    );
    expect(summary.lifetime).toBe(1_000);
    expect(summary.salesCount).toBe(1);
    expect(summary.undeliveredCount).toBe(0);
  });
});

describe('M4 — a refund subtracts and removes the sale', () => {
  it('nets to zero, counts the refund, and leaves the sales count empty', () => {
    const summary = foldMoney(
      [
        fact({ kind: 'sale', saleIdRef: 's4', amount: 14_900 }),
        fact({ kind: 'delivery', saleIdRef: 's4', deliveryState: 'delivered', at: new Date(NOW.getTime() + MINUTE) }),
        fact({ kind: 'refund', saleIdRef: 's4', amount: -14_900, at: new Date(NOW.getTime() + 2 * MINUTE) }),
      ],
      NOW,
    );
    expect(summary.lifetime).toBe(0);
    expect(summary.salesCount).toBe(0);
    expect(summary.refundedCount).toBe(1);
  });

  it('ignores a delivery that arrives after the refund', () => {
    const summary = foldMoney(
      [
        fact({ kind: 'sale', saleIdRef: 's5', amount: 5_000 }),
        fact({ kind: 'refund', saleIdRef: 's5', amount: -5_000, at: new Date(NOW.getTime() + MINUTE) }),
        fact({ kind: 'delivery', saleIdRef: 's5', deliveryState: 'delivered', at: new Date(NOW.getTime() + 2 * MINUTE) }),
      ],
      NOW,
    );
    expect(summary.lifetime).toBe(0);
    expect(summary.refundedCount).toBe(1);
    expect(summary.undeliveredCount).toBe(0);
  });
});

describe('M5 — a click-out is never revenue and never a sale', () => {
  it('counts clicks only', () => {
    const summary = foldMoney(
      [
        fact({ kind: 'click_out', postRef: 'post-1', platform: 'amazon', amount: 0 }),
        fact({ kind: 'click_out', postRef: 'post-1', platform: 'amazon', amount: 0 }),
      ],
      NOW,
    );
    expect(summary.lifetime).toBe(0);
    expect(summary.salesCount).toBe(0);
    expect(summary.clicksCount).toBe(2);
  });
});

describe('the week and the lifetime', () => {
  it('counts only the last seven days in the week figure', () => {
    const summary = foldMoney(
      [
        fact({ kind: 'sale', saleIdRef: 'old', amount: 1_000, at: new Date(NOW.getTime() - 10 * 24 * HOUR) }),
        fact({ kind: 'delivery', saleIdRef: 'old', deliveryState: 'delivered', at: new Date(NOW.getTime() - 10 * 24 * HOUR) }),
        fact({ kind: 'sale', saleIdRef: 'new', amount: 2_000, at: new Date(NOW.getTime() - HOUR) }),
        fact({ kind: 'delivery', saleIdRef: 'new', deliveryState: 'delivered', at: new Date(NOW.getTime() - HOUR) }),
      ],
      NOW,
    );
    expect(summary.week).toBe(2_000);
    expect(summary.lifetime).toBe(3_000);
    expect(summary.salesCount).toBe(2);
  });
});

describe('the store, folded', () => {
  it('reads the seed sale, delivery, refund and click-out into numbers', async () => {
    const summary = await moneySummary(db, { now: NOW });
    expect(summary.ok).toBe(true);
    if (!summary.ok) return;
    // Seed: one delivered sale (₹99), one refunded (₹149), one pending (₹99), one click-out.
    expect(summary.value.salesCount).toBe(1);
    expect(summary.value.refundedCount).toBe(1);
    expect(summary.value.clicksCount).toBe(1);
  });

  it('stores money in whole paise so nothing drifts', async () => {
    const refused = await publishSaleFact(db, { eventId: 'evt-frac', kind: 'sale', saleId: 'f1', amount: 99.5, at: NOW });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.code).toBe('INVALID_INPUT');
  });
});

describe('waitingCount and usageSummary', () => {
  it('counts waiting items only', async () => {
    const count = await waitingCount(db);
    expect(count.ok).toBe(true);
    // The seed leaves ten waiting items, one approved and one missed.
    expect(count.ok && count.value).toBe(10);
  });

  it('sums the month and the lifetime, and estimates cost at the recorded rate', async () => {
    const summary = await usageSummary(db, '2026-12');
    expect(summary.ok).toBe(true);
    if (!summary.ok) return;
    expect(summary.value.tokensIn).toBe(1_200);
    expect(summary.value.tokensOut).toBe(400);
    expect(summary.value.estimatedCost).toBe(estimateCost(1_600));
    expect(summary.value.lifetimeTokens).toBe(1_600);
    expect(summary.value.capReached).toBe(false);
  });

  it('never counts a month that has no usage', async () => {
    const summary = await usageSummary(db, '2025-01');
    expect(summary.ok && summary.value.tokensIn).toBe(0);
  });

  it('counts an expired item out of the waiting number', async () => {
    const [row] = await db.select().from(queueItems).limit(1);
    await db.execute(
      `update queue_item set state = 'expired' where queue_item_id = '${row!.queueItemId}'`,
    );
    const count = await waitingCount(db);
    expect(count.ok && count.value).toBe(9);
  });
});
