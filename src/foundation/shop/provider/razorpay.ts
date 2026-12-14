/**
 * The one outbound money call (u4-shop, logical-components.md).
 *
 * It asks the provider to collect a fixed amount and hands back the address the
 * buyer pays on. That is all: nothing here marks anything paid, and **there is
 * no refund function and no refund call anywhere in this file** — a refund is
 * the provider's, and this unit only records one it is told about (BR2.4).
 *
 * Three rules are mechanical, the same three u2's platform client carries:
 *
 *   1. **A live call cannot be constructed by accident.** Building a client for
 *      the real host throws unless `RAZORPAY_LIVE=1`. Every test passes a stub
 *      base URL, so a test that forgets one fails instead of charging someone.
 *   2. **No redirect is followed**, and a 3xx is a refusal (S25).
 *   3. **Ten seconds, then a sentence.** `AbortSignal.timeout(10_000)`
 *      (performance-design §1); a failure is one line the buyer can read.
 *
 * Why a payment link and not a bare order: the buyer pays on **the provider's own
 * page**, which is what the design asks for and the only outbound request the
 * buyer's page makes (frontend-components: "no third-party scripts"). A payment
 * link is the provider's collectible that comes with that page.
 */

import { z } from 'zod';
import { failWith, ok, type Result } from '../../../shared/result';
import {
  PAYMENT_KEY_ID_ENV,
  PAYMENT_KEY_SECRET_ENV,
  PAYMENT_LIVE_ENV,
  PAYMENT_NOT_CONFIGURED_SENTENCE,
  paymentConfigOrNull,
  paymentsLive,
} from '../../../shared/env';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export const LIVE_BASE_URL = 'https://api.razorpay.com';
export const CALL_TIMEOUT_MS = 10_000;

/** Thrown when code tries to build a client that could reach the real provider. */
export class LivePaymentRefused extends Error {
  constructor(
    message = 'Refusing to build a live payment client. Pass a stub base URL, or set RAZORPAY_LIVE=1 for the real app.',
  ) {
    super(message);
    this.name = 'LivePaymentRefused';
  }
}

export type ProviderOrder = {
  /** The provider's own id for this collectible. */
  orderId: string;
  /** Where the buyer pays. */
  checkoutUrl: string;
  amountPaise: number;
  currency: string;
  status: string;
};

/** One payment the provider reports, as the reconciliation pass needs it. */
export type ProviderPayment = {
  id: string;
  amountPaise: number;
  currency: string;
  status: string;
  orderId: string | null;
  email: string | null;
  contact: string | null;
  notes: Record<string, string>;
  createdAt: Date | null;
};

/**
 * The provider surface. There is deliberately no `refund` member: the type is a
 * mirror of what this unit may do, and what it may do is collect — and read back
 * what it collected.
 */
export type PaymentProvider = {
  readonly kind: 'razorpay';
  readonly live: boolean;
  createOrder(input: {
    amountPaise: number;
    description: string;
    reference: string;
    notes: Record<string, string>;
    callbackUrl?: string;
  }): Promise<Result<ProviderOrder>>;
  /**
   * What the provider says was paid inside a window (finding 4: a webhook that
   * never arrives must not mean a paid order nobody knows about).
   */
  listPayments(input: { from: Date; to: Date; count?: number }): Promise<Result<{ payments: ProviderPayment[] }>>;
};

export type ProviderOptions = {
  /** Required in tests: the stub's base URL. Omitted = the real host, which refuses unless RAZORPAY_LIVE=1. */
  baseUrl?: string;
  keyId?: string;
  keySecret?: string;
  live?: boolean;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
};

const orderSchema = z.object({
  id: z.string().min(1),
  short_url: z.string().min(1),
  amount: z.number().int(),
  currency: z.string().min(1),
  status: z.string().min(1),
});

const paymentItemSchema = z.object({
  id: z.string().min(1),
  amount: z.number().int().nonnegative(),
  currency: z.string().optional(),
  status: z.string().min(1),
  order_id: z.string().nullish(),
  email: z.string().nullish(),
  contact: z.string().nullish(),
  notes: z.record(z.string()).optional(),
  created_at: z.number().optional(),
});

const paymentListSchema = z.object({
  items: z.array(paymentItemSchema),
});

function assertNoLiveCall(baseUrl: string, live: boolean): void {
  let host: string;
  try {
    host = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    throw new LivePaymentRefused(`"${baseUrl}" is not a URL, so no payment client can be built from it.`);
  }
  if (host === 'api.razorpay.com' && !live) {
    throw new LivePaymentRefused();
  }
}

function isTimeout(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name;
  return name === 'TimeoutError' || name === 'AbortError';
}

function statusFailure<T = never>(status: number): Result<T> {
  if (status === 401 || status === 403) {
    return failWith(
      'PAYMENT_KEY_REJECTED',
      'The payment provider refused the saved key, so nothing was charged. Check RAZORPAY_KEY_ID on the server.',
    ) as Result<T>;
  }
  if (status === 429) {
    return failWith('PAYMENT_RATE_LIMITED', 'The payment provider is limiting how often we ask. Try again in a minute.', true) as Result<T>;
  }
  if (status >= 500) {
    return failWith('PAYMENT_UNAVAILABLE', 'The payment provider didn’t answer. Try again in a minute.', true) as Result<T>;
  }
  if (status >= 300 && status < 400) {
    return failWith('PAYMENT_REDIRECT_REFUSED', 'The payment provider answered with a redirect, which we never follow.') as Result<T>;
  }
  return failWith('PAYMENT_REFUSED', 'The payment provider refused this payment. Nothing was charged.') as Result<T>;
}

export function createRazorpayProvider(options: ProviderOptions = {}): PaymentProvider {
  const baseUrl = (options.baseUrl ?? LIVE_BASE_URL).replace(/\/+$/, '');
  const live = options.live ?? paymentsLive();
  assertNoLiveCall(baseUrl, live);

  const keyId = options.keyId ?? paymentConfigOrNull()?.keyId ?? '';
  const keySecret = options.keySecret ?? paymentConfigOrNull()?.keySecret ?? '';
  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? CALL_TIMEOUT_MS;

  return {
    kind: 'razorpay',
    live,

    async createOrder({ amountPaise, description, reference, notes, callbackUrl }) {
      if (keyId === '' || keySecret === '') {
        return failWith('PAYMENT_NOT_CONFIGURED', PAYMENT_NOT_CONFIGURED_SENTENCE);
      }
      if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
        return failWith('INVALID_INPUT', 'That price is not a whole rupee amount.');
      }

      const authorization = `Basic ${Buffer.from(`${keyId}:${keySecret}`, 'utf8').toString('base64')}`;
      const body = JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        description,
        reference_id: reference,
        notes,
        ...(callbackUrl === undefined ? {} : { callback_url: callbackUrl, callback_method: 'get' }),
      });

      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}/v1/payment_links`, {
          method: 'POST',
          headers: { authorization, 'content-type': 'application/json' },
          body,
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        if (isTimeout(error)) {
          return failWith('PAYMENT_TIMEOUT', 'The payment provider didn’t answer in time. Nothing was charged — try again.');
        }
        return failWith('PAYMENT_UNREACHABLE', 'The payment provider could not be reached. Nothing was charged — try again.', true);
      }

      if (!response.ok) return statusFailure(response.status);

      let parsed: unknown;
      try {
        parsed = await response.json();
      } catch {
        return failWith('PAYMENT_BAD_RESPONSE', 'The payment provider’s answer did not look right. Nothing was charged.');
      }
      const shape = orderSchema.safeParse(parsed);
      if (!shape.success) {
        return failWith('PAYMENT_BAD_RESPONSE', 'The payment provider’s answer did not look right. Nothing was charged.');
      }

      return ok({
        orderId: shape.data.id,
        checkoutUrl: shape.data.short_url,
        amountPaise: shape.data.amount,
        currency: shape.data.currency,
        status: shape.data.status,
      });
    },

    async listPayments({ from, to, count }) {
      if (keyId === '' || keySecret === '') {
        return failWith('PAYMENT_NOT_CONFIGURED', PAYMENT_NOT_CONFIGURED_SENTENCE);
      }

      const authorization = `Basic ${Buffer.from(`${keyId}:${keySecret}`, 'utf8').toString('base64')}`;
      const query = new URLSearchParams({
        from: String(Math.floor(from.getTime() / 1000)),
        to: String(Math.floor(to.getTime() / 1000)),
        count: String(Math.min(Math.max(count ?? 100, 1), 100)),
      });

      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}/v1/payments?${query.toString()}`, {
          method: 'GET',
          headers: { authorization },
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        if (isTimeout(error)) {
          return failWith('PAYMENT_TIMEOUT', 'The payment provider didn’t answer in time, so the check was skipped.');
        }
        return failWith('PAYMENT_UNREACHABLE', 'The payment provider could not be reached, so the check was skipped.', true);
      }

      if (!response.ok) return statusFailure(response.status);

      let parsed: unknown;
      try {
        parsed = await response.json();
      } catch {
        return failWith('PAYMENT_BAD_RESPONSE', 'The payment provider’s answer did not look right.');
      }
      const shape = paymentListSchema.safeParse(parsed);
      if (!shape.success) return failWith('PAYMENT_BAD_RESPONSE', 'The payment provider’s answer did not look right.');

      return ok({
        payments: shape.data.items.map((item) => ({
          id: item.id,
          amountPaise: item.amount,
          currency: item.currency ?? 'INR',
          status: item.status,
          orderId: item.order_id ?? null,
          email: item.email ?? null,
          contact: item.contact ?? null,
          notes: item.notes ?? {},
          createdAt: item.created_at === undefined ? null : new Date(item.created_at * 1000),
        })),
      });
    },
  };
}

/** The app's provider: refused unless both keys are present (one sentence, no throw). */
export function providerFromEnv(): Result<PaymentProvider> {
  if (paymentConfigOrNull() === null) {
    return failWith('PAYMENT_NOT_CONFIGURED', PAYMENT_NOT_CONFIGURED_SENTENCE);
  }
  return ok(createRazorpayProvider());
}

/** Read only so a screen can say which mode it is in without building a client. */
export function providerMode(): { live: boolean; configured: boolean; keys: string[] } {
  return {
    live: paymentsLive(),
    configured: paymentConfigOrNull() !== null,
    keys: [PAYMENT_KEY_ID_ENV, PAYMENT_KEY_SECRET_ENV, PAYMENT_LIVE_ENV],
  };
}
