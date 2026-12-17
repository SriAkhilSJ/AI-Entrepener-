/**
 * The shop's fixtures (u4-shop, plan Step 2).
 *
 * A product, a sale, a delivery and a click-out — built through the unit's own
 * code where that code is the thing under test (a product comes from
 * `manufacture`), and inserted directly where only the row matters (a sale that
 * a webhook test must *not* create).
 *
 * The product store is the local one, under `test-results/product-store` — the
 * same directory `tests/setup.ts` puts in `PRODUCT_STORE_DIR`, so a route that
 * reads `productStoreFromEnv()` finds the file the fixtures wrote. The suite
 * needs no bucket, no credential and no network, and the directory is already
 * ignored by the repository.
 */

import { eq, sql } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { decisions, queueItems, sales, deliveries, linkTokens, clickOuts } from '../../src/db/schema';
import type { ProductFormatValue } from '../../src/db/schema';
import { manufacture } from '../../src/foundation/shop/manufacture';
import { createLocalProductStore, type ProductStore } from '../../src/foundation/shop/storage';

export const TEST_STORE_DIR = 'test-results/product-store';

export function testStore(): ProductStore {
  return createLocalProductStore(TEST_STORE_DIR);
}

/**
 * Belt and braces over `reset()`: `click_out` and `shop_orphan` carry no foreign
 * key to `queue_item`, so a cascade from u1's truncate does not reach them.
 */
export async function clearShop(db: Db): Promise<void> {
  await db.execute(
    sql`TRUNCATE TABLE shop_product, sale, delivery, link_token, click_out, refund, shop_orphan CASCADE`,
  );
}

export type ListingFixture = {
  queueItemId: string;
  format: ProductFormatValue;
  title: string;
  pricePaise: number;
};

/**
 * An approved listing as u3 leaves one: a `listing` queue row in state `approved`
 * with the payload the manufacture step reads, and the approval decision that
 * makes it real.
 */
export async function approvedListing(
  db: Db,
  now: Date,
  options: {
    format?: ProductFormatValue;
    title?: string;
    price?: number;
    body?: string;
    brief?: string;
    claims?: { text: string; sourceRef: string }[];
    state?: 'approved' | 'publishing' | 'waiting';
  } = {},
): Promise<ListingFixture> {
  const format = options.format ?? 'prompt_pack';
  const title = options.title ?? 'The Friday Invoice Kit';
  const price = options.price ?? 29_900;
  const body = options.body ?? 'Three invoice templates plus the Friday routine, written out.';
  const brief = options.brief ?? 'Templates and the routine for freelancers who hate invoicing.';

  const [row] = await db
    .insert(queueItems)
    .values({
      kind: 'listing',
      state: options.state ?? 'approved',
      body,
      hashtags: ['#template'],
      listing: { format, title, price, brief, body, caption: 'The invoice kit. Link in bio.' },
      claims: options.claims ?? [],
    })
    .returning({ id: queueItems.queueItemId });

  const queueItemId = row!.id;

  if ((options.state ?? 'approved') === 'approved') {
    await db.insert(decisions).values({
      queueItemId,
      action: 'approve',
      actor: 'owner',
      body,
      scheduledFor: now,
      decidedAt: new Date(now.getTime() - 60_000),
    });
  }

  return { queueItemId, format, title, pricePaise: price };
}

/** A listing manufactured through the real code path. */
export async function readyProduct(
  db: Db,
  now: Date,
  options: { format?: ProductFormatValue; title?: string; ownerPricePaise?: number | null } = {},
): Promise<{ queueItemId: string; productId: string; title: string; pricePaise: number; token: string; store: ProductStore }> {
  const listing = await approvedListing(db, now, {
    ...(options.format === undefined ? {} : { format: options.format }),
    ...(options.title === undefined ? {} : { title: options.title }),
  });
  const store = testStore();
  const result = await manufacture(
    db,
    { queueItemId: listing.queueItemId, ownerPricePaise: options.ownerPricePaise ?? null },
    { store, now },
  );
  if (!result.ok) throw new Error(`manufacture failed: ${result.error.message}`);

  const [token] = await db
    .select({ token: linkTokens.token })
    .from(linkTokens)
    .where(eq(linkTokens.queueItemId, listing.queueItemId))
    .limit(1);
  if (token === undefined) throw new Error('manufacture recorded no buy token');

  return {
    queueItemId: listing.queueItemId,
    productId: result.value.productId,
    title: listing.title,
    pricePaise: result.value.pricePaise,
    token: token.token,
    store,
  };
}

export type SaleFixture = {
  saleId: string;
  providerPaymentId: string;
  productId: string;
};

export async function saleFor(
  db: Db,
  input: {
    productId: string;
    now: Date;
    providerPaymentId?: string;
    state?: 'paid' | 'delivered' | 'paid_not_delivered' | 'refunded';
    amountPaise?: number;
    postRef?: string | null;
    factPending?: boolean;
  },
): Promise<SaleFixture> {
  const providerPaymentId = input.providerPaymentId ?? `pay_${Math.random().toString(16).slice(2, 12)}`;
  const state = input.state ?? 'paid';
  const [row] = await db
    .insert(sales)
    .values({
      providerPaymentId,
      productId: input.productId,
      amountPaise: input.amountPaise ?? 29_900,
      currency: 'INR',
      buyerRef: 'r•••@example.com',
      postRef: input.postRef ?? null,
      state,
      factPending: input.factPending ?? true,
      paidAt: input.now,
      ...(state === 'delivered' ? { deliveredAt: input.now } : {}),
    })
    .returning({ saleId: sales.saleId });
  return { saleId: row!.saleId, providerPaymentId, productId: input.productId };
}

/** A delivery row for a sale, with the token already hashed. */
export async function deliveryFor(
  db: Db,
  input: { saleId: string; token: string; hashToken: (token: string) => string; expiresAt: Date; downloads?: number },
): Promise<{ deliveryId: string }> {
  const [row] = await db
    .insert(deliveries)
    .values({
      saleId: input.saleId,
      tokenHash: input.hashToken(input.token),
      expiresAt: input.expiresAt,
      downloads: input.downloads ?? 0,
    })
    .returning({ deliveryId: deliveries.deliveryId });
  return { deliveryId: row!.deliveryId };
}

/** A buy token for a listing, inserted directly (manufacture's own path is tested separately). */
export async function buyTokenFor(db: Db, queueItemId: string, token: string): Promise<void> {
  await db.insert(linkTokens).values({ token, kind: 'buy', queueItemId });
}

/** An affiliate token with its stored https destination. */
export async function affiliateTokenFor(
  db: Db,
  input: { token: string; targetUrl: string; platform?: string; queueItemId?: string | null },
): Promise<void> {
  await db.insert(linkTokens).values({
    token: input.token,
    kind: 'affiliate',
    targetUrl: input.targetUrl,
    platform: input.platform ?? 'amazon',
    queueItemId: input.queueItemId ?? null,
  });
}

export async function clickOutCount(db: Db): Promise<number> {
  const rows = await db.select({ id: clickOuts.clickOutId }).from(clickOuts);
  return rows.length;
}
