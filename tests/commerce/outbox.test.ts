/** Transactional C7 outbox: deterministic factIds, same-tx enqueue, drain, backoff, timeouts. */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { transaction } from '../../src/foundation/db/client';
import { commerceFactOutbox, commerceOffers } from '../../src/foundation/db/u6-schema';
import { sha256Hex } from '../../src/shared/contracts/v1';
import {
  clickFactId,
  commissionFactId,
  drainFactOutbox,
  enqueueFact,
  nextBackoffAt,
  saleFactId,
} from '../../src/foundation/commerce/outbox';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  PROJECT_A,
  captureLogger,
  captureMetrics,
  seedCommerce,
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

async function seedClickFact(clickId: string, occurredAt: Date = NOW) {
  return enqueueFact(db, {
    projectId: PROJECT_A,
    fact: { kind: 'click', clickId, linkId: fx.affiliateOfferA, occurredAt },
  });
}

describe('fact outbox', () => {
  it('enqueues click/sale/commission facts with exact deterministic factIds and closed payloads', async () => {
    await enqueueFact(db, {
      projectId: PROJECT_A,
      fact: { kind: 'click', clickId: 'click-1', linkId: 'link-1', occurredAt: NOW },
    });
    await enqueueFact(db, {
      projectId: PROJECT_A,
      fact: {
        kind: 'sale',
        saleId: 'sale-1',
        checkoutId: 'checkout-1',
        listingId: 'listing-1',
        providerPaymentId: 'pay_1',
        amountMinor: 12_345,
        currency: 'INR',
        paidAt: NOW,
      },
    });
    await enqueueFact(db, {
      projectId: PROJECT_A,
      fact: {
        kind: 'commission',
        importId: 'imp-1',
        offerId: 'offer-1',
        rowRef: 'row-1',
        source: 'owner_csv',
        amountMinor: 5_000,
        currency: 'INR',
        importedAt: NOW,
      },
    });
    const rows = await db.select().from(commerceFactOutbox);
    expect(rows).toHaveLength(3);
    const click = rows.find((r) => r.kind === 'click');
    expect(click?.factId).toBe(sha256Hex(`fact:u6-click:v1:${PROJECT_A}:click-1`));
    expect(click?.factId).toBe(clickFactId(PROJECT_A, 'click-1'));
    expect(click?.payload).toEqual({ source: 'own_go_redirect', clickId: 'click-1', linkId: 'link-1' });
    const sale = rows.find((r) => r.kind === 'sale' && (r.payload as Record<string, unknown>)['saleId'] === 'sale-1');
    expect(sale?.factId).toBe(saleFactId(PROJECT_A, 'sale-1'));
    expect(sale?.payload).toEqual({
      saleId: 'sale-1',
      checkoutId: 'checkout-1',
      listingId: 'listing-1',
      providerPaymentId: 'pay_1',
      amountMinor: 12_345,
      revenueMinor: 12_345,
      currency: 'INR',
    });
    const commission = rows.find((r) => (r.payload as Record<string, unknown>)['rowRef'] === 'row-1');
    expect(commission?.factId).toBe(commissionFactId(PROJECT_A, 'row-1'));
    expect(commission?.payload).toEqual({
      importId: 'imp-1',
      offerId: 'offer-1',
      rowRef: 'row-1',
      source: 'owner_csv',
      amountMinor: 5_000,
      revenueMinor: 5_000,
      currency: 'INR',
      confirmedCommission: true,
    });
    // No PII in payloads.
    expect(JSON.stringify(rows.map((r) => r.payload))).not.toContain('@');
    // Duplicate enqueue is a no-op (on conflict do nothing).
    await seedClickFact('click-1');
    expect(await db.select().from(commerceFactOutbox)).toHaveLength(3);
  });

  it('rolls back a domain row and its outbox row together', async () => {
    await expect(
      transaction(async (tx) => {
        await tx.insert(commerceOffers).values({
          projectId: PROJECT_A,
          kind: 'affiliate',
          title: 'Rollback',
          description: 'd',
          priceMinor: null,
          currency: 'INR',
          createdAt: NOW,
        });
        await enqueueFact(tx, {
          projectId: PROJECT_A,
          fact: { kind: 'click', clickId: 'rollback-1', linkId: 'link', occurredAt: NOW },
        });
        throw new Error('rollback');
      }, db),
    ).rejects.toThrow('rollback');
    expect(await db.select().from(commerceOffers).where(eq(commerceOffers.title, 'Rollback'))).toHaveLength(0);
    expect(await db.select().from(commerceFactOutbox)).toHaveLength(0);
  });

  it('drains at most 200 facts per batch, marks them Sent and never redelivers them', async () => {
    for (let i = 0; i < 205; i += 1) {
      await seedClickFact(`click-bulk-${i}`, new Date(NOW.getTime() - 1000));
    }
    const metrics = captureMetrics();
    const { logger, lines } = captureLogger();
    const first = await drainFactOutbox(db, {
      now: NOW,
      metricsPort: metrics.port as never,
      logger,
    });
    expect(first.processed).toBe(200);
    expect(first.sent).toBe(200);
    expect(first.failed).toBe(0);
    expect(metrics.facts).toHaveLength(200);
    expect(lines.find((l) => l.event === 'shop.fact_drain')?.fields).toMatchObject({
      projectId: PROJECT_A,
      processed: 200,
      sent: 200,
      failed: 0,
    });
    expect(Object.keys(lines.find((l) => l.event === 'shop.fact_drain')?.fields ?? {}).sort()).toEqual(
      ['durationMs', 'failed', 'processed', 'projectId', 'sent'].sort(),
    );
    const second = await drainFactOutbox(db, { now: NOW, metricsPort: metrics.port as never, logger });
    expect(second.processed).toBe(5);
    expect(second.sent).toBe(5);
    const third = await drainFactOutbox(db, { now: NOW, metricsPort: metrics.port as never, logger });
    expect(third.processed).toBe(0);
    expect(metrics.facts).toHaveLength(205);
    const pending = (await db.select().from(commerceFactOutbox)).filter((r) => r.state === 'Pending');
    expect(pending).toHaveLength(0);
  });

  it('on C7 failure keeps the row Pending, increments attempts and sets exponential nextAttemptAt (30s base, max 1h)', async () => {
    await seedClickFact('click-fail-1');
    const metrics = captureMetrics();
    metrics.setBehavior('throw');
    const failed = await drainFactOutbox(db, { now: NOW, metricsPort: metrics.port as never });
    expect(failed.failed).toBe(1);
    let [row] = await db.select().from(commerceFactOutbox);
    expect(row).toMatchObject({ state: 'Pending', attempts: 1 });
    expect(row?.nextAttemptAt.getTime()).toBe(NOW.getTime() + 30_000);
    expect(nextBackoffAt(NOW, 2).getTime()).toBe(NOW.getTime() + 60_000);
    expect(nextBackoffAt(NOW, 20).getTime()).toBe(NOW.getTime() + 60 * 60_000);
    // Not due yet at +29s.
    metrics.setBehavior('ok');
    const early = await drainFactOutbox(db, {
      now: new Date(NOW.getTime() + 29_000),
      metricsPort: metrics.port as never,
    });
    expect(early.processed).toBe(0);
    const retried = await drainFactOutbox(db, {
      now: new Date(NOW.getTime() + 30_000),
      metricsPort: metrics.port as never,
    });
    expect(retried.sent).toBe(1);
    expect(metrics.facts).toHaveLength(1);
    [row] = await db.select().from(commerceFactOutbox);
    expect(row?.state).toBe('Sent');
    expect(row?.sentAt).not.toBeNull();
  });

  it('aborts a hanging C7 call at 5 s with fake timers, leaving the fact Pending with attempts=1', async () => {
    await seedClickFact('click-hang-1');
    const metrics = captureMetrics();
    metrics.setBehavior('hang');
    vi.useFakeTimers();
    try {
      const promise = drainFactOutbox(db, {
        now: NOW,
        metricsPort: metrics.port as never,
        budgetMs: 45_000,
        wallNow: () => 0,
      });
      await vi.advanceTimersByTimeAsync(5_000);
      const result = await promise;
      expect(result.failed).toBe(1);
    } finally {
      vi.useRealTimers();
    }
    const [row] = await db.select().from(commerceFactOutbox);
    expect(row).toMatchObject({ state: 'Pending', attempts: 1 });
  });

  it('stops starting new facts once elapsed reaches the 40 s cutoff or the remaining budget', async () => {
    await seedClickFact('click-cutoff-1');
    await seedClickFact('click-cutoff-2');
    const metrics = captureMetrics();
    let calls = 0;
    const wallNow = () => {
      calls += 1;
      return calls === 1 ? 0 : 40_000;
    };
    const cutoff = await drainFactOutbox(db, {
      now: NOW,
      metricsPort: metrics.port as never,
      wallNow,
    });
    expect(cutoff.processed).toBe(0);
    expect(metrics.facts).toHaveLength(0);
    // Tight budget aborts the C7 call at min(5s, budget - elapsed).
    metrics.setBehavior('hang');
    let calls2 = 0;
    const wallNow2 = () => {
      calls2 += 1;
      return calls2 === 1 ? 0 : 1_000;
    };
    vi.useFakeTimers();
    try {
      const promise = drainFactOutbox(db, {
        now: NOW,
        metricsPort: metrics.port as never,
        budgetMs: 3_000,
        wallNow: wallNow2,
      });
      await vi.advanceTimersByTimeAsync(10_000);
      const result = await promise;
      expect(result.failed).toBeGreaterThanOrEqual(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
