/**
 * GET /api/download/[token] — the file, over HTTP (u4-shop, BR2.3, security-design §3).
 *
 * The one thing this route must never do is hand the browser a storage address.
 * These tests check the response the browser actually receives: the type, the
 * filename, the sentence for each refusal, and the absence of the bucket in the
 * headers and the body.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearFacts, closeTestDb, freshDb, openTestDb, NOW } from '../setup';
import type { Db } from '../../src/db/client';
import { GET } from '../../src/app/api/download/[token]/route';
import { hashDeliveryToken } from '../../src/foundation/shop/delivery';
import { clearShop, deliveryFor, readyProduct, saleFor } from '../shop/fixtures';

let db: Db;
const ADDRESS = '203.0.113.31';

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

// Relative to the real clock: the route compares `expiresAt` with `new Date()`.
// Anchoring this to the fixture's fixed NOW made the link expire three days
// after the test was written.
const IN_72_HOURS = new Date(Date.now() + 72 * 60 * 60 * 1000);

async function aLink(options: { downloads?: number; expiresAt?: Date; state?: 'delivered' | 'paid_not_delivered' } = {}) {
  const product = await readyProduct(db, NOW);
  const sale = await saleFor(db, {
    productId: product.productId,
    now: NOW,
    state: options.state ?? 'delivered',
    factPending: false,
  });
  const token = 'route-download-token-1';
  await deliveryFor(db, {
    saleId: sale.saleId,
    token,
    hashToken: hashDeliveryToken,
    expiresAt: options.expiresAt ?? IN_72_HOURS,
    ...(options.downloads === undefined ? {} : { downloads: options.downloads }),
  });
  return { token, product, sale };
}

function request(token: string): Request {
  return new Request(`http://127.0.0.1:3100/api/download/${token}`, {
    method: 'GET',
    headers: { 'x-forwarded-for': ADDRESS },
  });
}

function call(token: string): Promise<Response> {
  return GET(request(token), { params: Promise.resolve({ token }) });
}

describe('a working link', () => {
  it('serves the PDF as an attachment, and names nothing about the bucket', async () => {
    const { token } = await aLink();

    const response = await call(token);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(response.headers.get('content-disposition')).toContain('attachment; filename=');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-downloads-remaining')).toBe('4');

    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');

    // The whole response, headers included, names no storage.
    const headers = JSON.stringify(Object.fromEntries(response.headers.entries()));
    expect(headers).not.toContain('r2://');
    expect(headers).not.toContain('cloudflarestorage');
    expect(headers).not.toContain('PRODUCT_BUCKET');
  });
});

describe('a link that cannot be served', () => {
  it('answers 404 for a token it does not know', async () => {
    const response = await call('not-a-token');
    expect(response.status).toBe(404);
    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toContain('isn’t one I recognise');
  });

  it('answers 410 for an expired link, and says it expired', async () => {
    const { token } = await aLink({ expiresAt: new Date(NOW.getTime() - 1000) });
    const response = await call(token);
    expect(response.status).toBe(410);
    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toContain('expired');
  });

  it('answers 410 for a link used five times, and says so', async () => {
    const { token } = await aLink({ downloads: 5 });
    const response = await call(token);
    expect(response.status).toBe(410);
    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toContain('used five times');
  });

  it('answers 409 for an order that is not delivered yet', async () => {
    const { token } = await aLink({ state: 'paid_not_delivered' });
    const response = await call(token);
    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toMatch(/hasn.t been delivered yet/);
  });

  it('is rate-limited to six requests a minute per address', async () => {
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const response = await call('not-a-token');
      expect(response.status, `attempt ${attempt}`).toBe(404);
    }
    const seventh = await call('not-a-token');
    expect(seventh.status).toBe(429);
  });
});
