/**
 * The provider adapter and the signature (u4-shop, plan Step 7, security-design §1).
 *
 * The three rules that must be mechanical, each with a test that would fail if
 * the guard were deleted: a live call cannot be built without `RAZORPAY_LIVE=1`,
 * a missing key is one sentence rather than a throw, and there is no refund
 * function to call.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import {
  LivePaymentRefused,
  createRazorpayProvider,
  providerFromEnv,
  providerMode,
} from '../../src/foundation/shop/provider/razorpay';
import {
  MAX_WEBHOOK_BYTES,
  hmacSha256Hex,
  readCappedBody,
  verifySignature,
  withinSizeCap,
} from '../../src/foundation/shop/provider/signature';
import { PAYMENT_NOT_CONFIGURED_SENTENCE } from '../../src/shared/env';
import { ORDER_RESPONSE, TEST_KEY_ID, TEST_KEY_SECRET, stubFetch } from './stub-provider';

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

const STUB_BASE = 'https://payments.stub.test';

describe('a live call is refused unless the flag says otherwise', () => {
  it('throws when a client would reach api.razorpay.com', () => {
    const previous = process.env.RAZORPAY_LIVE;
    delete process.env.RAZORPAY_LIVE;
    try {
      expect(() => createRazorpayProvider({ baseUrl: 'https://api.razorpay.com' })).toThrow(LivePaymentRefused);
    } finally {
      if (previous !== undefined) process.env.RAZORPAY_LIVE = previous;
    }
  });

  it('allows it when RAZORPAY_LIVE=1', () => {
    const previous = process.env.RAZORPAY_LIVE;
    process.env.RAZORPAY_LIVE = '1';
    try {
      expect(() => createRazorpayProvider({ baseUrl: 'https://api.razorpay.com', keyId: TEST_KEY_ID, keySecret: TEST_KEY_SECRET })).not.toThrow();
    } finally {
      if (previous === undefined) delete process.env.RAZORPAY_LIVE;
      else process.env.RAZORPAY_LIVE = previous;
    }
  });

  it('accepts a stub base URL without any flag', () => {
    expect(() => createRazorpayProvider({ baseUrl: STUB_BASE, keyId: TEST_KEY_ID, keySecret: TEST_KEY_SECRET })).not.toThrow();
  });

  it('refuses a base URL that is not a URL at all', () => {
    expect(() => createRazorpayProvider({ baseUrl: 'not a url' })).toThrow(LivePaymentRefused);
  });
});

describe('creating a collectible', () => {
  it('asks the provider once, with the amount and the notes it was given', async () => {
    const fetchImpl = stubFetch(() => ({ status: 200, body: ORDER_RESPONSE }));
    const provider = createRazorpayProvider({
      baseUrl: STUB_BASE,
      keyId: TEST_KEY_ID,
      keySecret: TEST_KEY_SECRET,
      fetchImpl,
    });

    const result = await provider.createOrder({
      amountPaise: 29_900,
      description: 'The Friday Invoice Kit',
      reference: 'ref_abc123',
      notes: { productId: 'prod_1', queueItemId: '22222222-2222-4222-8222-222222222201' },
      callbackUrl: 'https://app.example.test/buy/token',
    });

    expect(result.ok && result.value.orderId).toBe(ORDER_RESPONSE.id);
    expect(result.ok && result.value.checkoutUrl).toBe(ORDER_RESPONSE.short_url);
    expect(fetchImpl.calls).toHaveLength(1);
    expect(fetchImpl.calls[0]?.url).toBe(`${STUB_BASE}/v1/payment_links`);
    expect(fetchImpl.calls[0]?.method).toBe('POST');
    expect(fetchImpl.calls[0]?.headers.authorization).toContain('Basic ');
    const sent = JSON.parse(fetchImpl.calls[0]?.body ?? '{}') as { amount: number; notes: Record<string, string> };
    expect(sent.amount).toBe(29_900);
    expect(sent.notes.productId).toBe('prod_1');
  });

  it('answers with one sentence when no key is configured', async () => {
    const provider = createRazorpayProvider({ baseUrl: STUB_BASE, keyId: '', keySecret: '' });
    const result = await provider.createOrder({
      amountPaise: 100,
      description: 'x',
      reference: 'ref_x',
      notes: {},
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PAYMENT_NOT_CONFIGURED');
      expect(result.error.message).toBe(PAYMENT_NOT_CONFIGURED_SENTENCE);
    }
  });

  it('refuses an amount that is not whole paise', async () => {
    const provider = createRazorpayProvider({ baseUrl: STUB_BASE, keyId: TEST_KEY_ID, keySecret: TEST_KEY_SECRET });
    const result = await provider.createOrder({ amountPaise: 12.5, description: 'x', reference: 'r', notes: {} });
    expect(result.ok).toBe(false);
  });

  it('maps a refused key, an outage, a redirect and a timeout to one sentence each', async () => {
    const cases: { status: number; expects: string }[] = [
      { status: 401, expects: 'PAYMENT_KEY_REJECTED' },
      { status: 500, expects: 'PAYMENT_UNAVAILABLE' },
      { status: 302, expects: 'PAYMENT_REDIRECT_REFUSED' },
      { status: 429, expects: 'PAYMENT_RATE_LIMITED' },
      { status: 400, expects: 'PAYMENT_REFUSED' },
    ];
    for (const entry of cases) {
      const provider = createRazorpayProvider({
        baseUrl: STUB_BASE,
        keyId: TEST_KEY_ID,
        keySecret: TEST_KEY_SECRET,
        fetchImpl: stubFetch(() => ({ status: entry.status, body: {} })),
      });
      const result = await provider.createOrder({ amountPaise: 100, description: 'x', reference: 'r', notes: {} });
      expect(result.ok, String(entry.status)).toBe(false);
      if (!result.ok) expect(result.error.code).toBe(entry.expects);
    }
  });

  it('answers a timeout with "nothing was charged"', async () => {
    const provider = createRazorpayProvider({
      baseUrl: STUB_BASE,
      keyId: TEST_KEY_ID,
      keySecret: TEST_KEY_SECRET,
      fetchImpl: async () => {
        const error = new Error('timed out');
        error.name = 'TimeoutError';
        throw error;
      },
    });
    const result = await provider.createOrder({ amountPaise: 100, description: 'x', reference: 'r', notes: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PAYMENT_TIMEOUT');
      expect(result.error.message).toContain('Nothing was charged');
    }
  });

  it('treats an answer that does not look like an order as a failure', async () => {
    const provider = createRazorpayProvider({
      baseUrl: STUB_BASE,
      keyId: TEST_KEY_ID,
      keySecret: TEST_KEY_SECRET,
      fetchImpl: stubFetch(() => ({ status: 200, body: { nothing: true } })),
    });
    const result = await provider.createOrder({ amountPaise: 100, description: 'x', reference: 'r', notes: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('PAYMENT_BAD_RESPONSE');
  });
});

describe('there is no refund', () => {
  it('exposes no refund member at all (BR2.4)', () => {
    const provider = createRazorpayProvider({ baseUrl: STUB_BASE, keyId: TEST_KEY_ID, keySecret: TEST_KEY_SECRET });
    expect(Object.keys(provider).sort()).toEqual(['createOrder', 'kind', 'listPayments', 'live']);
    expect((provider as unknown as { refund?: unknown }).refund).toBeUndefined();
  });
});

describe('reading back what was paid', () => {
  const at = new Date('2026-12-11T09:00:00.000Z');

  it('lists the window it was given, and maps the provider’s shape', async () => {
    const fetchImpl = stubFetch(() => ({
      status: 200,
      body: {
        entity: 'collection',
        count: 1,
        items: [
          {
            id: 'pay_listed_1',
            amount: 29_900,
            currency: 'INR',
            status: 'captured',
            order_id: 'pl_1',
            email: 'rhea@example.com',
            contact: null,
            notes: { productId: 'prod_1' },
            created_at: 1_797_000_000,
          },
        ],
      },
    }));
    const provider = createRazorpayProvider({
      baseUrl: STUB_BASE,
      keyId: TEST_KEY_ID,
      keySecret: TEST_KEY_SECRET,
      fetchImpl,
    });

    const result = await provider.listPayments({ from: new Date(at.getTime() - 86_400_000), to: at, count: 50 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.payments).toHaveLength(1);
    expect(result.value.payments[0]?.id).toBe('pay_listed_1');
    expect(result.value.payments[0]?.status).toBe('captured');
    expect(result.value.payments[0]?.notes.productId).toBe('prod_1');
    expect(result.value.payments[0]?.createdAt?.getTime()).toBe(1_797_000_000_000);

    const called = fetchImpl.calls[0];
    expect(called?.method).toBe('GET');
    expect(called?.url).toContain('/v1/payments?');
    expect(called?.url).toContain('count=50');
    expect(called?.url).toContain(`from=${Math.floor((at.getTime() - 86_400_000) / 1000)}`);
  });

  it('answers a refused key and a broken body with one sentence each', async () => {
    const refused = createRazorpayProvider({
      baseUrl: STUB_BASE,
      keyId: TEST_KEY_ID,
      keySecret: TEST_KEY_SECRET,
      fetchImpl: stubFetch(() => ({ status: 401, body: {} })),
    });
    const first = await refused.listPayments({ from: at, to: at });
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.error.code).toBe('PAYMENT_KEY_REJECTED');

    const broken = createRazorpayProvider({
      baseUrl: STUB_BASE,
      keyId: TEST_KEY_ID,
      keySecret: TEST_KEY_SECRET,
      fetchImpl: stubFetch(() => ({ status: 200, body: { nothing: true } })),
    });
    const second = await broken.listPayments({ from: at, to: at });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error.code).toBe('PAYMENT_BAD_RESPONSE');
  });

  it('answers a timeout without pretending the window was empty', async () => {
    const provider = createRazorpayProvider({
      baseUrl: STUB_BASE,
      keyId: TEST_KEY_ID,
      keySecret: TEST_KEY_SECRET,
      fetchImpl: async () => {
        const error = new Error('timed out');
        error.name = 'TimeoutError';
        throw error;
      },
    });
    const result = await provider.listPayments({ from: at, to: at });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('PAYMENT_TIMEOUT');
  });
});

describe('the settings', () => {
  it('reports that the provider is not configured rather than throwing', () => {
    const previousId = process.env.RAZORPAY_KEY_ID;
    const previousSecret = process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    try {
      const result = providerFromEnv();
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe('PAYMENT_NOT_CONFIGURED');
      expect(providerMode().configured).toBe(false);
    } finally {
      if (previousId !== undefined) process.env.RAZORPAY_KEY_ID = previousId;
      if (previousSecret !== undefined) process.env.RAZORPAY_KEY_SECRET = previousSecret;
    }
  });
});

describe('the signature', () => {
  const secret = 'a-test-webhook-secret';
  const body = '{"event":"payment_link.paid"}';

  it('verifies the HMAC of exactly these bytes', () => {
    expect(verifySignature({ rawBody: body, signature: hmacSha256Hex(secret, body), secret })).toBe(true);
  });

  it('refuses a signature made with another secret', () => {
    expect(verifySignature({ rawBody: body, signature: hmacSha256Hex('other', body), secret })).toBe(false);
  });

  it('refuses a body changed after signing', () => {
    const signature = hmacSha256Hex(secret, body);
    expect(verifySignature({ rawBody: `${body} `, signature, secret })).toBe(false);
  });

  it('refuses a short signature, a missing signature and a missing secret', () => {
    expect(verifySignature({ rawBody: body, signature: 'abc', secret })).toBe(false);
    expect(verifySignature({ rawBody: body, signature: null, secret })).toBe(false);
    expect(verifySignature({ rawBody: body, signature: hmacSha256Hex('', body), secret: '' })).toBe(false);
  });

  it('caps a body at 64 KB', () => {
    expect(withinSizeCap('x'.repeat(MAX_WEBHOOK_BYTES))).toBe(true);
    expect(withinSizeCap('x'.repeat(MAX_WEBHOOK_BYTES + 1))).toBe(false);
  });

  it('refuses a declared oversize before reading, and a real oversize after', async () => {
    const declared = new Request('https://app.example.test/api/webhook/payment', {
      method: 'POST',
      headers: { 'content-length': String(MAX_WEBHOOK_BYTES + 1) },
      body: 'small',
    });
    expect((await readCappedBody(declared)).ok).toBe(false);

    const real = new Request('https://app.example.test/api/webhook/payment', {
      method: 'POST',
      body: 'x'.repeat(MAX_WEBHOOK_BYTES + 2),
    });
    expect((await readCappedBody(real)).ok).toBe(false);

    const fine = new Request('https://app.example.test/api/webhook/payment', { method: 'POST', body: body });
    const read = await readCappedBody(fine);
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.raw).toBe(body);
  });
});
