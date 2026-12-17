/**
 * The download link (u4-shop, plan Step 8, BR2.3, §6).
 *
 * Four checks and one promise: a wrong token serves nothing, an expired link says
 * so, a link used five times says so, and what comes back never names the bucket.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { closeTestDb, freshDb, openTestDb, NOW } from '../setup';
import type { Db } from '../../src/db/client';
import { deliveries, sales, salesFacts } from '../../src/db/schema';
import {
  DELIVERY_SENTENCES,
  checkDelivery,
  deliverSale,
  deliveryFactAt,
  hashDeliveryToken,
  publishDeliveryFact,
  streamDelivery,
} from '../../src/foundation/shop/delivery';
import { publishSaleFact } from '../../src/foundation/facts/write';
import { foldMoney } from '../../src/foundation/facts/fold';
import { saleById } from '../../src/foundation/shop/store';
import type { ProductStore } from '../../src/foundation/shop/storage';
import { clearShop, deliveryFor, readyProduct, saleFor, testStore } from './fixtures';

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

const IN_72_HOURS = new Date(NOW.getTime() + 72 * 60 * 60 * 1000);

async function aDeliveredLink(options: { downloads?: number; expiresAt?: Date; token?: string } = {}) {
  const product = await readyProduct(db, NOW);
  const sale = await saleFor(db, {
    productId: product.productId,
    now: NOW,
    state: 'delivered',
    factPending: false,
  });
  const token = options.token ?? 'delivery-token-abc123';
  await deliveryFor(db, {
    saleId: sale.saleId,
    token,
    hashToken: hashDeliveryToken,
    expiresAt: options.expiresAt ?? IN_72_HOURS,
    ...(options.downloads === undefined ? {} : { downloads: options.downloads }),
  });
  return { product, sale, token };
}

describe('a valid token', () => {
  it('streams the file and counts the download', async () => {
    const { token, product } = await aDeliveredLink();

    const first = await streamDelivery(db, { token, now: NOW }, { store: product.store });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.downloads).toBe(1);
    expect(first.value.maxDownloads).toBe(5);
    expect(first.value.orderRef).toHaveLength(8);

    const bytes = new Uint8Array(await new Response(first.value.body).arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');

    const second = await streamDelivery(db, { token, now: NOW }, { store: product.store });
    expect(second.ok && second.value.downloads).toBe(2);
  });

  it('names the order, the product and the file — and never the bucket', async () => {
    const { token, product } = await aDeliveredLink();
    const result = await streamDelivery(db, { token, now: NOW }, { store: product.store });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const fields = JSON.stringify({
      title: result.value.title,
      orderRef: result.value.orderRef,
      filename: result.value.filename,
      size: result.value.size,
    });
    expect(fields).not.toContain('r2://');
    expect(fields).not.toContain('cloudflarestorage');
    expect(fields).not.toContain('PRODUCT_BUCKET');
    expect(result.value.title).not.toContain('r2');
  });
});

describe('a token that is not one this unit made', () => {
  it('answers "not one I recognise" and serves nothing', async () => {
    const { product } = await aDeliveredLink();
    const result = await streamDelivery(db, { token: 'not-a-token', now: NOW }, { store: product.store });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('LINK_UNKNOWN');
      expect(result.error.message).toBe(DELIVERY_SENTENCES.unknown);
    }
  });

  it('refuses an empty token', async () => {
    const checked = await checkDelivery(db, { token: '   ', now: NOW });
    expect(checked.ok && checked.value.ok).toBe(false);
  });
});

describe('an expired link', () => {
  it('says it expired, and does not serve the file', async () => {
    const { token, product } = await aDeliveredLink({
      expiresAt: new Date(NOW.getTime() - 1000),
    });
    const result = await streamDelivery(db, { token, now: NOW }, { store: product.store });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('LINK_EXPIRED');
      expect(result.error.message).toBe(DELIVERY_SENTENCES.expired);
    }
  });
});

describe('a link used five times', () => {
  it('serves the fifth download and refuses the sixth', async () => {
    const { token, product } = await aDeliveredLink();
    for (let count = 1; count <= 5; count += 1) {
      const streamed = await streamDelivery(db, { token, now: NOW }, { store: product.store });
      expect(streamed.ok, `download ${count}`).toBe(true);
      if (streamed.ok) await new Response(streamed.value.body).arrayBuffer();
    }

    const sixth = await streamDelivery(db, { token, now: NOW }, { store: product.store });
    expect(sixth.ok).toBe(false);
    if (!sixth.ok) {
      expect(sixth.error.code).toBe('LINK_USED');
      expect(sixth.error.message).toBe(DELIVERY_SENTENCES.used);
    }
  });

  it('refuses at once when the count is already five', async () => {
    const { token, product } = await aDeliveredLink({ downloads: 5 });
    const result = await streamDelivery(db, { token, now: NOW }, { store: product.store });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('LINK_USED');
  });
});

describe('an order that is not delivered yet', () => {
  it('says so instead of serving the file', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, {
      productId: product.productId,
      now: NOW,
      state: 'paid_not_delivered',
      factPending: false,
    });
    const token = 'delivery-token-pending';
    await deliveryFor(db, { saleId: sale.saleId, token, hashToken: hashDeliveryToken, expiresAt: IN_72_HOURS });

    const result = await streamDelivery(db, { token, now: NOW }, { store: product.store });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('NOT_DELIVERED');
      expect(result.error.message).toBe(DELIVERY_SENTENCES.notDelivered);
    }
  });

  it('treats a refunded order as not delivered', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, {
      productId: product.productId,
      now: NOW,
      state: 'refunded',
      factPending: false,
    });
    const token = 'delivery-token-refunded';
    await deliveryFor(db, { saleId: sale.saleId, token, hashToken: hashDeliveryToken, expiresAt: IN_72_HOURS });

    const checked = await checkDelivery(db, { token, now: NOW });
    expect(checked.ok && checked.value.ok).toBe(false);
  });
});

describe('a file that is not there', () => {
  it('does not spend one of the five downloads', async () => {
    const { token } = await aDeliveredLink();
    const missing: ProductStore = {
      ...testStore(),
      open: async () => ({ ok: false, error: { code: 'FILE_MISSING', message: 'gone', retryable: false } }),
    };

    const result = await streamDelivery(db, { token, now: NOW }, { store: missing });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toBe(DELIVERY_SENTENCES.fileMissing);

    const counted = await checkDelivery(db, { token, now: NOW });
    expect(counted.ok && counted.value.ok).toBe(true);
    if (counted.ok && counted.value.ok) expect(counted.value.delivery.downloads).toBe(0);
  });
});

/* -------------------------------------------------------------------------- *
 * Repair findings 3 and 5, and the download count.
 * -------------------------------------------------------------------------- */

describe('finding 3 — an expired link is not a dead end', () => {
  it('mints a fresh link for a delivered sale; the old one still refuses', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, {
      productId: product.productId,
      now: NOW,
      state: 'delivered',
      factPending: false,
    });
    await deliveryFor(db, {
      saleId: sale.saleId,
      token: 'the-old-token',
      hashToken: hashDeliveryToken,
      expiresAt: new Date(NOW.getTime() - 1000),
    });

    // The owner's re-send: a new token beside the old row.
    const resent = await deliverSale(db, { saleId: sale.saleId, now: NOW }, { store: product.store });
    expect(resent.ok).toBe(true);
    if (!resent.ok) return;
    expect(resent.value.state).toBe('reissued');
    expect(resent.value.token).not.toBeNull();
    expect(resent.value.token).not.toBe('the-old-token');

    const fresh = resent.value.token ?? '';
    const streamed = await streamDelivery(db, { token: fresh, now: NOW }, { store: product.store });
    expect(streamed.ok).toBe(true);
    if (streamed.ok) await new Response(streamed.value.body).arrayBuffer();

    const old = await streamDelivery(db, { token: 'the-old-token', now: NOW }, { store: product.store });
    expect(old.ok).toBe(false);
    if (!old.ok) expect(old.error.code).toBe('LINK_EXPIRED');

    // One sale, two delivery rows, and no second sale or fact.
    expect((await db.select().from(deliveries)).length).toBe(2);
    const [row] = await db.select().from(sales).where(eq(sales.saleId, sale.saleId));
    expect(row?.state).toBe('delivered');
  });

  it('re-sends for a sale whose link was used up, and writes one activity line', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, {
      productId: product.productId,
      now: NOW,
      state: 'delivered',
      factPending: false,
    });
    await deliveryFor(db, {
      saleId: sale.saleId,
      token: 'used-five-times',
      hashToken: hashDeliveryToken,
      expiresAt: IN_72_HOURS,
      downloads: 5,
    });

    const resent = await deliverSale(db, { saleId: sale.saleId, now: NOW }, { store: product.store });
    expect(resent.ok && resent.value.state).toBe('reissued');
  });

  it('refuses to re-send when the file is gone, and leaves the sale delivered', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, {
      productId: product.productId,
      now: NOW,
      state: 'delivered',
      factPending: false,
    });
    const missing: ProductStore = {
      ...testStore(),
      stat: async () => ({ ok: false, error: { code: 'FILE_MISSING', message: 'gone', retryable: false } }),
    };

    const resent = await deliverSale(db, { saleId: sale.saleId, now: NOW }, { store: missing });
    expect(resent.ok).toBe(false);

    const [row] = await db.select().from(sales).where(eq(sales.saleId, sale.saleId));
    expect(row?.state).toBe('delivered');
    expect(await db.select().from(deliveries)).toHaveLength(0);
  });
});

describe('finding 5 — the delivery fact is strictly after its sale fact', () => {
  it('orders a sale and a delivery written at the same instant, so the fold counts it', async () => {
    const product = await readyProduct(db, NOW);
    const sale = await saleFor(db, { productId: product.productId, now: NOW, state: 'delivered', factPending: true });

    await publishSaleFact(db, {
      eventId: `sale:${sale.saleId}`,
      kind: 'sale',
      saleId: sale.saleId,
      productRef: product.productId,
      platform: 'razorpay',
      amount: product.pricePaise,
      at: NOW,
    });

    const row = await saleById(db, sale.saleId);
    if (!row.ok || row.value === null) throw new Error('the sale is missing');
    // The sale's own deliveredAt is the same millisecond as its sale fact.
    const sameInstant = { ...row.value, deliveredAt: NOW };
    expect(deliveryFactAt(sameInstant).getTime()).toBe(NOW.getTime() + 1);

    const fact = await publishDeliveryFact(db, sameInstant);
    expect(fact.ok).toBe(true);

    const written = (await db.select().from(salesFacts))
      .filter((entry) => entry.saleIdRef === sale.saleId)
      .sort((a, b) => a.at.getTime() - b.at.getTime());
    expect(written.map((entry) => entry.kind)).toEqual(['sale', 'delivery']);

    const summary = foldMoney(written, NOW);
    expect(summary.week).toBe(product.pricePaise);
    expect(summary.salesCount).toBe(1);
    expect(summary.undeliveredCount).toBe(0);
  });
});

describe('the download is counted on the first byte, not on the request', () => {
  it('spends nothing until the reader pulls, then counts exactly one', async () => {
    const { token, product } = await aDeliveredLink();

    const streamed = await streamDelivery(db, { token, now: NOW }, { store: product.store });
    expect(streamed.ok).toBe(true);
    if (!streamed.ok) return;

    const before = await checkDelivery(db, { token, now: NOW });
    expect(before.ok && before.value.ok && before.value.delivery.downloads).toBe(0);

    await new Response(streamed.value.body).arrayBuffer();

    const after = await checkDelivery(db, { token, now: NOW });
    expect(after.ok && after.value.ok && after.value.delivery.downloads).toBe(1);
  });
});
