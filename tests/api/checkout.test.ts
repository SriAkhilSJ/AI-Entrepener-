/**
 * POST /api/checkout — a public, rate-limited route (u4-shop, Step 10).
 *
 * The three properties a buyer depends on: it refuses a request from another
 * origin, it refuses a seventh attempt in a minute, and a server with no payment
 * key answers with one sentence instead of crashing. Nothing here creates a sale.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearFacts, closeTestDb, freshDb, openTestDb, NOW } from '../setup';
import type { Db } from '../../src/db/client';
import { sales } from '../../src/db/schema';
import { POST } from '../../src/app/api/checkout/route';
import { setCheckoutProviderFactory } from '../../src/foundation/shop/checkout';
import { clearShop, readyProduct } from '../shop/fixtures';
import { stubProvider, unreachableProvider, type StubProvider } from '../shop/stub-provider';

let db: Db;
const ORIGIN = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100';
const ADDRESS = '203.0.113.11';

let provider: StubProvider;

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
  // A configured server, without a live call: the factory hands back the stub.
  process.env.RAZORPAY_KEY_ID = 'rzp_test_key_id';
  process.env.RAZORPAY_KEY_SECRET = 'rzp_test_key_secret';
  provider = stubProvider();
  setCheckoutProviderFactory(() => ({ ok: true, value: provider }));
});
afterEach(() => {
  setCheckoutProviderFactory(null);
  delete process.env.RAZORPAY_KEY_ID;
  delete process.env.RAZORPAY_KEY_SECRET;
});

function request(body: unknown, options: { origin?: string | null; address?: string } = {}): Request {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-forwarded-for': options.address ?? ADDRESS,
  };
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.origin = origin;
  return new Request('http://127.0.0.1:3100/api/checkout', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

describe('the checkout route', () => {
  it('creates one collectible and returns the address the buyer pays on', async () => {
    const product = await readyProduct(db, NOW);

    const response = await POST(request({ token: product.token }));
    expect(response.status).toBe(200);

    const body = (await response.json()) as { ok: boolean; orderId: string; checkoutUrl: string; amountPaise: number };
    expect(body.ok).toBe(true);
    expect(body.orderId).toBe('pl_test_0001');
    expect(body.checkoutUrl).toContain('https://');
    expect(body.amountPaise).toBe(product.pricePaise);

    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.amountPaise).toBe(product.pricePaise);
    expect(provider.calls[0]?.notes.productId).toBe(product.productId);

    // The page never marks anything paid: no sale exists after a checkout.
    expect(await db.select().from(sales)).toHaveLength(0);
  });

  it('refuses a request from another origin', async () => {
    const product = await readyProduct(db, NOW);
    const response = await POST(request({ token: product.token }, { origin: 'https://evil.example' }));
    expect(response.status).toBe(403);
    expect(provider.calls).toHaveLength(0);
  });

  it('refuses a body with no token', async () => {
    const response = await POST(request({}));
    expect(response.status).toBe(400);
  });

  it('answers with one sentence when the server has no payment key, and the app still serves', async () => {
    delete process.env.RAZORPAY_KEY_ID;
    const product = await readyProduct(db, NOW);

    const response = await POST(request({ token: product.token }));
    expect(response.status).toBe(503);
    const body = (await response.json()) as { ok: boolean; error: { code: string; message: string } };
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('PAYMENT_NOT_CONFIGURED');
    expect(body.error.message).toContain('RAZORPAY_KEY_ID');
    expect(provider.calls).toHaveLength(0);
  });

  it('refuses a token that is not on sale', async () => {
    const response = await POST(request({ token: 'no-such-token' }));
    expect(response.status).toBe(404);
    expect(provider.calls).toHaveLength(0);
  });

  it('answers a provider outage with one sentence and creates no sale', async () => {
    setCheckoutProviderFactory(() => ({ ok: true, value: unreachableProvider() }));
    const product = await readyProduct(db, NOW);

    const response = await POST(request({ token: product.token }));
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('PAYMENT_UNREACHABLE');
    expect(await db.select().from(sales)).toHaveLength(0);
  });

  it('is rate-limited to six a minute per address', async () => {
    const product = await readyProduct(db, NOW);

    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const response = await POST(request({ token: product.token }));
      expect(response.status, `attempt ${attempt}`).toBe(200);
    }

    const seventh = await POST(request({ token: product.token }));
    expect(seventh.status).toBe(429);
    expect(provider.calls).toHaveLength(6);
  });
});
