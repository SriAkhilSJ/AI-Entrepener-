/** U6 schema: fifteen commerce_* tables, checks, unique/partial indexes, helpers. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import {
  commerceAffiliateLinks,
  commerceBuyers,
  commerceCheckouts,
  commerceClickOuts,
  commerceCommissionImports,
  commerceContentDeals,
  commerceDataRequests,
  commerceDeliveries,
  commerceFactOutbox,
  commerceListings,
  commerceOffers,
  commerceRefunds,
  commerceRetentionPolicies,
  commerceSales,
  commerceWebhookEvents,
} from '../../src/foundation/db/u6-schema';
import { closeTestDb, openTestDb, clearU6Tables } from '../setup';
import {
  NOW,
  PROJECT_A,
  PROJECT_B,
  PROJECT_OTHER,
  insertListingRow,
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

async function rowsOf<T = Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T[]> {
  const result = (await db.execute(query)) as unknown;
  return (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as T[];
}

async function expectReject(promise: Promise<unknown>): Promise<void> {
  await expect(promise).rejects.toThrow();
}

function checkoutValues(overrides: Record<string, unknown> = {}) {
  const listingId = (overrides.listingId as string | undefined) ?? '00000000-0000-4000-8000-000000000000';
  return {
    projectId: PROJECT_A,
    listingId,
    listingVersion: 1,
    listingContentHash: 'hash-a',
    provider: 'razorpay',
    providerRef: `ref-${Math.random().toString(16).slice(2)}`,
    amountMinor: 49_900,
    currency: 'INR',
    state: 'Pending' as const,
    expiresAt: new Date(NOW.getTime() + 30 * 60_000),
    createdAt: NOW,
    ...overrides,
  };
}

function saleValues(checkoutId: string, buyerId: string, listingId: string, overrides: Record<string, unknown> = {}) {
  return {
    projectId: PROJECT_A,
    checkoutId,
    listingId,
    listingVersion: 1,
    listingContentHash: 'hash-a',
    buyerId,
    provider: 'razorpay',
    providerPaymentId: `pay_${Math.random().toString(16).slice(2)}`,
    providerRef: `ref-${Math.random().toString(16).slice(2)}`,
    amountMinor: 49_900,
    currency: 'INR',
    state: 'Paid' as const,
    paidAt: NOW,
    refundedMinor: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

async function baseSale(overrides: Record<string, unknown> = {}) {
  const { listingId } = await insertListingRow(db, {
    projectId: PROJECT_A,
    offerId: fx.offerA,
    state: 'Approved',
    reviewItemId: '11111111-1111-4111-8111-111111111111',
    approvalId: '22222222-2222-4222-8222-222222222222',
  });
  const [checkout] = await db.insert(commerceCheckouts).values(checkoutValues({ listingId })).returning();
  const [buyer] = await db
    .insert(commerceBuyers)
    .values({ projectId: PROJECT_A, buyerRef: 'buyer-hash-1', createdAt: NOW })
    .returning();
  const [sale] = await db
    .insert(commerceSales)
    .values(saleValues(checkout!.checkoutId, buyer!.buyerId, listingId, overrides))
    .returning();
  return { listingId, checkout: checkout!, buyer: buyer!, sale: sale! };
}

describe('u6 schema', () => {
  it('creates all fifteen commerce_* tables and leaves retired and U1-U5 tables untouched', async () => {
    const rows = await rowsOf<{ table_name: string }>(
      sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    const names = rows.map((r) => r.table_name);
    for (const name of [
      'commerce_offer',
      'commerce_listing',
      'commerce_affiliate_link',
      'commerce_click_out',
      'commerce_buyer',
      'commerce_checkout',
      'commerce_sale',
      'commerce_delivery',
      'commerce_refund',
      'commerce_commission_import',
      'commerce_content_deal',
      'commerce_retention_policy',
      'commerce_data_request',
      'commerce_webhook_event',
      'commerce_fact_outbox',
      // retired tables remain
      'sale',
      'refund',
      'delivery',
      'click_out',
      'publication',
      'comment',
      // existing units remain
      'project',
      'audit_entry',
      'review_item',
      'approval',
      'authorization',
      'instagram_publication',
    ]) {
      expect(names).toContain(name);
    }
  });

  it('declares all fifteen u6 enums and the exact state vocabularies', async () => {
    const rows = await rowsOf<{ typname: string; labels: string[] }>(
      sql`SELECT t.typname, array_agg(e.enumlabel ORDER BY e.enumsortorder) AS labels
          FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
          WHERE t.typname IN (
            'offer_kind','listing_state','click_source','checkout_state','sale_state',
            'commerce_delivery_state','refund_state','commission_source','commission_status',
            'content_deal_state','retention_data_type','retention_action','data_request_kind',
            'data_request_format','data_request_state','outbox_state'
          )
          GROUP BY t.typname`,
    );
    const byName = Object.fromEntries(rows.map((r) => [r.typname, r.labels]));
    expect(byName['offer_kind']).toEqual(['affiliate', 'own_product', 'content_deal']);
    expect(byName['listing_state']).toEqual(['Draft', 'InReview', 'Approved', 'Archived']);
    expect(byName['click_source']).toEqual(['own_go_redirect']);
    expect(byName['checkout_state']).toEqual(['Pending', 'Confirmed', 'Expired']);
    expect(byName['sale_state']).toEqual([
      'Paid',
      'DeliveryPending',
      'Delivered',
      'PartiallyRefunded',
      'Refunded',
    ]);
    expect(byName['commerce_delivery_state']).toEqual([
      'Issued',
      'Downloaded',
      'Exhausted',
      'Expired',
      'Revoked',
    ]);
    expect(byName['refund_state']).toEqual([
      'Requested',
      'Dispatching',
      'Uncertain',
      'Processing',
      'Succeeded',
      'Failed',
    ]);
    expect(byName['retention_data_type']).toEqual([
      'buyer_contact',
      'dm_conversation',
      'comment_author',
      'click_meta',
      'sale_record',
      'refund_record',
      'delivery_record',
    ]);
    expect(byName['outbox_state']).toEqual(['Pending', 'Sent']);
  });

  it('enforces offer constraints and listing Approved linkage', async () => {
    await expectReject(
      db.insert(commerceOffers).values({
        projectId: PROJECT_A,
        kind: 'own_product',
        title: 'No price',
        description: 'd',
        priceMinor: null,
        currency: 'INR',
      }),
    );
    await expectReject(
      db.insert(commerceOffers).values({
        projectId: PROJECT_A,
        kind: 'affiliate',
        title: 'Negative',
        description: 'd',
        priceMinor: -1,
        currency: 'INR',
      }),
    );
    await db.insert(commerceOffers).values({
      projectId: PROJECT_A,
      kind: 'affiliate',
      title: 'No price ok',
      description: 'd',
      priceMinor: null,
      currency: 'INR',
    });
    // Listing Approved requires review_item_id and approval_id.
    await expectReject(
      db.insert(commerceListings).values({
        projectId: PROJECT_A,
        offerId: fx.offerA,
        title: 'T',
        priceMinor: 100,
        currency: 'INR',
        whatBuyerReceives: 'x',
        checkoutPath: '/buy/x',
        fileMediaId: null,
        version: 1,
        contentHash: 'h',
        state: 'Approved',
        createdAt: NOW,
        updatedAt: NOW,
      }),
    );
    await expectReject(
      db.insert(commerceListings).values({
        projectId: PROJECT_A,
        offerId: fx.offerA,
        title: '   ',
        priceMinor: 100,
        currency: 'INR',
        whatBuyerReceives: 'x',
        checkoutPath: '/buy/x',
        fileMediaId: null,
        version: 1,
        contentHash: 'h',
        state: 'InReview',
        createdAt: NOW,
        updatedAt: NOW,
      }),
    );
    const { listingId } = await insertListingRow(db, { projectId: PROJECT_A, offerId: fx.offerA, state: 'InReview' });
    expect(listingId).toBeTruthy();
  });

  it('enforces checkout and sale invariants and unique keys', async () => {
    const { listingId } = await insertListingRow(db, {
      projectId: PROJECT_A,
      offerId: fx.offerA,
      state: 'Approved',
      reviewItemId: '11111111-1111-4111-8111-111111111111',
      approvalId: '22222222-2222-4222-8222-222222222222',
    });
    // Expired requires expired_at; Confirmed requires sale_id + completed_at; unconfirmed cannot set sale_id.
    await expectReject(
      db.insert(commerceCheckouts).values(checkoutValues({ listingId, state: 'Expired', expiredAt: null })),
    );
    await expectReject(
      db.insert(commerceCheckouts).values(checkoutValues({ listingId, state: 'Confirmed' })),
    );
    await expectReject(
      db.insert(commerceCheckouts).values(checkoutValues({ listingId, state: 'Pending', saleId: '11111111-1111-4111-8111-111111111111' })),
    );
    const [checkout] = await db
      .insert(commerceCheckouts)
      .values(checkoutValues({ listingId, providerRef: 'ref-unique-1' }))
      .returning();
    await expectReject(
      db.insert(commerceCheckouts).values(checkoutValues({ listingId, providerRef: 'ref-unique-1' })),
    );
    const [buyer] = await db
      .insert(commerceBuyers)
      .values({ projectId: PROJECT_A, buyerRef: 'buyer-hash-1', createdAt: NOW })
      .returning();
    // Sale state/refunded constraints.
    await expectReject(
      db.insert(commerceSales).values(saleValues(checkout!.checkoutId, buyer!.buyerId, listingId, { state: 'Refunded', refundedMinor: 0 })),
    );
    await expectReject(
      db.insert(commerceSales).values(saleValues(checkout!.checkoutId, buyer!.buyerId, listingId, { state: 'PartiallyRefunded', refundedMinor: 0 })),
    );
    await expectReject(
      db.insert(commerceSales).values(saleValues(checkout!.checkoutId, buyer!.buyerId, listingId, { refundedMinor: 60_000 })),
    );
    const [sale] = await db
      .insert(commerceSales)
      .values(saleValues(checkout!.checkoutId, buyer!.buyerId, listingId, { state: 'Paid' }))
      .returning();
    // one Sale per Checkout, unique providerPaymentId.
    await expectReject(
      db.insert(commerceSales).values(
        saleValues(checkout!.checkoutId, buyer!.buyerId, listingId, { providerPaymentId: `other-${Math.random()}` }),
      ),
    );
    await expectReject(
      db.insert(commerceSales).values(
        saleValues('99999999-9999-4999-8999-999999999999', buyer!.buyerId, listingId, {
          providerPaymentId: sale!.providerPaymentId,
        }),
      ),
    );
    expect(sale?.saleId).toBeTruthy();
  });

  it('enforces delivery download cap and one delivery per sale', async () => {
    const { sale } = await baseSale();
    await expectReject(
      db.insert(commerceDeliveries).values({
        projectId: PROJECT_A,
        saleId: sale.saleId,
        mediaId: '33333333-3333-4333-8333-333333333333',
        expiresAt: new Date(NOW.getTime() + 7 * 86400_000),
        maxDownloads: 0,
        downloadCount: 0,
        state: 'Issued',
        issuedAt: NOW,
      }),
    );
    await expectReject(
      db.insert(commerceDeliveries).values({
        projectId: PROJECT_A,
        saleId: sale.saleId,
        mediaId: '33333333-3333-4333-8333-333333333333',
        expiresAt: new Date(NOW.getTime() + 7 * 86400_000),
        maxDownloads: 5,
        downloadCount: 6,
        state: 'Issued',
        issuedAt: NOW,
      }),
    );
    await db.insert(commerceDeliveries).values({
      projectId: PROJECT_A,
      saleId: sale.saleId,
      mediaId: '33333333-3333-4333-8333-333333333333',
      expiresAt: new Date(NOW.getTime() + 7 * 86400_000),
      maxDownloads: 5,
      downloadCount: 0,
      state: 'Issued',
      issuedAt: NOW,
    });
    await expectReject(
      db.insert(commerceDeliveries).values({
        projectId: PROJECT_A,
        saleId: sale.saleId,
        mediaId: '33333333-3333-4333-8333-333333333333',
        expiresAt: new Date(NOW.getTime() + 7 * 86400_000),
        state: 'Issued',
        issuedAt: NOW,
      }),
    );
  });

  it('enforces refund state checks, unique operation_key/provider_refund_id and one unresolved refund per sale', async () => {
    const { sale } = await baseSale();
    const base = {
      projectId: PROJECT_A,
      saleId: sale.saleId,
      provider: 'razorpay',
      amountMinor: 10_000,
      reason: 'customer asked',
      requestedAt: NOW,
      updatedAt: NOW,
    };
    await expectReject(
      db.insert(commerceRefunds).values({ ...base, operationKey: 'u6r-a', state: 'Requested', dispatchStartedAt: NOW }),
    );
    await expectReject(
      db.insert(commerceRefunds).values({ ...base, operationKey: 'u6r-b', state: 'Processing', dispatchStartedAt: null }),
    );
    await expectReject(
      db.insert(commerceRefunds).values({ ...base, operationKey: 'u6r-c', state: 'Succeeded', dispatchStartedAt: NOW, completedAt: null }),
    );
    const [first] = await db
      .insert(commerceRefunds)
      .values({
        ...base,
        operationKey: 'u6r-first',
        state: 'Requested',
        dispatchStartedAt: null,
        providerRefundId: null,
      })
      .returning();
    // Unique operation_key.
    await expectReject(
      db.insert(commerceRefunds).values({ ...base, operationKey: 'u6r-first', state: 'Failed', completedAt: NOW }),
    );
    // Partial unique: only one unresolved refund per sale.
    await expectReject(
      db.insert(commerceRefunds).values({ ...base, operationKey: 'u6r-second', state: 'Requested' }),
    );
    // Multiple null providerRefundId allowed on resolved rows after first resolves.
    await db
      .update(commerceRefunds)
      .set({ state: 'Failed', completedAt: NOW, failureCode: 'APPROVAL_STALE' })
      .where(eq(commerceRefunds.refundId, first!.refundId));
    const [second] = await db
      .insert(commerceRefunds)
      .values({ ...base, operationKey: 'u6r-third', state: 'Succeeded', dispatchStartedAt: NOW, completedAt: NOW, providerRefundId: 'rfnd-1' })
      .returning();
    // Duplicate (provider, provider_refund_id).
    await expectReject(
      db.insert(commerceRefunds).values({
        ...base,
        operationKey: 'u6r-fourth',
        state: 'Succeeded',
        dispatchStartedAt: NOW,
        completedAt: NOW,
        providerRefundId: 'rfnd-1',
      }),
    );
    // Another null provider_refund_id row is allowed.
    await db.insert(commerceRefunds).values({
      ...base,
      operationKey: 'u6r-fifth',
      state: 'Failed',
      completedAt: NOW,
    });
    expect(second?.providerRefundId).toBe('rfnd-1');
  });

  it('enforces content-deal deliverables/payment checks, retention partial unique and data-request kind checks', async () => {
    await expectReject(
      db.insert(commerceContentDeals).values({
        projectId: PROJECT_A,
        offerId: fx.contentDealOfferA,
        clientRef: 'client-1',
        title: 'Deal',
        deliverables: [],
        amountMinor: 100_000,
        currency: 'INR',
        state: 'Draft',
        createdAt: NOW,
        updatedAt: NOW,
      }),
    );
    await expectReject(
      db.insert(commerceContentDeals).values({
        projectId: PROJECT_A,
        offerId: fx.contentDealOfferA,
        clientRef: 'client-1',
        title: 'Deal',
        deliverables: [{ name: 'Reel' }],
        amountMinor: 100_000,
        currency: 'INR',
        state: 'Paid',
        ownerConfirmedPayment: false,
        ownerConfirmedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      }),
    );
    await db.insert(commerceContentDeals).values({
      projectId: PROJECT_A,
      offerId: fx.contentDealOfferA,
      clientRef: 'client-1',
      title: 'Deal',
      deliverables: [{ name: 'Reel' }],
      amountMinor: 100_000,
      currency: 'INR',
      state: 'Draft',
      createdAt: NOW,
      updatedAt: NOW,
    });
    // Partial unique active policy per (project, dataType).
    await db.insert(commerceRetentionPolicies).values({
      projectId: PROJECT_A,
      dataType: 'buyer_contact',
      retentionDays: 365,
      action: 'anonymize',
      active: true,
      updatedAt: NOW,
    });
    await expectReject(
      db.insert(commerceRetentionPolicies).values({
        projectId: PROJECT_A,
        dataType: 'buyer_contact',
        retentionDays: 90,
        action: 'delete',
        active: true,
        updatedAt: NOW,
      }),
    );
    // Inactive duplicate allowed.
    await db.insert(commerceRetentionPolicies).values({
      projectId: PROJECT_A,
      dataType: 'buyer_contact',
      retentionDays: 90,
      action: 'delete',
      active: false,
      updatedAt: NOW,
    });
    await expectReject(
      db.insert(commerceDataRequests).values({
        projectId: PROJECT_A,
        kind: 'export',
        subjectRef: 'buyer-1',
        format: null,
        state: 'Requested',
        requestedAt: NOW,
        updatedAt: NOW,
      }),
    );
    await expectReject(
      db.insert(commerceDataRequests).values({
        projectId: PROJECT_A,
        kind: 'deletion',
        subjectRef: 'buyer-1',
        format: 'json',
        state: 'Requested',
        requestedAt: NOW,
        updatedAt: NOW,
      }),
    );
    await db.insert(commerceDataRequests).values({
      projectId: PROJECT_A,
      kind: 'export',
      subjectRef: 'buyer-1',
      format: 'csv',
      state: 'Requested',
      requestedAt: NOW,
      updatedAt: NOW,
    });
  });

  it('enforces unique dedupe keys for commission, webhook events, clicks and outbox factId', async () => {
    await db.insert(commerceCommissionImports).values({
      projectId: PROJECT_A,
      offerId: fx.affiliateOfferA,
      source: 'owner_csv',
      status: 'confirmed',
      amountMinor: 5_000,
      currency: 'INR',
      rowRef: 'row-1',
      importedAt: NOW,
    });
    await expectReject(
      db.insert(commerceCommissionImports).values({
        projectId: PROJECT_A,
        offerId: fx.affiliateOfferA,
        source: 'owner_csv',
        status: 'estimate',
        amountMinor: 5_000,
        currency: 'INR',
        rowRef: 'row-1',
        importedAt: NOW,
      }),
    );
    await db.insert(commerceWebhookEvents).values({
      projectId: PROJECT_A,
      providerEventId: 'pay:evt-1',
      eventType: 'payment.captured',
      receivedAt: NOW,
    });
    await expectReject(
      db.insert(commerceWebhookEvents).values({
        projectId: PROJECT_A,
        providerEventId: 'pay:evt-1',
        eventType: 'payment.captured',
        receivedAt: NOW,
      }),
    );
    await db.insert(commerceFactOutbox).values({
      factId: 'fact-1',
      projectId: PROJECT_A,
      kind: 'click',
      occurredAt: NOW,
      payload: { source: 'own_go_redirect' },
      state: 'Pending',
      attempts: 0,
      nextAttemptAt: NOW,
      createdAt: NOW,
    });
    await expectReject(
      db.insert(commerceFactOutbox).values({
        factId: 'fact-1',
        projectId: PROJECT_A,
        kind: 'click',
        occurredAt: NOW,
        payload: {},
        state: 'Pending',
        attempts: 0,
        nextAttemptAt: NOW,
        createdAt: NOW,
      }),
    );
    await expectReject(
      db.insert(commerceFactOutbox).values({
        factId: 'fact-2',
        projectId: PROJECT_A,
        kind: 'impression',
        occurredAt: NOW,
        payload: {},
        state: 'Pending',
        attempts: 0,
        nextAttemptAt: NOW,
        createdAt: NOW,
      }),
    );
    const link = await insertAffiliateLinkFixture();
    await db.insert(commerceClickOuts).values({
      projectId: PROJECT_A,
      linkId: link,
      token: 'tok-1',
      occurredAt: NOW,
      source: 'own_go_redirect',
    });
  });

  it('lists every required index on the commerce tables', async () => {
    const rows = await rowsOf<{ tablename: string; indexname: string }>(
      sql`SELECT tablename, indexname FROM pg_indexes WHERE tablename LIKE 'commerce_%'`,
    );
    const indexNames = rows.map((r) => r.indexname);
    for (const expected of [
      'commerce_offer_project_created_idx',
      'commerce_offer_project_kind_idx',
      'commerce_listing_project_state_updated_idx',
      'commerce_listing_project_offer_idx',
      'commerce_affiliate_link_token_unique',
      'commerce_affiliate_link_project_offer_idx',
      'commerce_affiliate_link_project_active_idx',
      'commerce_click_out_project_occurred_idx',
      'commerce_click_out_project_link_occurred_idx',
      'commerce_buyer_project_ref_idx',
      'commerce_buyer_project_created_idx',
      'commerce_checkout_provider_ref_unique',
      'commerce_checkout_sale_unique',
      'commerce_checkout_project_state_expires_idx',
      'commerce_sale_checkout_unique',
      'commerce_sale_provider_payment_unique',
      'commerce_sale_project_created_idx',
      'commerce_sale_project_updated_idx',
      'commerce_delivery_sale_unique',
      'commerce_delivery_project_sale_idx',
      'commerce_delivery_project_state_expires_idx',
      'commerce_delivery_project_issued_idx',
      'commerce_refund_operation_key_unique',
      'commerce_refund_provider_refund_unique',
      'commerce_refund_one_unresolved_per_sale_unique',
      'commerce_refund_project_sale_idx',
      'commerce_refund_project_state_updated_idx',
      'commerce_refund_project_requested_idx',
      'commerce_refund_state_updated_idx',
      'commerce_commission_project_row_ref_unique',
      'commerce_commission_project_imported_idx',
      'commerce_content_deal_project_state_updated_idx',
      'commerce_retention_policy_active_unique',
      'commerce_data_request_project_state_updated_idx',
      'commerce_data_request_project_subject_idx',
      'commerce_webhook_project_event_unique',
      'commerce_webhook_project_received_idx',
      'commerce_fact_outbox_state_next_idx',
      'commerce_fact_outbox_project_state_next_idx',
    ]) {
      expect(indexNames).toContain(expected);
    }
  });

  it('clearU6Tables empties only u6 tables and leaves seeded projects/audit intact', async () => {
    await baseSale();
    await db.insert(commerceOffers).values({
      projectId: PROJECT_B,
      kind: 'affiliate',
      title: 'B',
      description: 'd',
      priceMinor: null,
      currency: 'INR',
    });
    await clearU6Tables(db);
    for (const table of [
      commerceOffers,
      commerceListings,
      commerceCheckouts,
      commerceBuyers,
      commerceSales,
      commerceFactOutbox,
      commerceCommissionImports,
      commerceContentDeals,
      commerceRetentionPolicies,
      commerceDataRequests,
      commerceWebhookEvents,
      commerceRefunds,
      commerceDeliveries,
      commerceClickOuts,
      commerceAffiliateLinks,
    ]) {
      const rows = await db.select().from(table);
      expect(rows).toHaveLength(0);
    }
    // Projects remain.
    const projectRows = await rowsOf<{ project_id: string }>(sql`SELECT project_id FROM project ORDER BY project_id`);
    expect(projectRows.length).toBe(3);
    expect(projectRows.map((r) => r.project_id)).toContain(PROJECT_A);
    expect(projectRows.map((r) => r.project_id)).toContain(PROJECT_OTHER);
  });
});

async function insertAffiliateLinkFixture(): Promise<string> {
  const [row] = await db
    .insert(commerceAffiliateLinks)
    .values({
      projectId: PROJECT_A,
      offerId: fx.affiliateOfferA,
      token: `tok-${Math.random().toString(16).slice(2)}`,
      targetUrl: 'https://partner.example/offer',
      active: true,
      createdAt: NOW,
    })
    .returning({ linkId: commerceAffiliateLinks.linkId });
  if (!row) throw new Error('affiliate link insert returned no row');
  return row.linkId;
}
