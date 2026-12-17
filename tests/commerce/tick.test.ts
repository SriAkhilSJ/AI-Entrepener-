/** Bounded U6 tick jobs: four runners, 45 s dedicated / 10 s reserved slices. */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import {
  commerceBuyers,
  commerceCheckouts,
  commerceFactOutbox,
  commerceRefunds,
  commerceRetentionPolicies,
} from '../../src/foundation/db/u6-schema';
import { setRetentionPolicyService } from '../../src/foundation/commerce/privacy';
import {
  drainCommerceTick,
  runCheckoutExpiry,
  runFactDrain,
  runRefundReconcile,
  runRetentionSweep,
} from '../../src/foundation/commerce/tick';
import { createCheckoutForListing } from '../../src/foundation/commerce/checkout';
import { enqueueFact } from '../../src/foundation/commerce/outbox';
import { createRefundRow } from '../../src/foundation/commerce/repo';
import { configureCommerceRuntime, resetCommerceRuntime } from '../../src/foundation/commerce/runtime';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  OWNER_ID,
  PROJECT_A,
  captureLogger,
  captureMetrics,
  createApprovedListing,
  makeFakeMediaStore,
  makeFakePaymentClient,
  seedCommerce,
  seedPaidSale,
  type CommerceFixture,
} from './helpers';

let db: Db;
let fx: CommerceFixture;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  resetCommerceRuntime();
  await closeTestDb();
});
beforeEach(async () => {
  fx = await seedCommerce(db);
  resetCommerceRuntime();
});

describe('U6 tick', () => {
  it('runCheckoutExpiry expires due Pending checkouts only', async () => {
    const approved = await createApprovedListing(db, fx);
    const pay = makeFakePaymentClient();
    pay.setProviderRef('plink_tick_1');
    await createCheckoutForListing(db, approved.listingId, {
      now: () => NOW,
      paymentClient: pay.client,
      ownerId: OWNER_ID,
    });
    const early = await runCheckoutExpiry(db, { now: new Date(NOW.getTime() + 60_000) });
    expect(early.expired).toBe(0);
    const expired = await runCheckoutExpiry(db, { now: new Date(NOW.getTime() + 31 * 60_000) });
    expect(expired.expired).toBe(1);
    const [row] = await db.select().from(commerceCheckouts);
    expect(row?.state).toBe('Expired');
  });

  it('runRefundReconcile recovers stale Requested rows and reconciles provider refunds without resend', async () => {
    const sale = await seedPaidSale(db, fx);
    const stale = crypto.randomUUID();
    await createRefundRow(db, {
      projectId: PROJECT_A,
      refundId: stale,
      saleId: sale.saleId,
      provider: 'razorpay',
      amountMinor: 10_000,
      reason: 'stale',
      operationKey: `u6r-${stale}`,
      state: 'Requested',
      requestedAt: new Date(NOW.getTime() - 5 * 60_000),
      updatedAt: new Date(NOW.getTime() - 5 * 60_000),
    });
    const pay = makeFakePaymentClient({ [sale.saleId]: sale.providerPaymentId });
    const result = await runRefundReconcile(db, { now: NOW, paymentClient: pay.client } as never);
    expect(result.staleRequestedFailed).toBe(1);
    expect(pay.calls.refund).toHaveLength(0);
    const [row] = await db.select().from(commerceRefunds).where(eq(commerceRefunds.refundId, stale));
    expect(row).toMatchObject({ state: 'Failed', failureCode: 'APPROVAL_STALE' });
  });

  it('runFactDrain drains due facts through the C7 MetricsPort with the budget seam', async () => {
    await enqueueFact(db, {
      projectId: PROJECT_A,
      fact: { kind: 'click', clickId: 'tick-click-1', linkId: 'link-1', occurredAt: NOW },
    });
    const metrics = captureMetrics();
    const result = await runFactDrain(db, { now: NOW, metricsPort: metrics.port as never });
    expect(result.sent).toBe(1);
    expect(metrics.facts[0]?.factId).toBeTruthy();
    const [row] = await db.select().from(commerceFactOutbox);
    expect(row?.state).toBe('Sent');
  });

  it('drainCommerceTick runs all four bounded jobs and reports counts', async () => {
    const approved = await createApprovedListing(db, fx);
    const pay = makeFakePaymentClient();
    pay.setProviderRef('plink_tick_all');
    const checkout = await createCheckoutForListing(db, approved.listingId, {
      now: () => NOW,
      paymentClient: pay.client,
      ownerId: OWNER_ID,
    });
    await db
      .update(commerceCheckouts)
      .set({ expiresAt: new Date(NOW.getTime() - 1000) })
      .where(eq(commerceCheckouts.checkoutId, checkout.checkout.checkoutId));
    await enqueueFact(db, {
      projectId: PROJECT_A,
      fact: { kind: 'click', clickId: 'tick-all-click', linkId: 'link', occurredAt: NOW },
    });
    const metrics = captureMetrics();
    const { logger, lines } = captureLogger();
    configureCommerceRuntime({
      paymentClient: pay.client,
      metricsPort: metrics.port as never,
      mediaStore: makeFakeMediaStore(db),
      now: () => NOW,
      logger,
    });
    const result = await drainCommerceTick(db, { now: NOW, maxSliceMs: 45_000, logger });
    expect(result.checkoutExpired).toBe(1);
    expect(result.factsSent).toBe(1);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(result.durationMs).toBeLessThanOrEqual(45_000);
    expect(lines.some((l) => l.event === 'shop.fact_drain')).toBe(true);
  });

  it('reserved 10 s slice stops starting further work when the budget is exhausted', async () => {
    await enqueueFact(db, {
      projectId: PROJECT_A,
      fact: { kind: 'click', clickId: 'tick-slice-1', linkId: 'link', occurredAt: NOW },
    });
    const metrics = captureMetrics();
    let calls = 0;
    const wallNow = () => {
      calls += 1;
      return calls === 1 ? 0 : 12_000;
    };
    const result = await drainCommerceTick(db, {
      now: NOW,
      maxSliceMs: 10_000,
      wallNow,
      metricsPort: metrics.port as never,
    });
    expect(result.factsProcessed).toBe(0);
    expect(result.factsSent).toBe(0);
    expect(result.checkoutExpired).toBe(0);
    const [row] = await db.select().from(commerceFactOutbox);
    expect(row?.state).toBe('Pending');
  });

  it('stops starting provider calls in reconcile when elapsed reaches 15 s and aborts a hanging fact drain at 5 s', async () => {
    const sale = await seedPaidSale(db, fx);
    const refundId = crypto.randomUUID();
    await createRefundRow(db, {
      projectId: PROJECT_A,
      refundId,
      saleId: sale.saleId,
      provider: 'razorpay',
      amountMinor: 10_000,
      reason: 'proc',
      operationKey: `u6r-${refundId}`,
      refundRef: 'rfnd_slow',
      dispatchStartedAt: new Date(NOW.getTime() - 5 * 60_000),
      state: 'Processing',
      requestedAt: new Date(NOW.getTime() - 5 * 60_000),
      updatedAt: new Date(NOW.getTime() - 5 * 60_000),
    });
    const pay = makeFakePaymentClient({ [sale.saleId]: sale.providerPaymentId });
    const hangingClient = {
      ...pay.client,
      getRefund: () => new Promise<never>(() => undefined),
    };
    vi.useFakeTimers();
    try {
      const recPromise = runRefundReconcile(db, {
        now: NOW,
        paymentClient: hangingClient,
        budgetMs: 3_000,
        wallNow: () => 0,
      } as never);
      await vi.advanceTimersByTimeAsync(3_000);
      const rec = await recPromise;
      expect(rec.unresolved).toBe(1);

      await enqueueFact(db, {
        projectId: PROJECT_A,
        fact: { kind: 'click', clickId: 'tick-hang', linkId: 'link', occurredAt: NOW },
      });
      const metrics = captureMetrics();
      metrics.setBehavior('hang');
      const drainPromise = runFactDrain(db, {
        now: NOW,
        metricsPort: metrics.port as never,
        budgetMs: 8_000,
        wallNow: () => 0,
      } as never);
      await vi.advanceTimersByTimeAsync(5_000);
      const drained = await drainPromise;
      expect(drained.failed).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('unfinished retention work stays for the next tick (<=10 projects per tick)', async () => {
    const result = await runRetentionSweep(db, { now: NOW });
    expect(result.projectsProcessed).toBeLessThanOrEqual(10);
  });

  it('drainCommerceTick retention sweep uses the injected wall clock/budget and still processes when injected now differs from wall time', async () => {
    await seedPaidSale(db, fx, { amountMinor: 10_000 });
    await db
      .update(commerceBuyers)
      .set({ createdAt: new Date(NOW.getTime() - 5 * 24 * 60 * 60 * 1000) })
      .where(eq(commerceBuyers.projectId, PROJECT_A));
    await setRetentionPolicyService(db, PROJECT_A, {
      dataType: 'buyer_contact',
      retentionDays: 1,
      action: 'anonymize',
    });
    await db
      .update(commerceRetentionPolicies)
      .set({ updatedAt: new Date(NOW.getTime() - 2 * 24 * 60 * 60 * 1000) })
      .where(
        and(
          eq(commerceRetentionPolicies.projectId, PROJECT_A),
          eq(commerceRetentionPolicies.dataType, 'buyer_contact'),
        ),
      );
    const { logger } = captureLogger();
    // NOW is days behind the real wall clock in tests; the sweep must use the
    // same wall clock/budget seam as the tick rather than Date.now() vs deadline.
    const result = await drainCommerceTick(db, { now: NOW, maxSliceMs: 45_000, logger });
    expect(result.retentionProjects).toBeGreaterThanOrEqual(1);
    expect(result.retentionPolicies).toBeGreaterThanOrEqual(1);
    expect(result.retentionRowsAffected).toBeGreaterThanOrEqual(1);
    const [buyer] = await db.select().from(commerceBuyers).where(eq(commerceBuyers.projectId, PROJECT_A));
    expect(buyer?.anonymizedAt).not.toBeNull();
  });
});
