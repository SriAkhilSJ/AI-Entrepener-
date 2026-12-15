/** C11 PaymentClient adapter contract (mocked fetch, no network). */

import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db/client';
import {
  createRazorpayPaymentClient,
  PaymentProviderError,
  type FetchLike,
} from '../../src/foundation/commerce/paymentClient';
import { closeTestDb, openTestDb } from '../setup';
import { PROJECT_A, NOW, seedCommerce, seedPaidSale, type CommerceFixture } from './helpers';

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

const ENV = {
  keyId: 'rzp_key_fixture',
  keySecret: 'rzp_secret_fixture',
  webhookSecret: 'whsec_fixture_0123456789',
  baseUrl: 'https://razorpay.example',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fetchImpl, calls };
}

const auth = (over: Record<string, unknown> = {}) => ({
  authorizationId: 'auth-1',
  projectId: PROJECT_A,
  approvalId: 'approval-1',
  contentHash: 'hash-1',
  action: 'sell' as const,
  subjectId: 'listing-1',
  amountMinor: 49_900,
  version: 1,
  expiresAt: NOW.toISOString(),
  singleUse: true,
  consumedAt: null,
  ...over,
});

describe('paymentClient (C11)', () => {
  it('refund POSTs the singular create endpoint with X-Refund-Idempotency and receipt body', async () => {
    const sale = await seedPaidSale(db, fx);
    const { fetchImpl, calls } = makeFetch(() => jsonResponse({ id: 'rfnd_abc' }));
    const client = createRazorpayPaymentClient({ db, env: ENV, fetchImpl });
    const operationKey = 'u6r-11111111-1111-4111-8111-111111111111';
    const result = await client.refund(
      PROJECT_A,
      sale.saleId,
      sale.amountMinor,
      auth({ action: 'refund', subjectId: sale.saleId, amountMinor: sale.amountMinor }) as never,
      operationKey,
    );
    expect(result).toEqual({ refundRef: 'rfnd_abc' });
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe(`https://razorpay.example/payments/${sale.providerPaymentId}/refund`);
    expect(call.init?.method).toBe('POST');
    const headers = call.init?.headers as Record<string, string>;
    expect(headers['X-Refund-Idempotency']).toBe(operationKey);
    expect(headers.authorization).toMatch(/^Basic /);
    const body = JSON.parse(String(call.init?.body)) as Record<string, unknown>;
    expect(body).toEqual({ amount: sale.amountMinor, speed: 'normal', receipt: operationKey });
    // operation_key format matches Razorpay idempotency rules: 40 chars, no colon.
    expect(operationKey).toMatch(/^[A-Za-z0-9_-]{10,}$/);
    expect(operationKey).toHaveLength(40);
    expect(operationKey).not.toContain(':');
  });

  it('getRefund GETs /refunds/{refundRef} and normalizes the provider status', async () => {
    const { fetchImpl, calls } = makeFetch(() =>
      jsonResponse({
        id: 'rfnd_1',
        amount: 1000,
        currency: 'INR',
        payment_id: 'pay_1',
        receipt: 'u6r-op',
        status: 'processed',
      }),
    );
    const client = createRazorpayPaymentClient({ db, env: ENV, fetchImpl });
    const result = await client.getRefund(PROJECT_A, 'rfnd_1');
    expect(calls[0]?.url).toBe('https://razorpay.example/refunds/rfnd_1');
    expect(calls[0]?.init?.method).toBe('GET');
    expect(result).toMatchObject({
      refundRef: 'rfnd_1',
      providerRefundId: 'rfnd_1',
      status: 'Succeeded',
      amountMinor: 1000,
      currency: 'INR',
      paymentId: 'pay_1',
      receipt: 'u6r-op',
    });
  });

  it('lookupRefund paginates payment refund list and matches only exact receipt+payment+amount+currency', async () => {
    const sale = await seedPaidSale(db, fx);
    const fullPage = Array.from({ length: 100 }, (_, i) => ({
      id: `rfnd-decoy-${i}`,
      receipt: 'other',
      payment_id: sale.providerPaymentId,
      amount: sale.amountMinor,
      currency: 'INR',
      status: 'processed',
    }));
    const { fetchImpl, calls } = makeFetch((url) => {
      if (url.includes('skip=0')) return jsonResponse({ count: 101, items: fullPage });
      return jsonResponse({
        count: 101,
        items: [
          // decoys: wrong receipt / wrong payment / wrong amount / wrong currency
          { id: 'd1', receipt: 'u6r-op', payment_id: 'pay_other', amount: sale.amountMinor, currency: 'INR', status: 'processed' },
          { id: 'd2', receipt: 'u6r-op', payment_id: sale.providerPaymentId, amount: 1, currency: 'INR', status: 'processed' },
          { id: 'd3', receipt: 'u6r-op', payment_id: sale.providerPaymentId, amount: sale.amountMinor, currency: 'USD', status: 'processed' },
          { id: 'rfnd_exact', receipt: 'u6r-op', payment_id: sale.providerPaymentId, amount: sale.amountMinor, currency: 'INR', status: 'processed' },
        ],
      });
    });
    const client = createRazorpayPaymentClient({ db, env: ENV, fetchImpl });
    // Our decoys above share the operation receipt but mismatch; per the rule a
    // referenced mismatch makes the answer Ambiguous (never accepted).
    const ambiguous = await client.lookupRefund(PROJECT_A, sale.saleId, 'u6r-op', {
      amountMinor: sale.amountMinor,
      currency: 'INR',
    });
    expect(ambiguous.status).toBe('Ambiguous');
    expect(ambiguous.found).toBe(false);
    expect(calls[0]?.url).toBe(
      `https://razorpay.example/payments/${sale.providerPaymentId}/refunds?count=100&skip=0`,
    );
    expect(calls[1]?.url).toContain('skip=100');

    // Now a clean listing: only exact match + off-receipt decoys.
    const clean = makeFetch((url) => {
      if (url.includes('skip=0')) {
        return jsonResponse({
          count: 101,
          items: [
            { id: 'decoy', receipt: 'other', payment_id: 'pay_other', amount: 1, currency: 'USD', status: 'processed' },
            ...fullPage.slice(0, 99),
          ],
        });
      }
      return jsonResponse({
        count: 101,
        items: [
          { id: 'rfnd_exact', receipt: 'u6r-op', payment_id: sale.providerPaymentId, amount: sale.amountMinor, currency: 'INR', status: 'processed' },
        ],
      });
    });
    const client2 = createRazorpayPaymentClient({ db, env: ENV, fetchImpl: clean.fetchImpl });
    const exact = await client2.lookupRefund(PROJECT_A, sale.saleId, 'u6r-op', {
      amountMinor: sale.amountMinor,
      currency: 'INR',
    });
    expect(exact).toMatchObject({
      found: true,
      refundRef: 'rfnd_exact',
      providerRefundId: 'rfnd_exact',
      status: 'Succeeded',
    });
    expect(clean.calls.every((c) => !c.url.includes('idempotency'))).toBe(true);
  });

  it('lookupRefund returns NotFound for zero matches and Unavailable for provider errors/timeouts', async () => {
    const sale = await seedPaidSale(db, fx);
    const empty = makeFetch(() => jsonResponse({ count: 0, items: [] }));
    const client = createRazorpayPaymentClient({ db, env: ENV, fetchImpl: empty.fetchImpl });
    const notFound = await client.lookupRefund(PROJECT_A, sale.saleId, 'u6r-op', {
      amountMinor: sale.amountMinor,
      currency: 'INR',
    });
    expect(notFound.status).toBe('NotFound');
    expect(notFound.found).toBe(false);

    const failing = makeFetch(() => jsonResponse({ error: { code: 'SERVER' } }, 500));
    const client2 = createRazorpayPaymentClient({ db, env: ENV, fetchImpl: failing.fetchImpl });
    const unavailable = await client2.lookupRefund(PROJECT_A, sale.saleId, 'u6r-op', {
      amountMinor: sale.amountMinor,
      currency: 'INR',
    });
    expect(unavailable.status).toBe('Unavailable');
  });

  it('verifyWebhook validates the HMAC over raw bytes with timing-safe compare', () => {
    const client = createRazorpayPaymentClient({ db, env: ENV });
    const raw = '{"id":"evt_1","event":"payment.captured"}';
    const good = createHmac('sha256', ENV.webhookSecret).update(raw).digest('hex');
    expect(client.verifyWebhook(Buffer.from(raw, 'utf8'), good)).toBe(true);
    expect(client.verifyWebhook(Buffer.from(raw, 'utf8'), `sha256=${good}`)).toBe(true);
    expect(client.verifyWebhook(Buffer.from(raw, 'utf8'), 'deadbeef')).toBe(false);
    expect(client.verifyWebhook(Buffer.from(raw, 'utf8'), '')).toBe(false);
    const tampered = '{"id":"evt_1","event":"refund.processed"}';
    expect(client.verifyWebhook(Buffer.from(tampered, 'utf8'), good)).toBe(false);
  });

  it('classifies definitive rejection vs 5xx/unknown and times out at 30 s with an AbortController', async () => {
    const sale = await seedPaidSale(db, fx);
    const rejected = makeFetch(() => jsonResponse({ error: { code: 'BAD_REQUEST' } }, 400));
    const client = createRazorpayPaymentClient({ db, env: ENV, fetchImpl: rejected.fetchImpl });
    await expect(
      client.refund(
        PROJECT_A,
        sale.saleId,
        sale.amountMinor,
        auth({ action: 'refund', subjectId: sale.saleId, amountMinor: sale.amountMinor }) as never,
        'u6r-op',
      ),
    ).rejects.toMatchObject({ kind: 'rejected', definitive: true });

    const server = makeFetch(() => jsonResponse({ error: { code: 'SERVER' } }, 503));
    const client2 = createRazorpayPaymentClient({ db, env: ENV, fetchImpl: server.fetchImpl });
    await expect(
      client2.refund(
        PROJECT_A,
        sale.saleId,
        sale.amountMinor,
        auth({ action: 'refund', subjectId: sale.saleId, amountMinor: sale.amountMinor }) as never,
        'u6r-op',
      ),
    ).rejects.toMatchObject({ kind: 'server', definitive: false });

    vi.useFakeTimers();
    try {
      const hanging: FetchLike = (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      const client3 = createRazorpayPaymentClient({ db, env: ENV, fetchImpl: hanging, timeoutMs: 30_000 });
      const promise = client3.getRefund(PROJECT_A, 'rfnd_timeout');
      const assertion = expect(promise).rejects.toBeInstanceOf(PaymentProviderError);
      await vi.advanceTimersByTimeAsync(30_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it('never calls fetch for a mismatched refund authorization', async () => {
    const sale = await seedPaidSale(db, fx);
    const { fetchImpl, calls } = makeFetch(() => jsonResponse({ id: 'rfnd_x' }));
    const client = createRazorpayPaymentClient({ db, env: ENV, fetchImpl });
    await expect(
      client.refund(PROJECT_A, sale.saleId, sale.amountMinor, auth() as never, 'u6r-op'),
    ).rejects.toBeInstanceOf(PaymentProviderError);
    expect(calls).toHaveLength(0);
  });
});
