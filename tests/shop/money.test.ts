/**
 * The money facts (u4-shop, plan Step 8, BR2.2, BR4.1, performance-design §4).
 *
 * The assertion that matters most: a delivered sale with no `kind: 'delivery'`
 * fact reads **zero** in u1's fold. That is not a detail — it is why the fact is
 * written before the flag clears, and why a `paid_not_delivered` sale must never
 * get one.
 */

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearFacts, closeTestDb, freshDb, openTestDb, NOW } from '../setup';
import type { Db } from '../../src/db/client';
import { sales, salesFacts } from '../../src/db/schema';
import { foldMoney, moneySummary } from '../../src/foundation/facts/fold';
import { publishSaleFact } from '../../src/foundation/facts/write';
import { deliverSale, retryPendingFacts } from '../../src/foundation/shop/delivery';
import { salesNeedingAttention } from '../../src/foundation/shop/store';
import { clearShop, readyProduct, saleFor } from './fixtures';

/**
 * The real handle, except that writing a `kind: 'sale'` fact throws. That is the
 * one failure the fold cannot recover from on its own: the delivery fact lands,
 * the sale fact does not, and a delivery for a sale the fold never saw is ignored.
 */
function dbThatFailsTheSaleFact(real: Db): Db {
  return new Proxy(real as unknown as Record<string | symbol, unknown>, {
    get(target, property) {
      if (property === 'insert') {
        return (table: unknown) => {
          const builder = (target.insert as (value: unknown) => unknown)(table);
          if (table !== salesFacts) return builder;
          return new Proxy(builder as Record<string | symbol, unknown>, {
            get(inner, innerProperty) {
              if (innerProperty === 'values') {
                return (values: unknown) => {
                  const rows = Array.isArray(values) ? values : [values];
                  if (rows.some((row) => (row as { kind?: string }).kind === 'sale')) {
                    throw new Error('the sale fact could not be written');
                  }
                  return (inner.values as (value: unknown) => unknown)(values);
                };
              }
              const value = Reflect.get(inner, innerProperty);
              return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(inner) : value;
            },
          });
        };
      }
      const value = target[property];
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  }) as unknown as Db;
}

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
  await clearShop(db);
});

async function facts() {
  return db.select().from(salesFacts);
}

async function folded() {
  const summary = await moneySummary(db, { now: NOW });
  if (!summary.ok) throw new Error('the fold could not be read');
  return summary.value;
}

describe('a confirmed payment that is delivered', () => {
  it('writes the sale fact and the delivery fact, and the fold counts it', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, { productId: product.productId, now: NOW, factPending: true });
    await publishSaleFact(db, {
      eventId: `sale:${sale.saleId}`,
      kind: 'sale',
      saleId: sale.saleId,
      productRef: product.productId,
      platform: 'razorpay',
      amount: product.pricePaise,
      at: NOW,
    });

    const delivered = await deliverSale(db, { saleId: sale.saleId, now: NOW }, { store: product.store });
    expect(delivered.ok && delivered.value.state).toBe('delivered');

    const written = await facts();
    expect(written.map((fact) => fact.kind).sort()).toEqual(['delivery', 'sale']);
    expect(written.find((fact) => fact.kind === 'delivery')?.deliveryState).toBe('delivered');

    const [row] = await db.select().from(sales).where(eq(sales.saleId, sale.saleId));
    expect(row?.state).toBe('delivered');
    expect(row?.factPending).toBe(false);

    const summary = await folded();
    expect(summary.week).toBe(product.pricePaise);
    expect(summary.salesCount).toBe(1);
  });

  it('counts nothing when the delivery fact is missing, which is the whole point', async () => {
    const product = await readyProduct(db, NOW);
    // Paid an hour ago: the fold's 15-minute grace is what makes it "not delivered yet".
    const paidAt = new Date(NOW.getTime() - 60 * 60 * 1000);
    const sale = await saleFor(db, { productId: product.productId, now: paidAt, state: 'delivered' });
    await publishSaleFact(db, {
      eventId: `sale:${sale.saleId}`,
      kind: 'sale',
      saleId: sale.saleId,
      productRef: product.productId,
      platform: 'razorpay',
      amount: product.pricePaise,
      at: paidAt,
    });

    const summary = await folded();
    expect(summary.week).toBe(0);
    expect(summary.salesCount).toBe(0);
    expect(summary.undeliveredCount).toBe(1);
  });
});

describe('a delivery that fails', () => {
  it('leaves PAID, NOT DELIVERED, writes no delivery fact, and is visible on Sales', async () => {
    const product = await readyProduct(db, NOW);
    // Paid an hour ago, so the fold has had its chance to look for the file.
    const paidAt = new Date(NOW.getTime() - 60 * 60 * 1000);
    const sale = await saleFor(db, { productId: product.productId, now: paidAt });
    await publishSaleFact(db, {
      eventId: `sale:${sale.saleId}`,
      kind: 'sale',
      saleId: sale.saleId,
      productRef: product.productId,
      platform: 'razorpay',
      amount: product.pricePaise,
      at: paidAt,
    });

    const missing = { ...product.store, stat: async () => ({ ok: false as const, error: { code: 'FILE_MISSING', message: 'gone', retryable: false } }) };
    const delivered = await deliverSale(db, { saleId: sale.saleId, now: NOW }, { store: missing });
    expect(delivered.ok && delivered.value.state).toBe('paid_not_delivered');

    const written = await facts();
    expect(written.filter((fact) => fact.kind === 'delivery')).toHaveLength(0);

    const [row] = await db.select().from(sales).where(eq(sales.saleId, sale.saleId));
    expect(row?.state).toBe('paid_not_delivered');
    expect(row?.factPending).toBe(false);

    const attention = await salesNeedingAttention(db);
    expect(attention.ok && attention.value.map((entry) => entry.saleId)).toEqual([sale.saleId]);

    const summary = await folded();
    expect(summary.week).toBe(0);
    expect(summary.undeliveredCount).toBe(1);
  });

  it('joins the total when the owner presses deliver', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, {
      productId: product.productId,
      now: NOW,
      state: 'paid_not_delivered',
      factPending: false,
    });
    await publishSaleFact(db, {
      eventId: `sale:${sale.saleId}`,
      kind: 'sale',
      saleId: sale.saleId,
      productRef: product.productId,
      platform: 'razorpay',
      amount: product.pricePaise,
      at: NOW,
    });
    expect((await folded()).week).toBe(0);

    const delivered = await deliverSale(db, { saleId: sale.saleId, now: NOW }, { store: product.store });
    expect(delivered.ok && delivered.value.state).toBe('delivered');

    const summary = await folded();
    expect(summary.week).toBe(product.pricePaise);
    expect(summary.salesCount).toBe(1);
  });

  it('re-sends for a sale already delivered, writing no second sale or delivery fact', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, { productId: product.productId, now: NOW });
    await publishSaleFact(db, {
      eventId: `sale:${sale.saleId}`,
      kind: 'sale',
      saleId: sale.saleId,
      productRef: product.productId,
      platform: 'razorpay',
      amount: product.pricePaise,
      at: NOW,
    });
    const first = await deliverSale(db, { saleId: sale.saleId, now: NOW }, { store: product.store });
    const again = await deliverSale(db, { saleId: sale.saleId, now: NOW }, { store: product.store });

    // A second tap is a new link, not a second delivery (finding 3).
    expect(again.ok && again.value.state).toBe('reissued');
    if (first.ok && again.ok) {
      expect(again.value.token).not.toBeNull();
      expect(again.value.token).not.toBe(first.value.token);
    }

    expect((await facts()).filter((fact) => fact.kind === 'delivery')).toHaveLength(1);
    expect((await facts()).filter((fact) => fact.kind === 'sale')).toHaveLength(1);
    expect((await db.select().from(sales)).length).toBe(1);
  });
});

describe('a refund', () => {
  it('takes the sale out of revenue and leaves one refund fact', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, { productId: product.productId, now: NOW, state: 'delivered', factPending: false });
    await publishSaleFact(db, {
      eventId: `sale:${sale.saleId}`,
      kind: 'sale',
      saleId: sale.saleId,
      productRef: product.productId,
      platform: 'razorpay',
      amount: product.pricePaise,
      at: NOW,
    });
    await publishSaleFact(db, {
      eventId: `delivery:${sale.saleId}`,
      kind: 'delivery',
      saleId: sale.saleId,
      productRef: product.productId,
      platform: 'razorpay',
      amount: 0,
      deliveryState: 'delivered',
      at: NOW,
    });
    expect((await folded()).week).toBe(product.pricePaise);

    await publishSaleFact(db, {
      eventId: 'refund:rfnd_fold_1',
      kind: 'refund',
      saleId: sale.saleId,
      productRef: product.productId,
      platform: 'razorpay',
      amount: -product.pricePaise,
      at: NOW,
    });

    const summary = await folded();
    expect(summary.week).toBe(0);
    expect(summary.salesCount).toBe(0);
    expect(summary.refundedCount).toBe(1);

    const refundFacts = (await facts()).filter((fact) => fact.kind === 'refund');
    expect(refundFacts).toHaveLength(1);
    expect(foldMoney(await facts(), NOW).refundedCount).toBe(1);
  });
});

describe('a fact that never landed', () => {
  it('retries the sale fact too, and the fold counts exactly one delivered sale', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, { productId: product.productId, now: NOW, factPending: true });

    // The sale fact write fails; the file is still handed over. Without the retry
    // writing the sale fact first, this order reads zero on every screen forever.
    const delivered = await deliverSale(
      dbThatFailsTheSaleFact(db),
      { saleId: sale.saleId, now: NOW },
      { store: product.store },
    );
    expect(delivered.ok && delivered.value.state).toBe('delivered');

    const [afterDelivery] = await db.select().from(sales).where(eq(sales.saleId, sale.saleId));
    expect(afterDelivery?.state).toBe('delivered');
    expect(afterDelivery?.factPending).toBe(true);
    expect(await facts()).toHaveLength(0);
    expect((await folded()).week).toBe(0);

    const retried = await retryPendingFacts(db, NOW);
    expect(retried.ok && retried.value.retried).toBe(1);

    const written = await facts();
    expect(written.map((fact) => fact.kind).sort()).toEqual(['delivery', 'sale']);

    const [row] = await db.select().from(sales).where(eq(sales.saleId, sale.saleId));
    expect(row?.factPending).toBe(false);

    const summary = await folded();
    expect(summary.week).toBe(product.pricePaise);
    expect(summary.salesCount).toBe(1);

    // A second pass finds nothing and writes nothing.
    const again = await retryPendingFacts(db, NOW);
    expect(again.ok && again.value.retried).toBe(0);
    expect(await facts()).toHaveLength(2);
  });

  it('is retried, and the sale counts once it does', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, {
      productId: product.productId,
      now: NOW,
      state: 'delivered',
      factPending: true,
    });
    await publishSaleFact(db, {
      eventId: `sale:${sale.saleId}`,
      kind: 'sale',
      saleId: sale.saleId,
      productRef: product.productId,
      platform: 'razorpay',
      amount: product.pricePaise,
      at: NOW,
    });
    expect((await folded()).week).toBe(0);

    const retried = await retryPendingFacts(db, NOW);
    expect(retried.ok && retried.value.retried).toBe(1);

    const written = (await facts()).filter((fact) => fact.kind === 'delivery');
    expect(written).toHaveLength(1);
    expect(written[0]?.deliveryState).toBe('delivered');

    const [row] = await db.select().from(sales).where(eq(sales.saleId, sale.saleId));
    expect(row?.factPending).toBe(false);
    expect((await folded()).week).toBe(product.pricePaise);

    // A second pass finds nothing: the flag is the queue.
    const again = await retryPendingFacts(db, NOW);
    expect(again.ok && again.value.retried).toBe(0);
    expect((await facts()).filter((fact) => fact.kind === 'delivery')).toHaveLength(1);
  });

  it('has nothing to retry for a paid_not_delivered sale', async () => {
    const product = await readyProduct(db, NOW);
    await saleFor(db, { productId: product.productId, now: NOW, state: 'paid_not_delivered', factPending: false });
    const retried = await retryPendingFacts(db, NOW);
    expect(retried.ok && retried.value.retried).toBe(0);
  });
});
