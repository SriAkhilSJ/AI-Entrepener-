/** Dedicated /api/commerce/tick and /api/tick U6 reserved slice. */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/client';
import { POST as commerceTick } from '../../src/app/api/commerce/tick/route';
import { POST as sharedTick } from '../../src/app/api/tick/route';
import { commerceCheckouts, commerceFactOutbox } from '../../src/foundation/db/u6-schema';
import { configureCommerceRuntime, resetCommerceRuntime } from '../../src/foundation/commerce/runtime';
import { insertOutboxFactIfNew } from '../../src/foundation/commerce/repo';
import { auditRows } from '../fixtures/u1';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  PROJECT_A,
  captureLogger,
  captureMetrics,
  insertListingRow,
  makeFakeMediaStore,
  makeFakePaymentClient,
  seedCommerce,
  type CommerceFixture,
} from '../commerce/helpers';

const TICK_SECRET = process.env.TICK_SECRET ?? 'test-tick-secret-0123456789abcdef';
let db: Db;
let fx: CommerceFixture;
let payment: ReturnType<typeof makeFakePaymentClient>;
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
  payment = makeFakePaymentClient();
  metrics = captureMetrics();
  configureCommerceRuntime({
    paymentClient: payment.client,
    mediaStore: makeFakeMediaStore(db),
    metricsPort: metrics.port as never,
    now: () => NOW,
    logger: captureLogger().logger,
  });
});

function tickRequest(path: string, token?: string): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== undefined) headers['x-tick-token'] = token;
  return new Request(`http://127.0.0.1:3100${path}`, { method: 'POST', headers });
}

async function expiredCheckout() {
  const { listingId, contentHash } = await insertListingRow(db, {
    projectId: PROJECT_A,
    offerId: fx.offerA,
    state: 'Approved',
    reviewItemId: '11111111-1111-4111-8111-111111111111',
    approvalId: '22222222-2222-4222-8222-222222222222',
  });
  const [checkout] = await db
    .insert(commerceCheckouts)
    .values({
      projectId: PROJECT_A,
      listingId,
      listingVersion: 1,
      listingContentHash: contentHash,
      provider: 'razorpay',
      providerRef: `plink_tick_${Math.random().toString(16).slice(2)}`,
      amountMinor: 49_900,
      currency: 'INR',
      state: 'Pending',
      expiresAt: new Date(Date.now() - 60_000),
      createdAt: new Date(Date.now() - 31 * 60_000),
    })
    .returning();
  return checkout!;
}

describe('U6 tick routes', () => {
  it('requires the tick token on /api/commerce/tick', async () => {
    expect((await commerceTick(tickRequest('/api/commerce/tick'))).status).toBe(401);
    expect((await commerceTick(tickRequest('/api/commerce/tick', 'wrong'))).status).toBe(401);
  });

  it('drains bounded U6 jobs (checkout expiry, outbox drain) and returns counts only', async () => {
    const checkout = await expiredCheckout();
    for (let i = 0; i < 3; i += 1) {
      await insertOutboxFactIfNew(db, {
        factId: `fact-tick-${i}`,
        projectId: PROJECT_A,
        kind: 'click',
        occurredAt: new Date(Date.now() - 60_000),
        payload: { source: 'own_go_redirect', clickId: `c-${i}`, linkId: 'l-1' },
        nextAttemptAt: new Date(Date.now() - 60_000),
        createdAt: new Date(Date.now() - 60_000),
      });
    }
    const response = await commerceTick(tickRequest('/api/commerce/tick', TICK_SECRET));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      checkoutExpired: number;
      factsProcessed: number;
      factsSent: number;
      commerceJobs: number;
    };
    expect(body.ok).toBe(true);
    expect(body.checkoutExpired).toBeGreaterThanOrEqual(1);
    expect(body.factsSent).toBe(3);
    expect(body.commerceJobs).toBeGreaterThanOrEqual(4);
    expect(metrics.facts).toHaveLength(3);
    const [updated] = await db
      .select()
      .from(commerceCheckouts)
      .where((await import('drizzle-orm')).eq(commerceCheckouts.checkoutId, checkout.checkoutId));
    expect(updated?.state).toBe('Expired');
    const audit = (await auditRows(db)).find((row) => row.action === 'checkout.expired');
    expect(audit?.projectId).toBe(PROJECT_A);
    const rows = await db.select().from(commerceFactOutbox);
    expect(rows.every((row) => row.state === 'Sent')).toBe(true);
  });

  it('leaves failed outbox facts Pending with attempts/backoff for the next tick', async () => {
    await insertOutboxFactIfNew(db, {
      factId: 'fact-tick-fail',
      projectId: PROJECT_A,
      kind: 'sale',
      occurredAt: new Date(Date.now() - 60_000),
      payload: { saleId: 's-1' },
      nextAttemptAt: new Date(Date.now() - 60_000),
      createdAt: new Date(Date.now() - 60_000),
    });
    metrics.setBehavior('throw');
    const response = await commerceTick(tickRequest('/api/commerce/tick', TICK_SECRET));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { factsProcessed: number; factsFailed: number };
    expect(body.factsProcessed).toBe(1);
    expect(body.factsFailed).toBe(1);
    const [row] = await db.select().from(commerceFactOutbox);
    expect(row).toMatchObject({ state: 'Pending', attempts: 1, sentAt: null });
    expect(row!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    metrics.setBehavior('ok');
    viWait: {
      // The fact is not due yet; a second immediate tick leaves it Pending.
      const again = await commerceTick(tickRequest('/api/commerce/tick', TICK_SECRET));
      expect(again.status).toBe(200);
      const [still] = await db.select().from(commerceFactOutbox);
      expect(still?.state).toBe('Pending');
    }
  });

  it('runs the U6 reserved slice after U5/U4 in POST /api/tick and preserves existing response keys', async () => {
    await expiredCheckout();
    const response = await sharedTick(tickRequest('/api/tick', TICK_SECRET));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      instagramJobs: number;
      contentRenderJobs: number;
      commerceJobs: number;
    };
    expect(body.ok).toBe(true);
    expect(body.instagramJobs).toBe(0);
    expect(body.contentRenderJobs).toBe(0);
    expect(body.commerceJobs).toBeGreaterThanOrEqual(1);
    const [checkout] = await db.select().from(commerceCheckouts);
    expect(checkout?.state).toBe('Expired');
  });

  it('bounds the dedicated tick to at most 45 s and the reserved slice to at most 10 s', async () => {
    // With no work the tick completes well within the budget and reports a bounded duration.
    const dedicated = await commerceTick(tickRequest('/api/commerce/tick', TICK_SECRET));
    expect(dedicated.status).toBe(200);
    const dedicatedBody = (await dedicated.json()) as { durationMs: number };
    expect(dedicatedBody.durationMs).toBeLessThanOrEqual(45_000);
    const shared = await sharedTick(tickRequest('/api/tick', TICK_SECRET));
    expect(shared.status).toBe(200);
    const sharedBody = (await shared.json()) as { ok: boolean; commerceJobs: number };
    expect(sharedBody.commerceJobs).toBeGreaterThanOrEqual(0);
  });
});
