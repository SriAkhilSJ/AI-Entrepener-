/**
 * The shop's own rows (u4-shop, plan Step 5).
 *
 * One place that reads and writes `shop_product`, `sale`, `delivery`,
 * `link_token`, `click_out`, `refund` and the orphan record. Nothing here makes
 * a decision: the rules live in `manufacture.ts`, `delivery.ts` and `webhooks.ts`,
 * and this file only answers "what does the store say".
 *
 * Every function returns a `Result`. A boundary never throws, so a query that
 * fails becomes the one sentence a screen can show.
 */

import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client';
import {
  clickOuts,
  deliveries,
  linkTokens,
  queueItems,
  refunds,
  sales,
  shopOrphans,
  shopProducts,
  type ClickOutRow,
  type DeliveryRow,
  type LinkTokenKindValue,
  type LinkTokenRow,
  type ProductFormatValue,
  type RefundRow,
  type SaleRow,
  type ShopOrphanRow,
  type ShopProductRow,
  type ShopProductStateValue,
} from '../../db/schema';
import { failWith, ok, type Result } from '../../shared/result';

type Handle = Db | Tx;

/* -------------------------------------------------------------------------- *
 * Products
 * -------------------------------------------------------------------------- */

export type NewProduct = {
  productId: string;
  listingQueueItemId: string;
  format: ProductFormatValue;
  title: string;
  fileRef: string | null;
  fileBytes: number | null;
  pricePaise: number;
  priceSource: 'ladder' | 'owner';
  state: ShopProductStateValue;
  refusalReason?: string | null;
  manufacturedAt?: Date | null;
};

export async function insertProduct(db: Handle, input: NewProduct): Promise<Result<{ created: boolean }>> {
  try {
    const inserted = await db
      .insert(shopProducts)
      .values({
        productId: input.productId,
        listingQueueItemId: input.listingQueueItemId,
        format: input.format,
        title: input.title,
        fileRef: input.fileRef,
        fileBytes: input.fileBytes,
        pricePaise: input.pricePaise,
        priceSource: input.priceSource,
        state: input.state,
        refusalReason: input.refusalReason ?? null,
        manufacturedAt: input.manufacturedAt ?? null,
      })
      .onConflictDoNothing({ target: shopProducts.productId })
      .returning({ productId: shopProducts.productId });
    return ok({ created: inserted.length > 0 });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The product could not be recorded.', true);
  }
}

export async function productById(db: Handle, productId: string): Promise<Result<ShopProductRow | null>> {
  try {
    const [row] = await db.select().from(shopProducts).where(eq(shopProducts.productId, productId)).limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The product could not be read.', true);
  }
}

/** One product per approved listing (BR1.1); the second call finds the first. */
export async function productByListing(
  db: Handle,
  listingQueueItemId: string,
): Promise<Result<ShopProductRow | null>> {
  try {
    const [row] = await db
      .select()
      .from(shopProducts)
      .where(eq(shopProducts.listingQueueItemId, listingQueueItemId))
      .limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The product could not be read.', true);
  }
}

export async function listReadyProducts(db: Handle): Promise<Result<ShopProductRow[]>> {
  try {
    const rows = await db
      .select()
      .from(shopProducts)
      .where(eq(shopProducts.state, 'ready'))
      .orderBy(desc(shopProducts.createdAt));
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The products could not be read.', true);
  }
}

/* -------------------------------------------------------------------------- *
 * Sales
 * -------------------------------------------------------------------------- */

export type NewSale = {
  providerPaymentId: string;
  providerOrderId?: string | null;
  productId: string;
  amountPaise: number;
  currency?: string;
  buyerRef: string;
  postRef?: string | null;
  paidAt: Date;
};

/**
 * The idempotence point (BR3.2): one row per `providerPaymentId`. A second
 * delivery of the same payment finds the unique index and writes nothing, which
 * is the mechanical reason a replay cannot become a second sale.
 */
export async function insertSaleIfAbsent(db: Handle, input: NewSale): Promise<Result<{ sale: SaleRow; created: boolean }>> {
  try {
    const [inserted] = await db
      .insert(sales)
      .values({
        providerPaymentId: input.providerPaymentId,
        providerOrderId: input.providerOrderId ?? null,
        productId: input.productId,
        amountPaise: input.amountPaise,
        currency: input.currency ?? 'INR',
        buyerRef: input.buyerRef,
        postRef: input.postRef ?? null,
        state: 'paid',
        factPending: true,
        paidAt: input.paidAt,
      })
      .onConflictDoNothing({ target: sales.providerPaymentId })
      .returning();

    if (inserted) return ok({ sale: inserted, created: true });

    const existing = await saleByPaymentId(db, input.providerPaymentId);
    if (!existing.ok) return existing;
    if (existing.value === null) {
      return failWith('DB_UNAVAILABLE', 'The sale could not be recorded.', true);
    }
    return ok({ sale: existing.value, created: false });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The sale could not be recorded.', true);
  }
}

export async function saleByPaymentId(db: Handle, providerPaymentId: string): Promise<Result<SaleRow | null>> {
  try {
    const [row] = await db.select().from(sales).where(eq(sales.providerPaymentId, providerPaymentId)).limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The sale could not be read.', true);
  }
}

export async function saleById(db: Handle, saleId: string): Promise<Result<SaleRow | null>> {
  try {
    const [row] = await db.select().from(sales).where(eq(sales.saleId, saleId)).limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The sale could not be read.', true);
  }
}

export async function setSaleState(
  db: Handle,
  saleId: string,
  patch: { state: SaleRow['state']; deliveredAt?: Date | null; factPending?: boolean },
): Promise<Result<{ sale: SaleRow | null }>> {
  try {
    const [row] = await db
      .update(sales)
      .set({
        state: patch.state,
        ...(patch.deliveredAt === undefined ? {} : { deliveredAt: patch.deliveredAt }),
        ...(patch.factPending === undefined ? {} : { factPending: patch.factPending }),
      })
      .where(eq(sales.saleId, saleId))
      .returning();
    return ok({ sale: row ?? null });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The sale could not be updated.', true);
  }
}

/** The only thing a retry pass has to find: a sale whose facts are not confirmed complete. */
export async function salesAwaitingFact(db: Handle): Promise<Result<SaleRow[]>> {
  try {
    const rows = await db
      .select()
      .from(sales)
      .where(eq(sales.factPending, true))
      .orderBy(sales.paidAt);
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The sales could not be read.', true);
  }
}

/**
 * PAID, NOT DELIVERED — and `paid`, which is the same complaint one step earlier:
 * the money arrived and no file has been handed over. A sale can sit in `paid`
 * when the delivery attempt after the commit failed or the process died (finding
 * 1), and it must be visible to the owner rather than waiting for a webhook that
 * will never come again.
 */
export async function salesNeedingAttention(db: Handle): Promise<Result<SaleRow[]>> {
  try {
    const rows = await db
      .select()
      .from(sales)
      .where(inArray(sales.state, ['paid', 'paid_not_delivered']))
      .orderBy(sales.paidAt);
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The sales could not be read.', true);
  }
}

export async function salesInStates(db: Handle, states: SaleRow['state'][]): Promise<Result<SaleRow[]>> {
  try {
    const rows = await db
      .select()
      .from(sales)
      .where(inArray(sales.state, states))
      .orderBy(desc(sales.paidAt));
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The sales could not be read.', true);
  }
}

/* -------------------------------------------------------------------------- *
 * Deliveries
 * -------------------------------------------------------------------------- */

export type NewDelivery = {
  saleId: string;
  tokenHash: string;
  expiresAt: Date;
  maxDownloads?: number;
};

export async function insertDelivery(db: Handle, input: NewDelivery): Promise<Result<DeliveryRow>> {
  try {
    const [row] = await db
      .insert(deliveries)
      .values({
        saleId: input.saleId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        maxDownloads: input.maxDownloads ?? 5,
      })
      .returning();
    if (!row) return failWith('DB_UNAVAILABLE', 'The link could not be made.', true);
    return ok(row);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The link could not be made.', true);
  }
}

export async function deliveryByTokenHash(db: Handle, tokenHash: string): Promise<Result<DeliveryRow | null>> {
  try {
    const [row] = await db.select().from(deliveries).where(eq(deliveries.tokenHash, tokenHash)).limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The link could not be read.', true);
  }
}

export async function deliveriesForSale(db: Handle, saleId: string): Promise<Result<DeliveryRow[]>> {
  try {
    const rows = await db.select().from(deliveries).where(eq(deliveries.saleId, saleId)).orderBy(desc(deliveries.createdAt));
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The links could not be read.', true);
  }
}

/** One more download. Returns the new count, so the caller can log it. */
export async function incrementDownloads(db: Handle, deliveryId: string): Promise<Result<{ downloads: number }>> {
  try {
    const [row] = await db
      .update(deliveries)
      .set({ downloads: sql`${deliveries.downloads} + 1` })
      .where(eq(deliveries.deliveryId, deliveryId))
      .returning({ downloads: deliveries.downloads });
    if (!row) return failWith('NOT_FOUND', 'That link is no longer here.');
    return ok({ downloads: row.downloads });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The download could not be counted.', true);
  }
}

/* -------------------------------------------------------------------------- *
 * Link tokens
 * -------------------------------------------------------------------------- */

export type NewLinkToken = {
  token: string;
  kind: LinkTokenKindValue;
  queueItemId?: string | null;
  targetUrl?: string | null;
  platform?: string | null;
};

export async function insertLinkToken(db: Handle, input: NewLinkToken): Promise<Result<{ created: boolean }>> {
  try {
    const inserted = await db
      .insert(linkTokens)
      .values({
        token: input.token,
        kind: input.kind,
        queueItemId: input.queueItemId ?? null,
        targetUrl: input.targetUrl ?? null,
        platform: input.platform ?? null,
      })
      .onConflictDoNothing({ target: linkTokens.token })
      .returning({ token: linkTokens.token });
    return ok({ created: inserted.length > 0 });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The link could not be recorded.', true);
  }
}

export async function linkTokenByToken(db: Handle, token: string): Promise<Result<LinkTokenRow | null>> {
  try {
    const [row] = await db.select().from(linkTokens).where(eq(linkTokens.token, token)).limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The link could not be read.', true);
  }
}

export async function linkTokenForItem(
  db: Handle,
  queueItemId: string,
  kind: LinkTokenKindValue,
): Promise<Result<LinkTokenRow | null>> {
  try {
    const [row] = await db
      .select()
      .from(linkTokens)
      .where(and(eq(linkTokens.queueItemId, queueItemId), eq(linkTokens.kind, kind)))
      .orderBy(desc(linkTokens.createdAt))
      .limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The link could not be read.', true);
  }
}

/** BR4.4: the row the draft created is filled in when the item is enqueued. */
export async function attachLinkTokenToItem(db: Handle, token: string, queueItemId: string): Promise<Result<{ changed: boolean }>> {
  try {
    const updated = await db
      .update(linkTokens)
      .set({ queueItemId })
      .where(eq(linkTokens.token, token))
      .returning({ token: linkTokens.token });
    return ok({ changed: updated.length > 0 });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The link could not be attached.', true);
  }
}

/* -------------------------------------------------------------------------- *
 * Click-outs
 * -------------------------------------------------------------------------- */

export type NewClickOut = {
  linkToken: string;
  postRef?: string | null;
  platform?: string | null;
  targetUrl: string;
  clickedAt: Date;
};

export async function insertClickOut(db: Handle, input: NewClickOut): Promise<Result<ClickOutRow>> {
  try {
    const [row] = await db
      .insert(clickOuts)
      .values({
        linkToken: input.linkToken,
        postRef: input.postRef ?? null,
        platform: input.platform ?? null,
        targetUrl: input.targetUrl,
        clickedAt: input.clickedAt,
      })
      .returning();
    if (!row) return failWith('DB_UNAVAILABLE', 'The click could not be recorded.', true);
    return ok(row);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The click could not be recorded.', true);
  }
}

export async function listClickOuts(db: Handle, limit = 100): Promise<Result<ClickOutRow[]>> {
  try {
    const rows = await db.select().from(clickOuts).orderBy(desc(clickOuts.clickedAt)).limit(limit);
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The clicks could not be read.', true);
  }
}

/** BR4.2: the post a token came from, so a sale can name it. */
export async function latestClickOutForToken(db: Handle, token: string): Promise<Result<ClickOutRow | null>> {
  try {
    const [row] = await db
      .select()
      .from(clickOuts)
      .where(eq(clickOuts.linkToken, token))
      .orderBy(desc(clickOuts.clickedAt))
      .limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The click could not be read.', true);
  }
}

/* -------------------------------------------------------------------------- *
 * Refunds
 * -------------------------------------------------------------------------- */

export type NewRefund = {
  saleId: string;
  providerRefundId: string;
  amountPaise: number;
  reason?: string | null;
  refundedAt: Date;
};

/** One row per `providerRefundId`: a replayed refund writes nothing (BR3.2). */
export async function insertRefundIfAbsent(
  db: Handle,
  input: NewRefund,
): Promise<Result<{ refund: RefundRow | null; created: boolean }>> {
  try {
    const [inserted] = await db
      .insert(refunds)
      .values({
        saleId: input.saleId,
        providerRefundId: input.providerRefundId,
        amountPaise: input.amountPaise,
        reason: input.reason ?? null,
        refundedAt: input.refundedAt,
      })
      .onConflictDoNothing({ target: refunds.providerRefundId })
      .returning();
    return ok({ refund: inserted ?? null, created: inserted !== undefined });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The refund could not be recorded.', true);
  }
}

export async function refundsForSale(db: Handle, saleId: string): Promise<Result<RefundRow[]>> {
  try {
    const rows = await db.select().from(refunds).where(eq(refunds.saleId, saleId)).orderBy(desc(refunds.refundedAt));
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The refunds could not be read.', true);
  }
}

export async function listRefunds(db: Handle): Promise<Result<RefundRow[]>> {
  try {
    const rows = await db.select().from(refunds).orderBy(desc(refunds.refundedAt));
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The refunds could not be read.', true);
  }
}

/* -------------------------------------------------------------------------- *
 * Orphans
 * -------------------------------------------------------------------------- */

export type NewOrphan = {
  kind: 'payment' | 'refund';
  eventRef: string;
  providerRef: string;
  /** For a refund orphan: the payment it names, so a later payment can apply it. */
  paymentRef?: string | null;
  /** For a refund orphan: the amount, so the refund row can be written later. */
  amountPaise?: number | null;
  sentence: string;
  at: Date;
};

export async function insertOrphanIfAbsent(
  db: Handle,
  input: NewOrphan,
): Promise<Result<{ orphanId: string; created: boolean }>> {
  try {
    const inserted = await db
      .insert(shopOrphans)
      .values({
        kind: input.kind,
        eventRef: input.eventRef,
        providerRef: input.providerRef,
        paymentRef: input.paymentRef ?? null,
        amountPaise: input.amountPaise ?? null,
        sentence: input.sentence,
        at: input.at,
      })
      .onConflictDoNothing({ target: shopOrphans.eventRef })
      .returning({ orphanId: shopOrphans.orphanId });
    return ok({ orphanId: inserted[0]?.orphanId ?? '', created: inserted.length > 0 });
  } catch {
    return failWith('DB_UNAVAILABLE', 'That message could not be recorded.', true);
  }
}

/**
 * A refund this unit could not place, naming this payment — the message a later
 * payment webhook has to apply (finding: a refund that lands before its payment).
 */
export async function unappliedRefundOrphanFor(
  db: Handle,
  providerPaymentId: string,
): Promise<Result<ShopOrphanRow | null>> {
  try {
    const [row] = await db
      .select()
      .from(shopOrphans)
      .where(
        and(
          eq(shopOrphans.kind, 'refund'),
          eq(shopOrphans.paymentRef, providerPaymentId),
          isNull(shopOrphans.appliedAt),
        ),
      )
      .orderBy(shopOrphans.at)
      .limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The unplaced messages could not be read.', true);
  }
}

/** Marks an orphan as placed, so the Sales screen stops asking about it. */
export async function markOrphanApplied(db: Handle, orphanId: string, at: Date): Promise<Result<{ changed: boolean }>> {
  try {
    const updated = await db
      .update(shopOrphans)
      .set({ appliedAt: at })
      .where(eq(shopOrphans.orphanId, orphanId))
      .returning({ orphanId: shopOrphans.orphanId });
    return ok({ changed: updated.length > 0 });
  } catch {
    return failWith('DB_UNAVAILABLE', 'That message could not be marked as placed.', true);
  }
}

export async function listOrphans(db: Handle): Promise<Result<ShopOrphanRow[]>> {
  try {
    const rows = await db.select().from(shopOrphans).orderBy(desc(shopOrphans.at));
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The unplaced messages could not be read.', true);
  }
}

/** What the Sales screen shows: the messages nobody has acted on yet. */
export async function listUnappliedOrphans(db: Handle): Promise<Result<ShopOrphanRow[]>> {
  try {
    const rows = await db
      .select()
      .from(shopOrphans)
      .where(isNull(shopOrphans.appliedAt))
      .orderBy(desc(shopOrphans.at));
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The unplaced messages could not be read.', true);
  }
}

/* -------------------------------------------------------------------------- *
 * Views the buyer pages and the Sales screen read
 * -------------------------------------------------------------------------- */

export type ProductView = {
  product: ShopProductRow;
  /** What the buyer receives, from the approved listing's own words. */
  whatYouGet: string;
  buyToken: string;
};

/** A buy token → the product it was made from, once it exists. */
export async function productViewForToken(db: Handle, token: string): Promise<Result<ProductView | null>> {
  const link = await linkTokenByToken(db, token);
  if (!link.ok) return link;
  if (link.value === null || link.value.kind !== 'buy' || link.value.queueItemId === null) return ok(null);

  const product = await productByListing(db, link.value.queueItemId);
  if (!product.ok) return product;
  if (product.value === null || product.value.state !== 'ready') return ok(null);

  try {
    const [item] = await db
      .select({ listing: queueItems.listing })
      .from(queueItems)
      .where(eq(queueItems.queueItemId, link.value.queueItemId))
      .limit(1);
    return ok({
      product: product.value,
      whatYouGet: item?.listing?.body ?? '',
      buyToken: token,
    });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The product could not be read.', true);
  }
}

export type SaleWithTitle = SaleRow & { title: string };

export type SalesOverview = {
  attention: SaleWithTitle[];
  sales: SaleWithTitle[];
  refunded: SaleWithTitle[];
  clickOuts: ClickOutRow[];
};

/** One query per table (performance-design §2); the attention list is first. */
export async function salesOverview(db: Handle): Promise<Result<SalesOverview>> {
  try {
    const rows = await db
      .select({
        sale: sales,
        title: shopProducts.title,
      })
      .from(sales)
      .leftJoin(shopProducts, eq(sales.productId, shopProducts.productId))
      .orderBy(desc(sales.paidAt));

    const withTitle: SaleWithTitle[] = rows.map((row) => ({ ...row.sale, title: row.title ?? 'A product' }));
    const clicks = await listClickOuts(db, 50);
    if (!clicks.ok) return clicks;

    return ok({
      attention: withTitle.filter((sale) => sale.state === 'paid' || sale.state === 'paid_not_delivered'),
      sales: withTitle.filter((sale) => sale.state === 'delivered'),
      refunded: withTitle.filter((sale) => sale.state === 'refunded'),
      clickOuts: clicks.value,
    });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The sales could not be read.', true);
  }
}

/** Every refund, for the one line the Sales screen makes about them. */
export async function refundedTotal(db: Handle): Promise<Result<{ count: number; amountPaise: number }>> {
  const rows = await listRefunds(db);
  if (!rows.ok) return rows;
  return ok({
    count: rows.value.length,
    amountPaise: rows.value.reduce((sum, row) => sum + row.amountPaise, 0),
  });
}
