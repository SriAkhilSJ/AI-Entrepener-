import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';

import type { Db } from '../../src/db/client';
import { sales } from '../../src/foundation/db/u6-schema';
import {
  createBuyer,
  createCheckoutRow,
  createContentDealRow,
  createDataRequest,
  createDelivery,
  createListingRow,
  createOffer,
  createRefundRow,
  createSaleRow,
  insertCommissionImport,
  saveRetentionPolicy,
} from '../../src/foundation/commerce/repo';
import {
  readPortfolioMoneySummary,
  readProjectSalesPanel,
} from '../../src/foundation/commerce/readModels';
import { closeTestDb, openTestDb, NOW, DAY } from '../setup';
import { freshConsoleDb, type ConsoleFixture } from './helpers';

let db: Db;
let fx: ConsoleFixture;

beforeAll(async () => {
  db = await openTestDb();
  fx = await freshConsoleDb(db);
});

afterAll(async () => {
  await closeTestDb();
});

async function seedSales(): Promise<{ saleId: string; buyerId: string }> {
  const offer = await createOffer(db, {
    projectId: fx.projectId,
    kind: 'own_product',
    title: 'Freelance Finance Kit',
    description: 'A template pack',
    priceMinor: 49900,
    currency: 'INR',
    at: NOW,
  });
  const listing = await createListingRow(db, {
    projectId: fx.projectId,
    offerId: offer.offerId,
    title: 'Freelance Finance Kit',
    priceMinor: 49900,
    currency: 'INR',
    whatBuyerReceives: 'A template pack and checklist',
    checkoutPath: '/buy/test-listing',
    contentHash: 'h'.repeat(64),
    state: 'Draft',
    at: NOW,
  });
  const buyer = await createBuyer(db, {
    projectId: fx.projectId,
    buyerRef: 'buyer-fixture-1',
    emailMasked: 'b***@example.invalid',
    at: NOW,
  });
  const buyerId = buyer.buyerId;
  const checkout = await createCheckoutRow(db, {
    projectId: fx.projectId,
    listingId: listing.listingId,
    listingVersion: 1,
    listingContentHash: 'h'.repeat(64),
    provider: 'razorpay',
    providerRef: `ref_fixture_${randomUUID()}`,
    amountMinor: 49900,
    currency: 'INR',
    state: 'Pending',
    expiresAt: new Date(NOW.getTime() + DAY),
    createdAt: NOW,
  });
  const sale = await createSaleRow(db, {
    projectId: fx.projectId,
    checkoutId: checkout.checkoutId,
    listingId: listing.listingId,
    listingVersion: 1,
    listingContentHash: 'h'.repeat(64),
    buyerId,
    provider: 'razorpay',
    providerPaymentId: `pay_fixture_${randomUUID()}`,
    providerRef: `ref_fixture_${randomUUID()}`,
    amountMinor: 49900,
    currency: 'INR',
    state: 'Delivered',
    paidAt: NOW,
    at: NOW,
  });
  await db
    .update(sales)
    .set({ refundedMinor: 10000, state: 'PartiallyRefunded' })
    .where(eq(sales.saleId, sale.saleId));
  await createDelivery(db, {
    projectId: fx.projectId,
    saleId: sale.saleId,
    mediaId: randomUUID(),
    expiresAt: new Date(NOW.getTime() + 7 * DAY),
    maxDownloads: 5,
    downloadCount: 2,
    state: 'Downloaded',
    issuedAt: NOW,
  });
  await createRefundRow(db, {
    projectId: fx.projectId,
    saleId: sale.saleId,
    provider: 'razorpay',
    amountMinor: 10000,
    reason: 'partial fixture refund',
    operationKey: `u6r-${randomUUID()}`,
    state: 'Uncertain',
    dispatchStartedAt: NOW,
    requestedAt: NOW,
    updatedAt: NOW,
  });
  await insertCommissionImport(db, {
    projectId: fx.projectId,
    offerId: offer.offerId,
    source: 'owner_csv',
    status: 'confirmed',
    amountMinor: 12000,
    currency: 'INR',
    periodStart: NOW,
    periodEnd: NOW,
    rowRef: 'row-conf-1',
    importedAt: NOW,
  });
  await insertCommissionImport(db, {
    projectId: fx.projectId,
    offerId: offer.offerId,
    source: 'program_report',
    status: 'estimate',
    amountMinor: 5000,
    currency: 'INR',
    periodStart: NOW,
    periodEnd: NOW,
    rowRef: 'row-est-1',
    importedAt: NOW,
  });
  await createContentDealRow(db, {
    projectId: fx.projectId,
    offerId: offer.offerId,
    clientRef: 'client-fixture-1',
    title: 'Launch bundle',
    deliverables: [
      { name: 'Reel', approvedAt: NOW.toISOString(), approvedBy: 'Owner' },
      { name: 'Carousel' },
    ],
    amountMinor: 250000,
    currency: 'INR',
    state: 'Active',
    ownerConfirmedPayment: true,
    ownerConfirmedAt: NOW,
    at: NOW,
  });
  await saveRetentionPolicy(db, fx.projectId, {
    dataType: 'buyer_contact',
    retentionDays: 30,
    action: 'delete',
    at: NOW,
  });
  await createDataRequest(db, {
    projectId: fx.projectId,
    kind: 'export',
    subjectRef: 'buyer-fixture-1',
    format: 'json',
    state: 'ExportReady',
    at: NOW,
  });
  return { saleId: sale.saleId, buyerId };
}

describe('U6 additive read models', () => {
  it('returns available:false with no fabricated zeros when no confirmed money exists', async () => {
    const summary = await readPortfolioMoneySummary(db, [fx.secondProjectId], { now: () => NOW });
    expect(summary.available).toBe(false);
    const panel = await readProjectSalesPanel(db, fx.secondProjectId, { now: () => NOW });
    expect(panel.available).toBe(false);
    expect(panel.sales).toEqual([]);
  });

  it('summarizes confirmed revenue, commissions, expenses and profit; keeps estimates separate', async () => {
    const { saleId } = await seedSales();
    const panel = await readProjectSalesPanel(db, fx.projectId, { now: () => NOW });
    expect(panel.available).toBe(true);
    expect(panel.confirmedRevenueMinor).toBe(49900);
    expect(panel.confirmedCommissionsMinor).toBe(12000);
    expect(panel.estimatedCommissionsMinor).toBe(5000);
    expect(panel.confirmedExpensesMinor).toBe(10000);
    expect(panel.profitMinor).toBe(49900 + 12000 - 10000);
    expect(panel.roi).toBeCloseTo((49900 + 12000 - 10000) / 10000, 5);
    const portfolio = await readPortfolioMoneySummary(db, [fx.projectId, fx.secondProjectId], {
      now: () => NOW,
    });
    expect(portfolio.available).toBe(true);
    expect(portfolio.confirmedRevenueMinor).toBe(49900);
    expect(portfolio.estimatedCommissionsMinor).toBe(5000);
    expect(JSON.stringify(panel.sales)).toContain(saleId);
  });

  it('maps delivery expiry/count/maxDownloads, refund states, content deals, commission summary, retention and privacy', async () => {
    const panel = await readProjectSalesPanel(db, fx.projectId, { now: () => NOW });
    const sale = panel.sales[0];
    expect(sale?.delivery).toEqual({
      state: 'Downloaded',
      expiresAt: new Date(NOW.getTime() + 7 * DAY).toISOString(),
      downloadCount: 2,
      maxDownloads: 5,
    });
    expect(panel.refunds[0]).toMatchObject({
      amountMinor: 10000,
      state: 'Uncertain',
      manualResolveRequired: true,
    });
    expect(panel.commissionSummary.confirmedCount).toBe(1);
    expect(panel.commissionSummary.estimateCount).toBe(1);
    expect(panel.contentDeals[0]).toMatchObject({
      title: 'Launch bundle',
      clientRef: 'client-fixture-1',
      state: 'Active',
      paymentConfirmed: true,
      amountMinor: 250000,
      deliverables: [
        { name: 'Reel', approvalState: 'Approved' },
        { name: 'Carousel', approvalState: 'Pending' },
      ],
    });
    expect(panel.retentionPolicies[0]).toMatchObject({
      dataType: 'buyer_contact',
      retentionDays: 30,
      action: 'delete',
    });
    expect(panel.privacyRequests[0]).toMatchObject({ kind: 'export', format: 'json', state: 'ExportReady' });
    expect(panel.privacyRequests[0]).not.toHaveProperty('subjectRef');
  });

  it('never exposes buyer PII, provider payloads or internal buyer ids and writes nothing', async () => {
    const panel = await readProjectSalesPanel(db, fx.projectId, { now: () => NOW });
    const json = JSON.stringify(panel);
    expect(json).not.toContain('buyer-fixture-1');
    expect(json).not.toContain('pay_fixture_');
    expect(json).not.toContain('ref_fixture_');
    expect(panel.sales[0]).not.toHaveProperty('buyerId');
    expect(panel.sales[0]).not.toHaveProperty('providerPaymentId');
    expect(Object.keys(panel.sales[0] ?? {})).toEqual([
      'saleId',
      'listingId',
      'amountMinor',
      'currency',
      'state',
      'delivery',
    ]);
  });

  it('isolates projects', async () => {
    const other = await readProjectSalesPanel(db, fx.secondProjectId, { now: () => NOW });
    expect(other.sales).toHaveLength(0);
    expect(other.available).toBe(false);
  });
});
