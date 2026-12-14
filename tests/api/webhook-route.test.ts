/**
 * The two webhook routes (u4-shop, Step 10).
 *
 * A route test proves what a unit test cannot: the body is capped before it is
 * read, a bad signature is 401 with no row written, and a provider's retry is
 * answered 200 while changing nothing.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearFacts, closeTestDb, freshDb, openTestDb, NOW } from '../setup';
import type { Db } from '../../src/db/client';
import { deliveries, sales, salesFacts, shopOrphans } from '../../src/db/schema';
import { POST as paymentRoute } from '../../src/app/api/webhook/payment/route';
import { POST as refundRoute } from '../../src/app/api/webhook/refund/route';
import { MAX_WEBHOOK_BYTES } from '../../src/foundation/shop/provider/signature';
import { clearShop, readyProduct } from '../shop/fixtures';
import { TEST_WEBHOOK_SECRET, forgedSignature, paymentBody, refundBody, sign } from '../shop/stub-provider';

let db: Db;
const ADDRESS = '203.0.113.21';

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
  process.env.RAZORPAY_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;
});
afterEach(() => {
  delete process.env.RAZORPAY_WEBHOOK_SECRET;
});

function request(body: string, options: { signature?: string | null; declaredLength?: number } = {}): Request {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-forwarded-for': ADDRESS,
  };
  if (options.signature !== null) headers['x-razorpay-signature'] = options.signature ?? sign(body);
  if (options.declaredLength !== undefined) headers['content-length'] = String(options.declaredLength);
  return new Request('http://127.0.0.1:3100/api/webhook/payment', { method: 'POST', headers, body });
}

function refundRequest(body: string, signature: string | null = sign(body)): Request {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-forwarded-for': ADDRESS,
  };
  if (signature !== null) headers['x-razorpay-signature'] = signature;
  return new Request('http://127.0.0.1:3100/api/webhook/refund', { method: 'POST', headers, body });
}

describe('POST /api/webhook/payment', () => {
  it('answers 401 on a bad signature and writes nothing', async () => {
    const product = await readyProduct(db, NOW);
    const body = paymentBody({
      paymentId: 'pay_route_forged',
      amountPaise: product.pricePaise,
      productId: product.productId,
      queueItemId: product.queueItemId,
    });

    const response = await paymentRoute(request(body, { signature: forgedSignature(body) }));
    expect(response.status).toBe(401);

    expect(await db.select().from(sales)).toHaveLength(0);
    expect(await db.select().from(salesFacts)).toHaveLength(0);
  });

  it('answers 200 on a replay and writes one sale', async () => {
    const product = await readyProduct(db, NOW);
    const body = paymentBody({
      paymentId: 'pay_route_replay',
      amountPaise: product.pricePaise,
      productId: product.productId,
      queueItemId: product.queueItemId,
    });

    const first = await paymentRoute(request(body));
    const second = await paymentRoute(request(body));

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as { duplicate?: boolean };
    expect(secondBody.duplicate).toBe(true);

    expect(await db.select().from(sales)).toHaveLength(1);
    expect(await db.select().from(deliveries)).toHaveLength(1);
  });

  it('refuses an oversized body with 413 before reading it', async () => {
    const body = paymentBody({ paymentId: 'pay_route_big', amountPaise: 100, productId: 'x' });
    const response = await paymentRoute(
      request(body, { declaredLength: MAX_WEBHOOK_BYTES + 1, signature: sign(body) }),
    );
    expect(response.status).toBe(413);
    expect(await db.select().from(sales)).toHaveLength(0);
  });

  it('answers 503 when the server has no webhook secret', async () => {
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
    const body = paymentBody({ paymentId: 'pay_route_nosecret', amountPaise: 100, productId: 'x' });
    const response = await paymentRoute(request(body));
    expect(response.status).toBe(503);
    expect(await db.select().from(sales)).toHaveLength(0);
  });

  it('records an unknown product as an orphan and answers 200', async () => {
    const body = paymentBody({ paymentId: 'pay_route_orphan', amountPaise: 29_900, productId: 'prod_nope' });
    const response = await paymentRoute(request(body));
    expect(response.status).toBe(200);
    expect(await db.select().from(shopOrphans)).toHaveLength(1);
    expect(await db.select().from(sales)).toHaveLength(0);
  });
});

describe('POST /api/webhook/refund', () => {
  it('answers 401 on a bad signature and leaves the sale alone', async () => {
    const body = refundBody({ refundId: 'rfnd_route_1', paymentId: 'pay_never', amountPaise: 100 });
    const response = await refundRoute(refundRequest(body, forgedSignature(body)));
    expect(response.status).toBe(401);
    expect(await db.select().from(shopOrphans)).toHaveLength(0);
  });

  it('records a refund reported for a payment it knows', async () => {
    const product = await readyProduct(db, NOW);
    const payment = paymentBody({
      paymentId: 'pay_route_refund_me',
      amountPaise: product.pricePaise,
      productId: product.productId,
      queueItemId: product.queueItemId,
    });
    await paymentRoute(request(payment));

    const body = refundBody({ refundId: 'rfnd_route_2', paymentId: 'pay_route_refund_me', amountPaise: product.pricePaise });
    const response = await refundRoute(refundRequest(body));
    expect(response.status).toBe(200);

    const [sale] = await db.select().from(sales);
    expect(sale?.state).toBe('refunded');
    const refundFacts = (await db.select().from(salesFacts)).filter((fact) => fact.kind === 'refund');
    expect(refundFacts).toHaveLength(1);
  });
});
