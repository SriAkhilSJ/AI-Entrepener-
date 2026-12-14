/**
 * Asking the provider to collect (u4-shop, functional-spec §3, BR2.1).
 *
 * One call, one collectible, and no opinion about whether it was paid: this file
 * cannot mark anything paid, because nothing in it writes a sale. Only a verified
 * webhook does that.
 *
 * The provider is injected, so every test drives a stub; `providerFromEnv()`
 * answers with one sentence when the keys are absent and the app keeps serving
 * (infrastructure-specification §5).
 */

import { randomBytes } from 'node:crypto';
import type { Db } from '../../db/client';
import { failWith, ok, type Result } from '../../shared/result';
import { logger } from '../../shared/logger';
import { appOrigin } from './links';
import { productViewForToken } from './store';
import { providerFromEnv, type PaymentProvider } from './provider/razorpay';

export type CheckoutInput = {
  /** The buy token from the page the buyer is on. */
  token: string;
  /** Absolute origin, for the page the provider returns the buyer to. */
  origin?: string;
  now?: Date;
  provider?: PaymentProvider;
};

export type CheckoutOutcome = {
  orderId: string;
  /** The provider's own page. The buyer pays there, never here. */
  checkoutUrl: string;
  amountPaise: number;
  currency: string;
  productId: string;
  title: string;
};

/** Razorpay caps a reference at 40 characters; this is a fixed, opaque shape. */
export function newReference(): string {
  return `ref_${randomBytes(9).toString('hex')}`;
}

/**
 * The one seam a test uses to swap the provider. A setter rather than an
 * import-time branch, so the production path carries no test code — the same
 * shape u2 and u3 use for their own outbound clients. `null` restores the real
 * one.
 */
let providerFactory: (() => Result<PaymentProvider>) | null = null;

export function setCheckoutProviderFactory(factory: (() => Result<PaymentProvider>) | null): void {
  providerFactory = factory;
}

function providerFor(): Result<PaymentProvider> {
  return providerFactory === null ? providerFromEnv() : providerFactory();
}

export async function createCheckout(db: Db, input: CheckoutInput): Promise<Result<CheckoutOutcome>> {
  const origin = input.origin ?? appOrigin();

  const view = await productViewForToken(db, input.token);
  if (!view.ok) return view;
  if (view.value === null) {
    return failWith('NOT_FOUND', 'That product isn’t on sale right now.');
  }

  // An injected provider is already a provider; the factory and the environment
  // answer with a `Result`, which is unwrapped here rather than cast — a cast was
  // exactly the bug that made `createOrder` undefined.
  let payment: PaymentProvider;
  if (input.provider !== undefined) {
    payment = input.provider;
  } else {
    const resolved = providerFor();
    if (!resolved.ok) return resolved;
    payment = resolved.value;
  }
  const { product, buyToken } = view.value;

  const order = await payment.createOrder({
    amountPaise: product.pricePaise,
    description: product.title.slice(0, 200),
    reference: newReference(),
    notes: {
      productId: product.productId,
      queueItemId: product.listingQueueItemId,
      linkToken: buyToken,
    },
    callbackUrl: `${origin}/buy/${buyToken}`,
  });

  if (!order.ok) {
    logger.warn('shop.order.failed', { productId: product.productId, code: order.error.code });
    return order;
  }

  logger.info('shop.order.created', {
    productId: product.productId,
    amountPaise: order.value.amountPaise,
    providerOrderId: order.value.orderId,
  });

  return ok({
    orderId: order.value.orderId,
    checkoutUrl: order.value.checkoutUrl,
    amountPaise: order.value.amountPaise,
    currency: order.value.currency,
    productId: product.productId,
    title: product.title,
  });
}
