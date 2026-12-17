/** U6 repository: project scope, unique constraints, pagination, transaction, audit shape. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { transaction } from '../../src/foundation/db/client';
import { auditEntries } from '../../src/foundation/db/schema';
import {
  commerceCheckouts,
  commerceFactOutbox,
  commerceRefunds,
  commerceSales,
} from '../../src/foundation/db/u6-schema';
import {
  appendCommerceAudit,
  asDate,
  createAffiliateLinkRow,
  createBuyer,
  createCheckoutRow,
  createContentDealRow,
  createDataRequest,
  createDelivery,
  createListingRow,
  createOffer,
  createRefundRow,
  createSaleRow,
  decodeCursor,
  encodeCursor,
  iso,
  findAffiliateLinkByToken,
  findCheckoutByProviderRef,
  findSaleByProviderKeys,
  getActiveRetentionPolicy,
  getAffiliateLink,
  getContentDeal,
  getDataRequest,
  getDelivery,
  getListing,
  getOffer,
  getSale,
  insertClickOut,
  insertCommissionImport,
  insertOutboxFactIfNew,
  insertRetentionPolicyRow,
  insertWebhookEventIfNew,
  listBuyers,
  listCheckouts,
  listListings,
  listOffers,
  normalizeLimit,
  requireNonBlank,
  requireNonNegativeInt,
  requireUuid,
  saveRetentionPolicy,
  updateContentDeal,
  updateDataRequest,
  updateDelivery,
  updateListing,
  updateRefund,
  updateSale,
  countOutbox,
} from '../../src/foundation/commerce/repo';
import { CommerceError } from '../../src/foundation/commerce/errors';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  PROJECT_A,
  PROJECT_B,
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

async function expectNotFound(promise: Promise<unknown>): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code: 'NOT_FOUND' });
}

describe('U6 repository', () => {
  it('scopes reads/writes to the project and refuses foreign records with NOT_FOUND', async () => {
    const offerA = await getOffer(db, PROJECT_A, fx.offerA);
    expect(offerA.offerId).toBe(fx.offerA);
    await expectNotFound(getOffer(db, PROJECT_B, fx.offerA));

    const created = await createOffer(db, {
      projectId: PROJECT_A,
      kind: 'own_product',
      title: 'New Kit',
      description: 'desc',
      priceMinor: 10_000,
      at: NOW,
    });
    expect(created.projectId).toBe(PROJECT_A);
    await expect(
      createOffer(db, {
        projectId: PROJECT_A,
        kind: 'own_product',
        title: 'No price',
        description: 'desc',
        priceMinor: null,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });

    const listing = await createListingRow(db, {
      projectId: PROJECT_A,
      offerId: fx.offerA,
      title: 'Budget Kit',
      priceMinor: 49_900,
      currency: 'INR',
      whatBuyerReceives: 'A PDF',
      checkoutPath: `/buy/${'99999999-9999-4999-8999-999999999999'}`,
      contentHash: 'hash-x',
      state: 'InReview',
      at: NOW,
    });
    expect((await getListing(db, PROJECT_A, listing.listingId)).listingId).toBe(listing.listingId);
    await expectNotFound(getListing(db, PROJECT_B, listing.listingId));
    const updated = await updateListing(db, PROJECT_A, listing.listingId, {
      title: 'Budget Kit v2',
      version: 2,
      state: 'InReview',
      updatedAt: NOW,
    });
    expect(updated.version).toBe(2);
    await expectNotFound(updateListing(db, PROJECT_B, listing.listingId, { title: 'x' }));

    const link = await createAffiliateLinkRow(db, {
      projectId: PROJECT_A,
      offerId: fx.affiliateOfferA,
      token: 'tok-repo-1',
      targetUrl: 'https://partner.example/offer',
      at: NOW,
    });
    expect((await findAffiliateLinkByToken(db, 'tok-repo-1'))?.linkId).toBe(link.linkId);
    expect((await getAffiliateLink(db, PROJECT_A, link.linkId)).linkId).toBe(link.linkId);
    await expectNotFound(getAffiliateLink(db, PROJECT_B, link.linkId));

    const click = await insertClickOut(db, {
      projectId: PROJECT_A,
      linkId: link.linkId,
      token: link.token,
      occurredAt: NOW,
      source: 'own_go_redirect',
    });
    expect(click.clickId).toBeTruthy();

    const buyer = await createBuyer(db, { projectId: PROJECT_A, buyerRef: 'ref-a', at: NOW });
    const buyersB = await listBuyers(db, PROJECT_B);
    expect(buyersB.items).toHaveLength(0);
    expect((await listBuyers(db, PROJECT_A)).items.map((b) => b.buyerId)).toContain(buyer.buyerId);

    const { listingId } = await insertListingRow(db, {
      projectId: PROJECT_A,
      offerId: fx.offerA,
      state: 'Approved',
      reviewItemId: '11111111-1111-4111-8111-111111111111',
      approvalId: '22222222-2222-4222-8222-222222222222',
    });
    const checkout = await createCheckoutRow(db, {
      projectId: PROJECT_A,
      listingId,
      listingVersion: 1,
      listingContentHash: 'hash',
      provider: 'razorpay',
      providerRef: 'plink-repo-1',
      amountMinor: 49_900,
      currency: 'INR',
      state: 'Pending',
      expiresAt: new Date(NOW.getTime() + 30 * 60_000),
      createdAt: NOW,
    });
    expect((await findCheckoutByProviderRef(db, 'plink-repo-1'))?.checkoutId).toBe(checkout.checkoutId);
    expect((await listCheckouts(db, PROJECT_B)).items).toHaveLength(0);
    const sale = await createSaleRow(db, {
      projectId: PROJECT_A,
      checkoutId: checkout.checkoutId,
      listingId,
      listingVersion: 1,
      listingContentHash: 'hash',
      buyerId: buyer.buyerId,
      provider: 'razorpay',
      providerPaymentId: 'pay_repo_1',
      providerRef: 'plink-repo-1',
      amountMinor: 49_900,
      currency: 'INR',
      state: 'Paid',
      paidAt: NOW,
      at: NOW,
    });
    expect((await findSaleByProviderKeys(db, { providerPaymentId: 'pay_repo_1' }))?.saleId).toBe(sale.saleId);
    await expectNotFound(getSale(db, PROJECT_B, sale.saleId));
    const updatedSale = await updateSale(db, PROJECT_A, sale.saleId, { state: 'PartiallyRefunded', refundedMinor: 10_000, updatedAt: NOW });
    expect(updatedSale.refundedMinor).toBe(10_000);

    const delivery = await createDelivery(db, {
      projectId: PROJECT_A,
      saleId: sale.saleId,
      mediaId: '33333333-3333-4333-8333-333333333333',
      expiresAt: new Date(NOW.getTime() + 7 * 86_400_000),
      state: 'Issued',
      issuedAt: NOW,
    });
    expect((await getDelivery(db, PROJECT_A, delivery.deliveryId)).deliveryId).toBe(delivery.deliveryId);
    await expectNotFound(getDelivery(db, PROJECT_B, delivery.deliveryId));
    expect((await updateDelivery(db, PROJECT_A, delivery.deliveryId, { downloadCount: 1, state: 'Downloaded', lastDownloadAt: NOW })).downloadCount).toBe(1);

    const refund = await createRefundRow(db, {
      projectId: PROJECT_A,
      saleId: sale.saleId,
      provider: 'razorpay',
      amountMinor: 10_000,
      reason: 'customer asked',
      operationKey: `u6r-${crypto.randomUUID()}`,
      state: 'Requested',
      requestedAt: NOW,
      updatedAt: NOW,
    });
    expect((await updateRefund(db, PROJECT_A, refund.refundId, { state: 'Failed', completedAt: NOW, failureCode: 'APPROVAL_STALE', updatedAt: NOW })).state).toBe('Failed');

    const deal = await createContentDealRow(db, {
      projectId: PROJECT_A,
      offerId: fx.contentDealOfferA,
      clientRef: 'client-1',
      title: 'Deal',
      deliverables: [{ name: 'Reel' }],
      amountMinor: 100_000,
      currency: 'INR',
      state: 'Draft',
      at: NOW,
    });
    expect((await getContentDeal(db, PROJECT_A, deal.dealId)).dealId).toBe(deal.dealId);
    await expectNotFound(getContentDeal(db, PROJECT_B, deal.dealId));
    expect((await updateContentDeal(db, PROJECT_A, deal.dealId, { state: 'Active', updatedAt: NOW })).state).toBe('Active');

    const request = await createDataRequest(db, {
      projectId: PROJECT_A,
      kind: 'export',
      subjectRef: 'buyer-ref',
      format: 'json',
      at: NOW,
    });
    expect((await getDataRequest(db, PROJECT_A, request.requestId)).requestId).toBe(request.requestId);
    await expectNotFound(getDataRequest(db, PROJECT_B, request.requestId));
    expect((await updateDataRequest(db, PROJECT_A, request.requestId, { state: 'ExportReady', resultRef: 'ref-1', updatedAt: NOW })).state).toBe('ExportReady');
  });

  it('enforces unique constraints for checkout, sale, refund, commission, retention, webhook and outbox', async () => {
    const { listingId } = await insertListingRow(db, { projectId: PROJECT_A, offerId: fx.offerA });
    const checkoutInput = {
      projectId: PROJECT_A,
      listingId,
      listingVersion: 1,
      listingContentHash: 'hash',
      provider: 'razorpay',
      providerRef: 'plink-dup',
      amountMinor: 100,
      currency: 'INR' as const,
      state: 'Pending' as const,
      expiresAt: NOW,
      createdAt: NOW,
    };
    const checkout = await createCheckoutRow(db, checkoutInput);
    await expect(createCheckoutRow(db, checkoutInput)).rejects.toThrow();

    const buyer = await createBuyer(db, { projectId: PROJECT_A, buyerRef: 'ref-1', at: NOW });
    const sale = await createSaleRow(db, {
      projectId: PROJECT_A,
      checkoutId: checkout.checkoutId,
      listingId,
      listingVersion: 1,
      listingContentHash: 'hash',
      buyerId: buyer.buyerId,
      provider: 'razorpay',
      providerPaymentId: 'pay_dup',
      providerRef: 'plink-dup',
      amountMinor: 100,
      currency: 'INR',
      state: 'Paid',
      paidAt: NOW,
      at: NOW,
    });
    await expect(
      createSaleRow(db, {
        projectId: PROJECT_A,
        checkoutId: checkout.checkoutId,
        listingId,
        listingVersion: 1,
        listingContentHash: 'hash',
        buyerId: buyer.buyerId,
        provider: 'razorpay',
        providerPaymentId: 'pay_other',
        providerRef: 'plink-dup',
        amountMinor: 100,
        currency: 'INR',
        state: 'Paid',
        paidAt: NOW,
        at: NOW,
      }),
    ).rejects.toThrow();

    await createRefundRow(db, {
      projectId: PROJECT_A,
      saleId: sale.saleId,
      provider: 'razorpay',
      amountMinor: 10,
      reason: 'r',
      operationKey: 'u6r-one',
      providerRefundId: 'rfnd-1',
      dispatchStartedAt: NOW,
      state: 'Succeeded',
      requestedAt: NOW,
      completedAt: NOW,
      updatedAt: NOW,
    });
    // Different sale to isolate providerRefundId uniqueness from unresolved-per-sale.
    const buyer2 = await createBuyer(db, { projectId: PROJECT_A, buyerRef: 'ref-2', at: NOW });
    const checkout2 = await createCheckoutRow(db, { ...checkoutInput, providerRef: 'plink-2' });
    const sale2 = await createSaleRow(db, {
      projectId: PROJECT_A,
      checkoutId: checkout2.checkoutId,
      listingId,
      listingVersion: 1,
      listingContentHash: 'hash',
      buyerId: buyer2.buyerId,
      provider: 'razorpay',
      providerPaymentId: 'pay_dup_2',
      providerRef: 'plink-2',
      amountMinor: 100,
      currency: 'INR',
      state: 'Paid',
      paidAt: NOW,
      at: NOW,
    });
    await expect(
      createRefundRow(db, {
        projectId: PROJECT_A,
        saleId: sale2.saleId,
        provider: 'razorpay',
        amountMinor: 10,
        reason: 'r',
        operationKey: 'u6r-two',
        providerRefundId: 'rfnd-1',
        dispatchStartedAt: NOW,
        state: 'Succeeded',
        requestedAt: NOW,
        completedAt: NOW,
        updatedAt: NOW,
      }),
    ).rejects.toThrow();

    const commission = {
      projectId: PROJECT_A,
      offerId: fx.affiliateOfferA,
      source: 'owner_csv' as const,
      status: 'confirmed' as const,
      amountMinor: 1000,
      currency: 'INR',
      rowRef: 'row-dup',
      importedAt: NOW,
    };
    expect(await insertCommissionImport(db, commission)).not.toBeNull();
    expect(await insertCommissionImport(db, commission)).toBeNull();

    const oldPolicy = await saveRetentionPolicy(db, PROJECT_A, {
      dataType: 'buyer_contact',
      retentionDays: 365,
      action: 'anonymize',
      at: NOW,
    });
    const newPolicy = await saveRetentionPolicy(db, PROJECT_A, {
      dataType: 'buyer_contact',
      retentionDays: 30,
      action: 'delete',
      at: NOW,
    });
    expect(newPolicy.active).toBe(true);
    expect((await getActiveRetentionPolicy(db, PROJECT_A, 'buyer_contact'))?.policyId).toBe(newPolicy.policyId);
    // Inactive row still exists but partial unique protects active per type.
    await expect(
      insertRetentionPolicyRow(db, {
        projectId: PROJECT_A,
        dataType: 'buyer_contact',
        retentionDays: 10,
        action: 'delete',
        active: true,
        at: NOW,
      }),
    ).rejects.toThrow();
    expect(oldPolicy.policyId).not.toBe(newPolicy.policyId);

    expect(
      await insertWebhookEventIfNew(db, {
        projectId: PROJECT_A,
        providerEventId: 'pay:evt-dup',
        eventType: 'payment.captured',
        receivedAt: NOW,
      }),
    ).not.toBeNull();
    expect(
      await insertWebhookEventIfNew(db, {
        projectId: PROJECT_A,
        providerEventId: 'pay:evt-dup',
        eventType: 'payment.captured',
        receivedAt: NOW,
      }),
    ).toBeNull();

    const outbox = {
      factId: 'fact-dup',
      projectId: PROJECT_A,
      kind: 'sale' as const,
      occurredAt: NOW,
      payload: { saleId: sale.saleId },
      nextAttemptAt: NOW,
      createdAt: NOW,
    };
    expect(await insertOutboxFactIfNew(db, outbox)).not.toBeNull();
    expect(await insertOutboxFactIfNew(db, outbox)).toBeNull();
    expect(await countOutbox(db, PROJECT_A)).toEqual({ pending: 1, failed: 0 });
  });

  it('keyset-paginates with a maximum of 50 rows per page', async () => {
    for (let index = 0; index < 55; index += 1) {
      await createOffer(db, {
        projectId: PROJECT_A,
        kind: 'affiliate',
        title: `Offer ${index}`,
        description: 'desc',
        priceMinor: null,
        at: new Date(NOW.getTime() + index * 1000),
      });
    }
    const first = await listOffers(db, PROJECT_A, { limit: 100 });
    expect(first.items).toHaveLength(50);
    expect(first.nextCursor).not.toBeNull();
    const second = await listOffers(db, PROJECT_A, { limit: 100, cursor: first.nextCursor! });
    // 55 new + 3 seeded offers in PROJECT_A = 58 total; first page 50, second page 8.
    expect(second.items).toHaveLength(8);
    expect(second.nextCursor).toBeNull();
    const seen = new Set([...first.items, ...second.items].map((row) => row.offerId));
    expect(seen.size).toBe(58);

    const listings = await listListings(db, PROJECT_A, { limit: 1 });
    expect(listings.items.length).toBeLessThanOrEqual(1);
    await expect(listOffers(db, PROJECT_A, { cursor: 'not-a-cursor' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
  });

  it('rolls back domain row, outbox row and audit together in one transaction', async () => {
    const before = await db.select().from(auditEntries);
    await expect(
      transaction(async (tx) => {
        const offer = await createOffer(tx, {
          projectId: PROJECT_A,
          kind: 'affiliate',
          title: 'Rollback offer',
          description: 'desc',
          priceMinor: null,
          at: NOW,
        });
        await insertOutboxFactIfNew(tx, {
          factId: 'fact-rollback',
          projectId: PROJECT_A,
          kind: 'click',
          occurredAt: NOW,
          payload: { source: 'own_go_redirect' },
          nextAttemptAt: NOW,
          createdAt: NOW,
        });
        await appendCommerceAudit(tx, {
          projectId: PROJECT_A,
          actor: 'owner',
          action: 'listing.updated',
          reasonCode: null,
          subjectKind: 'listing',
          subjectId: offer.offerId,
          details: { listingId: offer.offerId },
          occurredAt: NOW,
        });
        throw new Error('abort');
      }, db),
    ).rejects.toThrow('abort');
    const offersAfter = await listOffers(db, PROJECT_A);
    expect(offersAfter.items.map((row) => row.title)).not.toContain('Rollback offer');
    const outboxAfter = await db.select().from(commerceFactOutbox).where(eq(commerceFactOutbox.factId, 'fact-rollback'));
    expect(outboxAfter).toHaveLength(0);
    expect(await db.select().from(auditEntries)).toHaveLength(before.length);
  });

  it('appends a closed-shape commerce audit entry with reasonCode and no PII', async () => {
    const before = await db.select().from(auditEntries);
    await appendCommerceAudit(db, {
      projectId: PROJECT_A,
      actor: 'owner',
      action: 'refund.requested',
      reasonCode: 'REFUND_PROCESSING',
      subjectKind: 'refund',
      subjectId: '11111111-1111-4111-8111-111111111111',
      details: { refundId: '11111111-1111-4111-8111-111111111111', amountMinor: 100 },
      occurredAt: NOW,
    });
    const rows = await db.select().from(auditEntries);
    expect(rows).toHaveLength(before.length + 1);
    const entry = rows[rows.length - 1]!;
    expect(entry.projectId).toBe(PROJECT_A);
    expect(entry.actor).toBe('owner');
    expect(entry.action).toBe('refund.requested');
    expect(entry.subjectKind).toBe('refund');
    expect(entry.occurredAt.getTime()).toBe(NOW.getTime());
    expect(entry.details).toMatchObject({ reasonCode: 'REFUND_PROCESSING', refundId: '11111111-1111-4111-8111-111111111111' });
    expect(Object.keys(entry.details ?? {}).sort()).toEqual(['amountMinor', 'reasonCode', 'refundId']);
    expect(JSON.stringify(entry)).not.toMatch(/@|secret|password/i);

    await appendCommerceAudit(db, {
      projectId: null,
      actor: 'system',
      action: 'payment.webhook',
      reasonCode: 'UNKNOWN_REF',
      details: { providerEventId: 'pay:evt-1', eventType: 'payment.captured' },
      occurredAt: NOW,
    });
    const last = (await db.select().from(auditEntries)).at(-1)!;
    expect(last.projectId).toBeNull();
    expect(last.details).toMatchObject({
      reasonCode: 'UNKNOWN_REF',
      providerEventId: 'pay:evt-1',
      eventType: 'payment.captured',
    });
    await expect(
      appendCommerceAudit(db, {
        projectId: PROJECT_A,
        actor: 'owner',
        action: 'x',
        reasonCode: 'NOT_A_CODE' as never,
      }),
    ).rejects.toBeInstanceOf(CommerceError);
  });

  it('validates repo helper inputs, cursor/date/normalization branches and audit reason validation', async () => {
    const uuid = '11111111-1111-4111-8111-111111111111';
    expect(requireUuid(uuid, 'id')).toBe(uuid);
    expect(() => requireUuid('bad', 'id')).toThrow(CommerceError);
    expect(() => requireUuid(123, 'id')).toThrow(CommerceError);
    expect(requireNonBlank('  hello  ', 'field', 10)).toBe('hello');
    expect(() => requireNonBlank(null, 'field')).toThrow(CommerceError);
    expect(() => requireNonBlank('   ', 'field')).toThrow(CommerceError);
    expect(() => requireNonBlank('toolongvalue', 'field', 3)).toThrow(CommerceError);
    expect(requireNonNegativeInt(0, 'amount')).toBe(0);
    expect(() => requireNonNegativeInt(-1, 'amount')).toThrow(CommerceError);
    expect(() => requireNonNegativeInt(1.5, 'amount')).toThrow(CommerceError);
    expect(() => requireNonNegativeInt('1', 'amount')).toThrow(CommerceError);
    expect(normalizeLimit(undefined)).toBe(50);
    expect(normalizeLimit('20')).toBe(50);
    expect(normalizeLimit(0)).toBe(50);
    expect(normalizeLimit(Number.NaN)).toBe(50);
    expect(normalizeLimit(12.9)).toBe(12);
    expect(normalizeLimit(500)).toBe(50);

    const cursorDate = encodeCursor(NOW, uuid);
    expect(decodeCursor(cursorDate)).toEqual({ at: NOW, id: uuid });
    const cursorString = encodeCursor(NOW.toISOString(), uuid);
    expect(decodeCursor(cursorString).id).toBe(uuid);
    expect(() => decodeCursor('not-base64-json')).toThrow(CommerceError);
    expect(() =>
      decodeCursor(Buffer.from(JSON.stringify({ at: 'not-a-date', id: uuid })).toString('base64url')),
    ).toThrow(CommerceError);
    expect(() =>
      decodeCursor(Buffer.from(JSON.stringify({ at: NOW.toISOString() })).toString('base64url')),
    ).toThrow(CommerceError);

    const d = new Date(NOW.getTime());
    expect(asDate(d)).toBe(d);
    expect(asDate(NOW.toISOString()).getTime()).toBe(NOW.getTime());
    expect(iso(null)).toBeNull();
    expect(iso(undefined)).toBeNull();
    expect(iso(d)).toBe(NOW.toISOString());
    expect(iso(NOW.toISOString())).toBe(NOW.toISOString());

    await expect(
      appendCommerceAudit(db, {
        projectId: null,
        actor: 'system',
        action: 'test.invalid_reason',
        reasonCode: 'NOT_A_CODE' as never,
      }),
    ).rejects.toBeInstanceOf(CommerceError);
    const auditId = await appendCommerceAudit(db, {
      projectId: null,
      actor: 'system',
      action: 'test.portfolio_audit',
    });
    expect(auditId).toBeTruthy();
    const [audit] = await db.select().from(auditEntries).where(eq(auditEntries.entryId, auditId));
    expect(audit?.projectId).toBeNull();
    expect(audit?.subjectKind).toBe('portfolio');
  });

  it('reads/writes the remaining tables through project-scoped calls', async () => {
    const { listingId } = await insertListingRow(db, {
      projectId: PROJECT_A,
      offerId: fx.offerA,
      state: 'Approved',
      reviewItemId: '11111111-1111-4111-8111-111111111111',
      approvalId: '22222222-2222-4222-8222-222222222222',
    });
    expect((await listListings(db, PROJECT_B)).items).toHaveLength(0);
    expect(listingId).toBeTruthy();
    const rows = await db.select().from(commerceCheckouts);
    expect(rows).toHaveLength(0);
    const saleRows = await db.select().from(commerceSales);
    expect(saleRows).toHaveLength(0);
    const refundRows = await db.select().from(commerceRefunds);
    expect(refundRows).toHaveLength(0);
  });
});
