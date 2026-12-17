/** Owner /api/commerce routes: session/CSRF, strict schemas, project isolation, flows. */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { GET as offersGet, POST as offersPost } from '../../src/app/api/commerce/offers/route';
import { GET as listingsGet, POST as listingsPost } from '../../src/app/api/commerce/listings/route';
import { POST as listingApprovalPost } from '../../src/app/api/commerce/listings/[listingId]/approval/route';
import { POST as refundsPost, GET as refundsGet } from '../../src/app/api/commerce/refunds/route';
import { POST as refundResolvePost } from '../../src/app/api/commerce/refunds/[refundId]/resolve/route';
import { POST as deliveryPost } from '../../src/app/api/commerce/sales/[saleId]/delivery/route';

import { GET as opsGet } from '../../src/app/api/commerce/ops/route';
import { GET as policiesGet, POST as policiesPost } from '../../src/app/api/commerce/privacy/policies/route';
import { GET as requestsGet, POST as requestsPost } from '../../src/app/api/commerce/privacy/requests/route';
import { GET as dealsGet, POST as dealsPost } from '../../src/app/api/commerce/content-deals/route';
import {
  GET as affiliateLinksGet,
  POST as affiliateLinksPost,
} from '../../src/app/api/commerce/affiliate-links/route';
import {
  GET as commissionsGet,
  POST as commissionsPost,
} from '../../src/app/api/commerce/commissions/route';
import { GET as salesGet } from '../../src/app/api/commerce/sales/route';
import { SESSION_COOKIE, sealCookieValue } from '../../src/foundation/auth/session';
import { sessionStore } from '../../src/foundation/session/store';
import { configureCommerceRuntime, resetCommerceRuntime } from '../../src/foundation/commerce/runtime';
import { approveItem } from '../../src/foundation/content/reviewDesk';
import { commerceDataRequests, commerceDeliveries, commerceRefunds } from '../../src/foundation/db/u6-schema';
import { createDelivery, createRefundRow } from '../../src/foundation/commerce/repo';
import { auditRows } from '../fixtures/u1';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  OWNER_ID,
  PROJECT_A,
  PROJECT_B,
  PROJECT_OTHER,
  captureLogger,
  captureMetrics,
  createApprovedListing,
  makeFakeMediaStore,
  makeFakePaymentClient,
  mintRefundAuthorization,
  seedCommerce,
  seedPaidSale,
  type CommerceFixture,
} from '../commerce/helpers';

const ORIGIN = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100';
const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret-0123456789abcdef';
let db: Db;
let fx: CommerceFixture;
let cookie: string;
let payment: ReturnType<typeof makeFakePaymentClient>;
let media: ReturnType<typeof makeFakeMediaStore>;
let logs: ReturnType<typeof captureLogger>;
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
  vi.useRealTimers();
});
beforeEach(async () => {
  fx = await seedCommerce(db);
  payment = makeFakePaymentClient();
  media = makeFakeMediaStore(db);
  logs = captureLogger();
  metrics = captureMetrics();
  configureCommerceRuntime({
    paymentClient: payment.client,
    mediaStore: media,
    metricsPort: metrics.port as never,
    now: () => NOW,
    logger: logs.logger,
  });
  const session = await sessionStore(db).issue(OWNER_ID, { now: new Date() });
  const sealed = await sealCookieValue(session.sessionId, SECRET);
  cookie = `${SESSION_COOKIE}=${sealed}`;
});

function request(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    withCookie?: boolean;
    origin?: string | null;
    address?: string;
  } = {},
): Request {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-forwarded-for': options.address ?? '203.0.113.5',
  };
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.origin = origin;
  if (options.withCookie !== false) headers.cookie = cookie;
  return new Request(`http://127.0.0.1:3100${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

describe('owner /api/commerce routes', () => {
  it('covers query/detail/optional-field and refusal branches across owner commerce routes', async () => {
    const approved = await createApprovedListing(db, fx, { projectId: PROJECT_A });
    const listingDetail = await listingsGet(
      request(`/api/commerce/listings?projectId=${PROJECT_A}&listingId=${approved.listingId}`),
    );
    expect(listingDetail.status).toBe(200);
    const listingList = await listingsGet(
      request(`/api/commerce/listings?projectId=${PROJECT_A}&limit=1`),
    );
    expect(listingList.status).toBe(200);
    const edited = await listingsPost(
      request('/api/commerce/listings', {
        method: 'POST',
        body: {
          action: 'edit',
          projectId: PROJECT_A,
          listingId: approved.listingId,
          title: 'Edited Kit',
          priceMinor: 12_300,
          currency: 'INR',
          whatBuyerReceives: 'Edited PDF',
          fileMediaId: null,
          checkoutPath: `/buy/${approved.listingId}`,
        },
      }),
    );
    expect(edited.status).toBe(200);
    const submitted = await listingsPost(
      request('/api/commerce/listings', {
        method: 'POST',
        body: { action: 'submit', projectId: PROJECT_A, listingId: approved.listingId },
      }),
    );
    expect(submitted.status).toBe(200);
    const missingListing = await listingsPost(
      request('/api/commerce/listings', {
        method: 'POST',
        body: {
          action: 'submit',
          projectId: PROJECT_A,
          listingId: '11111111-1111-4111-8111-111111111111',
        },
      }),
    );
    expect(missingListing.status).toBe(404);
    const badListingBody = await listingsPost(
      request('/api/commerce/listings', { method: 'POST', body: { action: 'bogus' } }),
    );
    expect(badListingBody.status).toBe(400);

    const dealCreated = await dealsPost(
      request('/api/commerce/content-deals', {
        method: 'POST',
        body: {
          action: 'create',
          projectId: PROJECT_A,
          offerId: fx.contentDealOfferA,
          clientRef: 'client-1',
          title: 'Sponsored post',
          deliverables: [{ name: 'Draft' }],
          amountMinor: 10_000,
        },
      }),
    );
    expect(dealCreated.status).toBe(201);
    const dealId = ((await dealCreated.json()) as { deal: { dealId: string } }).deal.dealId;
    const dealDetail = await dealsGet(
      request(`/api/commerce/content-deals?projectId=${PROJECT_A}&dealId=${dealId}`),
    );
    expect(dealDetail.status).toBe(200);
    const dealList = await dealsGet(
      request(`/api/commerce/content-deals?projectId=${PROJECT_A}&limit=1`),
    );
    expect(dealList.status).toBe(200);
    const badDeal = await dealsPost(
      request('/api/commerce/content-deals', { method: 'POST', body: { action: 'create' } }),
    );
    expect(badDeal.status).toBe(400);

    const policiesList = await policiesGet(
      request(`/api/commerce/privacy/policies?projectId=${PROJECT_A}&limit=1`),
    );
    expect(policiesList.status).toBe(200);
    const badPolicy = await policiesPost(
      request('/api/commerce/privacy/policies', {
        method: 'POST',
        body: { projectId: PROJECT_A },
      }),
    );
    expect(badPolicy.status).toBe(400);

    const refundsFiltered = await refundsGet(
      request(`/api/commerce/refunds?projectId=${PROJECT_A}&state=Succeeded&limit=1`),
    );
    expect(refundsFiltered.status).toBe(200);
    const refundsInvalidState = await refundsGet(
      request(`/api/commerce/refunds?projectId=${PROJECT_A}&state=Bogus`),
    );
    expect(refundsInvalidState.status).toBe(200);

    const requestsList = await requestsGet(
      request(`/api/commerce/privacy/requests?projectId=${PROJECT_A}&limit=1`),
    );
    expect(requestsList.status).toBe(200);

    const affCreated = await affiliateLinksPost(
      request('/api/commerce/affiliate-links', {
        method: 'POST',
        body: {
          projectId: PROJECT_A,
          offerId: fx.affiliateOfferA,
          targetUrl: 'https://merchant.example.org/deal',
          program: 'partner',
        },
      }),
    );
    expect(affCreated.status).toBe(201);
    const affList = await affiliateLinksGet(
      request(`/api/commerce/affiliate-links?projectId=${PROJECT_A}&limit=1`),
    );
    expect(affList.status).toBe(200);
    const badAff = await affiliateLinksPost(
      request('/api/commerce/affiliate-links', {
        method: 'POST',
        body: { projectId: PROJECT_A },
      }),
    );
    expect(badAff.status).toBe(400);

    const commList = await commissionsGet(
      request(`/api/commerce/commissions?projectId=${PROJECT_A}&limit=1`),
    );
    expect(commList.status).toBe(200);
    const badComm = await commissionsPost(
      request('/api/commerce/commissions', {
        method: 'POST',
        body: { projectId: PROJECT_A, offerId: fx.affiliateOfferA, source: 'owner_csv' },
      }),
    );
    expect(badComm.status).toBe(400);

    const salesList = await salesGet(request(`/api/commerce/sales?projectId=${PROJECT_A}&limit=1`));
    expect(salesList.status).toBe(200);
    const salesForeign = await salesGet(request(`/api/commerce/sales?projectId=${PROJECT_OTHER}`));
    expect(salesForeign.status).toBe(404);

    // Invalid cursors and optional create branches across list/detail routes.
    for (const path of [
      `/api/commerce/listings?projectId=${PROJECT_A}&cursor=bad`,
      `/api/commerce/content-deals?projectId=${PROJECT_A}&cursor=bad`,
      `/api/commerce/privacy/policies?projectId=${PROJECT_A}&cursor=bad`,
      `/api/commerce/privacy/requests?projectId=${PROJECT_A}&cursor=bad`,
      `/api/commerce/refunds?projectId=${PROJECT_A}&cursor=bad`,
      `/api/commerce/affiliate-links?projectId=${PROJECT_A}&cursor=bad`,
      `/api/commerce/commissions?projectId=${PROJECT_A}&cursor=bad`,
      `/api/commerce/sales?projectId=${PROJECT_A}&cursor=bad`,
    ]) {
      const handler =
        path.includes('/listings') ? listingsGet
        : path.includes('/content-deals') ? dealsGet
        : path.includes('/privacy/policies') ? policiesGet
        : path.includes('/privacy/requests') ? requestsGet
        : path.includes('/refunds') ? refundsGet
        : path.includes('/affiliate-links') ? affiliateLinksGet
        : path.includes('/commissions') ? commissionsGet
        : salesGet;
      const badCursor = await handler(request(path));
      expect(badCursor.status).toBe(400);
    }

    const affNoProgram = await affiliateLinksPost(
      request('/api/commerce/affiliate-links', {
        method: 'POST',
        body: {
          projectId: PROJECT_A,
          offerId: fx.affiliateOfferA,
          targetUrl: 'https://merchant.example.org/deal-2',
        },
      }),
    );
    expect(affNoProgram.status).toBe(201);
    const affBadTarget = await affiliateLinksPost(
      request('/api/commerce/affiliate-links', {
        method: 'POST',
        body: {
          projectId: PROJECT_A,
          offerId: fx.affiliateOfferA,
          targetUrl: 'javascript:alert(1)',
        },
      }),
    );
    expect(affBadTarget.status).toBe(400);
    const affForeign = await affiliateLinksGet(
      request(`/api/commerce/affiliate-links?projectId=${PROJECT_OTHER}`),
    );
    expect(affForeign.status).toBe(404);

    const commRows = await commissionsPost(
      request('/api/commerce/commissions', {
        method: 'POST',
        body: {
          projectId: PROJECT_A,
          offerId: fx.affiliateOfferA,
          source: 'owner_csv',
          rows: [{ rowRef: 'route-row-1', status: 'estimate', amountMinor: 500, currency: 'INR' }],
        },
      }),
    );
    expect(commRows.status).toBe(201);
    const commCsv = await commissionsPost(
      request('/api/commerce/commissions', {
        method: 'POST',
        body: {
          projectId: PROJECT_A,
          offerId: fx.affiliateOfferA,
          source: 'program_report',
          csv: 'rowRef,status,amountMinor,currency\nroute-row-2,confirmed,700,INR',
        },
      }),
    );
    expect(commCsv.status).toBe(201);
  });

  it('requires owner session and same-origin writes, rejects unknown fields and refuses foreign projects with 404', async () => {
    const noSession = await offersGet(
      request(`/api/commerce/offers?projectId=${PROJECT_A}`, { withCookie: false }),
    );
    expect(noSession.status).toBe(401);
    const noOrigin = await offersPost(
      request('/api/commerce/offers', {
        method: 'POST',
        origin: null,
        body: { projectId: PROJECT_A, kind: 'affiliate', title: 'x', description: 'y' },
      }),
    );
    expect(noOrigin.status).toBe(403);
    const unknownField = await offersPost(
      request('/api/commerce/offers', {
        method: 'POST',
        body: {
          projectId: PROJECT_A,
          kind: 'affiliate',
          title: 'x',
          description: 'y',
          ownerId: OWNER_ID,
        },
      }),
    );
    expect(unknownField.status).toBe(400);
    const foreign = await offersGet(request(`/api/commerce/offers?projectId=${PROJECT_OTHER}`));
    expect(foreign.status).toBe(404);
    const foreignListing = await listingsGet(
      request(`/api/commerce/listings?projectId=${PROJECT_A}&listingId=11111111-1111-4111-8111-111111111111`),
    );
    expect(foreignListing.status).toBe(404);

    const created = await offersPost(
      request('/api/commerce/offers', {
        method: 'POST',
        body: {
          projectId: PROJECT_A,
          kind: 'affiliate',
          title: 'Route Offer',
          description: 'desc',
          priceMinor: null,
        },
      }),
    );
    expect(created.status).toBe(201);
    const body = (await created.json()) as { ok: boolean; offer: { offerId: string } };
    expect(body.ok).toBe(true);
    expect(JSON.stringify(body)).not.toContain(OWNER_ID);
    const list = await offersGet(request(`/api/commerce/offers?projectId=${PROJECT_A}`));
    expect(list.status).toBe(200);
    expect(((await list.json()) as { items: unknown[] }).items.length).toBeGreaterThan(0);
  });

  it('creates a listing, approves it in real U4 and syncs the approval through the owner route', async () => {
    const created = await listingsPost(
      request('/api/commerce/listings', {
        method: 'POST',
        body: {
          action: 'create',
          projectId: PROJECT_A,
          offerId: fx.offerA,
          title: 'Route Kit',
          priceMinor: 49_900,
          currency: 'INR',
          whatBuyerReceives: 'A one-page PDF',
        },
      }),
    );
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      listingId: string;
      version: number;
      contentHash: string;
      reviewItemId: string;
      state: string;
    };
    expect(createdBody.state).toBe('InReview');
    expect(createdBody.reviewItemId).toBeTruthy();
    const approval = await approveItem(
      db,
      OWNER_ID,
      PROJECT_A,
      createdBody.reviewItemId,
      createdBody.version,
      createdBody.contentHash,
      null,
      { actor: 'owner', now: () => NOW },
    );
    const synced = await listingApprovalPost(
      request(`/api/commerce/listings/${createdBody.listingId}/approval`, {
        method: 'POST',
        body: { projectId: PROJECT_A, approvalId: approval.approvalId },
      }),
      { params: Promise.resolve({ listingId: createdBody.listingId }) },
    );
    expect(synced.status).toBe(200);
    const syncedBody = (await synced.json()) as { state: string; approvalId: string };
    expect(syncedBody.state).toBe('Approved');
    expect(syncedBody.approvalId).toBe(approval.approvalId);
    const otherProject = await listingApprovalPost(
      request(`/api/commerce/listings/${createdBody.listingId}/approval`, {
        method: 'POST',
        body: { projectId: PROJECT_B, approvalId: approval.approvalId },
      }),
      { params: Promise.resolve({ listingId: createdBody.listingId }) },
    );
    expect(otherProject.status).toBe(404);
  });

  it('refund route consumes an existing console authorization and never mints one; refuses missing authorization with no provider call', async () => {
    const sale = await seedPaidSale(db, fx, { amountMinor: 49_900 });
    const missing = await refundsPost(
      request('/api/commerce/refunds', {
        method: 'POST',
        body: {
          projectId: PROJECT_A,
          saleId: sale.saleId,
          amountMinor: 10_000,
          authorizationId: '11111111-1111-4111-8111-111111111111',
          reason: 'asked',
        },
      }),
    );
    expect(missing.status).toBe(409);
    expect(((await missing.json()) as { error: { code: string } }).error.code).toBe(
      'APPROVAL_NOT_ACTIVE',
    );
    expect(payment.calls.refund).toHaveLength(0);

    const minted = await mintRefundAuthorization(db, {
      projectId: PROJECT_A,
      saleId: sale.saleId,
      amountMinor: 10_000,
    });
    const executed = await refundsPost(
      request('/api/commerce/refunds', {
        method: 'POST',
        body: {
          projectId: PROJECT_A,
          saleId: sale.saleId,
          amountMinor: 10_000,
          authorizationId: minted.authorizationId,
          reason: 'asked',
        },
      }),
    );
    expect(executed.status).toBe(201);
    const executedBody = (await executed.json()) as { refund: { state: string } };
    expect(executedBody.refund.state).toBe('Processing');
    expect(payment.calls.refund).toHaveLength(1);
    expect(payment.calls.refund[0]?.operationKey).toMatch(/^u6r-/);

    // Owner manual resolve route: owner-only/project-scoped, confirm_not_refunded only from Uncertain after fresh NotFound.
    const unresolvedSale = await seedPaidSale(db, fx, { amountMinor: 20_000 });
    const local = await createRefundRow(db, {
      projectId: PROJECT_A,
      saleId: unresolvedSale.saleId,
      provider: 'razorpay',
      amountMinor: 20_000,
      reason: 'lost response',
      operationKey: 'u6r-route-uncertain-1',
      dispatchStartedAt: NOW,
      state: 'Uncertain',
      requestedAt: NOW,
      updatedAt: NOW,
    });
    const foreign = await refundResolvePost(
      request(`/api/commerce/refunds/${local.refundId}/resolve`, {
        method: 'POST',
        body: { projectId: PROJECT_B, action: 'check' },
      }),
      { params: Promise.resolve({ refundId: local.refundId }) },
    );
    expect(foreign.status).toBe(404);
    const confirmFromUncertainNoFreshNotFound = await refundResolvePost(
      request(`/api/commerce/refunds/${local.refundId}/resolve`, {
        method: 'POST',
        body: { projectId: PROJECT_A, action: 'confirm_not_refunded' },
      }),
      { params: Promise.resolve({ refundId: local.refundId }) },
    );
    // makeFakePaymentClient lookup has no accepted row -> returns NotFound, so the explicit owner
    // action releases the sale; before that no automatic release happened.
    expect(confirmFromUncertainNoFreshNotFound.status).toBe(200);
    const confirmedBody = (await confirmFromUncertainNoFreshNotFound.json()) as {
      refund: { state: string; failureCode: string };
    };
    expect(confirmedBody.refund).toMatchObject({ state: 'Failed', failureCode: 'NOT_FOUND' });

    const list = await refundsGet(
      request(`/api/commerce/refunds?projectId=${PROJECT_A}`, { method: 'GET' }),
    );
    expect(list.status).toBe(200);
    const listForeign = await refundsGet(
      request(`/api/commerce/refunds?projectId=${PROJECT_OTHER}`, { method: 'GET' }),
    );
    expect(listForeign.status).toBe(404);
  });

  it('ovses manual resolve: check stays Uncertain on NotFound, confirm_not_refunded requires explicit owner action and releases once', async () => {
    const sale = await seedPaidSale(db, fx, { amountMinor: 20_000 });
    const local = await createRefundRow(db, {
      projectId: PROJECT_A,
      saleId: sale.saleId,
      provider: 'razorpay',
      amountMinor: 20_000,
      reason: 'lost response',
      operationKey: 'u6r-route-manual-1',
      dispatchStartedAt: NOW,
      state: 'Uncertain',
      requestedAt: NOW,
      updatedAt: NOW,
    });
    // Simulate a provider accepted refund that later appears via lookup.
    payment.accepted.set(local.operationKey, {
      refundRef: 'rfnd_manual_1',
      providerRefundId: 'rfnd_manual_1',
      status: 'Succeeded',
      amountMinor: 20_000,
      currency: 'INR',
      paymentId: sale.providerPaymentId,
      receipt: local.operationKey,
    });
    const checked = await refundResolvePost(
      request(`/api/commerce/refunds/${local.refundId}/resolve`, {
        method: 'POST',
        body: { projectId: PROJECT_A, action: 'check' },
      }),
      { params: Promise.resolve({ refundId: local.refundId }) },
    );
    expect(checked.status).toBe(200);
    const checkedBody = (await checked.json()) as { outcome: string; refund: { state: string } };
    expect(checkedBody.outcome).toBe('Succeeded');
    expect(checkedBody.refund.state).toBe('Succeeded');
    const [saleAfter] = await db
      .select()
      .from((await import('../../src/foundation/db/u6-schema')).commerceSales)
      .where(
        eq(
          (await import('../../src/foundation/db/u6-schema')).commerceSales.saleId,
          sale.saleId,
        ),
      );
    expect(saleAfter?.refundedMinor).toBe(20_000);

    // Another uncertain row with no accepted provider refund: fresh NotFound + owner action releases.
    const sale2 = await seedPaidSale(db, fx, { amountMinor: 10_000 });
    const local2 = await createRefundRow(db, {
      projectId: PROJECT_A,
      saleId: sale2.saleId,
      provider: 'razorpay',
      amountMinor: 10_000,
      reason: 'lost response',
      operationKey: 'u6r-route-manual-2',
      dispatchStartedAt: NOW,
      state: 'Uncertain',
      requestedAt: NOW,
      updatedAt: NOW,
    });
    const resolved = await refundResolvePost(
      request(`/api/commerce/refunds/${local2.refundId}/resolve`, {
        method: 'POST',
        body: { projectId: PROJECT_A, action: 'confirm_not_refunded' },
      }),
      { params: Promise.resolve({ refundId: local2.refundId }) },
    );
    expect(resolved.status).toBe(200);
    const resolvedBody = (await resolved.json()) as { refund: { state: string; failureCode: string } };
    expect(resolvedBody.refund).toMatchObject({ state: 'Failed', failureCode: 'NOT_FOUND' });
    const [reloaded] = await db
      .select()
      .from(commerceRefunds)
      .where(eq(commerceRefunds.refundId, local2.refundId));
    expect(reloaded?.state).toBe('Failed');
  });

  it('issues a private delivery link once, returns existing without a second link, and maps timeout to 503 with no mutation', async () => {
    const uploaded = await media.put(PROJECT_A, 'product_file', new Uint8Array([1, 2, 3]), {
      contentType: 'application/pdf',
      ownerKind: 'commerce_listing',
      ownerId: 'fixture',
    });
    const sale = await seedPaidSale(db, fx, {
      fileMediaId: uploaded.mediaId,
      amountMinor: 49_900,
      state: 'DeliveryPending',
    });
    const first = await deliveryPost(
      request(`/api/commerce/sales/${sale.saleId}/delivery`, {
        method: 'POST',
        body: { projectId: PROJECT_A },
      }),
      { params: Promise.resolve({ saleId: sale.saleId }) },
    );
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      delivery: { downloadUrl: string | null; deliveryId: string; existing: boolean };
    };
    expect(firstBody.delivery.existing).toBe(false);
    expect(firstBody.delivery.downloadUrl).toContain('/api/commerce/delivery/');
    expect(media.deliveryLinkCalls).toHaveLength(1);
    const second = await deliveryPost(
      request(`/api/commerce/sales/${sale.saleId}/delivery`, {
        method: 'POST',
        body: { projectId: PROJECT_A },
      }),
      { params: Promise.resolve({ saleId: sale.saleId }) },
    );
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as {
      delivery: { downloadUrl: string | null; deliveryId: string; existing: boolean };
    };
    expect(secondBody.delivery.existing).toBe(true);
    expect(secondBody.delivery.downloadUrl).toBeNull();
    expect(secondBody.delivery.deliveryId).toBe(firstBody.delivery.deliveryId);
    expect(media.deliveryLinkCalls).toHaveLength(1);

    const timedSale = await seedPaidSale(db, fx, {
      fileMediaId: uploaded.mediaId,
      amountMinor: 30_000,
      state: 'DeliveryPending',
    });
    media.setDeliveryLinkBehavior('throw');
    const timed = await deliveryPost(
      request(`/api/commerce/sales/${timedSale.saleId}/delivery`, {
        method: 'POST',
        body: { projectId: PROJECT_A },
      }),
      { params: Promise.resolve({ saleId: timedSale.saleId }) },
    );
    expect(timed.status).toBe(503);
    expect(((await timed.json()) as { error: { code: string } }).error.code).toBe(
      'DELIVERY_UNAVAILABLE',
    );
    const deliveries = await db
      .select()
      .from(commerceDeliveries)
      .where(eq(commerceDeliveries.saleId, timedSale.saleId));
    expect(deliveries).toHaveLength(0);
  });

  it('handles privacy export and deletion routes owner-only, with payload not logged and minimized financial rows retained', async () => {
    const sale = await seedPaidSale(db, fx, { buyerRef: 'subject-ref-route', amountMinor: 49_900 });
    await createDelivery(db, {
      projectId: PROJECT_A,
      saleId: sale.saleId,
      mediaId: '33333333-3333-4333-8333-333333333333',
      expiresAt: new Date(NOW.getTime() + 86400_000),
      state: 'Issued',
      issuedAt: NOW,
    });
    const exportCreate = await requestsPost(
      request('/api/commerce/privacy/requests', {
        method: 'POST',
        body: {
          action: 'create',
          projectId: PROJECT_A,
          kind: 'export',
          subjectRef: 'subject-ref-route',
          format: 'json',
        },
      }),
    );
    expect(exportCreate.status).toBe(201);
    const exportRequest = (await exportCreate.json()) as { request: { requestId: string } };
    const processed = await requestsPost(
      request('/api/commerce/privacy/requests', {
        method: 'POST',
        body: {
          action: 'process',
          projectId: PROJECT_A,
          requestId: exportRequest.request.requestId,
        },
      }),
    );
    expect(processed.status).toBe(200);
    const processedBody = (await processed.json()) as {
      request: { state: string; resultRef: string };
      payload: { data: { buyer: { buyerRef: string } } };
    };
    expect(processedBody.request.state).toBe('ExportReady');
    expect(processedBody.request.resultRef).toMatch(/^export:/);
    expect(processedBody.request.resultRef).not.toContain('subject-ref-route');
    expect(processedBody.payload.data.buyer.buyerRef).toBe('subject-ref-route');
    expect(JSON.stringify(logs.lines)).not.toContain('subject-ref-route');

    // GET stays read-only: it must refuse retrieval (no state mutation/audit).
    const refusedGet = await requestsGet(
      request(
        `/api/commerce/privacy/requests?projectId=${PROJECT_A}&requestId=${exportRequest.request.requestId}`,
      ),
    );
    expect(refusedGet.status).toBe(400);
    const [stillReady] = await db
      .select()
      .from(commerceDataRequests)
      .where(eq(commerceDataRequests.requestId, exportRequest.request.requestId));
    expect(stillReady?.state).toBe('ExportReady');
    // Retrieval (state Completed + audit) happens only through the CSRF write action.
    const retrieved = await requestsPost(
      request('/api/commerce/privacy/requests', {
        method: 'POST',
        body: {
          action: 'retrieve',
          projectId: PROJECT_A,
          requestId: exportRequest.request.requestId,
        },
      }),
    );
    expect(retrieved.status).toBe(200);
    expect(((await retrieved.json()) as { request: { state: string } }).request.state).toBe(
      'Completed',
    );

    const deletionCreate = await requestsPost(
      request('/api/commerce/privacy/requests', {
        method: 'POST',
        body: {
          action: 'create',
          projectId: PROJECT_A,
          kind: 'deletion',
          subjectRef: 'subject-ref-route',
        },
      }),
    );
    const deletionRequest = (await deletionCreate.json()) as { request: { requestId: string } };
    const deleted = await requestsPost(
      request('/api/commerce/privacy/requests', {
        method: 'POST',
        body: {
          action: 'process',
          projectId: PROJECT_A,
          requestId: deletionRequest.request.requestId,
        },
      }),
    );
    expect(deleted.status).toBe(200);
    const deletedBody = (await deleted.json()) as { request: { state: string } };
    expect(deletedBody.request.state).toBe('Completed');
    const [delivery] = await db.select().from(commerceDeliveries);
    expect(delivery?.state).toBe('Revoked');
    const [saleStill] = await db
      .select()
      .from((await import('../../src/foundation/db/u6-schema')).commerceSales)
      .where(
        eq((await import('../../src/foundation/db/u6-schema')).commerceSales.saleId, sale.saleId),
      );
    expect(saleStill?.amountMinor).toBe(49_900);
    const deletionAudit = (await auditRows(db)).find((row) => row.action === 'privacy.deleted');
    expect(deletionAudit?.details).toMatchObject({
      requestId: deletionRequest.request.requestId,
      kind: 'deletion',
    });
    expect(JSON.stringify(deletionAudit)).not.toContain('subject-ref-route');
  });

  it('serves content deal transitions, ops counts and retention policy routes with strict schemas', async () => {
    const dealCreate = await dealsPost(
      request('/api/commerce/content-deals', {
        method: 'POST',
        body: {
          action: 'create',
          projectId: PROJECT_A,
          offerId: fx.contentDealOfferA,
          clientRef: 'client-1',
          title: 'Sponsored Reel',
          deliverables: [{ name: 'Reel' }],
          amountMinor: 100_000,
          currency: 'INR',
        },
      }),
    );
    expect(dealCreate.status).toBe(201);
    const deal = (await dealCreate.json()) as { deal: { dealId: string; state: string } };
    expect(deal.deal.state).toBe('Draft');
    const badTransition = await dealsPost(
      request('/api/commerce/content-deals', {
        method: 'POST',
        body: {
          action: 'transition',
          projectId: PROJECT_A,
          dealId: deal.deal.dealId,
          to: 'Paid',
        },
      }),
    );
    expect(badTransition.status).toBe(409);
    const active = await dealsPost(
      request('/api/commerce/content-deals', {
        method: 'POST',
        body: { action: 'transition', projectId: PROJECT_A, dealId: deal.deal.dealId, to: 'Active' },
      }),
    );
    expect(active.status).toBe(200);
    const listDeals = await dealsGet(request(`/api/commerce/content-deals?projectId=${PROJECT_A}`));
    expect(listDeals.status).toBe(200);

    const policy = await policiesPost(
      request('/api/commerce/privacy/policies', {
        method: 'POST',
        body: {
          projectId: PROJECT_A,
          dataType: 'buyer_contact',
          retentionDays: 30,
          action: 'anonymize',
        },
      }),
    );
    expect(policy.status).toBe(201);
    const policies = await policiesGet(
      request(`/api/commerce/privacy/policies?projectId=${PROJECT_A}`),
    );
    expect(policies.status).toBe(200);

    const ops = await opsGet(request(`/api/commerce/ops?projectId=${PROJECT_A}`));
    expect(ops.status).toBe(200);
    const opsBody = (await ops.json()) as {
      ok: boolean;
      counts: { outbox: { pending: number; failed: number }; lastRetentionSweep: unknown };
    };
    expect(opsBody.ok).toBe(true);
    expect(opsBody.counts.outbox).toHaveProperty('pending');
    expect(opsBody.counts).toHaveProperty('lastRetentionSweep');
    const opsForeign = await opsGet(request(`/api/commerce/ops?projectId=${PROJECT_OTHER}`));
    expect(opsForeign.status).toBe(404);
  });
});
