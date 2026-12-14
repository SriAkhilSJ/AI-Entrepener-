/**
 * The repository layer (u4-shop, plan Step 6).
 *
 * The properties that must hold at the store, not in a handler: a payment id
 * makes one sale, a token hash round-trips and its token is not stored, and the
 * only sales a retry pass finds are the ones that still owe a delivery fact.
 */

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { deliveries, sales, shopOrphans } from '../../src/db/schema';
import { hashDeliveryToken } from '../../src/foundation/shop/delivery';
import {
  attachLinkTokenToItem,
  deliveriesForSale,
  deliveryByTokenHash,
  insertClickOut,
  insertDelivery,
  insertLinkToken,
  insertOrphanIfAbsent,
  insertRefundIfAbsent,
  insertSaleIfAbsent,
  linkTokenByToken,
  listUnappliedOrphans,
  markOrphanApplied,
  productByListing,
  productById,
  refundsForSale,
  saleByPaymentId,
  salesAwaitingFact,
  salesNeedingAttention,
  salesOverview,
  setSaleState,
} from '../../src/foundation/shop/store';
import { approvedListing, clearShop, clickOutCount, readyProduct, saleFor } from './fixtures';
import { NOW } from '../setup';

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

describe('a sale per provider payment id', () => {
  it('creates one sale and reports the second write as a repeat', async () => {
    const product = await readyProduct(db, NOW);
    const first = await insertSaleIfAbsent(db, {
      providerPaymentId: 'pay_store_1',
      productId: product.productId,
      amountPaise: product.pricePaise,
      buyerRef: 'r•••@example.com',
      paidAt: NOW,
    });
    expect(first.ok && first.value.created).toBe(true);

    const second = await insertSaleIfAbsent(db, {
      providerPaymentId: 'pay_store_1',
      productId: product.productId,
      amountPaise: product.pricePaise,
      buyerRef: 'r•••@example.com',
      paidAt: NOW,
    });
    expect(second.ok && second.value.created).toBe(false);
    if (first.ok && second.ok) expect(second.value.sale.saleId).toBe(first.value.sale.saleId);

    const rows = await db.select().from(sales).where(eq(sales.providerPaymentId, 'pay_store_1'));
    expect(rows).toHaveLength(1);
  });

  it('finds a sale by its payment id and reports a missing one as null', async () => {
    const product = await readyProduct(db, NOW);
    await saleFor(db, { productId: product.productId, now: NOW, providerPaymentId: 'pay_store_2' });
    const found = await saleByPaymentId(db, 'pay_store_2');
    expect(found.ok && found.value?.providerPaymentId).toBe('pay_store_2');
    const missing = await saleByPaymentId(db, 'pay_never');
    expect(missing.ok && missing.value).toBeNull();
  });
});

describe('a token hash round-trips', () => {
  it('stores the hash, finds it by hash, and keeps no plaintext token', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, { productId: product.productId, now: NOW });
    const token = 'the-delivery-token-0001';
    const inserted = await insertDelivery(db, {
      saleId: sale.saleId,
      tokenHash: hashDeliveryToken(token),
      expiresAt: new Date(NOW.getTime() + 72 * 60 * 60 * 1000),
    });
    expect(inserted.ok).toBe(true);

    const found = await deliveryByTokenHash(db, hashDeliveryToken(token));
    expect(found.ok && found.value?.saleId).toBe(sale.saleId);

    const wrong = await deliveryByTokenHash(db, hashDeliveryToken('not-the-token'));
    expect(wrong.ok && wrong.value).toBeNull();

    const [row] = await db.select().from(deliveries).where(eq(deliveries.saleId, sale.saleId));
    expect(row?.tokenHash).not.toBe(token);
    expect(row?.tokenHash).toBe(hashDeliveryToken(token));
    expect(row?.downloads).toBe(0);
    expect(row?.maxDownloads).toBe(5);

    const all = await deliveriesForSale(db, sale.saleId);
    expect(all.ok && all.value).toHaveLength(1);
  });
});

describe('the fact-pending flag', () => {
  it('finds a delivered sale that still owes its delivery fact', async () => {
    const product = await readyProduct(db, NOW);
    await saleFor(db, { productId: product.productId, now: NOW, state: 'delivered', factPending: true });
    const pending = await salesAwaitingFact(db);
    expect(pending.ok && pending.value).toHaveLength(1);
  });

  it('does not find a paid_not_delivered sale, or one whose fact landed', async () => {
    const product = await readyProduct(db, NOW);
    await saleFor(db, { productId: product.productId, now: NOW, state: 'paid_not_delivered', factPending: false });
    await saleFor(db, { productId: product.productId, now: NOW, state: 'delivered', factPending: false });
    const pending = await salesAwaitingFact(db);
    expect(pending.ok && pending.value).toHaveLength(0);
  });

  it('finds PAID, NOT DELIVERED for the attention list', async () => {
    const product = await readyProduct(db, NOW);
    const attention = await saleFor(db, { productId: product.productId, now: NOW, state: 'paid_not_delivered' });
    const rows = await salesNeedingAttention(db);
    expect(rows.ok && rows.value.map((row) => row.saleId)).toEqual([attention.saleId]);
  });
});

describe('the rest of the rows', () => {
  it('includes a sale stuck in `paid` in the attention list (finding 1)', async () => {
    const product = await readyProduct(db, NOW);
    const stuck = await saleFor(db, { productId: product.productId, now: NOW, state: 'paid' });

    const attention = await salesNeedingAttention(db);
    expect(attention.ok && attention.value.map((row) => row.saleId)).toEqual([stuck.saleId]);

    const overview = await salesOverview(db);
    expect(overview.ok && overview.value.attention.map((row) => row.state)).toEqual(['paid']);
  });

  it('records one refund per provider refund id', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, { productId: product.productId, now: NOW });
    const first = await insertRefundIfAbsent(db, {
      saleId: sale.saleId,
      providerRefundId: 'rfnd_store_1',
      amountPaise: 29_900,
      refundedAt: NOW,
    });
    const second = await insertRefundIfAbsent(db, {
      saleId: sale.saleId,
      providerRefundId: 'rfnd_store_1',
      amountPaise: 29_900,
      refundedAt: NOW,
    });
    expect(first.ok && first.value.created).toBe(true);
    expect(second.ok && second.value.created).toBe(false);
    const rows = await refundsForSale(db, sale.saleId);
    expect(rows.ok && rows.value).toHaveLength(1);
  });

  it('records one orphan per event reference', async () => {
    const first = await insertOrphanIfAbsent(db, {
      kind: 'payment',
      eventRef: 'payment:pay_orphan',
      providerRef: 'pay_orphan',
      sentence: 'A payment for a product I do not have.',
      at: NOW,
    });
    const second = await insertOrphanIfAbsent(db, {
      kind: 'payment',
      eventRef: 'payment:pay_orphan',
      providerRef: 'pay_orphan',
      sentence: 'A payment for a product I do not have.',
      at: NOW,
    });
    expect(first.ok && first.value.created).toBe(true);
    expect(second.ok && second.value.created).toBe(false);
  });

  it('shows only the unplaced orphans, and stops showing one once it is placed', async () => {
    const refundOrphan = await insertOrphanIfAbsent(db, {
      kind: 'refund',
      eventRef: 'refund:rfnd_shown',
      providerRef: 'rfnd_shown',
      paymentRef: 'pay_shown',
      amountPaise: 29_900,
      sentence: 'A refund arrived for a payment I never saw.',
      at: NOW,
    });
    if (!refundOrphan.ok) throw new Error('the orphan was not recorded');

    const before = await listUnappliedOrphans(db);
    expect(before.ok && before.value.map((row) => row.providerRef)).toEqual(['rfnd_shown']);

    await markOrphanApplied(db, refundOrphan.value.orphanId, NOW);

    const after = await listUnappliedOrphans(db);
    expect(after.ok && after.value).toHaveLength(0);
    // The row is kept, so the record is not rewritten; it is only marked.
    expect(await db.select().from(shopOrphans)).toHaveLength(1);
  });

  it('attaches a link token to the item it was drafted for', async () => {
    const listing = await approvedListing(db, NOW);
    await insertLinkToken(db, { token: 'affiliate-token-1', kind: 'affiliate', targetUrl: 'https://example.org/a', platform: 'amazon' });
    const before = await linkTokenByToken(db, 'affiliate-token-1');
    expect(before.ok && before.value?.queueItemId).toBeNull();
    await attachLinkTokenToItem(db, 'affiliate-token-1', listing.queueItemId);
    const after = await linkTokenByToken(db, 'affiliate-token-1');
    expect(after.ok && after.value?.queueItemId).toBe(listing.queueItemId);
  });

  it('reads a product by its listing and by its id', async () => {
    const product = await readyProduct(db, NOW);
    const byListing = await productByListing(db, product.queueItemId);
    expect(byListing.ok && byListing.value?.productId).toBe(product.productId);
    const byId = await productById(db, product.productId);
    expect(byId.ok && byId.value?.state).toBe('ready');
  });

  it('moves a sale between states without losing its row', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, { productId: product.productId, now: NOW });
    await setSaleState(db, sale.saleId, { state: 'paid_not_delivered', factPending: false });
    const moved = await saleByPaymentId(db, sale.providerPaymentId);
    expect(moved.ok && moved.value?.state).toBe('paid_not_delivered');
    expect(moved.ok && moved.value?.factPending).toBe(false);
  });

  it('separates the attention list, the sales and the click-outs', async () => {
    const product = await readyProduct(db, NOW);
    await saleFor(db, { productId: product.productId, now: NOW, state: 'delivered' });
    await saleFor(db, { productId: product.productId, now: NOW, state: 'paid_not_delivered' });
    await insertClickOut(db, {
      linkToken: product.token,
      postRef: product.queueItemId,
      platform: 'own',
      targetUrl: 'https://app.example.test/buy/token',
      clickedAt: NOW,
    });

    const overview = await salesOverview(db);
    expect(overview.ok).toBe(true);
    if (overview.ok) {
      expect(overview.value.attention).toHaveLength(1);
      expect(overview.value.sales).toHaveLength(1);
      expect(overview.value.clickOuts).toHaveLength(1);
    }
    expect(await clickOutCount(db)).toBe(1);
  });
});
