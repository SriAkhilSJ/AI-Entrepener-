/**
 * The only door money comes through (u4-shop, security-design §1, BR2.1–BR3.2).
 *
 * In order, always: cap the size → verify the HMAC over the raw bytes → parse →
 * look up the product → write. A bad signature stops at step two: **nothing is
 * written**, one refusal line is logged, and the provider is told 401.
 *
 * Both handlers are idempotent by the provider's own id, which is the whole
 * reason a replayed delivery costs one read and no write:
 *
 *   payment → one row per `providerPaymentId`; a second delivery writes nothing
 *   refund  → one row per `providerRefundId`; the same
 *
 * A message this unit cannot place is **recorded as an orphan with a sentence**,
 * never silently accepted and never silently dropped (§7). There is no refund
 * call anywhere: a refund is only ever recorded from what the provider reports.
 */

import { z } from 'zod';
import type { Db } from '../../db/client';
import type { SaleRow, ShopOrphanRow, ShopProductRow } from '../../db/schema';
import { append } from '../chronicle/append';
import { ok, type Result } from '../../shared/result';
import { logger } from '../../shared/logger';
import { WEBHOOK_SECRET_MISSING_SENTENCE } from '../../shared/env';
import { deliverSale, ensureSaleFacts } from './delivery';
import {
  insertOrphanIfAbsent,
  insertRefundIfAbsent,
  markOrphanApplied,
  productByListing,
  productById,
  saleByPaymentId,
  setSaleState,
  insertSaleIfAbsent,
  unappliedRefundOrphanFor,
} from './store';
import { postRefForToken } from './links';
import { productStoreFromEnv, type ProductStore } from './storage';
import { publishSaleFact } from '../facts/write';
import { money } from './manufacture';
import { MAX_WEBHOOK_BYTES, verifySignature, withinSizeCap } from './provider/signature';
import { providerFromEnv, type PaymentProvider } from './provider/razorpay';

export type WebhookStatus = 200 | 401 | 413 | 503;

export type WebhookResult = {
  status: WebhookStatus;
  ok: boolean;
  /** The one sentence: "recorded", "already recorded", "unplaced", "refused". */
  sentence: string;
  duplicate?: boolean;
  orphan?: boolean;
  saleId?: string;
  state?: string;
};

const paymentEntitySchema = z.object({
  id: z.string().min(1),
  amount: z.number().int().nonnegative(),
  currency: z.string().optional(),
  /** `captured`, `failed`, `authorized`… — a payment that is not captured is not money. */
  status: z.string().optional(),
  order_id: z.string().nullish(),
  email: z.string().nullish(),
  contact: z.string().nullish(),
  notes: z.record(z.string()).optional(),
});

const paymentLinkEntitySchema = z.object({
  id: z.string().min(1),
  amount: z.number().int().nonnegative().optional(),
  currency: z.string().optional(),
  status: z.string().optional(),
  notes: z.record(z.string()).optional(),
});

const refundEntitySchema = z.object({
  id: z.string().min(1),
  payment_id: z.string().min(1),
  amount: z.number().int().nonnegative(),
  notes: z.record(z.string()).optional(),
});

export const paymentWebhookSchema = z.object({
  event: z.string().min(1),
  payload: z.object({
    payment: z.object({ entity: paymentEntitySchema }).optional(),
    payment_link: z.object({ entity: paymentLinkEntitySchema }).optional(),
  }),
});

export const refundWebhookSchema = z.object({
  event: z.string().min(1),
  payload: z.object({
    refund: z.object({ entity: refundEntitySchema }).optional(),
  }),
});

export type WebhookInput = {
  rawBody: string;
  signature: string | null;
  secret: string | null;
  now?: Date;
  store?: ProductStore;
};

/** The provider's buyer reference, masked, or `null` when it named none. */
export function maskedBuyerRef(payment: { id: string; email?: string | null; contact?: string | null }): string {
  const email = payment.email ?? '';
  if (email.includes('@')) {
    const [local = '', domain = ''] = email.split('@');
    const head = local.slice(0, 1);
    return `${head}•••@${domain}`;
  }
  const contact = (payment.contact ?? '').replace(/[^0-9]/g, '');
  if (contact.length >= 4) return `••••${contact.slice(-4)}`;
  return `buyer:${payment.id}`;
}

/** The size cap and the signature, in that order (security-design §1). */
function gate(input: WebhookInput): WebhookResult | null {
  if (!withinSizeCap(input.rawBody)) {
    logger.warn('shop.webhook.rejected', { reason: 'body_too_large', cap: MAX_WEBHOOK_BYTES });
    return { status: 413, ok: false, sentence: 'That message was too large to accept, so nothing changed.' };
  }
  if (input.secret === null || input.secret.trim() === '') {
    logger.error('shop.webhook.rejected', { reason: 'secret_missing' });
    return { status: 503, ok: false, sentence: WEBHOOK_SECRET_MISSING_SENTENCE };
  }
  if (!verifySignature({ rawBody: input.rawBody, signature: input.signature, secret: input.secret })) {
    logger.warn('shop.webhook.rejected', { reason: 'bad_signature' });
    return { status: 401, ok: false, sentence: 'That message could not be verified, so nothing changed.' };
  }
  return null;
}

async function recordOrphan(
  db: Db,
  input: {
    kind: 'payment' | 'refund';
    eventRef: string;
    providerRef: string;
    paymentRef?: string | null;
    amountPaise?: number | null;
    sentence: string;
    at: Date;
  },
): Promise<Result<WebhookResult>> {
  const saved = await insertOrphanIfAbsent(db, input);
  if (!saved.ok) return saved;
  logger.warn('shop.webhook.orphan', { kind: input.kind, providerRef: input.providerRef });
  return ok({ status: 200, ok: true, orphan: true, sentence: input.sentence });
}

function productFor(product: ShopProductRow | null): ShopProductRow | null {
  return product !== null && product.state === 'ready' ? product : null;
}

/**
 * Finding 2: only a **confirmed** payment is money. The provider sends
 * `payment.failed`, `payment.authorized` and others with the same notes attached,
 * so the event name and the payment's own status are checked before anything is
 * written. Anything else is acknowledged and ignored — never recorded, never
 * delivered.
 *
 * When the payload carries a status, that status decides — `payment_link.paid`
 * with an uncaptured payment is not money, and a `captured` payment is money
 * whatever event carried it. Only a payload with no status at all falls back to
 * the event name, which is what the provider's own two confirming events are.
 */
const CONFIRMING_EVENTS = new Set(['payment.captured', 'payment_link.paid']);

export function isConfirmedPayment(event: string | null, status: string | null | undefined): boolean {
  const normalised = (status ?? '').trim().toLowerCase();
  if (normalised !== '') return normalised === 'captured';
  return event !== null && CONFIRMING_EVENTS.has(event);
}

export type ConfirmedPayment = {
  providerPaymentId: string;
  providerOrderId: string | null;
  amountPaise: number;
  currency: string;
  buyerRef: string;
  notes: Record<string, string>;
  paidAt: Date;
};

/**
 * The one write a confirmed payment causes, used by the webhook **and** by
 * `reconcilePayments`. Idempotent by `providerPaymentId`; and a sale that exists
 * but never got its file is delivered here rather than left behind (finding 1).
 */
export async function recordPayment(
  db: Db,
  payment: ConfirmedPayment,
  deps: { store: ProductStore },
): Promise<Result<WebhookResult>> {
  const productId = payment.notes.productId ?? '';
  const queueItemId = payment.notes.queueItemId ?? '';
  const linkToken = payment.notes.linkToken ?? '';

  let product: ShopProductRow | null = null;
  if (productId !== '') {
    const found = await productById(db, productId);
    if (!found.ok) return found;
    product = found.value;
  } else if (queueItemId !== '') {
    const found = await productByListing(db, queueItemId);
    if (!found.ok) return found;
    product = found.value;
  }

  const ready = productFor(product);
  if (ready === null) {
    return recordOrphan(db, {
      kind: 'payment',
      eventRef: `payment:${payment.providerPaymentId}`,
      providerRef: payment.providerPaymentId,
      sentence: 'A payment arrived for a product I don’t have, so nothing was sold. Check the checkout in the provider’s dashboard.',
      at: payment.paidAt,
    });
  }

  let postRefValue: string | null = null;
  if (linkToken !== '') {
    const found = await postRefForToken(db, linkToken);
    if (!found.ok) return found;
    postRefValue = found.value;
  }

  const created = await insertSaleIfAbsent(db, {
    providerPaymentId: payment.providerPaymentId,
    providerOrderId: payment.providerOrderId,
    productId: ready.productId,
    amountPaise: payment.amountPaise,
    currency: payment.currency,
    buyerRef: payment.buyerRef,
    postRef: postRefValue,
    paidAt: payment.paidAt,
  });
  if (!created.ok) return created;

  if (!created.value.created) {
    const existing = created.value.sale;
    // Finding 1: the first attempt committed the sale and then failed (or the
    // process died) before the file was handed over. The provider's retry is the
    // moment to finish that job — not a moment to say "nothing changed".
    if (existing.state === 'paid' || existing.state === 'paid_not_delivered') {
      const retried = await deliverSale(db, { saleId: existing.saleId, now: payment.paidAt }, { store: deps.store });
      if (!retried.ok) return retried;
      return ok({
        status: 200,
        ok: true,
        duplicate: true,
        saleId: existing.saleId,
        state: retried.value.state,
        sentence:
          retried.value.state === 'delivered'
            ? 'That payment was already recorded, and its file is now handed over.'
            : 'That payment was already recorded. The file still could not be handed over.',
      });
    }
    // BR3.2: a second delivery of a settled payment is acknowledged and changes nothing.
    return ok({
      status: 200,
      ok: true,
      duplicate: true,
      saleId: existing.saleId,
      state: existing.state,
      sentence: 'That payment was already recorded, so nothing changed.',
    });
  }

  const sale = created.value.sale;
  if (payment.amountPaise !== ready.pricePaise) {
    logger.warn('shop.sale.amount_mismatch', {
      saleId: sale.saleId,
      productId: ready.productId,
      expectedPaise: ready.pricePaise,
      paidPaise: payment.amountPaise,
    });
  }

  // A refund that arrived before this payment is waiting as an unplaced message.
  // The money went back before the sale existed, so it is applied now and the
  // order is never handed over or counted (finding: a refund that lands first).
  const waitingRefund = await unappliedRefundOrphanFor(db, payment.providerPaymentId);
  if (!waitingRefund.ok) return waitingRefund;
  if (waitingRefund.value !== null) {
    const applied = await applyWaitingRefund(db, sale, waitingRefund.value, payment.paidAt);
    if (!applied.ok) return applied;
    return ok({
      status: 200,
      ok: true,
      saleId: sale.saleId,
      state: 'refunded',
      sentence: 'That payment was already refunded before it arrived, so the order is out of the sales.',
    });
  }

  const delivered = await deliverSale(db, { saleId: sale.saleId, now: payment.paidAt }, { store: deps.store });
  if (!delivered.ok) return delivered;

  return ok({
    status: 200,
    ok: true,
    saleId: sale.saleId,
    state: delivered.value.state,
    sentence: delivered.value.sentence,
  });
}

/**
 * Places a refund this unit recorded before its payment. The refund row is linked
 * to the sale it now belongs to, the sale is `refunded`, and no refund fact is
 * written: the sale never counted, so there is nothing to reverse (BR2.4, and the
 * same rule the refund handler applies to an undelivered order).
 */
async function applyWaitingRefund(
  db: Db,
  sale: SaleRow,
  orphan: ShopOrphanRow,
  at: Date,
): Promise<Result<{ applied: boolean }>> {
  const amountPaise = orphan.amountPaise ?? 0;
  if (amountPaise <= 0) {
    // Nothing to write a refund row from. Leave the message visible on the screen.
    logger.warn('shop.refund.orphan_without_amount', { providerRef: orphan.providerRef });
    return ok({ applied: false });
  }

  const saved = await insertRefundIfAbsent(db, {
    saleId: sale.saleId,
    providerRefundId: orphan.providerRef,
    amountPaise,
    reason: null,
    refundedAt: at,
  });
  if (!saved.ok) return saved;

  await setSaleState(db, sale.saleId, { state: 'refunded' });
  const facts = await ensureSaleFacts(db, { ...sale, state: 'refunded' });
  if (facts.ok && facts.value.complete) {
    await setSaleState(db, sale.saleId, { state: 'refunded', factPending: false });
  }

  const product = await productById(db, sale.productId);
  const title = product.ok && product.value !== null ? product.value.title : 'that product';
  await append(db, {
    at,
    actor: 'system',
    action: 'refunded',
    itemRef: sale.saleId,
    reason: `refunded ${money(amountPaise)} for '${title}'. It was returned before the payment reached us, so nothing is sold.`,
  });
  const placed = await markOrphanApplied(db, orphan.orphanId, at);
  if (!placed.ok) return placed;

  logger.info('shop.refund.orphan_applied', {
    saleId: sale.saleId,
    providerRefundId: orphan.providerRef,
    amountPaise,
  });
  return ok({ applied: true });
}

/** POST /api/webhook/payment — the one signed write that creates money. */
export async function handlePaymentWebhook(db: Db, input: WebhookInput): Promise<Result<WebhookResult>> {
  const now = input.now ?? new Date();
  const store = input.store ?? productStoreFromEnv();

  const refused = gate(input);
  if (refused !== null) return ok(refused);

  let parsed: unknown;
  try {
    parsed = JSON.parse(input.rawBody);
  } catch {
    logger.warn('shop.webhook.rejected', { reason: 'unparseable' });
    return ok({ status: 200, ok: true, sentence: 'That message could not be read, so nothing changed.' });
  }

  const shape = paymentWebhookSchema.safeParse(parsed);
  if (!shape.success) {
    return ok({ status: 200, ok: true, sentence: 'That message names no payment, so nothing changed.' });
  }

  const payment = shape.data.payload.payment?.entity;
  if (payment === undefined) {
    // `payment_link.paid` always carries the payment; a link-only event is not money yet.
    return ok({ status: 200, ok: true, sentence: 'That message names no payment, so nothing changed.' });
  }

  // Finding 2: an unconfirmed event is acknowledged, never recorded. A failed or
  // merely authorised payment carrying our notes is not a sale.
  if (!isConfirmedPayment(shape.data.event, payment.status)) {
    logger.info('shop.webhook.unconfirmed', { event: shape.data.event, providerRef: payment.id });
    return ok({
      status: 200,
      ok: true,
      sentence: 'That payment is not confirmed, so nothing was recorded.',
    });
  }

  const link = shape.data.payload.payment_link?.entity;
  const notes = { ...(link?.notes ?? {}), ...(payment.notes ?? {}) };

  return recordPayment(
    db,
    {
      providerPaymentId: payment.id,
      providerOrderId: payment.order_id ?? link?.id ?? null,
      amountPaise: payment.amount,
      currency: payment.currency ?? 'INR',
      buyerRef: maskedBuyerRef(payment),
      notes,
      paidAt: now,
    },
    { store },
  );
}

/** POST /api/webhook/refund — recorded, never issued (BR2.4). */
export async function handleRefundWebhook(db: Db, input: WebhookInput): Promise<Result<WebhookResult>> {
  const now = input.now ?? new Date();

  const refused = gate(input);
  if (refused !== null) return ok(refused);

  let parsed: unknown;
  try {
    parsed = JSON.parse(input.rawBody);
  } catch {
    return ok({ status: 200, ok: true, sentence: 'That message could not be read, so nothing changed.' });
  }

  const shape = refundWebhookSchema.safeParse(parsed);
  if (!shape.success) {
    return ok({ status: 200, ok: true, sentence: 'That message names no refund, so nothing changed.' });
  }

  const refund = shape.data.payload.refund?.entity;
  if (refund === undefined) {
    return ok({ status: 200, ok: true, sentence: 'That message names no refund, so nothing changed.' });
  }

  const sale = await saleByPaymentId(db, refund.payment_id);
  if (!sale.ok) return sale;
  if (sale.value === null) {
    // Recorded with the payment it names and its amount, so the payment webhook
    // (or the reconciliation pass) can apply it when the sale finally exists.
    return recordOrphan(db, {
      kind: 'refund',
      eventRef: `refund:${refund.id}`,
      providerRef: refund.id,
      paymentRef: refund.payment_id,
      amountPaise: refund.amount,
      sentence: 'A refund arrived for a payment I never saw, so it could not be placed. Check it in the provider’s dashboard.',
      at: now,
    });
  }

  const saved = await insertRefundIfAbsent(db, {
    saleId: sale.value.saleId,
    providerRefundId: refund.id,
    amountPaise: refund.amount,
    reason: null,
    refundedAt: now,
  });
  if (!saved.ok) return saved;

  if (!saved.value.created) {
    return ok({
      status: 200,
      ok: true,
      duplicate: true,
      saleId: sale.value.saleId,
      state: sale.value.state,
      sentence: 'That refund was already recorded, so nothing changed.',
    });
  }

  await setSaleState(db, sale.value.saleId, { state: 'refunded' });

  // The facts the sale already owes are finished here; the flag clears only when
  // they are all present, so a retry pass can finish the job.
  const facts = await ensureSaleFacts(db, { ...sale.value, state: 'refunded' });
  if (facts.ok && facts.value.complete) {
    await setSaleState(db, sale.value.saleId, { state: 'refunded', factPending: false });
  }

  // Only a sale that counted can be un-counted. A refund for an order that was
  // never delivered has nothing to reverse, so it writes no refund fact — the
  // refund row and the activity line are the record (finding: the refund fact for
  // a never-counted sale).
  if (sale.value.state === 'delivered') {
    const fact = await publishSaleFact(db, {
      eventId: `refund:${refund.id}`,
      kind: 'refund',
      saleId: sale.value.saleId,
      productRef: sale.value.productId,
      ...(sale.value.postRef === null ? {} : { postRef: sale.value.postRef }),
      platform: sale.value.provider,
      amount: -refund.amount,
      at: now,
    });
    if (!fact.ok) logger.warn('shop.refund.fact_failed', { saleId: sale.value.saleId, code: fact.error.code });
  } else {
    logger.info('shop.refund.uncounted', { saleId: sale.value.saleId, state: sale.value.state });
  }

  const product = await productById(db, sale.value.productId);
  const title = product.ok && product.value !== null ? product.value.title : 'that product';
  await append(db, {
    at: now,
    actor: 'system',
    action: 'refunded',
    itemRef: sale.value.saleId,
    reason: `refunded ${money(refund.amount)} for '${title}'. It’s out of this week’s sales.`,
  });

  logger.info('shop.refund.recorded', {
    saleId: sale.value.saleId,
    amountPaise: refund.amount,
    providerRefundId: refund.id,
  });

  return ok({
    status: 200,
    ok: true,
    saleId: sale.value.saleId,
    state: 'refunded',
    sentence: 'That refund is recorded, and the sale is out of this week’s sales.',
  });
}

/* -------------------------------------------------------------------------- *
 * The safety net for a webhook that never arrives (finding 4).
 * -------------------------------------------------------------------------- */

/** A payment window this pass will look back over. Bounded, so one load is cheap. */
export const RECONCILE_WINDOW_MS = 24 * 60 * 60 * 1000;
/** At most one page per pass, so a busy account does not cost a slow page. */
export const RECONCILE_LIMIT = 100;

let reconcileProviderFactory: (() => Result<PaymentProvider>) | null = null;

/** The test seam, the same shape `checkout.ts` uses. `null` restores the real provider. */
export function setReconcileProviderFactory(factory: (() => Result<PaymentProvider>) | null): void {
  reconcileProviderFactory = factory;
}

function reconcileProvider(): Result<PaymentProvider> {
  return reconcileProviderFactory === null ? providerFromEnv() : reconcileProviderFactory();
}

export type ReconcileReport = {
  /** How many payments the provider listed in the window. */
  fetched: number;
  /** How many of those this pass wrote a sale for. */
  recorded: number;
  /** How many of those became a sale (i.e. were not an orphan). */
  placed: number;
  /** Already known, not confirmed, or otherwise left alone. */
  skipped: number;
};

/**
 * What the provider says was paid in the last day, minus what this unit has. Any
 * confirmed payment with no sale goes through `recordPayment` — the same path the
 * webhook uses — so the sale, its facts and its delivery appear exactly as they
 * would have. Idempotent: a payment already recorded is skipped, so running this
 * on every Sales load is one read and no write.
 *
 * With no provider key it does nothing at all rather than failing the screen.
 */
export async function reconcilePayments(
  db: Db,
  input: { since?: Date; now?: Date; store?: ProductStore } = {},
): Promise<Result<ReconcileReport>> {
  const now = input.now ?? new Date();
  const since = input.since ?? new Date(now.getTime() - RECONCILE_WINDOW_MS);
  const store = input.store ?? productStoreFromEnv();
  const empty: ReconcileReport = { fetched: 0, recorded: 0, placed: 0, skipped: 0 };

  const provider = reconcileProvider();
  if (!provider.ok) {
    if (provider.error.code === 'PAYMENT_NOT_CONFIGURED') return ok(empty);
    return provider;
  }

  const listed = await provider.value.listPayments({ from: since, to: now, count: RECONCILE_LIMIT });
  if (!listed.ok) return listed;

  let recorded = 0;
  let placed = 0;
  let skipped = 0;

  for (const payment of listed.value.payments) {
    if (!isConfirmedPayment(null, payment.status)) {
      skipped += 1;
      continue;
    }
    const existing = await saleByPaymentId(db, payment.id);
    if (!existing.ok) return existing;
    if (existing.value !== null) {
      skipped += 1;
      continue;
    }

    const result = await recordPayment(
      db,
      {
        providerPaymentId: payment.id,
        providerOrderId: payment.orderId,
        amountPaise: payment.amountPaise,
        currency: payment.currency,
        buyerRef: maskedBuyerRef(payment),
        notes: payment.notes,
        paidAt: payment.createdAt ?? now,
      },
      { store },
    );
    if (!result.ok) {
      // One unplaceable payment must not stop the rest of the window.
      logger.warn('shop.reconcile.failed', { providerRef: payment.id, code: result.error.code });
      continue;
    }
    recorded += 1;
    if (!result.value.orphan) placed += 1;
  }

  if (recorded > 0) logger.info('shop.reconcile.recorded', { recorded, skipped, since: since.toISOString() });
  return ok({ fetched: listed.value.payments.length, recorded, placed, skipped });
}
