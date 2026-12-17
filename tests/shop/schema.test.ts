/**
 * The shop's data model (u4-shop, plan Step 4).
 *
 * The three guarantees a test can prove at the database rather than in code:
 * one sale per provider payment id, one delivery per token hash, one refund per
 * provider refund id — and the two states the schema refuses to hold: a "ready"
 * product with no file, and a "delivered" sale with no delivery time.
 */

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { deliveries, linkTokens, queueItems, refunds, sales, shopProducts } from '../../src/db/schema';
import { approvedListing, clearShop, saleFor } from './fixtures';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearShop(db);
});

async function aProduct(productId = 'prod_schema_1', queueItemId?: string): Promise<{ productId: string; queueItemId: string }> {
  const listing = queueItemId === undefined ? await approvedListing(db, new Date()) : { queueItemId };
  await db.insert(shopProducts).values({
    productId,
    listingQueueItemId: listing.queueItemId,
    format: 'prompt_pack',
    title: 'The Friday Invoice Kit',
    fileRef: 'r2://products/abc.pdf',
    fileBytes: 1024,
    pricePaise: 29_900,
    priceSource: 'ladder',
    state: 'ready',
    manufacturedAt: new Date(),
  });
  return { productId, queueItemId: listing.queueItemId };
}

describe('the tables', () => {
  it('creates every table this unit names', async () => {
    const rows = (await db.execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_schema = 'public'`,
    )) as unknown as { rows: { table_name: string }[] };
    const present = new Set(rows.rows.map((row) => row.table_name));
    for (const table of ['shop_product', 'sale', 'delivery', 'click_out', 'refund', 'link_token', 'shop_orphan']) {
      expect(present.has(table), `${table} is missing`).toBe(true);
    }
  });

  it('keeps u1’s product table for C6d and puts this unit’s product beside it', async () => {
    const rows = (await db.execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_schema = 'public'`,
    )) as unknown as { rows: { table_name: string }[] };
    const present = new Set(rows.rows.map((row) => row.table_name));
    // Both exist: u1's `product` is the record publishing reads, `shop_product` is
    // this unit's entity. Recorded as a deviation in `code-summary.md`.
    expect(present.has('product')).toBe(true);
    expect(present.has('shop_product')).toBe(true);
  });
});

describe('one row per provider id', () => {
  it('refuses a second sale for the same provider payment id', async () => {
    const product = await aProduct();
    await saleFor(db, { productId: product.productId, now: new Date(), providerPaymentId: 'pay_once' });
    await expect(
      saleFor(db, { productId: product.productId, now: new Date(), providerPaymentId: 'pay_once' }),
    ).rejects.toThrow();
  });

  it('refuses a second delivery for the same token hash', async () => {
    const product = await aProduct();
    const sale = await saleFor(db, { productId: product.productId, now: new Date() });
    const row = { saleId: sale.saleId, tokenHash: 'hash-one', expiresAt: new Date(Date.now() + 1000) };
    await db.insert(deliveries).values(row);
    await expect(db.insert(deliveries).values(row)).rejects.toThrow();
  });

  it('refuses a second refund for the same provider refund id', async () => {
    const product = await aProduct();
    const sale = await saleFor(db, { productId: product.productId, now: new Date() });
    const row = { saleId: sale.saleId, providerRefundId: 'rfnd_one', amountPaise: 29_900, refundedAt: new Date() };
    await db.insert(refunds).values(row);
    await expect(db.insert(refunds).values(row)).rejects.toThrow();
  });

  it('refuses a second product for the same listing', async () => {
    const product = await aProduct();
    await expect(aProduct('prod_schema_2', product.queueItemId)).rejects.toThrow();
  });

  it('refuses a second link token row for the same token', async () => {
    const listing = await approvedListing(db, new Date());
    await db.insert(linkTokens).values({ token: 'same-token', kind: 'buy', queueItemId: listing.queueItemId });
    await expect(
      db.insert(linkTokens).values({ token: 'same-token', kind: 'buy', queueItemId: listing.queueItemId }),
    ).rejects.toThrow();
  });
});

describe('the sale states', () => {
  it('holds each of the four states', async () => {
    const product = await aProduct();
    for (const state of ['paid', 'delivered', 'paid_not_delivered', 'refunded'] as const) {
      const sale = await saleFor(db, { productId: product.productId, now: new Date(), state });
      const [row] = await db.select().from(sales).where(sql`${sales.saleId} = ${sale.saleId}`);
      expect(row?.state).toBe(state);
    }
  });

  it('refuses a state that is not one of the four', async () => {
    const product = await aProduct();
    await expect(
      db.execute(sql`insert into sale (provider_payment_id, product_id, amount_paise, buyer_ref, state, paid_at)
        values ('pay_bad', ${product.productId}, 100, 'x', 'sold', now())`),
    ).rejects.toThrow();
  });

  it('refuses a delivered sale with no delivery time', async () => {
    const product = await aProduct();
    await expect(
      db.execute(sql`insert into sale (provider_payment_id, product_id, amount_paise, buyer_ref, state, paid_at)
        values ('pay_nodelivery', ${product.productId}, 100, 'x', 'delivered', now())`),
    ).rejects.toThrow();
  });

  it('defaults factPending to true, so a new sale is never counted by accident', async () => {
    const product = await aProduct();
    const sale = await saleFor(db, { productId: product.productId, now: new Date() });
    const [row] = await db.select().from(sales).where(sql`${sales.saleId} = ${sale.saleId}`);
    expect(row?.factPending).toBe(true);
  });
});

describe('the product states', () => {
  it('refuses a ready product with no file', async () => {
    const listing = await approvedListing(db, new Date());
    await expect(
      db.insert(shopProducts).values({
        productId: 'prod_nofile',
        listingQueueItemId: listing.queueItemId,
        format: 'ebook',
        title: 'Nothing to sell',
        pricePaise: 19_900,
        priceSource: 'ladder',
        state: 'ready',
      }),
    ).rejects.toThrow();
  });

  it('refuses a refused product with no reason', async () => {
    const listing = await approvedListing(db, new Date());
    await expect(
      db.insert(shopProducts).values({
        productId: 'prod_noreason',
        listingQueueItemId: listing.queueItemId,
        format: 'ebook',
        title: 'Refused',
        pricePaise: 19_900,
        priceSource: 'ladder',
        state: 'refused',
      }),
    ).rejects.toThrow();
  });

  it('refuses a price of zero', async () => {
    const listing = await approvedListing(db, new Date());
    await expect(
      db.insert(shopProducts).values({
        productId: 'prod_free',
        listingQueueItemId: listing.queueItemId,
        format: 'ebook',
        title: 'Free',
        pricePaise: 0,
        priceSource: 'ladder',
        state: 'manufacturing',
      }),
    ).rejects.toThrow();
  });

  it('requires every product to name the listing it came from', async () => {
    const rows = await db.select({ id: queueItems.queueItemId }).from(queueItems).limit(1);
    expect(rows.length).toBeGreaterThan(0);
    await expect(
      db.insert(shopProducts).values({
        productId: 'prod_orphan',
        listingQueueItemId: '00000000-0000-4000-8000-000000000000',
        format: 'ebook',
        title: 'Nowhere',
        pricePaise: 100,
        priceSource: 'ladder',
        state: 'manufacturing',
      }),
    ).rejects.toThrow();
  });
});
