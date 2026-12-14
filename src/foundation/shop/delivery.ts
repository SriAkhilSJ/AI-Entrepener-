/**
 * The delivery: a private link, four checks, and the fact that makes a sale
 * count (u4-shop, BR2.2, BR2.3, BR4.1, performance-design §4).
 *
 * The one thing that matters most here is the **delivery fact**. u1's fold counts
 * revenue only for a sale that also has a `kind: 'delivery'` fact, so a delivered
 * sale with no fact reads as zero money on every screen. The sale row therefore
 * carries `factPending` until that fact lands, and `retryPendingFacts` is what the
 * next read pass runs. A `paid_not_delivered` sale is **not** `factPending`: it
 * writes no delivery fact until it is delivered, which is exactly why a paid
 * customer with nothing to download never counts as revenue.
 *
 * The token: 128 bits from `crypto.randomBytes`, stored only as a SHA-256 hash,
 * good for 72 hours and five downloads (BR2.3).
 */

import { createHash, randomBytes } from 'node:crypto';
import type { Db, Tx } from '../../db/client';
import type { DeliveryRow, SaleRow, ShopProductRow } from '../../db/schema';
import { publishSaleFact } from '../facts/write';
import { append } from '../chronicle/append';
import { failWith, ok, type Result } from '../../shared/result';
import { logger } from '../../shared/logger';
import { MAX_PRODUCT_BYTES, productStoreFromEnv, type ProductStore } from './storage';
import { deliveryByTokenHash, insertDelivery, incrementDownloads, productById, saleById, setSaleState, salesAwaitingFact } from './store';

type Handle = Db | Tx;

export const DELIVERY_EXPIRY_MS = 72 * 60 * 60 * 1000;
export const MAX_DOWNLOADS = 5;

/** The sentences §6 names, word for word — and the way back when a link dies. */
export const DELIVERY_SENTENCES = {
  unknown: 'This link isn’t one I recognise.',
  notDelivered: "This order hasn't been delivered yet.",
  expired: 'This link has expired. Ask the seller to send a new one from their Sales screen.',
  used: 'This link has been used five times. Ask the seller to send a new one from their Sales screen.',
  fileMissing: 'This order needs attention — the file isn’t there. The owner has been shown it.',
} as const;

export function newDeliveryToken(): string {
  return randomBytes(16).toString('base64url');
}

/** SHA-256 of the token. The token itself is never stored (BR2.3). */
export function hashDeliveryToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** The order reference the buyer sees. Stable, and it names nothing about them. */
export function orderRefOf(saleId: string): string {
  return saleId.replaceAll('-', '').slice(0, 8).toUpperCase();
}

function saleFactInput(sale: SaleRow): Parameters<typeof publishSaleFact>[1] {
  return {
    eventId: `sale:${sale.saleId}`,
    kind: 'sale',
    saleId: sale.saleId,
    productRef: sale.productId,
    ...(sale.postRef === null ? {} : { postRef: sale.postRef }),
    platform: sale.provider,
    amount: sale.amountPaise,
    at: sale.paidAt,
  };
}

/** `kind: sale` — written once per sale, idempotent by its event id. */
export async function publishSaleFactFor(db: Handle, sale: SaleRow): Promise<Result<{ recorded: boolean }>> {
  return publishSaleFact(db, saleFactInput(sale));
}

export type FactsOutcome = {
  /** The sale fact is in the store (written now, or already there). */
  sale: boolean;
  /** The delivery fact is in the store, or none is owed yet. */
  delivery: boolean;
  /** Both facts this sale owes are present; the caller can clear `factPending`. */
  complete: boolean;
};

/**
 * Everything a sale owes the fold, in the order the fold needs it: the **sale**
 * fact first, then — only once the sale is delivered — the delivery fact.
 *
 * Idempotent by event id, so it is safe to run on a fresh delivery, on a webhook
 * replay, on the owner's one tap and on the retry pass. The caller clears
 * `factPending` only when this reports `complete`; a sale whose sale-fact write
 * failed is therefore repaired by the next pass instead of reading zero forever
 * (finding: a lost sale fact zeroes a delivered sale).
 */
export async function ensureSaleFacts(db: Handle, sale: SaleRow): Promise<Result<FactsOutcome>> {
  const saleFact = await publishSaleFactFor(db, sale);
  if (!saleFact.ok) return saleFact;

  if (sale.state !== 'delivered') {
    return ok({ sale: true, delivery: false, complete: true });
  }

  const deliveryFact = await publishDeliveryFact(db, sale);
  if (!deliveryFact.ok) return deliveryFact;
  return ok({ sale: true, delivery: true, complete: true });
}

/**
 * `kind: delivery` — the fact u1's fold needs before a sale is revenue. The
 * amount is zero: the money is the sale's, this is the handover.
 *
 * The instant is chosen here, once, and it is **strictly after the sale fact**:
 * u1's fold orders by `at` alone, so two facts written in the same millisecond
 * can be read with the delivery first — and a delivery for a sale the fold has
 * not seen yet is discarded, which would make a delivered sale read zero. One
 * millisecond is enough to make the order true rather than lucky.
 */
export function deliveryFactAt(sale: SaleRow): Date {
  const delivered = sale.deliveredAt ?? sale.paidAt;
  return new Date(Math.max(delivered.getTime(), sale.paidAt.getTime() + 1));
}

export async function publishDeliveryFact(
  db: Handle,
  sale: SaleRow,
): Promise<Result<{ recorded: boolean }>> {
  return publishSaleFact(db, {
    eventId: `delivery:${sale.saleId}`,
    kind: 'delivery',
    saleId: sale.saleId,
    productRef: sale.productId,
    ...(sale.postRef === null ? {} : { postRef: sale.postRef }),
    platform: sale.provider,
    amount: 0,
    deliveryState: 'delivered',
    at: deliveryFactAt(sale),
  });
}

export type DeliveryCheck =
  | {
      ok: true;
      delivery: DeliveryRow;
      sale: SaleRow;
      product: ShopProductRow;
      title: string;
      orderRef: string;
    }
  | { ok: false; code: string; sentence: string };

/**
 * §6's four checks, in the order the specification lists them: recognised, then
 * delivered, then unexpired, then within the download count. Each failure names
 * itself — never "not found" for a link that merely expired.
 */
export async function checkDelivery(
  db: Handle,
  input: { token: string; now: Date },
): Promise<Result<DeliveryCheck>> {
  if (input.token.trim() === '') {
    return ok({ ok: false, code: 'LINK_UNKNOWN', sentence: DELIVERY_SENTENCES.unknown });
  }

  const delivery = await deliveryByTokenHash(db, hashDeliveryToken(input.token));
  if (!delivery.ok) return delivery;
  if (delivery.value === null) {
    return ok({ ok: false, code: 'LINK_UNKNOWN', sentence: DELIVERY_SENTENCES.unknown });
  }

  const sale = await saleById(db, delivery.value.saleId);
  if (!sale.ok) return sale;
  if (sale.value === null) {
    return ok({ ok: false, code: 'LINK_UNKNOWN', sentence: DELIVERY_SENTENCES.unknown });
  }

  if (sale.value.state !== 'delivered') {
    return ok({ ok: false, code: 'NOT_DELIVERED', sentence: DELIVERY_SENTENCES.notDelivered });
  }

  if (delivery.value.expiresAt.getTime() <= input.now.getTime()) {
    return ok({ ok: false, code: 'LINK_EXPIRED', sentence: DELIVERY_SENTENCES.expired });
  }

  if (delivery.value.downloads >= delivery.value.maxDownloads) {
    return ok({ ok: false, code: 'LINK_USED', sentence: DELIVERY_SENTENCES.used });
  }

  const product = await productById(db, sale.value.productId);
  if (!product.ok) return product;
  if (product.value === null) {
    return ok({ ok: false, code: 'FILE_MISSING', sentence: DELIVERY_SENTENCES.fileMissing });
  }

  return ok({
    ok: true,
    delivery: delivery.value,
    sale: sale.value,
    product: product.value,
    title: product.value.title,
    orderRef: orderRefOf(sale.value.saleId),
  });
}

export type DeliveredOutcome = {
  /**
   * `reissued` is a delivered sale whose buyer was sent a **new** link: the old
   * row stays where it is, and the new token is a fresh 72 hours and five
   * downloads (finding 3 — an expired link must not be a dead end).
   */
  state: 'delivered' | 'paid_not_delivered' | 'reissued' | 'refunded';
  token: string | null;
  deliveryId: string | null;
  expiresAt: Date | null;
  sentence: string;
};

/**
 * The handover, from a confirmed payment or from the owner's one tap.
 *
 * Every delivery mints a fresh token: only the hash is stored, so a re-delivery
 * cannot recover the old link — and "ask for a new one" is exactly this path.
 * A sale that is already delivered is not re-delivered; it is **re-sent**, which
 * mints a new link beside the old one and writes no second sale or fact.
 */
export async function deliverSale(
  db: Db,
  input: { saleId: string; now?: Date },
  deps: { store?: ProductStore } = {},
): Promise<Result<DeliveredOutcome>> {
  const now = input.now ?? new Date();
  const store = deps.store ?? productStoreFromEnv();

  const sale = await saleById(db, input.saleId);
  if (!sale.ok) return sale;
  if (sale.value === null) return failWith('NOT_FOUND', 'That order is no longer here.');

  if (sale.value.state === 'refunded') {
    return ok({
      state: 'refunded',
      token: null,
      deliveryId: null,
      expiresAt: null,
      sentence: 'That order was refunded, so nothing is delivered.',
    });
  }

  const product = await productById(db, sale.value.productId);
  if (!product.ok) return product;
  const servable = await servableFile(store, product.value ?? null);

  // Already delivered: this is a re-send, not a second delivery. A sale that
  // counts is never un-counted because a file went missing afterwards.
  if (sale.value.state === 'delivered') {
    if (!servable.ok) {
      return failWith('FILE_MISSING', 'That order’s file isn’t there right now, so there is nothing new to send.');
    }
    // Every path that hands anything over also makes sure both facts are there.
    const facts = await ensureSaleFacts(db, sale.value);
    if (!facts.ok) return facts;
    if (facts.value.complete) await setSaleState(db, sale.value.saleId, { state: 'delivered', factPending: false });

    const resentToken = newDeliveryToken();
    const resentExpiry = new Date(now.getTime() + DELIVERY_EXPIRY_MS);
    const resent = await insertDelivery(db, {
      saleId: sale.value.saleId,
      tokenHash: hashDeliveryToken(resentToken),
      expiresAt: resentExpiry,
    });
    if (!resent.ok) return resent;
    await append(db, {
      at: now,
      actor: 'owner',
      action: 'link_resent',
      itemRef: sale.value.saleId,
      reason: 'A new download link was made for an order that was already delivered.',
    });
    logger.info('shop.delivery.resent', { saleId: sale.value.saleId, deliveryId: resent.value.deliveryId });
    return ok({
      state: 'reissued',
      token: resentToken,
      deliveryId: resent.value.deliveryId,
      expiresAt: resentExpiry,
      sentence: 'A new link is ready — 72 hours, five downloads.',
    });
  }

  if (!servable.ok) {
    await setSaleState(db, sale.value.saleId, { state: 'paid_not_delivered' });
    // The sale fact is still owed even though the handover failed; the retry pass
    // finishes it if this write does not land.
    const facts = await ensureSaleFacts(db, { ...sale.value, state: 'paid_not_delivered' });
    if (facts.ok && facts.value.complete) {
      await setSaleState(db, sale.value.saleId, { state: 'paid_not_delivered', factPending: false });
    }
    await append(db, {
      at: now,
      actor: 'system',
      action: 'delivery_failed',
      itemRef: sale.value.saleId,
      reason: 'A paid order could not be delivered. The owner can deliver it from the Sales screen.',
    });
    logger.error('shop.delivery.failed', { saleId: sale.value.saleId, reason: servable.code });
    return ok({
      state: 'paid_not_delivered',
      token: null,
      deliveryId: null,
      expiresAt: null,
      sentence: 'The money arrived, but the file could not be handed over.',
    });
  }

  const token = newDeliveryToken();
  const expiresAt = new Date(now.getTime() + DELIVERY_EXPIRY_MS);
  const delivery = await insertDelivery(db, { saleId: sale.value.saleId, tokenHash: hashDeliveryToken(token), expiresAt });
  if (!delivery.ok) return delivery;

  // The sale counts from here. Both facts are written before the flag clears, and
  // the sale fact goes first: the fold ignores a delivery it cannot attach to a sale.
  await setSaleState(db, sale.value.saleId, { state: 'delivered', deliveredAt: now, factPending: true });
  const deliveredSale: SaleRow = { ...sale.value, state: 'delivered', deliveredAt: now };
  const facts = await ensureSaleFacts(db, deliveredSale);
  if (!facts.ok) {
    logger.warn('shop.delivery.fact_pending', { saleId: sale.value.saleId, code: facts.error.code });
  } else if (facts.value.complete) {
    await setSaleState(db, sale.value.saleId, { state: 'delivered', factPending: false });
  }

  logger.info('shop.sale.recorded', {
    saleId: sale.value.saleId,
    productId: sale.value.productId,
    amountPaise: sale.value.amountPaise,
    delivered: true,
  });

  return ok({
    state: 'delivered',
    token,
    deliveryId: delivery.value.deliveryId,
    expiresAt,
    sentence: 'It’s delivered — the download link is ready.',
  });
}

type Servable = { ok: true; fileRef: string; bytes: number } | { ok: false; code: string };

/** BR4.3's check, applied at handover as well as at manufacture. */
async function servableFile(store: ProductStore, product: ShopProductRow | null): Promise<Servable> {
  if (product === null || product.fileRef === null) return { ok: false, code: 'FILE_MISSING' };
  const stat = await store.stat({ fileRef: product.fileRef });
  if (!stat.ok) return { ok: false, code: stat.error.code };
  if (stat.value.bytes <= 0 || stat.value.bytes > MAX_PRODUCT_BYTES) return { ok: false, code: 'FILE_INVALID' };
  return { ok: true, fileRef: product.fileRef, bytes: stat.value.bytes };
}

/**
 * The one retry a read pass needs (performance-design §4): every sale whose facts
 * are not confirmed complete has them written — sale fact first, delivery fact
 * second — and the flag cleared. Idempotent by the facts' event ids, so running it
 * twice costs reads and no writes.
 */
export async function retryPendingFacts(db: Db, now = new Date()): Promise<Result<{ retried: number }>> {
  const pending = await salesAwaitingFact(db);
  if (!pending.ok) return pending;

  let retried = 0;
  for (const sale of pending.value) {
    const facts = await ensureSaleFacts(db, sale);
    if (!facts.ok || !facts.value.complete) continue;
    await setSaleState(db, sale.saleId, { state: sale.state, factPending: false });
    retried += 1;
  }
  if (retried > 0) logger.info('shop.delivery.facts_retried', { retried, at: now.toISOString() });
  return ok({ retried });
}

export type StreamedDelivery = {
  body: ReadableStream<Uint8Array>;
  size: number;
  title: string;
  orderRef: string;
  filename: string;
  downloads: number;
  maxDownloads: number;
};

/**
 * §6's last line: stream the file through the app, count the download, and never
 * hand the browser a storage address.
 *
 * The count moves on the **first byte the reader pulls**, not when this function
 * returns: a stream that is fetched and abandoned (a cancelled tab, a HEAD-style
 * probe, a client that closes the socket) must not spend one of the five. The
 * number this returns is therefore the count *including* the download that is
 * about to start — the check above has already proved there is room for it.
 */
export async function streamDelivery(
  db: Db,
  input: { token: string; now?: Date },
  deps: { store?: ProductStore } = {},
): Promise<Result<StreamedDelivery>> {
  const now = input.now ?? new Date();
  const store = deps.store ?? productStoreFromEnv();

  const checked = await checkDelivery(db, { token: input.token, now });
  if (!checked.ok) return checked;
  if (!checked.value.ok) return failWith(checked.value.code, checked.value.sentence);

  const { delivery, product, title, orderRef } = checked.value;
  if (product.fileRef === null) return failWith('FILE_MISSING', DELIVERY_SENTENCES.fileMissing);

  const opened = await store.open({ fileRef: product.fileRef });
  if (!opened.ok) {
    logger.error('shop.download.failed', { deliveryId: delivery.deliveryId, code: opened.error.code });
    return failWith('FILE_MISSING', DELIVERY_SENTENCES.fileMissing);
  }

  const reader = opened.value.body.getReader();
  let counted = false;
  // `highWaterMark: 0`: nothing is pulled — and so nothing is counted — until a
  // reader actually asks for a byte. With the default, the stream starts pulling
  // the moment it is constructed, which is exactly the bug this guards.
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!counted) {
        counted = true;
        const incremented = await incrementDownloads(db, delivery.deliveryId);
        if (!incremented.ok) {
          controller.error(new Error(incremented.error.message));
          return;
        }
        logger.info('shop.download', { deliveryId: delivery.deliveryId, count: incremented.value.downloads });
      }
      const next = await reader.read();
      if (next.done) {
        controller.close();
        return;
      }
      controller.enqueue(next.value);
    },
    async cancel(reason) {
      await reader.cancel(reason);
    },
  }, { highWaterMark: 0 });

  return ok({
    body,
    size: opened.value.size,
    title,
    orderRef,
    filename: `${title.replaceAll(/[^A-Za-z0-9]+/g, '-').replaceAll(/^-|-$/g, '').toLowerCase() || 'product'}.pdf`,
    downloads: delivery.downloads + 1,
    maxDownloads: delivery.maxDownloads,
  });
}
