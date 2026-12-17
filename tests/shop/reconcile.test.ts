/**
 * `reconcilePayments` (u4-shop, finding 4).
 *
 * A webhook that never arrives must not mean a paid order nobody knows about.
 * The pass asks the provider what was paid in a bounded window and puts any
 * payment it has no sale for through the **same** path the webhook uses, so the
 * sale, its two facts and its delivery appear exactly as they would have.
 *
 * The provider is a stub: no test reaches the real one.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearFacts, closeTestDb, freshDb, openTestDb, NOW } from '../setup';
import type { Db } from '../../src/db/client';
import { deliveries, sales, salesFacts } from '../../src/db/schema';
import type { ProviderPayment } from '../../src/foundation/shop/provider/razorpay';
import {
  RECONCILE_WINDOW_MS,
  reconcilePayments,
  setReconcileProviderFactory,
} from '../../src/foundation/shop/webhooks';
import { clearShop, readyProduct } from './fixtures';
import { stubProvider } from './stub-provider';

let db: Db;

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
afterEach(() => {
  setReconcileProviderFactory(null);
});

function aPayment(overrides: Partial<ProviderPayment> & { id: string }): ProviderPayment {
  return {
    id: overrides.id,
    amountPaise: overrides.amountPaise ?? 29_900,
    currency: overrides.currency ?? 'INR',
    status: overrides.status ?? 'captured',
    orderId: overrides.orderId ?? 'pl_reconciled',
    email: overrides.email ?? 'rhea@example.com',
    contact: overrides.contact ?? null,
    notes: overrides.notes ?? {},
    createdAt: overrides.createdAt ?? new Date(NOW.getTime() - 60 * 60 * 1000),
  };
}

describe('a payment the webhook never told us about', () => {
  it('becomes one sale on the next pass — with its delivery and both facts', async () => {
    const product = await readyProduct(db, NOW);
    const provider = stubProvider({
      payments: [
        aPayment({
          id: 'pay_reconciled_1',
          amountPaise: product.pricePaise,
          notes: { productId: product.productId, queueItemId: product.queueItemId },
        }),
      ],
    });
    setReconcileProviderFactory(() => ({ ok: true, value: provider }));

    const result = await reconcilePayments(db, { now: NOW, store: product.store });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.fetched).toBe(1);
    expect(result.value.recorded).toBe(1);
    expect(result.value.placed).toBe(1);

    const rows = await db.select().from(sales);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.providerPaymentId).toBe('pay_reconciled_1');
    expect(rows[0]?.state).toBe('delivered');
    expect(await db.select().from(deliveries)).toHaveLength(1);

    const kinds = (await db.select().from(salesFacts)).map((fact) => fact.kind).sort();
    expect(kinds).toEqual(['delivery', 'sale']);
  });

  it('writes nothing the second time, so a load cannot double-count', async () => {
    const product = await readyProduct(db, NOW);
    const provider = stubProvider({
      payments: [
        aPayment({
          id: 'pay_reconciled_2',
          amountPaise: product.pricePaise,
          notes: { productId: product.productId },
        }),
      ],
    });
    setReconcileProviderFactory(() => ({ ok: true, value: provider }));

    await reconcilePayments(db, { now: NOW, store: product.store });
    const second = await reconcilePayments(db, { now: NOW, store: product.store });

    expect(second.ok && second.value.recorded).toBe(0);
    expect(second.ok && second.value.skipped).toBe(1);
    expect(await db.select().from(sales)).toHaveLength(1);
    expect(await db.select().from(salesFacts)).toHaveLength(2);
  });

  it('looks back exactly one day, and asks once', async () => {
    const provider = stubProvider({ payments: [] });
    setReconcileProviderFactory(() => ({ ok: true, value: provider }));

    await reconcilePayments(db, { now: NOW });
    expect(provider.windows).toHaveLength(1);
    const window = provider.windows[0]!;
    expect(window.to.getTime()).toBe(NOW.getTime());
    expect(window.from.getTime()).toBe(NOW.getTime() - RECONCILE_WINDOW_MS);
    expect(window.count).toBe(100);
  });

  it('leaves an unconfirmed payment alone', async () => {
    const product = await readyProduct(db, NOW);
    const provider = stubProvider({
      payments: [
        aPayment({
          id: 'pay_reconciled_failed',
          status: 'failed',
          notes: { productId: product.productId },
        }),
      ],
    });
    setReconcileProviderFactory(() => ({ ok: true, value: provider }));

    const result = await reconcilePayments(db, { now: NOW, store: product.store });
    expect(result.ok && result.value.recorded).toBe(0);
    expect(await db.select().from(sales)).toHaveLength(0);
  });

  it('does nothing at all when the server holds no payment key', async () => {
    const previousId = process.env.RAZORPAY_KEY_ID;
    const previousSecret = process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    setReconcileProviderFactory(null);
    try {
      const result = await reconcilePayments(db, { now: NOW });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.value.fetched).toBe(0);
      expect(await db.select().from(sales)).toHaveLength(0);
    } finally {
      if (previousId !== undefined) process.env.RAZORPAY_KEY_ID = previousId;
      if (previousSecret !== undefined) process.env.RAZORPAY_KEY_SECRET = previousSecret;
    }
  });

  it('reports a provider that cannot be reached rather than pretending it reconciled', async () => {
    setReconcileProviderFactory(() => ({
      ok: true,
      value: stubProvider({
        listFailure: { code: 'PAYMENT_UNREACHABLE', message: 'down', retryable: true },
      }),
    }));
    const result = await reconcilePayments(db, { now: NOW });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('PAYMENT_UNREACHABLE');
  });
});
