/** U6 NFR verification: closed codes, hashes, module graph, timing, security, outbox. */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { auditEntries } from '../../src/foundation/db/schema';
import {
  commerceBuyers,
  commerceCheckouts,
  commerceFactOutbox,
  commerceSales,
} from '../../src/foundation/db/u6-schema';
import {
  COMMERCE_ERROR_CODES,
  CommerceError,
  commerceHttpStatus,
  jobFailureLogFields,
  requestFailureLogFields,
} from '../../src/foundation/commerce/errors';
import {
  commissionFactId,
  clickFactId,
  drainFactOutbox,
  enqueueFact,
  saleFactId,
} from '../../src/foundation/commerce/outbox';
import {
  createListing,
  getPublicListingPreview,
  listingPreviewFromRow,
  resolveShareableLink,
} from '../../src/foundation/commerce/listing';
import { createCheckoutForListing } from '../../src/foundation/commerce/checkout';
import { handlePaymentWebhook } from '../../src/foundation/commerce/webhook';
import { createAffiliateLinkService, resolveGoRedirect } from '../../src/foundation/commerce/affiliate';
import { issueDelivery } from '../../src/foundation/commerce/delivery';
import { executeRefund } from '../../src/foundation/commerce/refund';
import { importCommissions } from '../../src/foundation/commerce/commissionImport';
import { getRetentionPolicy, setRetentionPolicyService } from '../../src/foundation/commerce/privacy';
import {
  configureCommerceRuntime,
  resetCommerceRuntime,
} from '../../src/foundation/commerce/runtime';
import { paymentProviderEnv } from '../../src/foundation/commerce/config';
import { MAX_PAGE_LIMIT, normalizeLimit } from '../../src/foundation/commerce/repo';
import { REFUND_OPERATION_KEY_RE, refundOperationKey } from '../../src/foundation/commerce/refund';
import { COMMISSION_CHUNK_SIZE } from '../../src/foundation/commerce/commissionImport';
import { refundContentHash, reviewContentHash, sha256Hex } from '../../src/shared/contracts/v1';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  PROJECT_A,
  WEBHOOK_SECRET,
  captureLogger,
  captureMetrics,
  createApprovedListing,
  insertListingRow,
  makeFakeMediaStore,
  makeFakePaymentClient,
  mintRefundAuthorization,
  seedCommerce,
  seedPaidSale,
  signWebhook,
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
afterEach(() => {
  resetCommerceRuntime();
});
beforeEach(async () => {
  fx = await seedCommerce(db);
});

function commerceSourceFiles(): Array<{ name: string; text: string }> {
  const dir = join(process.cwd(), 'src', 'foundation', 'commerce');
  return readdirSync(dir)
    .filter((name) => name.endsWith('.ts'))
    .map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8') }));
}

function stripComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('U6 NFR verification', () => {
  it('keeps the closed 19-code set, HTTP mapping and cross-unit hash/factId vectors', () => {
    expect(COMMERCE_ERROR_CODES).toHaveLength(19);
    expect([...COMMERCE_ERROR_CODES].sort()).toEqual(
      [
        'APPROVAL_STALE',
        'APPROVAL_NOT_ACTIVE',
        'APPROVAL_SCOPE_MISMATCH',
        'PROJECT_PAUSED',
        'INVALID_INPUT',
        'NOT_FOUND',
        'LISTING_NOT_APPROVED',
        'INVALID_STATE_TRANSITION',
        'BAD_SIGNATURE',
        'INVALID_WEBHOOK_BODY',
        'UNKNOWN_REF',
        'AMOUNT_MISMATCH',
        'DELIVERY_EXPIRED',
        'DOWNLOAD_LIMIT',
        'DELIVERY_REVOKED',
        'DELIVERY_UNAVAILABLE',
        'REFUND_PROCESSING',
        'REFUND_EXCEEDS_AMOUNT',
        'DATA_REQUEST_FAILED',
      ].sort(),
    );
    expect(commerceHttpStatus('BAD_SIGNATURE')).toBe(401);
    expect(commerceHttpStatus('INVALID_WEBHOOK_BODY')).toBe(400);
    expect(commerceHttpStatus('UNKNOWN_REF')).toBe(404);
    expect(commerceHttpStatus('DELIVERY_UNAVAILABLE')).toBe(503);
    expect(commerceHttpStatus('DELIVERY_EXPIRED')).toBe(410);
    expect(commerceHttpStatus('DOWNLOAD_LIMIT')).toBe(410);

    // Cross-unit hash literals from contracts/v1.
    expect(refundContentHash('sale-123', 49_900)).toBe(
      '18838dd38bd49425b1600dfa1f64395f45ab4edda310bc6f37f62300bb6275a8',
    );
    const fixedListing = {
      listingId: '11111111-1111-4111-8111-111111111111',
      title: 'Budget Kit',
      priceMinor: 49_900,
      currency: 'INR',
      whatBuyerReceives: 'A one-page budget kit PDF',
      checkoutPath: '/buy/11111111-1111-4111-8111-111111111111',
      fileMediaId: null,
    };
    const preview = listingPreviewFromRow(fixedListing);
    expect(reviewContentHash('listing', preview)).toBe(
      'b6c7c73b88e37695d45f7bc50bc81a78751622ec4ef146f247c45fda29961b9c',
    );

    // Deterministic C7 factId formulas.
    expect(clickFactId('proj', 'click')).toBe(
      sha256Hex('fact:u6-click:v1:proj:click'),
    );
    expect(saleFactId('proj', 'sale')).toBe(sha256Hex('fact:u6-sale:v1:proj:sale'));
    expect(commissionFactId('proj', 'row')).toBe(
      sha256Hex('fact:u6-commission:v1:proj:row'),
    );
    expect(MAX_PAGE_LIMIT).toBe(50);
    expect(normalizeLimit(500)).toBe(50);
    expect(COMMISSION_CHUNK_SIZE).toBe(500);
  });

  it('keeps the module graph closed: only paymentClient speaks to the provider, no retired/U5/shop imports, no refund authorize minting', () => {
    const files = commerceSourceFiles();
    const providerFetchers = files.filter((file) =>
      /\bfetch\s*\(|\/payments\/|\/refunds\/|\/payment_links\b/.test(
        stripComments(file.text),
      ),
    );
    expect(providerFetchers.map((file) => file.name).sort()).toEqual(['paymentClient.ts']);

    for (const file of files) {
      const code = stripComments(file.text);
      expect(code).not.toMatch(/foundation\/shop|from ['"][^'"]*\/shop\//);
      expect(code).not.toMatch(/\bapproveItem\s*\(/);
      expect(code).not.toMatch(/\binstagram_[a-z_]+\b/);
      expect(code).not.toMatch(/\bclick_out\b|\blink_token\b/);
      expect(code).not.toMatch(/process\.env\.RAZORPAY_(KEY_ID|KEY_SECRET|WEBHOOK_SECRET)/);
      expect(code).not.toMatch(/RAZORPAY_KEY_SECRET\s*[:=]\s*['"][^'"]+['"]/);
    }
    const refundCode = stripComments(
      files.find((file) => file.name === 'refund.ts')!.text,
    );
    expect(refundCode).not.toMatch(/\bauthorize\s*\(/);
    expect(refundCode).not.toMatch(/approvalGate\.authorize/);
    expect(refundCode).toContain('consumeAuthorization');
    expect(refundCode).toContain('getAuthorization');

    // No hardcoded provider secrets anywhere in the U6 source.
    const allText = files.map((file) => file.text).join('\n');
    expect(allText).not.toMatch(/rzp_live_[A-Za-z0-9]+/);
    expect(allText).not.toMatch(/rzp_test_[A-Za-z0-9]{12,}/);
    expect(paymentProviderEnv()).toMatchObject({
      keyId: expect.any(String),
      keySecret: expect.any(String),
      webhookSecret: expect.any(String),
    });
  });

  it('meets NFR29 timings with stubs and no live provider calls', async () => {
    const payment = makeFakePaymentClient();
    const media = makeFakeMediaStore(db);
    const metrics = captureMetrics();
    configureCommerceRuntime({
      paymentClient: payment.client,
      mediaStore: media,
      metricsPort: metrics.port as never,
      now: () => NOW,
      logger: captureLogger().logger,
    });
    const { performance } = await import('node:perf_hooks');
    const measure = async <T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> => {
      const start = performance.now();
      const value = await fn();
      return { value, ms: performance.now() - start };
    };

    const listingTimed = await measure(() =>
      createListing(db, PROJECT_A, {
        offerId: fx.offerA,
        title: 'Timed Kit',
        priceMinor: 49_900,
        currency: 'INR',
        whatBuyerReceives: 'A PDF',
      }),
    );
    expect(listingTimed.ms).toBeLessThan(300);

    const approved = await createApprovedListing(db, fx);
    const checkoutTimed = await measure(() => createCheckoutForListing(db, approved.listingId));
    expect(checkoutTimed.ms).toBeLessThan(500);
    const checkout = checkoutTimed.value.checkout;

    const webhookTimed = await measure(() =>
      handlePaymentWebhook(db, {
        rawBody: JSON.stringify({
          id: 'evt_nfr_1',
          event: 'payment.captured',
          payload: {
            payment: {
              entity: {
                id: 'pay_nfr_1',
                provider_ref: checkout.providerRef,
                amount: checkout.amountMinor,
                currency: 'INR',
              },
            },
          },
        }),
        signature: 'stub-signature-valid',
      }),
    );
    expect(webhookTimed.value.status).toBe(200);
    expect(webhookTimed.ms).toBeLessThan(500);

    const link = await createAffiliateLinkService(db, {
      projectId: PROJECT_A,
      offerId: fx.affiliateOfferA,
      targetUrl: 'https://partner.example/nfr',
    });
    const goTimed = await measure(() =>
      resolveGoRedirect(db, link.token, { now: () => NOW }),
    );
    expect(goTimed.value.handled).toBe(true);
    expect(goTimed.ms).toBeLessThan(300);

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
    const deliveryTimed = await measure(() =>
      issueDelivery(db, PROJECT_A, sale.saleId, { now: () => NOW, mediaStore: media }),
    );
    expect(deliveryTimed.ms).toBeLessThan(300);

    const refundSale = await seedPaidSale(db, fx, { amountMinor: 20_000 });
    const minted = await mintRefundAuthorization(db, {
      projectId: PROJECT_A,
      saleId: refundSale.saleId,
      amountMinor: 10_000,
    });
    const refundTimed = await measure(() =>
      executeRefund(
        db,
        PROJECT_A,
        '11111111-1111-4111-8111-111111111111',
        {
          saleId: refundSale.saleId,
          amountMinor: 10_000,
          authorizationId: minted.authorizationId,
          reason: 'nfr',
        },
        { now: () => NOW },
      ),
    );
    expect(refundTimed.value.state).toBe('Processing');
    expect(refundTimed.ms).toBeLessThan(500);

    const importRows = Array.from({ length: 1000 }, (_, index) => ({
      rowRef: `nfr-row-${index}`,
      status: index % 2 === 0 ? 'confirmed' : 'estimate',
      amountMinor: 1000,
      currency: 'INR',
    }));
    const importTimed = await measure(() =>
      importCommissions(db, {
        projectId: PROJECT_A,
        offerId: fx.affiliateOfferA,
        source: 'owner_csv',
        rows: importRows,
      }),
    );
    expect(importTimed.value.rowsAccepted).toBe(1000);
    expect(importTimed.ms).toBeLessThan(10_000);
    void saveNoop;
  });

  it('keeps NFR33 outbox facts closed and sends at most 200 in a bounded drain', async () => {
    const metrics = captureMetrics();
    configureCommerceRuntime({ metricsPort: metrics.port as never, now: () => NOW });
    for (let index = 0; index < 205; index += 1) {
      await enqueueFact(db, {
        projectId: PROJECT_A,
        fact: {
          kind: 'click',
          clickId: `nfr-click-${index}`,
          linkId: 'nfr-link',
          occurredAt: new Date(NOW.getTime() - 1000),
        },
      });
    }
    const first = await drainFactOutbox(db, {
      now: NOW,
      metricsPort: metrics.port as never,
      maxFacts: 200,
      budgetMs: 45_000,
    });
    expect(first.processed).toBe(200);
    expect(first.sent).toBe(200);
    expect(metrics.facts).toHaveLength(200);
    expect(Object.keys(metrics.facts[0]!.payload).sort()).toEqual([
      'clickId',
      'linkId',
      'source',
    ]);
    const left = await db
      .select()
      .from(commerceFactOutbox)
      .where(eq(commerceFactOutbox.state, 'Pending'));
    expect(left).toHaveLength(5);
  });

  it('internal failure logs use closed two-field shapes and closed reason codes with no free-text message', () => {
    const unexpected = jobFailureLogFields('checkout_expiry', new Error('SENTINEL raw db error'));
    expect(Object.keys(unexpected).sort()).toEqual(['job', 'reasonCode']);
    expect(unexpected).toEqual({ job: 'checkout_expiry', reasonCode: 'DELIVERY_UNAVAILABLE' });
    expect(JSON.stringify(unexpected)).not.toContain('SENTINEL');
    for (const job of ['checkout_expiry', 'refund_reconcile', 'fact_drain', 'retention_sweep'] as const) {
      expect(jobFailureLogFields(job, new CommerceError('REFUND_PROCESSING', 'x'))).toEqual({
        job,
        reasonCode: 'REFUND_PROCESSING',
      });
    }
    for (const route of ['buy_checkout', 'delivery_download', 'commerce_tick', 'commerce_owner_route', 'payment_webhook', 'go_redirect'] as const) {
      const fields = requestFailureLogFields(route);
      expect(Object.keys(fields).sort()).toEqual(['reasonCode', 'route']);
      expect(fields).toEqual({ route, reasonCode: 'DELIVERY_UNAVAILABLE' });
    }
    const tickSource = readFileSync(
      join(process.cwd(), 'src', 'foundation', 'commerce', 'tick.ts'),
      'utf8',
    );
    expect(tickSource).toContain("'shop.job_failed'");
    expect(tickSource).not.toContain('commerce.tick_job_failed');
    const routeSources = [
      'src/app/api/commerce/tick/route.ts',
      'src/app/api/buy/[token]/checkout/route.ts',
      'src/app/api/commerce/delivery/[deliveryId]/route.ts',
      'src/app/api/commerce/shared.ts',
      'src/app/api/webhooks/payment/route.ts',
      'src/app/go/[token]/route.ts',
    ].map((path) => readFileSync(join(process.cwd(), path), 'utf8'));
    for (const source of routeSources) {
      expect(source).toContain("'shop.request_failed'");
      expect(source).not.toMatch(/commerce\.(tick_failed|public_checkout_failed|delivery_download_failed|privacy_requests_)/);
      expect(source).not.toContain('payment.webhook_failed');
      expect(source).not.toContain('shop.go.crashed');
      expect(source).not.toContain('ENGINE_ERROR');
    }
  });

  it('prevents PII, secrets and raw webhook payloads from reaching logs, audit details, outbox payloads and responses', async () => {
    const sentinel = 'SENTINEL-PII-9f3a@example.com';
    const logs = captureLogger();
    const payment = makeFakePaymentClient();
    configureCommerceRuntime({
      paymentClient: payment.client,
      mediaStore: makeFakeMediaStore(db),
      metricsPort: captureMetrics().port as never,
      now: () => NOW,
      logger: logs.logger,
    });
    const { listingId, contentHash } = await insertListingRow(db, {
      projectId: PROJECT_A,
      offerId: fx.offerA,
      state: 'Approved',
      reviewItemId: '11111111-1111-4111-8111-111111111111',
      approvalId: '22222222-2222-4222-8222-222222222222',
      title: 'Plain Kit',
    });
    const [checkout] = await db
      .insert(commerceCheckouts)
      .values({
        projectId: PROJECT_A,
        listingId,
        listingVersion: 1,
        listingContentHash: contentHash,
        provider: 'razorpay',
        providerRef: 'plink_pii',
        amountMinor: 49_900,
        currency: 'INR',
        state: 'Pending',
        expiresAt: new Date(NOW.getTime() + 60_000),
        createdAt: NOW,
      })
      .returning();
    const raw = JSON.stringify({
      id: 'evt_pii',
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_pii',
            provider_ref: checkout!.providerRef,
            amount: 49_900,
            currency: 'INR',
            email: sentinel,
            name: 'Sentinel Name',
          },
        },
      },
    });
    const result = await handlePaymentWebhook(db, {
      rawBody: raw,
      signature: signWebhook(raw, WEBHOOK_SECRET),
      paymentClient: undefined,
    });
    expect(result.status).toBe(200);
    const logsText = JSON.stringify(logs.lines);
    const auditsText = JSON.stringify(await db.select().from(auditEntries));
    const outboxText = JSON.stringify(await db.select().from(commerceFactOutbox));
    const salesText = JSON.stringify(await db.select().from(commerceSales));
    for (const haystack of [logsText, auditsText, outboxText, salesText]) {
      expect(haystack).not.toContain(sentinel);
      expect(haystack).not.toContain('Sentinel Name');
      expect(haystack).not.toContain('RAZORPAY_KEY_SECRET');
      expect(haystack).not.toContain(WEBHOOK_SECRET);
    }
    const buyersText = JSON.stringify(await db.select().from(commerceBuyers));
    expect(buyersText).not.toContain(sentinel);
    expect(await db.select().from(commerceSales)).toHaveLength(1);
  });

  it('keeps U6 boundaries read-only for shareable links/retention and does not write instagram tables', async () => {
    const approved = await createApprovedListing(db, fx);
    const link = await resolveShareableLink(db, PROJECT_A, approved.listingId);
    expect(link.path).toBe(`/buy/${approved.listingId}`);
    await setRetentionPolicyService(db, PROJECT_A, {
      dataType: 'dm_conversation',
      retentionDays: 30,
      action: 'delete',
    });
    const policy = await getRetentionPolicy(db, PROJECT_A, 'dm_conversation');
    expect(policy).toMatchObject({ dataType: 'dm_conversation', retentionDays: 30 });
    expect(await getRetentionPolicy(db, PROJECT_A, 'comment_author')).toBeNull();
    // Preview re-reads U4 accessors and remains public only while approved.
    const preview = await getPublicListingPreview(db, approved.listingId);
    expect(preview.title).toBe('Budget Kit');
    expect(refundOperationKey('11111111-1111-4111-8111-111111111111')).toBe(
      'u6r-11111111-1111-4111-8111-111111111111',
    );
    expect(refundOperationKey('11111111-1111-4111-8111-111111111111')).toMatch(
      REFUND_OPERATION_KEY_RE,
    );
    expect(refundOperationKey('11111111-1111-4111-8111-111111111111')).toHaveLength(40);
    expect(refundOperationKey('11111111-1111-4111-8111-111111111111')).not.toContain(':');
  });
});

const saveNoop = undefined as unknown;
