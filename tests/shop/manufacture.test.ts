/**
 * Manufacture (u4-shop, plan Step 8, BR1.1, BR1.2, BR4.3).
 *
 * Five things must be true, and each is asserted against the rows rather than
 * against the function's opinion: a ready product has one file and one buy link;
 * a refused one is held and offers nothing; a file that cannot be served is held
 * with the sentence the owner reads; the price is the owner's or the ladder's,
 * never the model's; and one listing makes one product.
 */

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, openTestDb, NOW } from '../setup';
import type { Db } from '../../src/db/client';
import { activityEntries, linkTokens, products, queueItems, shopProducts } from '../../src/db/schema';
import {
  FILE_NOT_READY_SENTENCE,
  PRICE_LADDER,
  manufacture,
  resolvePrice,
} from '../../src/foundation/shop/manufacture';
import { readWhole, type ProductStore } from '../../src/foundation/shop/storage';
import { approvedListing, clearShop, testStore } from './fixtures';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearShop(db);
});

async function productRow(productId: string) {
  const [row] = await db.select().from(shopProducts).where(eq(shopProducts.productId, productId));
  return row ?? null;
}

describe('an approved listing becomes one product', () => {
  it('stores one file, records the product, and records the buy link through C6d', async () => {
    const listing = await approvedListing(db, NOW);
    const store = testStore();

    const result = await manufacture(db, { queueItemId: listing.queueItemId }, { store, now: NOW });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.state).toBe('ready');
    expect(result.value.pricePaise).toBe(PRICE_LADDER.prompt_pack);
    expect(result.value.priceSource).toBe('ladder');

    const product = await productRow(result.value.productId);
    expect(product?.state).toBe('ready');
    expect(product?.fileRef).not.toBeNull();
    expect(product?.fileBytes).toBeGreaterThan(0);

    // The file is really there, and it is a PDF.
    const bytes = await readWhole(store, product!.fileRef!);
    expect(bytes.ok).toBe(true);
    if (bytes.ok) {
      expect(new TextDecoder().decode(bytes.value.slice(0, 5))).toBe('%PDF-');
    }

    // C6d: the row the publish path reads, with the address the post carries.
    const [recorded] = await db.select().from(products).where(eq(products.queueItemId, listing.queueItemId));
    expect(recorded?.buyUrl).toContain('/go/');
    expect(recorded?.fileRef).toBe(product?.fileRef);
    expect(recorded?.guardrailPassed).toBe(true);

    // The token exists before any caption can name it (BR4.4).
    const [token] = await db.select().from(linkTokens).where(eq(linkTokens.queueItemId, listing.queueItemId));
    expect(token?.kind).toBe('buy');
    expect(recorded?.buyUrl).toContain(token!.token);

    // One activity line, in the owner's words.
    const lines = await db.select().from(activityEntries).where(eq(activityEntries.action, 'made'));
    expect(lines).toHaveLength(1);
    expect(lines[0]?.reason).toContain('ready to sell');

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, listing.queueItemId));
    expect(item?.state).toBe('approved');
  });

  it('makes one product for one listing, however often it is asked', async () => {
    const listing = await approvedListing(db, NOW);
    const store = testStore();
    const first = await manufacture(db, { queueItemId: listing.queueItemId }, { store, now: NOW });
    const second = await manufacture(db, { queueItemId: listing.queueItemId }, { store, now: NOW });

    expect(first.ok && first.value.state).toBe('ready');
    expect(second.ok && second.value.state).toBe('already');
    const rows = await db.select().from(shopProducts).where(eq(shopProducts.listingQueueItemId, listing.queueItemId));
    expect(rows).toHaveLength(1);
  });

  it('refuses a queue item that is not a listing', async () => {
    const [row] = await db
      .insert(queueItems)
      .values({ kind: 'post', state: 'approved', body: 'A post, not a product.' })
      .returning({ id: queueItems.queueItemId });
    const result = await manufacture(db, { queueItemId: row!.id }, { store: testStore(), now: NOW });
    expect(result.ok).toBe(false);
    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, row!.id));
    expect(item?.state).toBe('held');
  });

  it('answers a database that is down with one sentence instead of throwing', async () => {
    const listing = await approvedListing(db, NOW);
    const broken = new Proxy(db as unknown as Record<string, unknown>, {
      get(target, property) {
        if (property === 'select') {
          return () => {
            throw new Error('the database is gone');
          };
        }
        const value = target[property as string];
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    }) as unknown as Db;

    const result = await manufacture(broken, { queueItemId: listing.queueItemId }, { store: testStore(), now: NOW });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('DB_UNAVAILABLE');
  });
});

describe('a guardrail refusal offers nothing', () => {
  it('refuses the product, holds the listing, and records no buy link', async () => {
    const listing = await approvedListing(db, NOW, {
      body: 'Guaranteed income in one week, with no work at all.',
    });
    const result = await manufacture(db, { queueItemId: listing.queueItemId }, { store: testStore(), now: NOW });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.state).toBe('refused');

    const product = await productRow(result.value.productId);
    expect(product?.state).toBe('refused');
    expect(product?.refusalReason).not.toBeNull();
    expect(product?.fileRef).toBeNull();

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, listing.queueItemId));
    expect(item?.state).toBe('held');
    expect(item?.errorMessage).toContain('refused');

    const tokens = await db.select().from(linkTokens).where(eq(linkTokens.queueItemId, listing.queueItemId));
    expect(tokens).toHaveLength(0);
    const recorded = await db.select().from(products).where(eq(products.queueItemId, listing.queueItemId));
    expect(recorded).toHaveLength(0);
  });
});

describe('a file that cannot be served is never offered', () => {
  it('holds an empty file with the sentence the owner reads', async () => {
    const listing = await approvedListing(db, NOW, { body: '   ' });
    const result = await manufacture(db, { queueItemId: listing.queueItemId }, { store: testStore(), now: NOW });

    expect(result.ok).toBe(false);
    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, listing.queueItemId));
    expect(item?.state).toBe('held');
    expect(item?.errorMessage).toBe(FILE_NOT_READY_SENTENCE);
    const rows = await db.select().from(shopProducts).where(eq(shopProducts.listingQueueItemId, listing.queueItemId));
    expect(rows).toHaveLength(0);
  });

  it('holds when the store cannot write, and records no product', async () => {
    const listing = await approvedListing(db, NOW);
    const failing: ProductStore = {
      kind: 'local',
      put: async () => ({ ok: false, error: { code: 'FILE_STORE_FAILED', message: 'no', retryable: false } }),
      stat: async () => ({ ok: false, error: { code: 'FILE_MISSING', message: 'no', retryable: false } }),
      open: async () => ({ ok: false, error: { code: 'FILE_MISSING', message: 'no', retryable: false } }),
    };

    const result = await manufacture(db, { queueItemId: listing.queueItemId }, { store: failing, now: NOW });
    expect(result.ok).toBe(false);
    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, listing.queueItemId));
    expect(item?.state).toBe('held');
    expect(item?.errorMessage).toBe(FILE_NOT_READY_SENTENCE);
    expect(await db.select().from(shopProducts)).toHaveLength(0);
  });

  it('holds when the stored object comes back empty', async () => {
    const listing = await approvedListing(db, NOW);
    const empty: ProductStore = {
      ...testStore(),
      put: async ({ name }) => ({ ok: true, value: { fileRef: `r2://products/${name}`, bytes: 10 } }),
      stat: async () => ({ ok: true, value: { bytes: 0 } }),
    };
    const result = await manufacture(db, { queueItemId: listing.queueItemId }, { store: empty, now: NOW });
    expect(result.ok).toBe(false);
    expect(await db.select().from(shopProducts)).toHaveLength(0);
  });
});

describe('the price is the owner’s, or the ladder’s', () => {
  it('takes the price the owner typed', async () => {
    const listing = await approvedListing(db, NOW);
    const result = await manufacture(
      db,
      { queueItemId: listing.queueItemId, ownerPricePaise: 49_900 },
      { store: testStore(), now: NOW },
    );
    expect(result.ok && result.value.pricePaise).toBe(49_900);
    expect(result.ok && result.value.priceSource).toBe('owner');

    const [recorded] = await db.select().from(products).where(eq(products.queueItemId, listing.queueItemId));
    expect(recorded?.price).toBe(49_900);
  });

  it('uses the ladder rung for the format when the owner typed nothing', async () => {
    const cases = [
      { format: 'pdf_guide' as const, expects: 9_900 },
      { format: 'ebook' as const, expects: 19_900 },
      { format: 'prompt_pack' as const, expects: 29_900 },
      { format: 'course' as const, expects: 49_900 },
    ];
    for (const entry of cases) {
      const listing = await approvedListing(db, NOW, { format: entry.format });
      const result = await manufacture(db, { queueItemId: listing.queueItemId }, { store: testStore(), now: NOW });
      expect(result.ok && result.value.pricePaise, entry.format).toBe(entry.expects);
      expect(result.ok && result.value.priceSource).toBe('ladder');
    }
  });

  it('discards the price the draft proposed', async () => {
    // The listing carries 14900 (the model's idea); the ladder says 9900 for a pdf_guide.
    const listing = await approvedListing(db, NOW, { format: 'pdf_guide', price: 14_900 });
    const result = await manufacture(db, { queueItemId: listing.queueItemId }, { store: testStore(), now: NOW });
    expect(result.ok && result.value.pricePaise).toBe(9_900);
    expect(result.ok && result.value.priceSource).toBe('ladder');
  });

  it('falls back to the ladder for a price that is not whole rupees, or out of range', () => {
    expect(resolvePrice('ebook', 12_345)).toEqual({ pricePaise: 19_900, priceSource: 'ladder' });
    expect(resolvePrice('ebook', 0)).toEqual({ pricePaise: 19_900, priceSource: 'ladder' });
    expect(resolvePrice('ebook', 10_000_100)).toEqual({ pricePaise: 19_900, priceSource: 'ladder' });
    expect(resolvePrice('ebook', 100)).toEqual({ pricePaise: 100, priceSource: 'owner' });
    expect(resolvePrice('ebook', 10_000_000)).toEqual({ pricePaise: 10_000_000, priceSource: 'owner' });
    expect(resolvePrice('ebook', null)).toEqual({ pricePaise: 19_900, priceSource: 'ladder' });
  });
});
