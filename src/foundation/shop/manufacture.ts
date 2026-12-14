/**
 * One approved listing → one file (u4-shop, functional-spec §2, BR1.1, BR1.2, BR4.3).
 *
 * The order is the specification's, and it is not the order that would be
 * quickest: build → **guardrail on the finished product's text** → store →
 * verify it can be served → record the product → record the buy link. A product
 * that is refused, or whose file is missing or empty, is never offered: the
 * listing is held with one sentence and no buy link is recorded.
 *
 * Two rules are mechanical:
 *
 *   1. **The model never supplies a price.** The listing carries one from the
 *      draft, and it is discarded: the price is the owner's, or the ladder's
 *      (BR1.2). `resolvePrice` is the only place a price is decided.
 *   2. **One listing, one product.** A second call finds the first product and
 *      says so, so a retried trigger cannot manufacture a second file.
 */

import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { queueItems, type ProductFormatValue, type QueueItemRow } from '../../db/schema';
import { append } from '../chronicle/append';
import { check } from '../rules/check';
import { hold } from '../queue/sweep';
import { recordProduct } from '../queue/take';
import { failWith, ok, type Result } from '../../shared/result';
import { logger } from '../../shared/logger';
import { MAX_PRODUCT_BYTES, newFileName, productStoreFromEnv, type ProductStore } from './storage';
import { pdfText, renderPdf } from './pdf';
import { ensureBuyToken } from './links';
import { insertProduct, productByListing } from './store';

/** BR1.2's ladder, in paise. The four formats C6 and u3 also use. */
export const PRICE_LADDER: Record<ProductFormatValue, number> = {
  pdf_guide: 9_900,
  ebook: 19_900,
  prompt_pack: 29_900,
  course: 49_900,
};

export const MIN_PRICE_PAISE = 100;
export const MAX_PRICE_PAISE = 10_000_000;

/** The one sentence a listing carries when its file cannot be handed over. */
export const FILE_NOT_READY_SENTENCE = "The file isn't ready to sell";

export function money(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN')}`;
}

export type PriceChoice = { pricePaise: number; priceSource: 'ladder' | 'owner' };

/**
 * BR1.2: the owner's price when they typed one, the ladder rung otherwise.
 *
 * "A whole rupee amount between ₹1 and ₹100,000": whole rupees because the
 * amount is carried in paise and a fraction of a rupee is not a price anyone
 * typed. A price the model proposed is not an input here at all.
 */
export function resolvePrice(format: ProductFormatValue, ownerPricePaise?: number | null): PriceChoice {
  if (ownerPricePaise !== undefined && ownerPricePaise !== null) {
    const wholeRupees = Number.isInteger(ownerPricePaise) && ownerPricePaise % 100 === 0;
    if (wholeRupees && ownerPricePaise >= MIN_PRICE_PAISE && ownerPricePaise <= MAX_PRICE_PAISE) {
      return { pricePaise: ownerPricePaise, priceSource: 'owner' };
    }
  }
  return { pricePaise: PRICE_LADDER[format], priceSource: 'ladder' };
}

export type ManufactureInput = {
  queueItemId: string;
  /** Present only when the owner typed a price on the approval card. */
  ownerPricePaise?: number | null;
};

export type ManufactureDeps = {
  store?: ProductStore;
  now?: Date;
};

export type ManufactureOutcome = {
  productId: string;
  /** `already` means a product for this listing existed and nothing ran again. */
  state: 'ready' | 'refused' | 'held' | 'already';
  pricePaise: number;
  priceSource: 'ladder' | 'owner';
  /** The one sentence the card, the activity line and the log all carry. */
  sentence: string;
};

function refusalOf(listing: QueueItemRow): string | null {
  if (listing.kind !== 'listing') return 'Only a listing can become a product.';
  if (listing.listing === null || listing.listing === undefined) return 'This listing has no product detail yet.';
  const body = listing.listing.body.trim();
  const brief = listing.listing.brief.trim();
  const title = listing.listing.title.trim();
  if (title === '') return 'This listing has no title yet.';
  if (body === '') return FILE_NOT_READY_SENTENCE;
  if (brief === '') return FILE_NOT_READY_SENTENCE;
  return null;
}

/**
 * §2's seven steps, in order. Every early exit holds the listing with the
 * sentence the owner reads, and returns rather than throwing.
 */
export async function manufacture(
  db: Db,
  input: ManufactureInput,
  deps: ManufactureDeps = {},
): Promise<Result<ManufactureOutcome>> {
  const now = deps.now ?? new Date();
  const store = deps.store ?? productStoreFromEnv();

  // The one query in this function that is not already inside a `Result`: a
  // database that is down must answer with a sentence, not throw out of a
  // registered handler (finding: the unguarded select).
  let item: QueueItemRow | undefined;
  try {
    [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, input.queueItemId)).limit(1);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The listing could not be read. Try again in a moment.', true);
  }
  if (!item) return failWith('NOT_FOUND', 'That listing is no longer here.');

  // BR1.1: one approved listing, one product.
  const existing = await productByListing(db, item.queueItemId);
  if (!existing.ok) return existing;
  if (existing.value !== null) {
    return ok({
      productId: existing.value.productId,
      state: 'already',
      pricePaise: existing.value.pricePaise,
      priceSource: existing.value.priceSource,
      sentence: `'${existing.value.title}' was already made.`,
    });
  }

  const listing = item.listing;
  const refused = refusalOf(item);
  if (refused !== null) {
    await hold(db, { queueItemId: item.queueItemId, reason: refused, at: now });
    await append(db, {
      at: now,
      actor: 'ai',
      action: 'product_held',
      itemRef: item.queueItemId,
      reason: refused,
    });
    return failWith('REFUSED', refused);
  }
  if (listing === null || listing === undefined) {
    return failWith('REFUSED', 'This listing has no product detail yet.');
  }

  const price = resolvePrice(listing.format, input.ownerPricePaise);
  const productId = `prod_${randomUUID()}`;
  const footer = 'Made by AI Founder';

  // 1–2. The file, built in code from the listing's own words.
  let bytes: Uint8Array;
  try {
    bytes = renderPdf({ title: listing.title, body: listing.body, footer });
  } catch {
    await hold(db, { queueItemId: item.queueItemId, reason: FILE_NOT_READY_SENTENCE, at: now });
    return failWith('REFUSED', FILE_NOT_READY_SENTENCE);
  }

  // 3. The guardrail, on the finished product's text (BR1.1).
  const verdict = await check(
    db,
    {
      text: pdfText({ title: listing.title, body: listing.body, footer }),
      claims: item.claims,
      moment: 'product',
      subjectRef: item.queueItemId,
    },
    { now: () => now },
  );

  if (!verdict.ok) {
    const sentence = `The file was refused: ${verdict.plainReason}`;
    await insertProduct(db, {
      productId,
      listingQueueItemId: item.queueItemId,
      format: listing.format,
      title: listing.title,
      fileRef: null,
      fileBytes: null,
      pricePaise: price.pricePaise,
      priceSource: price.priceSource,
      state: 'refused',
      refusalReason: verdict.plainReason,
      manufacturedAt: now,
    });
    await hold(db, { queueItemId: item.queueItemId, reason: sentence, at: now });
    logger.warn('shop.manufacture.refused', { queueItemId: item.queueItemId, rule: verdict.rule });
    return ok({
      productId,
      state: 'refused',
      pricePaise: price.pricePaise,
      priceSource: price.priceSource,
      sentence,
    });
  }

  // 4–5. Stored under an opaque name, then read back to prove it can be served.
  const stored = await store.put({ name: newFileName(), bytes });
  if (!stored.ok) {
    await hold(db, { queueItemId: item.queueItemId, reason: FILE_NOT_READY_SENTENCE, at: now });
    logger.error('shop.manufacture.store_failed', { queueItemId: item.queueItemId, code: stored.error.code });
    return failWith(stored.error.code, FILE_NOT_READY_SENTENCE);
  }

  const served = await store.stat({ fileRef: stored.value.fileRef });
  if (!served.ok || served.value.bytes <= 0 || served.value.bytes > MAX_PRODUCT_BYTES) {
    await hold(db, { queueItemId: item.queueItemId, reason: FILE_NOT_READY_SENTENCE, at: now });
    logger.error('shop.manufacture.unservable', { queueItemId: item.queueItemId });
    return failWith('REFUSED', FILE_NOT_READY_SENTENCE);
  }

  const created = await insertProduct(db, {
    productId,
    listingQueueItemId: item.queueItemId,
    format: listing.format,
    title: listing.title,
    fileRef: stored.value.fileRef,
    fileBytes: served.value.bytes,
    pricePaise: price.pricePaise,
    priceSource: price.priceSource,
    state: 'ready',
    manufacturedAt: now,
  });
  if (!created.ok) return created;

  // 6. The buy link, so the publish path can find the address the post carries.
  const link = await ensureBuyToken(db, item.queueItemId);
  if (!link.ok) return link;

  const recorded = await recordProduct(db, {
    queueItemId: item.queueItemId,
    productId,
    fileRef: stored.value.fileRef,
    buyUrl: link.value.buyUrl,
    title: listing.title,
    format: listing.format,
    price: price.pricePaise,
    guardrailPassed: true,
  });
  if (!recorded.ok) {
    await hold(db, { queueItemId: item.queueItemId, reason: 'The product could not be recorded.', at: now });
    return recorded;
  }

  // 7. One activity line the owner can read.
  const sentence = `made '${listing.title}' at ${money(price.pricePaise)} — it’s ready to sell`;
  await append(db, {
    at: now,
    actor: 'ai',
    action: 'made',
    itemRef: item.queueItemId,
    reason: sentence,
  });
  logger.info('shop.manufacture.ready', {
    productId,
    queueItemId: item.queueItemId,
    pricePaise: price.pricePaise,
    priceSource: price.priceSource,
  });

  return ok({
    productId,
    state: 'ready',
    pricePaise: price.pricePaise,
    priceSource: price.priceSource,
    sentence,
  });
}
