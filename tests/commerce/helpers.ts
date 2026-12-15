/**
 * Shared u6-commerce fixtures: one owner with projects A and B, one other
 * owner's project, offers/listings, U4 approved listing + refund authorization
 * fixtures (using the REAL U4 reviewDesk/approvalGate), U2 product_file media,
 * and stub seams for PaymentClient, MediaStore, MetricsPort and the logger.
 * No test ever calls a live provider.
 */

import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { Db } from '../../src/db/client';
import {
  lifecycleStates,
  projectSettings,
  projects,
} from '../../src/foundation/db/schema';
import {
  commerceAffiliateLinks,
  commerceOffers,
  commerceListings,
  type OfferKind,
} from '../../src/foundation/db/u6-schema';
import { approveItem, submitReviewItem } from '../../src/foundation/content/reviewDesk';
import { authorize } from '../../src/foundation/content/approvalGate';
import { createMediaStore, putMedia, type MediaStore } from '../../src/foundation/media/store';
import { createLogger, type LogSink } from '../../src/shared/logger';
import { reviewContentHash } from '../../src/shared/contracts/v1';
import {
  clearBrainTables,
  clearContentTables,
  clearInstagramTables,
  clearU2Tables,
  clearU6Tables,
  NOW,
} from '../setup';
import { resetU1 } from '../fixtures/u1';

export { NOW };

export const OWNER_ID = '11111111-1111-4111-8111-111111111111';
export const OTHER_OWNER_ID = '33333333-3333-4333-8333-333333333333';
export const PROJECT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const PROJECT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const PROJECT_OTHER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
export const WEBHOOK_SECRET =
  process.env.RAZORPAY_WEBHOOK_SECRET ?? 'test-razorpay-webhook-secret-0123456789abcdef';
export const NICHE = 'Personal finance for salaried Indians';

export type CommerceFixture = {
  ownerId: string;
  otherOwnerId: string;
  projectA: string;
  projectB: string;
  otherProject: string;
  offerA: string;
  affiliateOfferA: string;
  contentDealOfferA: string;
  offerB: string;
};

export async function resetCommerceDb(db: Db): Promise<void> {
  await clearU6Tables(db);
  await clearInstagramTables(db);
  await clearContentTables(db);
  await clearBrainTables(db);
  await clearU2Tables(db);
  await resetU1(db);
}

async function insertProject(
  db: Db,
  input: { projectId: string; ownerId: string; name: string; at: Date; businessModel: 'own_product' | 'affiliate' | 'content' | 'both' },
): Promise<void> {
  await db.insert(projects).values({
    projectId: input.projectId,
    ownerId: input.ownerId,
    name: input.name,
    niche: NICHE,
    businessModel: input.businessModel,
    autonomyMode: 'Assisted',
    createdAt: input.at,
    updatedAt: input.at,
  });
  await db.insert(projectSettings).values({
    projectId: input.projectId,
    postingCadence: 'daily',
    approvalSlaHours: 24,
    updatedAt: input.at,
  });
  await db.insert(lifecycleStates).values({
    projectId: input.projectId,
    state: 'Active',
    reason: '',
    changedAt: input.at,
  });
}

/** Seeds owner + two projects (A, B) and a second owner's project (Other). */
export async function seedCommerce(db: Db, now: Date = NOW): Promise<CommerceFixture> {
  await resetCommerceDb(db);
  await insertProject(db, { projectId: PROJECT_A, ownerId: OWNER_ID, name: 'Alpha Shop', at: now, businessModel: 'both' });
  await insertProject(db, { projectId: PROJECT_B, ownerId: OWNER_ID, name: 'Beta Shop', at: now, businessModel: 'affiliate' });
  await insertProject(db, { projectId: PROJECT_OTHER, ownerId: OTHER_OWNER_ID, name: 'Gamma Shop', at: now, businessModel: 'content' });

  const offerA = await insertOffer(db, {
    projectId: PROJECT_A,
    kind: 'own_product',
    title: 'Budget Kit',
    description: 'A one-page budget kit',
    priceMinor: 49_900,
    currency: 'INR',
    at: now,
  });
  const affiliateOfferA = await insertOffer(db, {
    projectId: PROJECT_A,
    kind: 'affiliate',
    title: 'Partner Toolkit',
    description: 'Recommended partner toolkit',
    priceMinor: null,
    currency: 'INR',
    at: now,
  });
  const contentDealOfferA = await insertOffer(db, {
    projectId: PROJECT_A,
    kind: 'content_deal',
    title: 'Sponsored carousel',
    description: 'A paid content creation deal',
    priceMinor: null,
    currency: 'INR',
    at: now,
  });
  const offerB = await insertOffer(db, {
    projectId: PROJECT_B,
    kind: 'own_product',
    title: 'Beta Guide',
    description: 'A separate guide',
    priceMinor: 20_000,
    currency: 'INR',
    at: now,
  });

  return {
    ownerId: OWNER_ID,
    otherOwnerId: OTHER_OWNER_ID,
    projectA: PROJECT_A,
    projectB: PROJECT_B,
    otherProject: PROJECT_OTHER,
    offerA,
    affiliateOfferA,
    contentDealOfferA,
    offerB,
  };
}

export async function insertOffer(
  db: Db,
  input: {
    projectId: string;
    kind: OfferKind;
    title: string;
    description: string;
    priceMinor: number | null;
    currency?: string;
    at?: Date;
  },
): Promise<string> {
  const [row] = await db
    .insert(commerceOffers)
    .values({
      projectId: input.projectId,
      kind: input.kind,
      title: input.title,
      description: input.description,
      priceMinor: input.priceMinor,
      currency: input.currency ?? 'INR',
      createdAt: input.at ?? NOW,
    })
    .returning({ offerId: commerceOffers.offerId });
  if (!row) throw new Error('offer insert returned no row');
  return row.offerId;
}

/** Builds the exact listing preview object hashed through reviewContentHash('listing'). */
export function listingPreview(input: {
  listingId: string;
  title: string;
  priceMinor: number;
  currency: string;
  whatBuyerReceives: string;
  fileMediaId?: string | null;
}): Record<string, unknown> {
  const checkoutPath = `/buy/${input.listingId}`;
  return {
    caption: input.title,
    disclosure: null,
    isAffiliate: false,
    linkUrl: checkoutPath,
    priceMinor: input.priceMinor,
    price: input.priceMinor,
    whatBuyerReceives: input.whatBuyerReceives,
    title: input.title,
    currency: input.currency,
    fileMediaId: input.fileMediaId ?? null,
  };
}

/** Direct-row approved listing fixture (for schema/repo tests). */
export async function insertListingRow(
  db: Db,
  input: {
    projectId: string;
    offerId: string;
    title?: string;
    priceMinor?: number;
    currency?: string;
    whatBuyerReceives?: string;
    state?: 'Draft' | 'InReview' | 'Approved' | 'Archived';
    reviewItemId?: string | null;
    approvalId?: string | null;
    fileMediaId?: string | null;
    listingId?: string;
    at?: Date;
  },
): Promise<{ listingId: string; contentHash: string }> {
  const listingId = input.listingId ?? randomUUID();
  const preview = listingPreview({
    listingId,
    title: input.title ?? 'Budget Kit',
    priceMinor: input.priceMinor ?? 49_900,
    currency: input.currency ?? 'INR',
    whatBuyerReceives: input.whatBuyerReceives ?? 'A one-page budget kit PDF',
    fileMediaId: input.fileMediaId ?? null,
  });
  const contentHash = reviewContentHash('listing', preview);
  const [row] = await db
    .insert(commerceListings)
    .values({
      listingId,
      projectId: input.projectId,
      offerId: input.offerId,
      reviewItemId: input.reviewItemId ?? null,
      approvalId: input.approvalId ?? null,
      title: input.title ?? 'Budget Kit',
      priceMinor: input.priceMinor ?? 49_900,
      currency: input.currency ?? 'INR',
      whatBuyerReceives: input.whatBuyerReceives ?? 'A one-page budget kit PDF',
      checkoutPath: `/buy/${listingId}`,
      fileMediaId: input.fileMediaId ?? null,
      version: 1,
      contentHash,
      state: input.state ?? 'InReview',
      createdAt: input.at ?? NOW,
      updatedAt: input.at ?? NOW,
    })
    .returning();
  if (!row) throw new Error('listing insert returned no row');
  return { listingId: row.listingId, contentHash };
}

export async function insertAffiliateLinkRow(
  db: Db,
  input: {
    projectId: string;
    offerId: string;
    token?: string;
    targetUrl?: string;
    active?: boolean;
    program?: string | null;
    at?: Date;
  },
): Promise<{ linkId: string; token: string }> {
  const token = input.token ?? randomBytes(16).toString('base64url');
  const [row] = await db
    .insert(commerceAffiliateLinks)
    .values({
      projectId: input.projectId,
      offerId: input.offerId,
      token,
      targetUrl: input.targetUrl ?? 'https://partner.example/offer?ref=u6',
      program: input.program ?? 'partner-program',
      active: input.active ?? true,
      createdAt: input.at ?? NOW,
    })
    .returning();
  if (!row) throw new Error('affiliate link insert returned no row');
  return { linkId: row.linkId, token: row.token };
}

/** Creates a U2 product_file media item in the given project. */
export async function createProductFile(
  db: Db,
  projectId: string,
  bytes: Uint8Array = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]),
): Promise<string> {
  const record = await putMedia(db, projectId, 'product_file', bytes, {
    contentType: 'application/pdf',
    ownerKind: 'commerce_listing',
    ownerId: 'fixture',
  });
  return record.mediaId;
}

/** Uses the real U4 flow: submitReviewItem(kind listing) -> approveItem. */
export async function approveListingInU4(
  db: Db,
  input: {
    projectId: string;
    ownerId?: string;
    listingId: string;
    preview: Record<string, unknown>;
    version?: number;
    at?: Date;
  },
): Promise<{ reviewItemId: string; approvalId: string; contentHash: string; version: number }> {
  const at = input.at ?? NOW;
  const version = input.version ?? 1;
  const contentHash = reviewContentHash('listing', input.preview);
  const reviewItem = await submitReviewItem(
    db,
    input.projectId,
    { kind: 'listing', subjectId: input.listingId, preview: input.preview, version },
    { actor: 'owner', now: () => at },
  );
  const approval = await approveItem(
    db,
    input.ownerId ?? OWNER_ID,
    input.projectId,
    reviewItem.itemId,
    reviewItem.version,
    reviewItem.contentHash,
    null,
    { actor: 'owner', now: () => at },
  );
  return {
    reviewItemId: reviewItem.itemId,
    approvalId: approval.approvalId,
    contentHash,
    version,
  };
}

/**
 * Console fixture: mints a refund authorization through the REAL U4 flow
 * (submit refund ReviewItem, approve, approvalGate.authorize action refund).
 * Production U6 code never does this; the console owns authorizeRefund.
 */
export async function mintRefundAuthorization(
  db: Db,
  input: {
    projectId: string;
    ownerId?: string;
    saleId: string;
    amountMinor: number;
    at?: Date;
  },
): Promise<{ authorizationId: string; approvalId: string; reviewItemId: string; contentHash: string }> {
  const at = input.at ?? NOW;
  const preview = { saleId: input.saleId, amountMinor: input.amountMinor };
  const reviewItem = await submitReviewItem(
    db,
    input.projectId,
    { kind: 'refund', subjectId: input.saleId, preview },
    { actor: 'owner', now: () => at },
  );
  const approval = await approveItem(
    db,
    input.ownerId ?? OWNER_ID,
    input.projectId,
    reviewItem.itemId,
    reviewItem.version,
    reviewItem.contentHash,
    null,
    { actor: 'owner', now: () => at },
  );
  const authorization = await authorize(
    db,
    input.ownerId ?? OWNER_ID,
    {
      projectId: input.projectId,
      approvalId: approval.approvalId,
      contentHash: reviewItem.contentHash,
      action: 'refund',
      subjectId: input.saleId,
      amountMinor: input.amountMinor,
    },
    { actor: 'owner', now: () => at },
  );
  return {
    authorizationId: authorization.authorizationId,
    approvalId: approval.approvalId,
    reviewItemId: reviewItem.itemId,
    contentHash: reviewItem.contentHash,
  };
}

export type SeededSale = {
  listingId: string;
  checkoutId: string;
  buyerId: string;
  saleId: string;
  providerPaymentId: string;
  providerRef: string;
  amountMinor: number;
  currency: string;
};

/** Direct-row paid sale fixture for component tests (no U4 needed). */
export async function seedPaidSale(
  db: Db,
  fx: CommerceFixture,
  options: {
    projectId?: string;
    offerId?: string;
    buyerRef?: string;
    amountMinor?: number;
    currency?: string;
    providerPaymentId?: string;
    providerRef?: string;
    fileMediaId?: string | null;
    state?: 'Paid' | 'DeliveryPending' | 'Delivered';
    at?: Date;
  } = {},
): Promise<SeededSale> {
  const projectId = options.projectId ?? fx.projectA;
  const offerId = options.offerId ?? fx.offerA;
  const at = options.at ?? NOW;
  const amountMinor = options.amountMinor ?? 49_900;
  const currency = options.currency ?? 'INR';
  const providerPaymentId = options.providerPaymentId ?? `pay_${randomUUID().replaceAll('-', '').slice(0, 14)}`;
  const providerRef = options.providerRef ?? `plink_${randomUUID().replaceAll('-', '').slice(0, 14)}`;
  const { listingId, contentHash } = await insertListingRow(db, {
    projectId,
    offerId,
    priceMinor: amountMinor,
    currency,
    fileMediaId: options.fileMediaId ?? null,
    state: 'InReview',
    at,
  });
  const {
    commerceBuyers: buyersTable,
    commerceCheckouts: checkoutsTable,
    commerceSales: salesTable,
  } = await import('../../src/foundation/db/u6-schema');
  const [buyer] = await db
    .insert(buyersTable)
    .values({
      projectId,
      buyerRef: options.buyerRef ?? `h:${randomUUID().replaceAll('-', '').slice(0, 24)}`,
      createdAt: at,
    })
    .returning();
  const [checkout] = await db
    .insert(checkoutsTable)
    .values({
      projectId,
      listingId,
      listingVersion: 1,
      listingContentHash: contentHash,
      provider: 'razorpay',
      providerRef,
      amountMinor,
      currency,
      state: 'Pending',
      expiresAt: new Date(at.getTime() + 30 * 60_000),
      createdAt: at,
    })
    .returning();
  const [sale] = await db
    .insert(salesTable)
    .values({
      projectId,
      checkoutId: checkout!.checkoutId,
      listingId,
      listingVersion: 1,
      listingContentHash: contentHash,
      buyerId: buyer!.buyerId,
      provider: 'razorpay',
      providerPaymentId,
      providerRef,
      amountMinor,
      currency,
      state: options.state ?? (options.fileMediaId ? 'DeliveryPending' : 'Paid'),
      paidAt: at,
      refundedMinor: 0,
      createdAt: at,
      updatedAt: at,
    })
    .returning();
  await db
    .update(checkoutsTable)
    .set({ state: 'Confirmed', saleId: sale!.saleId, completedAt: at })
    .where((await import('drizzle-orm')).eq(checkoutsTable.checkoutId, checkout!.checkoutId));
  return {
    listingId,
    checkoutId: checkout!.checkoutId,
    buyerId: buyer!.buyerId,
    saleId: sale!.saleId,
    providerPaymentId,
    providerRef,
    amountMinor,
    currency,
  };
}

export type FakePaymentClient = {
  client: import('../../src/foundation/commerce/paymentClient').PaymentClient;
  calls: {
    createCheckout: Array<{ projectId: string; listingId: string; amountMinor: number }>;
    refund: Array<{ projectId: string; saleId: string; amountMinor: number; operationKey: string; auth: unknown }>;
    getRefund: Array<{ projectId: string; refundRef: string }>;
    lookupRefund: Array<{ projectId: string; saleId: string; operationKey: string; expected: { amountMinor: number; currency: string } }>;
  };
  accepted: Map<string, {
    refundRef: string;
    providerRefundId: string;
    status: 'Succeeded' | 'Failed' | 'Processing';
    amountMinor: number;
    currency: string;
    paymentId: string;
    receipt: string;
    failureCode?: string;
  }>;
  behavior: {
    checkout: 'ok' | 'reject' | 'timeout';
    refund: 'ok' | 'reject' | 'timeout' | 'acceptTimeOut';
    getRefund: 'accept' | 'notFound';
    lookup: 'accept' | 'notFound' | 'error';
    verifyWebhook: boolean;
  };
  setProviderRef: (ref: string) => void;
};

export function makeFakePaymentClient(salePaymentIds: Record<string, string> = {}): FakePaymentClient {
  const calls: FakePaymentClient['calls'] = {
    createCheckout: [],
    refund: [],
    getRefund: [],
    lookupRefund: [],
  };
  const accepted = new Map<string, FakePaymentClient['accepted'] extends Map<string, infer V> ? V : never>();
  let providerRefCounter = 0;
  const behavior: FakePaymentClient['behavior'] = {
    checkout: 'ok',
    refund: 'ok',
    getRefund: 'accept',
    lookup: 'accept',
    verifyWebhook: true,
  };
  let providerRefValue: string | null = null;
  const client: import('../../src/foundation/commerce/paymentClient').PaymentClient = {
    async createCheckout(projectId, listingId, amountMinor) {
      calls.createCheckout.push({ projectId, listingId, amountMinor });
      if (behavior.checkout === 'reject') {
        const { PaymentProviderError } = await import('../../src/foundation/commerce/paymentClient');
        throw new PaymentProviderError('rejected', 'rejected', { failureCode: 'INVALID_INPUT' });
      }
      if (behavior.checkout === 'timeout') {
        const { PaymentProviderError } = await import('../../src/foundation/commerce/paymentClient');
        throw new PaymentProviderError('timeout', 'timeout');
      }
      providerRefCounter += 1;
      return {
        checkoutUrl: `https://pay.example/checkout/${providerRefCounter}`,
        providerRef: providerRefValue ?? `plink_fake_${providerRefCounter}`,
      };
    },
    async refund(projectId, saleId, amountMinor, auth, operationKey) {
      calls.refund.push({ projectId, saleId, amountMinor, operationKey, auth });
      const paymentId = salePaymentIds[saleId] ?? `pay_${saleId}`;
      const refundRef = `rfnd_${operationKey.slice(0, 12)}`;
      if (behavior.refund === 'reject') {
        const { PaymentProviderError } = await import('../../src/foundation/commerce/paymentClient');
        throw new PaymentProviderError('rejected', 'rejected', { failureCode: 'INVALID_INPUT' });
      }
      if (behavior.refund === 'timeout') {
        const { PaymentProviderError } = await import('../../src/foundation/commerce/paymentClient');
        throw new PaymentProviderError('timeout', 'timeout');
      }
      accepted.set(operationKey, {
        refundRef,
        providerRefundId: refundRef,
        status: 'Succeeded',
        amountMinor,
        currency: 'INR',
        paymentId,
        receipt: operationKey,
      });
      if (behavior.refund === 'acceptTimeOut') {
        const { PaymentProviderError } = await import('../../src/foundation/commerce/paymentClient');
        throw new PaymentProviderError('timeout', 'timeout after acceptance');
      }
      return { refundRef };
    },
    verifyWebhook(_rawBody, signature) {
      if (!behavior.verifyWebhook) return false;
      if (!signature) return false;
      return signature.trim() !== '';
    },
    async getRefund(projectId, refundRef) {
      calls.getRefund.push({ projectId, refundRef });
      if (behavior.getRefund === 'notFound') {
        const { PaymentProviderError } = await import('../../src/foundation/commerce/paymentClient');
        throw new PaymentProviderError('not_found', 'not found');
      }
      for (const item of accepted.values()) {
        if (item.refundRef === refundRef) return { ...item };
      }
      const { PaymentProviderError } = await import('../../src/foundation/commerce/paymentClient');
      throw new PaymentProviderError('not_found', 'not found');
    },
    async lookupRefund(projectId, saleId, operationKey, expected) {
      calls.lookupRefund.push({ projectId, saleId, operationKey, expected });
      if (behavior.lookup === 'error') {
        return {
          found: false,
          refundRef: null,
          providerRefundId: null,
          status: 'Unavailable',
          amountMinor: expected.amountMinor,
          currency: expected.currency,
          paymentId: salePaymentIds[saleId] ?? null,
        };
      }
      const item = accepted.get(operationKey);
      if (behavior.lookup === 'notFound' || !item) {
        return {
          found: false,
          refundRef: null,
          providerRefundId: null,
          status: 'NotFound',
          amountMinor: expected.amountMinor,
          currency: expected.currency,
          paymentId: salePaymentIds[saleId] ?? null,
        };
      }
      return {
        found: true,
        refundRef: item.refundRef,
        providerRefundId: item.providerRefundId,
        status: item.status,
        amountMinor: item.amountMinor,
        currency: item.currency,
        paymentId: item.paymentId,
        ...(item.failureCode ? { failureCode: item.failureCode } : {}),
      };
    },
  };
  return {
    client,
    calls,
    accepted,
    behavior,
    setProviderRef(ref: string) {
      providerRefValue = ref;
    },
  };
}

/** Creates an approved listing through the real U6 listing + U4 flow. */
export async function createApprovedListing(
  db: Db,
  fx: CommerceFixture,
  options: {
    projectId?: string;
    offerId?: string;
    title?: string;
    priceMinor?: number;
    currency?: string;
    whatBuyerReceives?: string;
    fileMediaId?: string | null;
    at?: Date;
  } = {},
): Promise<{ listingId: string; reviewItemId: string; approvalId: string; contentHash: string }> {
  const { createListing, syncListingApproval } = await import('../../src/foundation/commerce/listing');
  const { approveItem } = await import('../../src/foundation/content/reviewDesk');
  const projectId = options.projectId ?? fx.projectA;
  const at = options.at ?? NOW;
  const listing = await createListing(
    db,
    projectId,
    {
      offerId: options.offerId ?? fx.offerA,
      title: options.title ?? 'Budget Kit',
      priceMinor: options.priceMinor ?? 49_900,
      currency: options.currency ?? 'INR',
      whatBuyerReceives: options.whatBuyerReceives ?? 'A one-page budget kit PDF',
      fileMediaId: options.fileMediaId ?? null,
    },
    { now: () => at },
  );
  const reviewItemId = listing.reviewItemId as string;
  const approval = await approveItem(
    db,
    OWNER_ID,
    projectId,
    reviewItemId,
    listing.version,
    listing.contentHash,
    null,
    { actor: 'owner', now: () => at },
  );
  await syncListingApproval(db, projectId, listing.listingId, approval.approvalId, { now: () => at });
  return {
    listingId: listing.listingId,
    reviewItemId,
    approvalId: approval.approvalId,
    contentHash: listing.contentHash,
  };
}

/* -------------------------------------------------------------------------- *
 * Log / metrics capture.
 * -------------------------------------------------------------------------- */

export type CapturedLog = { level: string; event: string; fields: Record<string, unknown>; at: string };

export function captureLogger(now: () => Date = () => NOW): {
  logger: ReturnType<typeof createLogger>;
  lines: CapturedLog[];
} {
  const lines: CapturedLog[] = [];
  const sink: LogSink = (line) => {
    lines.push({ level: line.level, event: line.event, fields: line.fields, at: line.at });
  };
  return { logger: createLogger(sink, now), lines };
}

export type CapturedFact = {
  factId: string;
  projectId: string;
  kind: string;
  occurredAt: string;
  payload: Record<string, unknown>;
};

export function captureMetrics(): {
  port: {
    recordFact: (fact: CapturedFact) => Promise<void>;
    readMetrics: () => Promise<{
      asOf: string;
      measured: boolean;
      totals: { impressions: number; reach: number; clicks: number; sales: number; revenueMinor: number };
      daily: never[];
    }>;
  };
  facts: CapturedFact[];
  setBehavior: (behavior: 'ok' | 'throw' | 'hang') => void;
  setDelayMs: (ms: number) => void;
} {
  const facts: CapturedFact[] = [];
  let behavior: 'ok' | 'throw' | 'hang' = 'ok';
  let delayMs = 0;
  return {
    facts,
    setBehavior(value) {
      behavior = value;
    },
    setDelayMs(value) {
      delayMs = value;
    },
    port: {
      async recordFact(fact: CapturedFact) {
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
        if (behavior === 'throw') throw new Error('metrics unavailable');
        if (behavior === 'hang') return new Promise<void>(() => undefined);
        facts.push(JSON.parse(JSON.stringify(fact)) as CapturedFact);
      },
      async readMetrics() {
        return {
          asOf: NOW.toISOString(),
          measured: false,
          totals: { impressions: 0, reach: 0, clicks: 0, sales: 0, revenueMinor: 0 },
          daily: [],
        };
      },
    },
  };
}

/* -------------------------------------------------------------------------- *
 * Webhook HMAC helper (test only; same formula Razorpay uses over raw bytes).
 * -------------------------------------------------------------------------- */

export function signWebhook(rawBody: string | Uint8Array, secret: string = WEBHOOK_SECRET): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

export function signedWebhookRequest(
  payload: unknown,
  options: { url?: string; secret?: string; signature?: string | null } = {},
): Request {
  const raw = JSON.stringify(payload);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (options.signature !== null) {
    headers['x-razorpay-signature'] = options.signature ?? signWebhook(raw, options.secret ?? WEBHOOK_SECRET);
  }
  return new Request(options.url ?? 'http://127.0.0.1:3100/api/webhooks/payment', {
    method: 'POST',
    headers,
    body: raw,
  });
}

/* -------------------------------------------------------------------------- *
 * U6 MediaStore stub (deliveryLink / readDelivery / get). Never touches disk.
 * -------------------------------------------------------------------------- */

export type FakeMediaStore = MediaStore & {
  deliveryLinkCalls: Array<{ projectId: string; mediaId: string; options?: Record<string, unknown> }>;
  readDeliveryCalls: string[];
  expireOnRead: Set<string>;
  setDeliveryLinkBehavior: (behavior: 'ok' | 'throw' | 'hang') => void;
  setReadDeliveryBehavior: (behavior: 'ok' | 'throw' | 'hang') => void;
};

export function makeFakeMediaStore(db: Db): FakeMediaStore {
  const real = createMediaStore({ db });
  let deliveryBehavior: 'ok' | 'throw' | 'hang' = 'ok';
  let readBehavior: 'ok' | 'throw' | 'hang' = 'ok';
  const store: FakeMediaStore = {
    deliveryLinkCalls: [],
    readDeliveryCalls: [],
    expireOnRead: new Set(),
    setDeliveryLinkBehavior(value) {
      deliveryBehavior = value;
    },
    setReadDeliveryBehavior(value) {
      readBehavior = value;
    },
    put(pid, kind, bytes, meta) {
      return real.put(pid, kind, bytes, meta);
    },
    get(pid, mediaId) {
      return real.get(pid, mediaId);
    },
    delete(pid, mediaId) {
      return real.delete(pid, mediaId);
    },
    async deliveryLink(pid, mediaId, options) {
      store.deliveryLinkCalls.push({
        projectId: pid,
        mediaId,
        ...(options ? { options: options as Record<string, unknown> } : {}),
      });
      if (deliveryBehavior === 'throw') throw new Error('media store unavailable');
      if (deliveryBehavior === 'hang') return new Promise(() => undefined);
      return real.deliveryLink(pid, mediaId, options);
    },
    async readDelivery(token, options) {
      store.readDeliveryCalls.push(token);
      if (readBehavior === 'throw') throw new Error('media read unavailable');
      if (readBehavior === 'hang') return new Promise(() => undefined);
      return real.readDelivery(token, options);
    },
  };
  return store;
}
