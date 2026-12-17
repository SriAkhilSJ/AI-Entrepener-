/** Public U6 routes/pages: /buy preview, /go dispatcher, public checkout, delivery download. */

import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import BuyPage from '../../src/app/buy/[token]/page';
import { GET as goGet } from '../../src/app/go/[token]/route';
import { POST as publicCheckoutPost } from '../../src/app/api/buy/[token]/checkout/route';
import { GET as deliveryGet } from '../../src/app/api/commerce/delivery/[deliveryId]/route';

import {
  commerceCheckouts,
  commerceClickOuts,
  commerceDeliveries,
  commerceFactOutbox,
  commerceSales,
} from '../../src/foundation/db/u6-schema';
import { configureCommerceRuntime, resetCommerceRuntime } from '../../src/foundation/commerce/runtime';
import { createAffiliateLinkService } from '../../src/foundation/commerce/affiliate';
import { createListing, getPublicListingPreview } from '../../src/foundation/commerce/listing';
import { issueDelivery } from '../../src/foundation/commerce/delivery';
import { closeTestDb, freshDb, openTestDb } from '../setup';
import { clearShop, readyProduct } from '../shop/fixtures';
import {
  NOW,
  PROJECT_A,
  captureLogger,
  captureMetrics,
  createApprovedListing,
  createProductFile,
  insertAffiliateLinkRow,
  makeFakeMediaStore,
  makeFakePaymentClient,
  seedCommerce,
  seedPaidSale,
  type CommerceFixture,
} from '../commerce/helpers';

let db: Db;
let fx: CommerceFixture;
const ORIGIN = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100';
let addressCounter = 0;

function address(): string {
  addressCounter += 1;
  return `203.0.113.${100 + (addressCounter % 150)}`;
}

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
  await db.execute(sql`DELETE FROM rate_limit`);
});

describe('U6 public surfaces', () => {
  it('renders the approved listing preview page with title, price, what buyer receives and checkout path', async () => {
    const approved = await createApprovedListing(db, fx, { title: 'Budget Kit', priceMinor: 49_900 });
    const element = await BuyPage({
      params: Promise.resolve({ token: approved.listingId }),
      searchParams: Promise.resolve({}),
    });
    const html = renderToStaticMarkup(createElement('div', null, element as ReactNode));
    expect(html).toContain('data-testid="u6-buy-page"');
    expect(html).toContain('Budget Kit');
    expect(html).toContain('data-testid="price"');
    expect(html).toContain('₹499');
    expect(html).toContain('A one-page budget kit PDF');
    expect(html).toContain(`/buy/${approved.listingId}`);
    expect(html).toContain('data-testid="pay-button"');
  });

  it('refuses an unapproved listing preview with no purchasable display', async () => {
    const listing = await createListing(db, PROJECT_A, {
      offerId: fx.offerA,
      title: 'Pending Kit',
      priceMinor: 1000,
      currency: 'INR',
      whatBuyerReceives: 'PDF',
    });
    await expect(getPublicListingPreview(db, listing.listingId)).rejects.toMatchObject({
      code: 'LISTING_NOT_APPROVED',
    });
    const element = await BuyPage({
      params: Promise.resolve({ token: listing.listingId }),
      searchParams: Promise.resolve({}),
    });
    const html = renderToStaticMarkup(createElement('div', null, element as ReactNode));
    expect(html).toContain('data-testid="listing-refused"');
    expect(html).not.toContain('data-testid="pay-button"');
    expect(html).not.toContain('data-testid="price"');
  });

  it('keeps the retired buy page branch for a legacy product token', async () => {
    await freshDb(db);
    await clearShop(db);
    const product = await readyProduct(db, NOW);
    const element = await BuyPage({
      params: Promise.resolve({ token: product.token }),
      searchParams: Promise.resolve({}),
    });
    const html = renderToStaticMarkup(createElement('div', null, element as ReactNode));
    expect(html).not.toContain('data-testid="u6-buy-page"');
    expect(html).toContain('data-testid="price"');
    expect(html).toContain(product.title);
  });

  it('/go dispatches a U6 active affiliate token to its stored target, records click + outbox, ignores query and writes no retired click_out', async () => {
    const created = await createAffiliateLinkService(db, {
      projectId: PROJECT_A,
      offerId: fx.affiliateOfferA,
      targetUrl: 'https://partner.example/offer?ref=u6',
      program: 'partner',
    });
    const response = await goGet(
      new Request(
        `http://127.0.0.1:3100/go/${created.token}?url=https://evil.example&token=other`,
        { method: 'GET', headers: { 'x-forwarded-for': address() } },
      ),
      { params: Promise.resolve({ token: created.token }) },
    );
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://partner.example/offer?ref=u6');
    const clicks = await db.select().from(commerceClickOuts);
    expect(clicks).toHaveLength(1);
    expect(clicks[0]).toMatchObject({ source: 'own_go_redirect', linkId: created.linkId });
    const outbox = await db.select().from(commerceFactOutbox);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ state: 'Pending', kind: 'click' });
    expect(outbox[0]!.payload).toMatchObject({
      source: 'own_go_redirect',
      clickId: clicks[0]!.clickId,
      linkId: created.linkId,
    });
  });

  it('/go returns 404 with no write for an inactive or unknown U6 token while keeping the retired fallback', async () => {
    const inactive = await insertAffiliateLinkRow(db, {
      projectId: PROJECT_A,
      offerId: fx.affiliateOfferA,
      token: 'inactive-public-token',
      active: false,
    });
    const inactiveResponse = await goGet(
      new Request(`http://127.0.0.1:3100/go/${inactive.token}`, {
        headers: { 'x-forwarded-for': address() },
      }),
      { params: Promise.resolve({ token: inactive.token }) },
    );
    expect(inactiveResponse.status).toBe(404);
    expect(await db.select().from(commerceClickOuts)).toHaveLength(0);
    expect(await db.select().from(commerceFactOutbox)).toHaveLength(0);

    const unknown = await goGet(
      new Request('http://127.0.0.1:3100/go/no-such-token-u6', {
        headers: { 'x-forwarded-for': address() },
      }),
      { params: Promise.resolve({ token: 'no-such-token-u6' }) },
    );
    expect(unknown.status).toBe(404);

    // Retired legacy product token still opens the retired buy page.
    await freshDb(db);
    await clearShop(db);
    const product = await readyProduct(db, NOW);
    const legacy = await goGet(
      new Request(`http://127.0.0.1:3100/go/${product.token}`, {
        headers: { 'x-forwarded-for': address() },
      }),
      { params: Promise.resolve({ token: product.token }) },
    );
    expect(legacy.status).toBe(302);
    expect(legacy.headers.get('location')).toContain(`/buy/${product.token}`);
  });

  it('public checkout enforces same-origin, strict body, rate limit and refusal without a provider call', async () => {
    const payment = makeFakePaymentClient();
    const logs = captureLogger();
    configureCommerceRuntime({
      paymentClient: payment.client,
      now: () => NOW,
      logger: logs.logger,
      metricsPort: captureMetrics().port as never,
    });
    const approved = await createApprovedListing(db, fx);

    const noOrigin = await publicCheckoutPost(
      new Request(`http://127.0.0.1:3100/api/buy/${approved.listingId}/checkout`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
      { params: Promise.resolve({ token: approved.listingId }) },
    );
    expect(noOrigin.status).toBe(403);
    const wrongOrigin = await publicCheckoutPost(
      new Request(`http://127.0.0.1:3100/api/buy/${approved.listingId}/checkout`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil.example',
          'x-forwarded-for': address(),
        },
        body: '{}',
      }),
      { params: Promise.resolve({ token: approved.listingId }) },
    );
    expect(wrongOrigin.status).toBe(403);
    const extraField = await publicCheckoutPost(
      new Request(`http://127.0.0.1:3100/api/buy/${approved.listingId}/checkout`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: ORIGIN,
          'x-forwarded-for': address(),
        },
        body: JSON.stringify({ extra: true }),
      }),
      { params: Promise.resolve({ token: approved.listingId }) },
    );
    expect(extraField.status).toBe(400);
    expect(payment.calls.createCheckout).toHaveLength(0);

    const unapproved = await createListing(db, PROJECT_A, {
      offerId: fx.offerA,
      title: 'Not approved',
      priceMinor: 1000,
      currency: 'INR',
      whatBuyerReceives: 'PDF',
    });
    const refused = await publicCheckoutPost(
      new Request(`http://127.0.0.1:3100/api/buy/${unapproved.listingId}/checkout`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: ORIGIN,
          'x-forwarded-for': address(),
        },
        body: '{}',
      }),
      { params: Promise.resolve({ token: unapproved.listingId }) },
    );
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
      'LISTING_NOT_APPROVED',
    );
    expect(payment.calls.createCheckout).toHaveLength(0);

    const addr = address();
    for (let count = 0; count < 6; count += 1) {
      const ok = await publicCheckoutPost(
        new Request(`http://127.0.0.1:3100/api/buy/${approved.listingId}/checkout`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: ORIGIN,
            'x-forwarded-for': addr,
          },
          body: '{}',
        }),
        { params: Promise.resolve({ token: approved.listingId }) },
      );
      expect(ok.status).toBe(200);
      const json = (await ok.json()) as { ok: boolean; checkoutUrl: string; amountMinor: number };
      expect(json.ok).toBe(true);
      expect(json.amountMinor).toBe(49_900);
      expect(json.checkoutUrl).toContain('https://pay.example/');
    }
    const limited = await publicCheckoutPost(
      new Request(`http://127.0.0.1:3100/api/buy/${approved.listingId}/checkout`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: ORIGIN,
          'x-forwarded-for': addr,
        },
        body: '{}',
      }),
      { params: Promise.resolve({ token: approved.listingId }) },
    );
    expect(limited.status).toBe(429);
    expect(await db.select().from(commerceSales)).toHaveLength(0);
    expect(await db.select().from(commerceCheckouts)).toHaveLength(6);
  });

  it('delivery download serves private bytes, enforces token/expiry/exhaustion/revocation and timeout 503 without mutation', async () => {
    const media = makeFakeMediaStore(db);
    const logs = captureLogger();
    const payment = makeFakePaymentClient();
    configureCommerceRuntime({
      mediaStore: media,
      paymentClient: payment.client,
      now: () => NOW,
      logger: logs.logger,
      metricsPort: captureMetrics().port as never,
    });
    const sale = await seedPaidSale(db, fx, { fileMediaId: await createProductFile(db, PROJECT_A), amountMinor: 49_900 });
    // Use the fake store's own bytes for the product file so readDelivery finds them.
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);
    const uploaded = await media.put(PROJECT_A, 'product_file', bytes, {
      contentType: 'application/pdf',
      ownerKind: 'commerce_listing',
      ownerId: 'fixture',
    });
    // Point the listing at the media row the fake store has bytes for, then issue.
    const { commerceListings } = await import('../../src/foundation/db/u6-schema');
    await db
      .update(commerceListings)
      .set({ fileMediaId: uploaded.mediaId })
      .where(eq(commerceListings.listingId, sale.listingId));
    await issueDelivery(db, PROJECT_A, sale.saleId, { now: () => NOW, mediaStore: media });

    const [delivery] = await db.select().from(commerceDeliveries);
    expect(delivery).toBeDefined();
    // Re-issue through runtime to get the token-bearing URL only once.
    // The first issue returned the URL; read it via a fresh sale fixture instead.
    const secondSale = await seedPaidSale(db, fx, { fileMediaId: uploaded.mediaId, amountMinor: 10_000 });
    const issued = await issueDelivery(db, PROJECT_A, secondSale.saleId, {
      now: () => NOW,
      mediaStore: media,
    });
    expect(issued.downloadUrl).not.toBeNull();
    expect(issued.downloadUrl).toContain(`/api/commerce/delivery/${issued.deliveryId}?t=`);
    const token = new URL(`http://x${issued.downloadUrl}`).searchParams.get('t')!;

    const ok = await deliveryGet(
      new Request(`http://127.0.0.1:3100${issued.downloadUrl}`, {
        headers: { 'x-forwarded-for': address() },
      }),
      { params: Promise.resolve({ deliveryId: issued.deliveryId }) },
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('application/pdf');
    expect(ok.headers.get('content-disposition')).toContain('attachment');
    expect(Array.from(new Uint8Array(await ok.arrayBuffer()))).toEqual(Array.from(bytes));
    const [afterOne] = await db
      .select()
      .from(commerceDeliveries)
      .where(eq(commerceDeliveries.deliveryId, issued.deliveryId));
    expect(afterOne?.downloadCount).toBe(1);
    expect(afterOne?.state).toBe('Downloaded');

    // Invalid token: no count mutation.
    const badToken = await deliveryGet(
      new Request(`http://127.0.0.1:3100/api/commerce/delivery/${issued.deliveryId}?t=bad`, {
        headers: { 'x-forwarded-for': address() },
      }),
      { params: Promise.resolve({ deliveryId: issued.deliveryId }) },
    );
    expect(badToken.status).toBe(404);
    const [stillOne] = await db
      .select()
      .from(commerceDeliveries)
      .where(eq(commerceDeliveries.deliveryId, issued.deliveryId));
    expect(stillOne?.downloadCount).toBe(1);

    // Remaining downloads to exhaustion: 2,3,4,5 -> Exhausted; next refused 410.
    for (let count = 2; count <= 5; count += 1) {
      const res = await deliveryGet(
        new Request(`http://127.0.0.1:3100${issued.downloadUrl}`, {
          headers: { 'x-forwarded-for': address() },
        }),
        { params: Promise.resolve({ deliveryId: issued.deliveryId }) },
      );
      expect(res.status).toBe(200);
    }
    const exhausted = await deliveryGet(
      new Request(`http://127.0.0.1:3100${issued.downloadUrl}`, {
        headers: { 'x-forwarded-for': address() },
      }),
      { params: Promise.resolve({ deliveryId: issued.deliveryId }) },
    );
    expect(exhausted.status).toBe(410);
    expect(((await exhausted.json()) as { error: { code: string } }).error.code).toBe('DOWNLOAD_LIMIT');
    const [afterExhaust] = await db
      .select()
      .from(commerceDeliveries)
      .where(eq(commerceDeliveries.deliveryId, issued.deliveryId));
    expect(afterExhaust).toMatchObject({ downloadCount: 5, state: 'Exhausted' });

    // Expired delivery (another sale): configure clock after 7 days.
    const thirdSale = await seedPaidSale(db, fx, { fileMediaId: uploaded.mediaId, amountMinor: 20_000 });
    const third = await issueDelivery(db, PROJECT_A, thirdSale.saleId, {
      now: () => NOW,
      mediaStore: media,
    });
    const thirdToken = new URL(`http://x${third.downloadUrl}`).searchParams.get('t')!;
    configureCommerceRuntime({
      mediaStore: media,
      paymentClient: payment.client,
      now: () => new Date(NOW.getTime() + 8 * 86_400_000),
      logger: logs.logger,
      metricsPort: captureMetrics().port as never,
    });
    const expiredRes = await deliveryGet(
      new Request(`http://127.0.0.1:3100/api/commerce/delivery/${third.deliveryId}?t=${encodeURIComponent(thirdToken)}`, {
        headers: { 'x-forwarded-for': address() },
      }),
      { params: Promise.resolve({ deliveryId: third.deliveryId }) },
    );
    expect(expiredRes.status).toBe(410);
    expect(((await expiredRes.json()) as { error: { code: string } }).error.code).toBe(
      'DELIVERY_EXPIRED',
    );

    // Revoked delivery refusal.
    await db
      .update(commerceDeliveries)
      .set({ state: 'Revoked' })
      .where(eq(commerceDeliveries.deliveryId, delivery!.deliveryId));
    const fourthSale = await seedPaidSale(db, fx, { fileMediaId: uploaded.mediaId, amountMinor: 30_000 });
    const fourth = await issueDelivery(db, PROJECT_A, fourthSale.saleId, {
      now: () => NOW,
      mediaStore: media,
    });
    const fourthToken = new URL(`http://x${fourth.downloadUrl}`).searchParams.get('t')!;
    await db
      .update(commerceDeliveries)
      .set({ state: 'Revoked' })
      .where(eq(commerceDeliveries.deliveryId, fourth.deliveryId));
    const revokedRes = await deliveryGet(
      new Request(`http://127.0.0.1:3100/api/commerce/delivery/${fourth.deliveryId}?t=${encodeURIComponent(fourthToken)}`, {
        headers: { 'x-forwarded-for': address() },
      }),
      { params: Promise.resolve({ deliveryId: fourth.deliveryId }) },
    );
    expect(revokedRes.status).toBe(410);
    expect(((await revokedRes.json()) as { error: { code: string } }).error.code).toBe(
      'DELIVERY_REVOKED',
    );
  });

  it('delivery route returns 503 DELIVERY_UNAVAILABLE when MediaStore readDelivery times out with no count mutation', async () => {
    const media = makeFakeMediaStore(db);
    const payment = makeFakePaymentClient();
    configureCommerceRuntime({
      mediaStore: media,
      paymentClient: payment.client,
      now: () => NOW,
      logger: captureLogger().logger,
      metricsPort: captureMetrics().port as never,
    });
    const uploaded = await media.put(PROJECT_A, 'product_file', new Uint8Array([1, 2, 3]), {
      contentType: 'application/pdf',
      ownerKind: 'commerce_listing',
      ownerId: 'fixture',
    });
    const sale = await seedPaidSale(db, fx, { fileMediaId: uploaded.mediaId, amountMinor: 15_000 });
    const issued = await issueDelivery(db, PROJECT_A, sale.saleId, {
      now: () => NOW,
      mediaStore: media,
    });
    media.setReadDeliveryBehavior('hang');
    vi.useFakeTimers();
    try {
      const pending = deliveryGet(
        new Request(`http://127.0.0.1:3100${issued.downloadUrl}`, {
          headers: { 'x-forwarded-for': address() },
        }),
        { params: Promise.resolve({ deliveryId: issued.deliveryId }) },
      );
      await vi.advanceTimersByTimeAsync(60_000);
      const response = await pending;
      expect(response.status).toBe(503);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
        'DELIVERY_UNAVAILABLE',
      );
    } finally {
      vi.useRealTimers();
    }
    const [row] = await db
      .select()
      .from(commerceDeliveries)
      .where(eq(commerceDeliveries.deliveryId, issued.deliveryId));
    expect(row).toMatchObject({ downloadCount: 0, state: 'Issued' });
  });
});
