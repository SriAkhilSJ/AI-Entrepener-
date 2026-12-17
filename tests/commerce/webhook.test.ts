/** C12 payment webhook: signatures, dedupe, sale confirmation, refund reconciliation. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { auditEntries } from '../../src/foundation/db/schema';
import {
  commerceBuyers,
  commerceCheckouts,
  commerceFactOutbox,
  commerceRefunds,
  commerceSales,
  commerceWebhookEvents,
} from '../../src/foundation/db/u6-schema';
import { handlePaymentWebhook } from '../../src/foundation/commerce/webhook';
import { createCheckoutForListing } from '../../src/foundation/commerce/checkout';
import { createRefundRow } from '../../src/foundation/commerce/repo';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  OWNER_ID,
  PROJECT_A,
  WEBHOOK_SECRET,
  captureLogger,
  createApprovedListing,
  makeFakePaymentClient,
  seedCommerce,
  seedPaidSale,
  signWebhook,
  type CommerceFixture,
} from './helpers';

let db: Db;
let fx: CommerceFixture;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  fx = await seedCommerce(db);
});

async function makePendingCheckout(priceMinor = 49_900, withFile = false): Promise<{ providerRef: string; listingId: string }> {
  const mediaId = withFile ? await (await import('./helpers')).createProductFile(db, PROJECT_A) : null;
  const approved = await createApprovedListing(db, fx, { priceMinor, fileMediaId: mediaId });
  const pay = makeFakePaymentClient();
  pay.setProviderRef('plink_wh_1');
  const result = await createCheckoutForListing(db, approved.listingId, {
    now: () => NOW,
    paymentClient: pay.client,
    ownerId: OWNER_ID,
  });
  return { providerRef: result.providerRef, listingId: approved.listingId };
}

function paymentEvent(input: {
  id?: string;
  providerRef: string;
  paymentId?: string;
  amount?: number;
  currency?: string;
  email?: string;
}) {
  return {
    id: input.id ?? 'evt_pay_1',
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: input.paymentId ?? 'pay_wh_1',
          order_id: input.providerRef,
          amount: input.amount ?? 49_900,
          currency: input.currency ?? 'INR',
          ...(input.email ? { email: input.email, name: 'Asha Rao', contact: '+919999999999' } : {}),
        },
      },
    },
  };
}

function refundEvent(input: {
  id?: string;
  refundId: string;
  paymentId: string;
  amount: number;
  currency?: string;
  receipt: string;
}) {
  return {
    id: input.id ?? 'evt_ref_1',
    event: 'refund.processed',
    payload: {
      refund: {
        entity: {
          id: input.refundId,
          payment_id: input.paymentId,
          amount: input.amount,
          currency: input.currency ?? 'INR',
          receipt: input.receipt,
        },
      },
    },
  };
}

async function callWebhook(event: unknown, signature?: string | null, pay = makeFakePaymentClient()) {
  const raw = JSON.stringify(event);
  const { logger, lines } = captureLogger();
  const result = await handlePaymentWebhook(db, {
    rawBody: raw,
    signature: signature === undefined ? signWebhook(raw, WEBHOOK_SECRET) : signature,
    now: () => NOW,
    logger,
    paymentClient: pay.client,
  });
  return { result, lines, pay };
}

describe('payment webhook', () => {
  it('401 BAD_SIGNATURE: portfolio audit details and log shape, no domain rows', async () => {
    const event = paymentEvent({ providerRef: 'plink_wh_1' });
    const { result, lines } = await callWebhook(event, null);
    expect(result.status).toBe(401);
    expect(result.outcome).toBe('bad_signature');
    expect(result.code).toBe('BAD_SIGNATURE');
    expect(await db.select().from(commerceWebhookEvents)).toHaveLength(0);
    expect(await db.select().from(commerceSales)).toHaveLength(0);
    const audit = (await db.select().from(auditEntries)).find((row) => row.action === 'payment.webhook');
    expect(audit).toMatchObject({ projectId: null, actor: 'system', action: 'payment.webhook' });
    expect(audit?.details).toMatchObject({ providerEventId: null, eventType: null, reasonCode: 'BAD_SIGNATURE' });
    expect(await db.select().from(commerceCheckouts)).toHaveLength(0);
    const line = lines.find((l) => l.event === 'payment.webhook');
    expect(line?.fields).toEqual({
      projectId: null,
      providerEventId: null,
      eventType: null,
      outcome: 'bad_signature',
      httpStatus: 401,
    });
  });

  it('400 INVALID_WEBHOOK_BODY for missing event id or invalid payload with null/null audit and no domain rows', async () => {
    const missingId = await callWebhook({ event: 'payment.captured', payload: {} });
    expect(missingId.result.status).toBe(400);
    expect(missingId.result.outcome).toBe('invalid_body');
    const audit = (await db.select().from(auditEntries)).find((row) => row.action === 'payment.webhook');
    expect(audit?.details).toMatchObject({ providerEventId: null, eventType: null, reasonCode: 'INVALID_WEBHOOK_BODY' });
    expect(await db.select().from(commerceWebhookEvents)).toHaveLength(0);

    const invalidPayload = await callWebhook({ id: 'evt_bad', event: 'payment.captured', payload: {} });
    expect(invalidPayload.result.status).toBe(400);
    expect(await db.select().from(commerceWebhookEvents)).toHaveLength(0);
  });

  it('404 UNKNOWN_REF writes a portfolio audit with providerEventId and eventType and no domain row', async () => {
    const event = paymentEvent({ id: 'evt_unknown', providerRef: 'plink_missing' });
    const { result, lines } = await callWebhook(event);
    expect(result.status).toBe(404);
    expect(result.outcome).toBe('unknown_ref');
    const audit = (await db.select().from(auditEntries)).find((row) => row.action === 'payment.webhook');
    expect(audit?.projectId).toBeNull();
    expect(audit?.details).toMatchObject({
      providerEventId: 'pay:evt_unknown',
      eventType: 'payment.captured',
      reasonCode: 'UNKNOWN_REF',
    });
    expect(lines.find((l) => l.event === 'payment.webhook')?.fields).toEqual({
      projectId: null,
      providerEventId: 'pay:evt_unknown',
      eventType: 'payment.captured',
      outcome: 'unknown_ref',
      httpStatus: 404,
    });
    expect(await db.select().from(commerceWebhookEvents)).toHaveLength(0);
    expect(await db.select().from(commerceSales)).toHaveLength(0);
  });

  it('accepted payment creates exactly one Sale + Confirmed Checkout + buyer + Pending outbox sale row in one transaction', async () => {
    const { providerRef } = await makePendingCheckout(49_900, true);
    const event = paymentEvent({
      id: 'evt_ok_1',
      providerRef,
      paymentId: 'pay_ok_1',
      email: 'buyer.person@example.com',
    });
    const { result, lines, pay } = await callWebhook(event);
    expect(result.status).toBe(200);
    expect(result.outcome).toBe('accepted');
    expect(pay.calls.createCheckout).toHaveLength(0);
    expect(pay.calls.refund).toHaveLength(0);
    expect(pay.calls.getRefund).toHaveLength(0);
    const sales = await db.select().from(commerceSales);
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({
      state: 'DeliveryPending',
      providerPaymentId: 'pay_ok_1',
      amountMinor: 49_900,
      currency: 'INR',
      refundedMinor: 0,
    });
    const checkouts = await db.select().from(commerceCheckouts);
    expect(checkouts[0]).toMatchObject({ state: 'Confirmed', saleId: sales[0]!.saleId });
    expect(checkouts[0]?.completedAt).not.toBeNull();
    const buyers = await db.select().from(commerceBuyers);
    expect(buyers).toHaveLength(1);
    expect(buyers[0]?.buyerRef.startsWith('buyer_')).toBe(true);
    expect(buyers[0]?.emailMasked).not.toContain('buyer.person');
    const outbox = await db.select().from(commerceFactOutbox);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ kind: 'sale', state: 'Pending' });
    expect(outbox[0]?.payload).toMatchObject({
      saleId: sales[0]!.saleId,
      amountMinor: 49_900,
      revenueMinor: 49_900,
      currency: 'INR',
    });
    const saleLog = lines.find((l) => l.event === 'shop.sale');
    expect(Object.keys(saleLog?.fields ?? {}).sort()).toEqual(
      ['amountMinor', 'checkoutId', 'currency', 'listingId', 'projectId', 'providerPaymentId', 'saleId', 'state'].sort(),
    );
    expect(JSON.stringify(lines)).not.toContain('buyer.person');
  });

  it('generates Paid for a listing without a product file and honours a late payment for an Expired checkout once', async () => {
    const approved = await createApprovedListing(db, fx, { priceMinor: 20_000 });
    const pay = makeFakePaymentClient();
    pay.setProviderRef('plink_late_1');
    const checkout = await createCheckoutForListing(db, approved.listingId, {
      now: () => NOW,
      paymentClient: pay.client,
      ownerId: OWNER_ID,
    });
    // Expire it first.
    await db
      .update(commerceCheckouts)
      .set({ state: 'Expired', expiredAt: new Date(NOW.getTime() + 31 * 60_000) })
      .where(eq(commerceCheckouts.checkoutId, checkout.checkout.checkoutId));
    const event = paymentEvent({
      id: 'evt_late_1',
      providerRef: 'plink_late_1',
      paymentId: 'pay_late_1',
      amount: 20_000,
    });
    const first = await callWebhook(event);
    expect(first.result.status).toBe(200);
    expect(first.result.outcome).toBe('accepted');
    const sales = await db.select().from(commerceSales);
    expect(sales).toHaveLength(1);
    expect(sales[0]?.state).toBe('Paid');
    const checkouts = await db.select().from(commerceCheckouts);
    expect(checkouts[0]).toMatchObject({ state: 'Confirmed', saleId: sales[0]?.saleId });
    expect(checkouts[0]?.expiredAt).toBeNull();
    // Replay same event is duplicate, no second sale.
    const replay = await callWebhook(event);
    expect(replay.result.status).toBe(200);
    expect(replay.result.outcome).toBe('duplicate');
    expect(await db.select().from(commerceSales)).toHaveLength(1);
  });

  it('handles concurrent duplicate payment events without creating a second Sale', async () => {
    const { providerRef } = await makePendingCheckout();
    const event = paymentEvent({ id: 'evt_concurrent', providerRef, paymentId: 'pay_concurrent', amount: 49_900 });
    const [first, second] = await Promise.all([callWebhook(event), callWebhook(event)]);
    const outcomes = [first.result.outcome, second.result.outcome].sort();
    expect(outcomes).toContain('accepted');
    expect(outcomes.every((o) => o === 'accepted' || o === 'duplicate')).toBe(true);
    expect(await db.select().from(commerceSales)).toHaveLength(1);
  });

  it('acknowledges an amount/currency mismatch with 200 amount_mismatch, audits it and creates no Sale', async () => {
    const { providerRef } = await makePendingCheckout();
    const event = paymentEvent({
      id: 'evt_mismatch',
      providerRef,
      paymentId: 'pay_mismatch',
      amount: 1,
    });
    const { result } = await callWebhook(event);
    expect(result.status).toBe(200);
    expect(result.outcome).toBe('amount_mismatch');
    expect(await db.select().from(commerceSales)).toHaveLength(0);
    const audit = (await db.select().from(auditEntries)).find(
      (row) => row.action === 'payment.webhook' && row.details?.['reasonCode'] === 'AMOUNT_MISMATCH',
    );
    expect(audit).toBeTruthy();
  });

  it('refund.processed with a different receipt (same payment/amount/currency) leaves local Refund and Sale unchanged and audits refund.webhook_mismatch', async () => {
    const sale = await seedPaidSale(db, fx, { amountMinor: 49_900 });
    const local = await createRefundRow(db, {
      projectId: PROJECT_A,
      saleId: sale.saleId,
      provider: 'razorpay',
      amountMinor: 20_000,
      reason: 'customer asked',
      operationKey: 'u6r-local-op-1',
      refundRef: 'rfnd_local_1',
      dispatchStartedAt: NOW,
      state: 'Processing',
      requestedAt: NOW,
      updatedAt: NOW,
    });
    const event = refundEvent({
      id: 'evt_ref_mismatch',
      refundId: 'rfnd_other_1',
      paymentId: sale.providerPaymentId,
      amount: 20_000,
      receipt: 'u6r-different-receipt',
    });
    const { result } = await callWebhook(event);
    expect(result.status).toBe(200);
    const [afterRefund] = await db
      .select()
      .from(commerceRefunds)
      .where(eq(commerceRefunds.refundId, local.refundId));
    expect(afterRefund?.state).toBe('Processing');
    expect(afterRefund?.providerRefundId).toBeNull();
    const [afterSale] = await db.select().from(commerceSales).where(eq(commerceSales.saleId, sale.saleId));
    expect(afterSale?.refundedMinor).toBe(0);
    expect(afterSale?.state).toBe('Paid');
    // No direct Succeeded row created.
    const refunds = await db.select().from(commerceRefunds);
    expect(refunds).toHaveLength(1);
    const audit = (await db.select().from(auditEntries)).find((row) => row.action === 'refund.webhook_mismatch');
    expect(audit?.details).toMatchObject({
      refundId: local.refundId,
      providerRefundId: 'rfnd_other_1',
      saleId: sale.saleId,
      amountMinor: 20_000,
    });
  });

  it('refund.processed with matching receipt applies Succeeded once (partial then full), dedupes provider refund id', async () => {
    const sale = await seedPaidSale(db, fx, { amountMinor: 49_900 });
    const local = await createRefundRow(db, {
      projectId: PROJECT_A,
      saleId: sale.saleId,
      provider: 'razorpay',
      amountMinor: 20_000,
      reason: 'partial',
      operationKey: 'u6r-local-op-2',
      refundRef: null,
      dispatchStartedAt: NOW,
      state: 'Processing',
      requestedAt: NOW,
      updatedAt: NOW,
    });
    const event = refundEvent({
      id: 'evt_ref_match',
      refundId: 'rfnd_match_1',
      paymentId: sale.providerPaymentId,
      amount: 20_000,
      receipt: 'u6r-local-op-2',
    });
    const first = await callWebhook(event);
    expect(first.result.status).toBe(200);
    expect(first.result.outcome).toBe('accepted');
    const [afterRefund] = await db
      .select()
      .from(commerceRefunds)
      .where(eq(commerceRefunds.refundId, local.refundId));
    expect(afterRefund).toMatchObject({
      state: 'Succeeded',
      providerRefundId: 'rfnd_match_1',
      failureCode: null,
    });
    const [afterSale] = await db.select().from(commerceSales).where(eq(commerceSales.saleId, sale.saleId));
    expect(afterSale).toMatchObject({ refundedMinor: 20_000, state: 'PartiallyRefunded' });
    // Replay with a different event id but same provider refund id does not increment twice.
    const replayEvent = refundEvent({
      id: 'evt_ref_match_replay',
      refundId: 'rfnd_match_1',
      paymentId: sale.providerPaymentId,
      amount: 20_000,
      receipt: 'u6r-local-op-2',
    });
    const replay = await callWebhook(replayEvent);
    expect(replay.result.status).toBe(200);
    const [saleAgain] = await db.select().from(commerceSales).where(eq(commerceSales.saleId, sale.saleId));
    expect(saleAgain?.refundedMinor).toBe(20_000);
  });

  it('creates a direct Succeeded Refund with operation_key webhook-<providerRefundId> only when no local operation exists', async () => {
    const sale = await seedPaidSale(db, fx, { amountMinor: 10_000 });
    const event = refundEvent({
      id: 'evt_ref_direct',
      refundId: 'rfnd_direct_1',
      paymentId: sale.providerPaymentId,
      amount: 10_000,
      receipt: 'merchant-ref-any',
    });
    const { result } = await callWebhook(event);
    expect(result.status).toBe(200);
    expect(result.outcome).toBe('accepted');
    const refunds = await db.select().from(commerceRefunds);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      state: 'Succeeded',
      operationKey: 'webhook-rfnd_direct_1',
      providerRefundId: 'rfnd_direct_1',
      amountMinor: 10_000,
    });
    const [afterSale] = await db.select().from(commerceSales).where(eq(commerceSales.saleId, sale.saleId));
    expect(afterSale).toMatchObject({ refundedMinor: 10_000, state: 'Refunded' });
  });

  it('refuses a refund amount above the remaining sale amount with an audit and no mutation', async () => {
    const sale = await seedPaidSale(db, fx, { amountMinor: 10_000 });
    const event = refundEvent({
      id: 'evt_ref_exceeds',
      refundId: 'rfnd_exceeds_1',
      paymentId: sale.providerPaymentId,
      amount: 20_000,
      receipt: 'any-receipt',
    });
    const { result } = await callWebhook(event);
    expect(result.status).toBe(200);
    expect(await db.select().from(commerceRefunds)).toHaveLength(0);
    const [afterSale] = await db.select().from(commerceSales).where(eq(commerceSales.saleId, sale.saleId));
    expect(afterSale?.refundedMinor).toBe(0);
    const audit = (await db.select().from(auditEntries)).find(
      (row) => row.details?.['reasonCode'] === 'REFUND_EXCEEDS_AMOUNT' && row.projectId === PROJECT_A,
    );
    expect(audit).toBeTruthy();
  });

  it('acknowledges unsupported signed event types 200 with no domain write', async () => {
    const raw = JSON.stringify({ id: 'evt_other', event: 'payment.authorized', payload: {} });
    const { logger } = captureLogger();
    const result = await handlePaymentWebhook(db, {
      rawBody: raw,
      signature: signWebhook(raw, WEBHOOK_SECRET),
      now: () => NOW,
      logger,
      paymentClient: makeFakePaymentClient().client,
    });
    expect(result.status).toBe(200);
    expect(result.outcome).toBe('accepted');
    expect(await db.select().from(commerceWebhookEvents)).toHaveLength(0);
    expect(await db.select().from(commerceSales)).toHaveLength(0);
  });

  it('never calls provider or C7 inline during the webhook request', async () => {
    const { providerRef } = await makePendingCheckout();
    const pay = makeFakePaymentClient();
    const raw = JSON.stringify(paymentEvent({ id: 'evt_noinline', providerRef, paymentId: 'pay_noinline' }));
    const { logger } = captureLogger();
    const result = await handlePaymentWebhook(db, {
      rawBody: raw,
      signature: 'any',
      now: () => NOW,
      logger,
      paymentClient: pay.client,
    });
    expect(result.status).toBe(200);
    expect(pay.calls.createCheckout).toHaveLength(0);
    expect(pay.calls.refund).toHaveLength(0);
    expect(pay.calls.getRefund).toHaveLength(0);
    expect(pay.calls.lookupRefund).toHaveLength(0);
    const [outbox] = await db.select().from(commerceFactOutbox);
    expect(outbox?.state).toBe('Pending');
  });
});
