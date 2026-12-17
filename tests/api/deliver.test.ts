/**
 * POST /api/deliver — the owner's one tap (u4-shop, Step 10, BR2.2).
 *
 * Without a session: refused, and the sale stays PAID, NOT DELIVERED. With one:
 * the file is handed over, the delivery fact is written, and the sale counts.
 */

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearFacts, closeTestDb, freshDb, openTestDb, NOW } from '../setup';
import type { Db } from '../../src/db/client';
import { sales, salesFacts } from '../../src/db/schema';
import { POST } from '../../src/app/api/deliver/route';
import { COOKIE_ATTRIBUTES, SESSION_COOKIE, createSession } from '../../src/foundation/auth/session';
import { clearShop, readyProduct, saleFor } from '../shop/fixtures';

let db: Db;
const ORIGIN = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100';
const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret';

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

async function cookieFor(): Promise<string> {
  const created = await createSession(db, { secret: SECRET });
  if (!created.ok) throw new Error('no session');
  // `COOKIE_ATTRIBUTES` is read so the helper stays honest about where the name lives.
  expect(COOKIE_ATTRIBUTES).toContain('HttpOnly');
  return `${SESSION_COOKIE}=${created.value.cookieValue}`;
}

function request(body: unknown, options: { cookie?: string } = {}): Request {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    origin: ORIGIN,
  };
  if (options.cookie) headers.cookie = options.cookie;
  return new Request('http://127.0.0.1:3100/api/deliver', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

async function aPaidNotDelivered(): Promise<{ saleId: string }> {
  const product = await readyProduct(db, NOW);
  const sale = await saleFor(db, {
    productId: product.productId,
    now: NOW,
    state: 'paid_not_delivered',
    factPending: false,
  });
  return { saleId: sale.saleId };
}

describe('the deliver route', () => {
  it('refuses a request with no session, and the order stays PAID, NOT DELIVERED', async () => {
    const { saleId } = await aPaidNotDelivered();

    const response = await POST(request({ saleId }));
    expect(response.status).toBe(401);

    const [row] = await db.select().from(sales).where(eq(sales.saleId, saleId));
    expect(row?.state).toBe('paid_not_delivered');
    const deliveryFacts = (await db.select().from(salesFacts)).filter((fact) => fact.kind === 'delivery');
    expect(deliveryFacts).toHaveLength(0);
  });

  it('delivers in one tap and writes the delivery fact', async () => {
    const { saleId } = await aPaidNotDelivered();
    const cookie = await cookieFor();

    const response = await POST(request({ saleId }, { cookie }));
    expect(response.status).toBe(200);

    const body = (await response.json()) as { ok: boolean; state: string; downloadToken: string | null };
    expect(body.ok).toBe(true);
    expect(body.state).toBe('delivered');
    expect(typeof body.downloadToken).toBe('string');
    expect(body.downloadToken).not.toBe('');

    const [row] = await db.select().from(sales).where(eq(sales.saleId, saleId));
    expect(row?.state).toBe('delivered');
    expect(row?.deliveredAt).not.toBeNull();
    expect(row?.factPending).toBe(false);

    const deliveryFacts = (await db.select().from(salesFacts)).filter((fact) => fact.kind === 'delivery');
    expect(deliveryFacts).toHaveLength(1);
    expect(deliveryFacts[0]?.deliveryState).toBe('delivered');
  });

  it('refuses a sale id that is not a uuid, and an order that is not there', async () => {
    const cookie = await cookieFor();

    const malformed = await POST(request({ saleId: 'not-a-uuid' }, { cookie }));
    expect(malformed.status).toBe(400);

    const missing = await POST(request({ saleId: '00000000-0000-4000-8000-000000000000' }, { cookie }));
    expect(missing.status).toBe(404);
  });

  it('refuses a request from another origin', async () => {
    const { saleId } = await aPaidNotDelivered();
    const cookie = await cookieFor();
    const request_ = new Request('http://127.0.0.1:3100/api/deliver', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example', cookie },
      body: JSON.stringify({ saleId }),
    });
    const response = await POST(request_);
    expect(response.status).toBe(403);
  });
});
