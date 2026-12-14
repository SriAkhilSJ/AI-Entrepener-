/**
 * The webhook (u4-shop, plan Step 8, BR2.1–BR2.4, BR3.2).
 *
 * Every case here is one a provider will really send: a valid payment, a forged
 * signature, the same payload twice, a body too large to accept, a payment for a
 * product that is not there, and a refund for a payment this unit never saw.
 *
 * The three that must be able to fail: a forged signature writes nothing, a
 * replay writes one sale and no second delivery, and an unplaceable message is
 * recorded rather than swallowed.
 */

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearFacts, closeTestDb, freshDb, openTestDb, NOW } from '../setup';
import type { Db } from '../../src/db/client';
import { deliveries, refunds, sales, salesFacts, shopOrphans } from '../../src/db/schema';
import { handlePaymentWebhook, handleRefundWebhook } from '../../src/foundation/shop/webhooks';
import { MAX_WEBHOOK_BYTES } from '../../src/foundation/shop/provider/signature';
import { listUnappliedOrphans } from '../../src/foundation/shop/store';
import { clearShop, readyProduct, saleFor } from './fixtures';
import {
  TEST_WEBHOOK_SECRET,
  forgedSignature,
  paymentBody,
  refundBody,
  sign,
} from './stub-provider';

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

describe('a valid payment', () => {
  it('writes the sale, the delivery and both facts', async () => {
    const product = await readyProduct(db, NOW);
    const body = paymentBody({
      paymentId: 'pay_valid_1',
      amountPaise: product.pricePaise,
      productId: product.productId,
      queueItemId: product.queueItemId,
      linkToken: product.token,
      email: 'rhea@example.com',
    });

    const result = await handlePaymentWebhook(db, {
      rawBody: body,
      signature: sign(body),
      secret: TEST_WEBHOOK_SECRET,
      now: NOW,
      store: product.store,
    });

    expect(result.ok && result.value.status).toBe(200);
    expect(result.ok && result.value.state).toBe('delivered');

    const rows = await db.select().from(sales);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.state).toBe('delivered');
    expect(rows[0]?.factPending).toBe(false);
    expect(rows[0]?.deliveredAt).not.toBeNull();

    // BR3.3: a masked reference, never the buyer's address.
    expect(rows[0]?.buyerRef).not.toContain('rhea@example.com');
    expect(rows[0]?.buyerRef).toContain('@example.com');

    const deliveryRows = await db.select().from(deliveries);
    expect(deliveryRows).toHaveLength(1);
    expect(deliveryRows[0]?.saleId).toBe(rows[0]?.saleId);
    expect(deliveryRows[0]?.tokenHash).toHaveLength(64);

    const written = await facts();
    const kinds = written.map((fact) => fact.kind).sort();
    expect(kinds).toEqual(['delivery', 'sale']);
    const saleFact = written.find((fact) => fact.kind === 'sale');
    const deliveryFact = written.find((fact) => fact.kind === 'delivery');
    expect(saleFact?.eventId).toBe(`sale:${rows[0]?.saleId}`);
    expect(saleFact?.amount).toBe(product.pricePaise);
    expect(deliveryFact?.eventId).toBe(`delivery:${rows[0]?.saleId}`);
    expect(deliveryFact?.deliveryState).toBe('delivered');
  });
});

describe('a forged signature', () => {
  it('is refused with 401 and writes nothing at all', async () => {
    const product = await readyProduct(db, NOW);
    const body = paymentBody({
      paymentId: 'pay_forged_1',
      amountPaise: product.pricePaise,
      productId: product.productId,
      queueItemId: product.queueItemId,
    });

    const result = await handlePaymentWebhook(db, {
      rawBody: body,
      signature: forgedSignature(body),
      secret: TEST_WEBHOOK_SECRET,
      now: NOW,
      store: product.store,
    });

    expect(result.ok && result.value.status).toBe(401);
    expect(await db.select().from(sales)).toHaveLength(0);
    expect(await db.select().from(deliveries)).toHaveLength(0);
    expect(await facts()).toHaveLength(0);
  });

  it('is refused when the header is missing entirely', async () => {
    const body = JSON.stringify({ event: 'payment_link.paid', payload: {} });
    const result = await handlePaymentWebhook(db, {
      rawBody: body,
      signature: null,
      secret: TEST_WEBHOOK_SECRET,
      now: NOW,
    });
    expect(result.ok && result.value.status).toBe(401);
  });

  it('is refused with 503 when the server has no webhook secret', async () => {
    const body = JSON.stringify({ event: 'payment_link.paid', payload: {} });
    const result = await handlePaymentWebhook(db, { rawBody: body, signature: sign(body), secret: null, now: NOW });
    expect(result.ok && result.value.status).toBe(503);
    expect(await db.select().from(sales)).toHaveLength(0);
  });
});

describe('a replayed payload', () => {  it('is acknowledged, writes one sale, and creates no second delivery', async () => {
    const product = await readyProduct(db, NOW);
    const body = paymentBody({
      paymentId: 'pay_replay_1',
      amountPaise: product.pricePaise,
      productId: product.productId,
      queueItemId: product.queueItemId,
    });

    const first = await handlePaymentWebhook(db, {
      rawBody: body,
      signature: sign(body),
      secret: TEST_WEBHOOK_SECRET,
      now: NOW,
      store: product.store,
    });
    const second = await handlePaymentWebhook(db, {
      rawBody: body,
      signature: sign(body),
      secret: TEST_WEBHOOK_SECRET,
      now: new Date(NOW.getTime() + 60_000),
      store: product.store,
    });

    expect(first.ok && first.value.status).toBe(200);
    expect(second.ok && second.value.status).toBe(200);
    expect(second.ok && second.value.duplicate).toBe(true);

    expect(await db.select().from(sales)).toHaveLength(1);
    expect(await db.select().from(deliveries)).toHaveLength(1);
    expect(await facts()).toHaveLength(2);
  });
});

describe('an oversized body', () => {
  it('is refused before parsing, even with a valid signature', async () => {
    const product = await readyProduct(db, NOW);
    const padding = 'x'.repeat(MAX_WEBHOOK_BYTES + 100);
    const body = paymentBody({
      paymentId: 'pay_big_1',
      amountPaise: product.pricePaise,
      productId: product.productId,
      queueItemId: product.queueItemId,
    }).replace('"status":"captured"', `"status":"captured","pad":"${padding}"`);

    const result = await handlePaymentWebhook(db, {
      rawBody: body,
      signature: sign(body),
      secret: TEST_WEBHOOK_SECRET,
      now: NOW,
      store: product.store,
    });

    expect(result.ok && result.value.status).toBe(413);
    expect(await db.select().from(sales)).toHaveLength(0);
    expect(await facts()).toHaveLength(0);
  });
});

describe('a message that cannot be placed', () => {
  it('records an orphan with a sentence when the product is unknown, and sells nothing', async () => {
    const body = paymentBody({
      paymentId: 'pay_unknown_1',
      amountPaise: 29_900,
      productId: 'prod_does_not_exist',
    });

    const result = await handlePaymentWebhook(db, {
      rawBody: body,
      signature: sign(body),
      secret: TEST_WEBHOOK_SECRET,
      now: NOW,
    });

    expect(result.ok && result.value.status).toBe(200);
    expect(result.ok && result.value.orphan).toBe(true);
    expect(await db.select().from(sales)).toHaveLength(0);

    const orphans = await db.select().from(shopOrphans);
    expect(orphans).toHaveLength(1);
    expect(orphans[0]?.kind).toBe('payment');
    expect(orphans[0]?.sentence.length).toBeGreaterThan(10);
  });

  it('records a refund orphan for a payment it never saw, and never drops it', async () => {
    const body = refundBody({ refundId: 'rfnd_orphan_1', paymentId: 'pay_never_seen', amountPaise: 29_900 });

    const result = await handleRefundWebhook(db, {
      rawBody: body,
      signature: sign(body),
      secret: TEST_WEBHOOK_SECRET,
      now: NOW,
    });

    expect(result.ok && result.value.status).toBe(200);
    expect(result.ok && result.value.orphan).toBe(true);
    const orphans = await db.select().from(shopOrphans);
    expect(orphans).toHaveLength(1);
    expect(orphans[0]?.kind).toBe('refund');
    // Everything a later payment needs to apply it is on the row.
    expect(orphans[0]?.paymentRef).toBe('pay_never_seen');
    expect(orphans[0]?.amountPaise).toBe(29_900);
    expect(orphans[0]?.appliedAt).toBeNull();
    expect(await db.select().from(refunds)).toHaveLength(0);
  });

  it('moves an existing sale to refunded and writes one refund fact', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, {
      productId: product.productId,
      now: NOW,
      providerPaymentId: 'pay_refund_me',
      state: 'delivered',
    });

    const body = refundBody({ refundId: 'rfnd_real_1', paymentId: sale.providerPaymentId, amountPaise: 29_900 });
    const result = await handleRefundWebhook(db, {
      rawBody: body,
      signature: sign(body),
      secret: TEST_WEBHOOK_SECRET,
      now: NOW,
    });

    expect(result.ok && result.value.status).toBe(200);
    const [row] = await db.select().from(sales).where(eq(sales.saleId, sale.saleId));
    expect(row?.state).toBe('refunded');
    expect(row?.factPending).toBe(false);

    const refundRows = await db.select().from(refunds).where(eq(refunds.saleId, sale.saleId));
    expect(refundRows).toHaveLength(1);
    expect(refundRows[0]?.amountPaise).toBe(29_900);

    const written = await facts();
    const refundFact = written.find((fact) => fact.kind === 'refund');
    expect(refundFact?.eventId).toBe('refund:rfnd_real_1');
    expect(refundFact?.amount).toBe(-29_900);
  });

  it('absorbs a replayed refund without a second fact', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, {
      productId: product.productId,
      now: NOW,
      providerPaymentId: 'pay_refund_twice',
      state: 'delivered',
    });
    const body = refundBody({ refundId: 'rfnd_twice', paymentId: sale.providerPaymentId, amountPaise: 29_900 });

    await handleRefundWebhook(db, { rawBody: body, signature: sign(body), secret: TEST_WEBHOOK_SECRET, now: NOW });
    const second = await handleRefundWebhook(db, { rawBody: body, signature: sign(body), secret: TEST_WEBHOOK_SECRET, now: NOW });

    expect(second.ok && second.value.duplicate).toBe(true);
    const refundFacts = (await facts()).filter((fact) => fact.kind === 'refund');
    expect(refundFacts).toHaveLength(1);
  });

  it('writes nothing for a body that is not JSON', async () => {
    const body = 'not json at all';
    const result = await handlePaymentWebhook(db, {
      rawBody: body,
      signature: sign(body),
      secret: TEST_WEBHOOK_SECRET,
      now: NOW,
    });
    expect(result.ok && result.value.status).toBe(200);
    expect(await db.select().from(sales)).toHaveLength(0);
  });
});

/* -------------------------------------------------------------------------- *
 * Repair findings. Each of these fails if its guard is removed.
 * -------------------------------------------------------------------------- */

/** The real handle, except that an insert into `delivery` throws. */
function dbThatFailsTheDeliveryInsert(real: Db): Db {
  return new Proxy(real as unknown as Record<string | symbol, unknown>, {
    get(target, property) {
      if (property === 'insert') {
        return (table: unknown) => {
          if (table === deliveries) throw new Error('insert into delivery failed');
          return (target.insert as (value: unknown) => unknown)(table);
        };
      }
      const value = target[property];
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  }) as unknown as Db;
}

describe('finding 1 — a sale stuck in `paid` is finished by the next delivery attempt', () => {
  it('delivers on the replay when the first attempt died after the sale was committed', async () => {
    const product = await readyProduct(db, NOW);
    const body = paymentBody({
      paymentId: 'pay_stuck_1',
      amountPaise: product.pricePaise,
      productId: product.productId,
      queueItemId: product.queueItemId,
    });

    // First delivery: the sale commits, the delivery does not.
    const first = await handlePaymentWebhook(dbThatFailsTheDeliveryInsert(db), {
      rawBody: body,
      signature: sign(body),
      secret: TEST_WEBHOOK_SECRET,
      now: NOW,
      store: product.store,
    });
    expect(first.ok).toBe(false);

    const [stuck] = await db.select().from(sales);
    expect(stuck?.state).toBe('paid');
    expect(await db.select().from(deliveries)).toHaveLength(0);

    // The provider retries: the sale exists, and its file is handed over now.
    const replay = await handlePaymentWebhook(db, {
      rawBody: body,
      signature: sign(body),
      secret: TEST_WEBHOOK_SECRET,
      now: new Date(NOW.getTime() + 60_000),
      store: product.store,
    });
    expect(replay.ok && replay.value.duplicate).toBe(true);
    expect(replay.ok && replay.value.state).toBe('delivered');

    const [row] = await db.select().from(sales);
    expect(row?.state).toBe('delivered');
    expect(row?.factPending).toBe(false);
    expect(await db.select().from(deliveries)).toHaveLength(1);
    expect((await facts()).filter((fact) => fact.kind === 'delivery')).toHaveLength(1);
  });

  it('finishes a `paid_not_delivered` order on the replay too', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, {
      productId: product.productId,
      now: NOW,
      providerPaymentId: 'pay_stuck_2',
      state: 'paid_not_delivered',
      factPending: false,
    });
    const body = paymentBody({
      paymentId: sale.providerPaymentId,
      amountPaise: product.pricePaise,
      productId: product.productId,
      queueItemId: product.queueItemId,
    });

    const replay = await handlePaymentWebhook(db, {
      rawBody: body,
      signature: sign(body),
      secret: TEST_WEBHOOK_SECRET,
      now: NOW,
      store: product.store,
    });
    expect(replay.ok && replay.value.state).toBe('delivered');

    const [row] = await db.select().from(sales).where(eq(sales.saleId, sale.saleId));
    expect(row?.state).toBe('delivered');
  });
});

describe('finding 2 — only a confirmed payment is money', () => {
  it('records nothing for a payment.failed carrying our notes', async () => {
    const product = await readyProduct(db, NOW);
    const body = paymentBody({
      paymentId: 'pay_failed_1',
      amountPaise: product.pricePaise,
      productId: product.productId,
      queueItemId: product.queueItemId,
      event: 'payment.failed',
      status: 'failed',
    });

    const result = await handlePaymentWebhook(db, {
      rawBody: body,
      signature: sign(body),
      secret: TEST_WEBHOOK_SECRET,
      now: NOW,
      store: product.store,
    });

    expect(result.ok && result.value.status).toBe(200);
    expect(result.ok && result.value.saleId).toBeUndefined();
    expect(await db.select().from(sales)).toHaveLength(0);
    expect(await db.select().from(deliveries)).toHaveLength(0);
    expect(await facts()).toHaveLength(0);
  });

  it('records nothing for an authorised-but-uncaptured payment', async () => {
    const product = await readyProduct(db, NOW);
    const body = paymentBody({
      paymentId: 'pay_authorized_1',
      amountPaise: product.pricePaise,
      productId: product.productId,
      queueItemId: product.queueItemId,
      event: 'payment.authorized',
      status: 'authorized',
    });

    const result = await handlePaymentWebhook(db, {
      rawBody: body,
      signature: sign(body),
      secret: TEST_WEBHOOK_SECRET,
      now: NOW,
      store: product.store,
    });
    expect(result.ok && result.value.status).toBe(200);
    expect(await db.select().from(sales)).toHaveLength(0);
  });

  it('accepts payment.captured even though the link event is not the one that arrived', async () => {
    const product = await readyProduct(db, NOW);
    const body = paymentBody({
      paymentId: 'pay_captured_1',
      amountPaise: product.pricePaise,
      productId: product.productId,
      queueItemId: product.queueItemId,
      event: 'payment.captured',
    });

    const result = await handlePaymentWebhook(db, {
      rawBody: body,
      signature: sign(body),
      secret: TEST_WEBHOOK_SECRET,
      now: NOW,
      store: product.store,
    });
    expect(result.ok && result.value.state).toBe('delivered');
    expect(await db.select().from(sales)).toHaveLength(1);
  });
});

describe('the refund of an order that never counted', () => {
  it('records the refund and the state, and writes no refund fact', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, {
      productId: product.productId,
      now: NOW,
      providerPaymentId: 'pay_refund_uncounted',
      state: 'paid_not_delivered',
      factPending: false,
    });
    const body = refundBody({
      refundId: 'rfnd_uncounted',
      paymentId: sale.providerPaymentId,
      amountPaise: 29_900,
    });

    const result = await handleRefundWebhook(db, {
      rawBody: body,
      signature: sign(body),
      secret: TEST_WEBHOOK_SECRET,
      now: NOW,
    });
    expect(result.ok && result.value.status).toBe(200);

    const [row] = await db.select().from(sales).where(eq(sales.saleId, sale.saleId));
    expect(row?.state).toBe('refunded');

    const refundRows = await db.select().from(refunds).where(eq(refunds.saleId, sale.saleId));
    expect(refundRows).toHaveLength(1);

    // Nothing was counted, so there is nothing to reverse.
    expect((await facts()).filter((fact) => fact.kind === 'refund')).toHaveLength(0);
  });
});

describe('a refund that arrives before its payment', () => {
  it('is applied when the payment lands: the sale is refunded, linked, and never delivered', async () => {
    const product = await readyProduct(db, NOW);
    const refundText = refundBody({ refundId: 'rfnd_early_1', paymentId: 'pay_early_1', amountPaise: 29_900 });

    const first = await handleRefundWebhook(db, {
      rawBody: refundText,
      signature: sign(refundText),
      secret: TEST_WEBHOOK_SECRET,
      now: NOW,
    });
    expect(first.ok && first.value.orphan).toBe(true);
    expect(await db.select().from(sales)).toHaveLength(0);

    const paymentText = paymentBody({
      paymentId: 'pay_early_1',
      amountPaise: product.pricePaise,
      productId: product.productId,
      queueItemId: product.queueItemId,
    });
    const second = await handlePaymentWebhook(db, {
      rawBody: paymentText,
      signature: sign(paymentText),
      secret: TEST_WEBHOOK_SECRET,
      now: new Date(NOW.getTime() + 60_000),
      store: product.store,
    });

    expect(second.ok && second.value.state).toBe('refunded');

    const [row] = await db.select().from(sales);
    expect(row?.state).toBe('refunded');
    expect(row?.factPending).toBe(false);

    // Nothing was handed over, so nothing can be downloaded.
    expect(await db.select().from(deliveries)).toHaveLength(0);

    const refundRows = await db.select().from(refunds);
    expect(refundRows).toHaveLength(1);
    expect(refundRows[0]?.providerRefundId).toBe('rfnd_early_1');
    expect(refundRows[0]?.saleId).toBe(row?.saleId);

    const written = await facts();
    // The sale never counted, so there is no refund fact to write; the sale fact
    // is there so the fold knows the order existed and was returned.
    expect(written.filter((fact) => fact.kind === 'refund')).toHaveLength(0);
    expect(written.filter((fact) => fact.kind === 'sale')).toHaveLength(1);

    // The message is placed, so the Sales screen stops asking about it.
    const unplaced = await listUnappliedOrphans(db);
    expect(unplaced.ok && unplaced.value).toHaveLength(0);
  });
});

describe('minor — a link event is not a blank cheque', () => {
  it('records nothing for a payment_link.paid whose payment is not captured', async () => {
    const product = await readyProduct(db, NOW);
    const body = paymentBody({
      paymentId: 'pay_link_uncaptured',
      amountPaise: product.pricePaise,
      productId: product.productId,
      queueItemId: product.queueItemId,
      event: 'payment_link.paid',
      status: 'authorized',
    });

    const result = await handlePaymentWebhook(db, {
      rawBody: body,
      signature: sign(body),
      secret: TEST_WEBHOOK_SECRET,
      now: NOW,
      store: product.store,
    });

    expect(result.ok && result.value.status).toBe(200);
    expect(await db.select().from(sales)).toHaveLength(0);
    expect(await db.select().from(deliveries)).toHaveLength(0);
  });
});
