/** W2 checkout: sell authorization, Pending checkout, 30m expiry, refusals. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { auditEntries, lifecycleStates } from '../../src/foundation/db/schema';
import { commerceCheckouts, commerceSales } from '../../src/foundation/db/u6-schema';
import { createCheckoutForListing, expireCheckouts } from '../../src/foundation/commerce/checkout';
import { createListing } from '../../src/foundation/commerce/listing';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  OWNER_ID,
  PROJECT_A,
  captureLogger,
  createApprovedListing,
  makeFakePaymentClient,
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

describe('checkout', () => {
  it('creates one Pending Checkout with expiresAt +30m, exact amount and no Sale after consuming sell authorization', async () => {
    const approved = await createApprovedListing(db, fx, { priceMinor: 49_900 });
    const pay = makeFakePaymentClient();
    const { logger, lines } = captureLogger();
    const result = await createCheckoutForListing(db, approved.listingId, {
      now: () => NOW,
      logger,
      paymentClient: pay.client,
      ownerId: OWNER_ID,
    });
    expect(pay.calls.createCheckout).toHaveLength(1);
    expect(pay.calls.createCheckout[0]).toMatchObject({
      projectId: PROJECT_A,
      listingId: approved.listingId,
      amountMinor: 49_900,
    });
    expect(result.checkout.state).toBe('Pending');
    expect(result.checkout.amountMinor).toBe(49_900);
    expect(result.checkout.currency).toBe('INR');
    expect(result.checkout.listingVersion).toBe(1);
    expect(result.checkout.listingContentHash).toBe(approved.contentHash);
    expect(result.checkout.expiresAt.getTime()).toBe(NOW.getTime() + 30 * 60_000);
    expect(result.checkout.saleId).toBeNull();
    expect(await db.select().from(commerceSales)).toHaveLength(0);
    const event = lines.find((line) => line.event === 'shop.checkout');
    expect(Object.keys(event?.fields ?? {}).sort()).toEqual(
      ['amountMinor', 'checkoutId', 'expiresAt', 'listingId', 'projectId', 'state'].sort(),
    );
    expect(event?.fields['state']).toBe('Pending');
  });

  it('refuses an unapproved listing with LISTING_NOT_APPROVED and makes no provider call', async () => {
    const listing = await createListing(db, PROJECT_A, {
      offerId: fx.offerA,
      title: 'Draft',
      priceMinor: 1000,
      currency: 'INR',
      whatBuyerReceives: 'PDF',
    });
    const pay = makeFakePaymentClient();
    await expect(
      createCheckoutForListing(db, listing.listingId, {
        now: () => NOW,
        paymentClient: pay.client,
        ownerId: OWNER_ID,
      }),
    ).rejects.toMatchObject({ code: 'LISTING_NOT_APPROVED' });
    expect(pay.calls.createCheckout).toHaveLength(0);
    expect(await db.select().from(commerceCheckouts)).toHaveLength(0);
  });

  it('refuses a paused project with PROJECT_PAUSED and makes no provider call', async () => {
    const approved = await createApprovedListing(db, fx);
    await db
      .update(lifecycleStates)
      .set({ state: 'Paused', reason: 'owner paused', changedAt: NOW })
      .where(eq(lifecycleStates.projectId, PROJECT_A));
    const pay = makeFakePaymentClient();
    await expect(
      createCheckoutForListing(db, approved.listingId, {
        now: () => NOW,
        paymentClient: pay.client,
        ownerId: OWNER_ID,
      }),
    ).rejects.toMatchObject({ code: 'PROJECT_PAUSED' });
    expect(pay.calls.createCheckout).toHaveLength(0);
    const audits = await db.select().from(auditEntries).where(eq(auditEntries.projectId, PROJECT_A));
    expect(audits.some((row) => row.action === 'checkout.refused' && row.details?.['reasonCode'] === 'PROJECT_PAUSED')).toBe(true);
  });

  it('maps provider timeout to DELIVERY_UNAVAILABLE and creates no checkout row', async () => {
    const approved = await createApprovedListing(db, fx);
    const pay = makeFakePaymentClient();
    pay.behavior.checkout = 'timeout';
    await expect(
      createCheckoutForListing(db, approved.listingId, {
        now: () => NOW,
        paymentClient: pay.client,
        ownerId: OWNER_ID,
      }),
    ).rejects.toMatchObject({ code: 'DELIVERY_UNAVAILABLE' });
    expect(await db.select().from(commerceCheckouts)).toHaveLength(0);
  });

  it('expires only Pending checkouts whose expiresAt has elapsed and audits each', async () => {
    const approved = await createApprovedListing(db, fx);
    const pay = makeFakePaymentClient();
    await createCheckoutForListing(db, approved.listingId, {
      now: () => NOW,
      paymentClient: pay.client,
      ownerId: OWNER_ID,
    });
    // Not yet expired at +29 minutes.
    expect((await expireCheckouts(db, { now: new Date(NOW.getTime() + 29 * 60_000) })).expired).toBe(0);
    const after = await expireCheckouts(db, { now: new Date(NOW.getTime() + 31 * 60_000) });
    expect(after.expired).toBe(1);
    const rows = await db.select().from(commerceCheckouts);
    expect(rows[0]).toMatchObject({ state: 'Expired' });
    expect(rows[0]?.expiredAt).not.toBeNull();
    const audits = await db.select().from(auditEntries).where(eq(auditEntries.projectId, PROJECT_A));
    expect(audits.some((row) => row.action === 'checkout.expired')).toBe(true);
  });

  it('refuses a duplicate providerRef with a unique-key error mapped to INVALID_STATE_TRANSITION', async () => {
    const approved = await createApprovedListing(db, fx);
    const pay = makeFakePaymentClient();
    pay.setProviderRef('plink_fixed_ref');
    await createCheckoutForListing(db, approved.listingId, {
      now: () => NOW,
      paymentClient: pay.client,
      ownerId: OWNER_ID,
    });
    await expect(
      createCheckoutForListing(db, approved.listingId, {
        now: () => NOW,
        paymentClient: pay.client,
        ownerId: OWNER_ID,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    expect(await db.select().from(commerceCheckouts)).toHaveLength(1);
  });
});
