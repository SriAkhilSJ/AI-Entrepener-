/** POST /api/webhooks/payment route: public C12 ingress, HMAC, statuses, audit/log shapes. */

import { createHmac } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/client';
import { POST as webhookPost } from '../../src/app/api/webhooks/payment/route';
import {
  commerceBuyers,
  commerceCheckouts,
  commerceFactOutbox,
  commerceRefunds,
  commerceSales,
  commerceWebhookEvents,
} from '../../src/foundation/db/u6-schema';
import { configureCommerceRuntime, resetCommerceRuntime } from '../../src/foundation/commerce/runtime';
import { createRazorpayPaymentClient } from '../../src/foundation/commerce/paymentClient';
import { createRefundRow } from '../../src/foundation/commerce/repo';
import { auditRows } from '../fixtures/u1';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  PROJECT_A,
  WEBHOOK_SECRET,
  captureLogger,
  captureMetrics,
  insertListingRow,
  seedCommerce,
  seedPaidSale,
  signedWebhookRequest,
  signWebhook,
  type CommerceFixture,
} from '../commerce/helpers';

let db: Db;
let fx: CommerceFixture;
let logs: ReturnType<typeof captureLogger>;
let metrics: ReturnType<typeof captureMetrics>;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  resetCommerceRuntime();
  await closeTestDb();
});
afterEach(() => {
  resetCommerceRuntime();
});
beforeEach(async () => {
  fx = await seedCommerce(db);
  logs = captureLogger();
  metrics = captureMetrics();
  const paymentClient = createRazorpayPaymentClient({
    db,
    env: {
      keyId: 'rzp_key',
      keySecret: 'rzp_secret',
      webhookSecret: WEBHOOK_SECRET,
      baseUrl: 'https://razorpay.invalid',
    },
    fetchImpl: async () => {
      throw new Error('no network allowed');
    },
  });
  configureCommerceRuntime({
    paymentClient,
    now: () => NOW,
    logger: logs.logger,
    metricsPort: metrics.port as never,
  });
});

async function pendingCheckout(
  options: {
    providerRef?: string;
    state?: 'Pending' | 'Expired';
    amountMinor?: number;
  } = {},
) {
  const { listingId, contentHash } = await insertListingRow(db, {
    projectId: PROJECT_A,
    offerId: fx.offerA,
    state: 'Approved',
    reviewItemId: '11111111-1111-4111-8111-111111111111',
    approvalId: '22222222-2222-4222-8222-222222222222',
    priceMinor: options.amountMinor ?? 49_900,
  });
  const [checkout] = await db
    .insert(commerceCheckouts)
    .values({
      projectId: PROJECT_A,
      listingId,
      listingVersion: 1,
      listingContentHash: contentHash,
      provider: 'razorpay',
      providerRef: options.providerRef ?? 'plink_route_1',
      amountMinor: options.amountMinor ?? 49_900,
      currency: 'INR',
      state: options.state ?? 'Pending',
      expiresAt: new Date(NOW.getTime() + 30 * 60_000),
      expiredAt: options.state === 'Expired' ? NOW : null,
      createdAt: NOW,
    })
    .returning();
  return checkout!;
}

function paymentPayload(overrides: Record<string, unknown> = {}) {
  return {
    id: 'evt_route_pay_1',
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: 'pay_route_1',
          provider_ref: 'plink_route_1',
          amount: 49_900,
          currency: 'INR',
          email: 'buyer@example.com',
          ...overrides,
        },
      },
    },
  };
}

function signed(payload: unknown, secret: string = WEBHOOK_SECRET): Request {
  return signedWebhookRequest(payload, { secret });
}

describe('/api/webhooks/payment', () => {
  it('returns 401 BAD_SIGNATURE for a bad signature with portfolio audit/log and no domain row', async () => {
    const response = await webhookPost(signed(paymentPayload(), 'wrong-secret'));
    expect(response.status).toBe(401);
    const body = (await response.json()) as { ok: boolean; error: { code: string } };
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('BAD_SIGNATURE');
    const audits = await auditRows(db);
    const entry = audits.at(-1)!;
    expect(entry.projectId).toBeNull();
    expect(entry.actor).toBe('system');
    expect(entry.action).toBe('payment.webhook');
    expect(entry.details).toMatchObject({
      reasonCode: 'BAD_SIGNATURE',
      providerEventId: null,
      eventType: null,
    });
    const log = logs.lines.find((line) => line.event === 'payment.webhook');
    expect(log?.fields).toEqual({
      projectId: null,
      providerEventId: null,
      eventType: null,
      outcome: 'bad_signature',
      httpStatus: 401,
    });
    expect(await db.select().from(commerceWebhookEvents)).toHaveLength(0);
    expect(await db.select().from(commerceSales)).toHaveLength(0);
  });

  it('returns 400 INVALID_WEBHOOK_BODY for missing event id or invalid payment payload, audited null/null', async () => {
    const missingId = await webhookPost(signed({ event: 'payment.captured', payload: {} }));
    expect(missingId.status).toBe(400);
    expect(((await missingId.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_WEBHOOK_BODY',
    );
    const invalidPayload = await webhookPost(
      signed({ id: 'evt_bad_payload', event: 'payment.captured', payload: { payment: { entity: {} } } }),
    );
    expect(invalidPayload.status).toBe(400);
    const audits = (await auditRows(db)).filter((row) => row.action === 'payment.webhook');
    expect(audits).toHaveLength(2);
    for (const entry of audits) {
      expect(entry.projectId).toBeNull();
      expect(entry.details).toMatchObject({
        reasonCode: 'INVALID_WEBHOOK_BODY',
        providerEventId: null,
        eventType: null,
      });
    }
    expect(await db.select().from(commerceWebhookEvents)).toHaveLength(0);
  });

  it('returns 404 UNKNOWN_REF with portfolio audit details and no row for an unknown providerRef', async () => {
    const response = await webhookPost(
      signed(paymentPayload({ provider_ref: 'plink_missing' })),
    );
    expect(response.status).toBe(404);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe('UNKNOWN_REF');
    const entry = (await auditRows(db)).at(-1)!;
    expect(entry.projectId).toBeNull();
    expect(entry.actor).toBe('system');
    expect(entry.action).toBe('payment.webhook');
    expect(entry.details).toMatchObject({
      reasonCode: 'UNKNOWN_REF',
      providerEventId: 'pay:evt_route_pay_1',
      eventType: 'payment.captured',
    });
    expect(await db.select().from(commerceWebhookEvents)).toHaveLength(0);
    expect(await db.select().from(commerceSales)).toHaveLength(0);
  });

  it('accepts a matching confirmed payment once with no cookie, minimizes buyer data and writes a Pending outbox sale row', async () => {
    const checkout = await pendingCheckout();
    const response = await webhookPost(signed(paymentPayload()));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; outcome: string; saleId: string };
    expect(body).toMatchObject({ ok: true, outcome: 'accepted' });
    const sales = await db.select().from(commerceSales);
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({
      checkoutId: checkout.checkoutId,
      state: 'Paid',
      providerPaymentId: 'pay_route_1',
      amountMinor: 49_900,
      refundedMinor: 0,
    });
    const checkouts = await db.select().from(commerceCheckouts);
    expect(checkouts[0]).toMatchObject({
      state: 'Confirmed',
      saleId: sales[0]!.saleId,
      expiredAt: null,
    });
    expect(checkouts[0]!.completedAt).not.toBeNull();
    const buyers = await db.select().from(commerceBuyers);
    expect(buyers).toHaveLength(1);
    expect(buyers[0]!.buyerRef).not.toContain('buyer@example.com');
    expect(buyers[0]!.emailMasked).not.toBe('buyer@example.com');
    const outbox = await db.select().from(commerceFactOutbox);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.state).toBe('Pending');
    expect(outbox[0]!.payload).toMatchObject({ saleId: sales[0]!.saleId, revenueMinor: 49_900 });
    expect(metrics.facts).toHaveLength(0);
    // Replay is a duplicate 200 and creates no second Sale.
    const replay = await webhookPost(signed(paymentPayload()));
    expect(replay.status).toBe(200);
    expect(((await replay.json()) as { outcome: string }).outcome).toBe('duplicate');
    expect(await db.select().from(commerceSales)).toHaveLength(1);
    const saleLog = logs.lines.find((line) => line.event === 'shop.sale');
    expect(saleLog?.fields).toEqual({
      projectId: PROJECT_A,
      saleId: sales[0]!.saleId,
      checkoutId: checkout.checkoutId,
      listingId: checkout.listingId,
      amountMinor: 49_900,
      currency: 'INR',
      state: 'Paid',
      providerPaymentId: 'pay_route_1',
    });
  });

  it('handles concurrent duplicate webhook requests with one Sale', async () => {
    await pendingCheckout();
    const [first, second] = await Promise.all([
      webhookPost(signed(paymentPayload({ id: 'pay_concurrent_same' }))),
      webhookPost(signed(paymentPayload({ id: 'pay_concurrent_same' }))),
    ]);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(await db.select().from(commerceSales)).toHaveLength(1);
  });

  it('acknowledges amount mismatch audited with no Sale and honours a late payment for an Expired checkout once', async () => {
    await pendingCheckout({ providerRef: 'plink_mismatch', amountMinor: 49_900 });
    const mismatch = await webhookPost(
      signed(paymentPayload({ provider_ref: 'plink_mismatch', amount: 1 })),
    );
    expect(mismatch.status).toBe(200);
    expect(((await mismatch.json()) as { outcome: string }).outcome).toBe('amount_mismatch');
    expect(await db.select().from(commerceSales)).toHaveLength(0);
    const mismatchAudit = (await auditRows(db)).find((row) => row.details?.['reasonCode'] === 'AMOUNT_MISMATCH');
    expect(mismatchAudit?.projectId).toBe(PROJECT_A);

    const expired = await pendingCheckout({ providerRef: 'plink_late', state: 'Expired', amountMinor: 20_000 });
    const late = await webhookPost(
      signed({
        id: 'evt_late_payment',
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_late_1',
              provider_ref: 'plink_late',
              amount: 20_000,
              currency: 'INR',
            },
          },
        },
      }),
    );
    expect(late.status).toBe(200);
    expect(((await late.json()) as { outcome: string }).outcome).toBe('accepted');
    const sales = await db.select().from(commerceSales);
    expect(sales).toHaveLength(1);
    expect(sales[0]?.checkoutId).toBe(expired.checkoutId);
    const checkouts = await db.select().from(commerceCheckouts);
    const updatedCheckout = checkouts.find((row) => row.checkoutId === expired.checkoutId);
    expect(updatedCheckout?.state).toBe('Confirmed');
    expect(updatedCheckout?.expiredAt).toBeNull();
    const replay = await webhookPost(
      signed({
        id: 'evt_late_payment',
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_late_1',
              provider_ref: 'plink_late',
              amount: 20_000,
              currency: 'INR',
            },
          },
        },
      }),
    );
    expect(replay.status).toBe(200);
    expect(await db.select().from(commerceSales)).toHaveLength(1);
  });

  it('refuses a refund.processed receipt mismatch with audit refund.webhook_mismatch and no local mutation, then applies an exact match once', async () => {
    const sale = await seedPaidSale(db, fx, { amountMinor: 49_900 });
    const local = await createRefundRow(db, {
      projectId: PROJECT_A,
      saleId: sale.saleId,
      provider: 'razorpay',
      amountMinor: 10_000,
      reason: 'customer asked',
      operationKey: 'u6r-local-operation-1',
      refundRef: 'rfnd_local_1',
      dispatchStartedAt: NOW,
      state: 'Processing',
      requestedAt: NOW,
      updatedAt: NOW,
    });
    const mismatch = await webhookPost(
      signed({
        id: 'evt_refund_mismatch',
        event: 'refund.processed',
        payload: {
          refund: {
            entity: {
              id: 'rfnd_wrong',
              payment_id: sale.providerPaymentId,
              amount: 10_000,
              currency: 'INR',
              receipt: 'u6r-different-operation',
            },
          },
        },
      }),
    );
    expect(mismatch.status).toBe(200);
    const afterMismatch = await db.select().from(commerceRefunds);
    expect(afterMismatch).toHaveLength(1);
    expect(afterMismatch[0]).toMatchObject({ state: 'Processing', providerRefundId: null });
    const [saleAfterMismatch] = await db.select().from(commerceSales);
    expect(saleAfterMismatch?.refundedMinor).toBe(0);
    const mismatchAudit = (await auditRows(db)).find((row) => row.action === 'refund.webhook_mismatch');
    expect(mismatchAudit?.projectId).toBe(PROJECT_A);
    expect(mismatchAudit?.details).toMatchObject({
      reasonCode: 'UNKNOWN_REF',
      refundId: local.refundId,
      providerRefundId: 'rfnd_wrong',
      saleId: sale.saleId,
      amountMinor: 10_000,
    });

    const matchPayload = {
      id: 'evt_refund_match',
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: 'rfnd_local_1',
            payment_id: sale.providerPaymentId,
            amount: 10_000,
            currency: 'INR',
            receipt: 'u6r-local-operation-1',
          },
        },
      },
    };
    const match = await webhookPost(signed(matchPayload));
    expect(match.status).toBe(200);
    const afterMatch = await db.select().from(commerceRefunds);
    expect(afterMatch[0]).toMatchObject({
      state: 'Succeeded',
      providerRefundId: 'rfnd_local_1',
    });
    const [saleAfterMatch] = await db.select().from(commerceSales);
    expect(saleAfterMatch).toMatchObject({ state: 'PartiallyRefunded', refundedMinor: 10_000 });
    const replay = await webhookPost(signed(matchPayload));
    expect(replay.status).toBe(200);
    const [saleAfterReplay] = await db.select().from(commerceSales);
    expect(saleAfterReplay?.refundedMinor).toBe(10_000);
  });

  it('creates a direct Succeeded Refund with operation_key webhook-<providerRefundId> only when no local operation exists', async () => {
    const sale = await seedPaidSale(db, fx, { amountMinor: 20_000 });
    const response = await webhookPost(
      signed({
        id: 'evt_direct_refund',
        event: 'refund.processed',
        payload: {
          refund: {
            entity: {
              id: 'rfnd_direct_1',
              payment_id: sale.providerPaymentId,
              amount: 20_000,
              currency: 'INR',
              receipt: 'provider-generated-receipt',
            },
          },
        },
      }),
    );
    expect(response.status).toBe(200);
    const rows = await db.select().from(commerceRefunds);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      state: 'Succeeded',
      operationKey: 'webhook-rfnd_direct_1',
      providerRefundId: 'rfnd_direct_1',
      amountMinor: 20_000,
    });
    const [updatedSale] = await db.select().from(commerceSales);
    expect(updatedSale).toMatchObject({ state: 'Refunded', refundedMinor: 20_000 });
    expect(metrics.facts).toHaveLength(0);
  });

  it('verifies raw body bytes with the test HMAC helper and ignores query-like mutation', async () => {
    // A valid signature over the exact raw bytes is required even if a signature header is forged.
    const raw = JSON.stringify(paymentPayload({ provider_ref: 'plink_missing' }));
    const forged = createHmac('sha256', 'another-secret').update(raw).digest('hex');
    const response = await webhookPost(
      new Request('http://127.0.0.1:3100/api/webhooks/payment', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': forged },
        body: raw,
      }),
    );
    expect(response.status).toBe(401);
    const good = signWebhook(raw);
    const accepted = await webhookPost(
      new Request('http://127.0.0.1:3100/api/webhooks/payment', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': good },
        body: raw,
      }),
    );
    expect(accepted.status).toBe(404);
  });
});
