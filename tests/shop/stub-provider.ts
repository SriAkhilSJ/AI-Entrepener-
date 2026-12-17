/**
 * The recorded provider (u4-shop, plan Step 2).
 *
 * No test ever builds a live client and no test ever moves money. This file is
 * the provider's whole surface as this unit uses it: an order it will create, a
 * webhook body it would send, its signature, a forged signature, and a refund
 * payload it might report.
 *
 * Every call is recorded, so "the provider was never asked" is an assertion about
 * real data rather than a hope about a mock.
 */

import { createHmac } from 'node:crypto';
import { ok, type Failure } from '../../src/shared/result';
import type { PaymentProvider, ProviderOrder, ProviderPayment } from '../../src/foundation/shop/provider/razorpay';

/** The secret every signed test webhook uses. Never a real one. */
export const TEST_WEBHOOK_SECRET = 'test-webhook-secret-0123456789abcdef';
/** The key pair the adapter tests hand the client. Never a real one. */
export const TEST_KEY_ID = 'rzp_test_key_id';
export const TEST_KEY_SECRET = 'rzp_test_key_secret';

export type OrderCall = {
  amountPaise: number;
  description: string;
  reference: string;
  notes: Record<string, string>;
  callbackUrl?: string;
};

export type StubProvider = PaymentProvider & {
  calls: OrderCall[];
  /** Every window the reconciliation pass asked about. */
  windows: { from: Date; to: Date; count?: number }[];
};

/** A provider that answers once, and records what it was asked. */
export function stubProvider(
  options: {
    orderId?: string;
    checkoutUrl?: string;
    amountPaise?: number;
    failure?: Failure;
    /** What the reconciliation pass will see. Empty by default. */
    payments?: ProviderPayment[];
    listFailure?: Failure;
  } = {},
): StubProvider {
  const calls: OrderCall[] = [];
  const windows: { from: Date; to: Date; count?: number }[] = [];
  return {
    kind: 'razorpay',
    live: false,
    calls,
    windows,
    async createOrder(input) {
      calls.push(input);
      if (options.failure !== undefined) return { ok: false, error: options.failure };
      const order: ProviderOrder = {
        orderId: options.orderId ?? 'pl_test_0001',
        checkoutUrl: options.checkoutUrl ?? 'https://pay.example.test/pl_test_0001',
        amountPaise: options.amountPaise ?? input.amountPaise,
        currency: 'INR',
        status: 'created',
      };
      return ok(order);
    },
    async listPayments({ from, to, count }) {
      windows.push({ from, to, ...(count === undefined ? {} : { count }) });
      if (options.listFailure !== undefined) return { ok: false, error: options.listFailure };
      return ok({ payments: options.payments ?? [] });
    },
  };
}

/** A provider that cannot be reached at all. */
export const unreachableProvider = (): StubProvider =>
  stubProvider({
    failure: {
      code: 'PAYMENT_UNREACHABLE',
      message: 'The payment provider could not be reached. Nothing was charged — try again.',
      retryable: true,
    },
  });

/* -------------------------------------------------------------------------- *
 * The bodies the provider would POST.
 * -------------------------------------------------------------------------- */

export type PaymentBodyInput = {
  paymentId: string;
  amountPaise: number;
  productId?: string;
  queueItemId?: string;
  linkToken?: string;
  orderId?: string;
  email?: string;
  contact?: string;
  event?: string;
  /** `captured` by default; `failed` and `authorized` are the ones a test sends. */
  status?: string;
};

export function paymentBody(input: PaymentBodyInput): string {
  const notes: Record<string, string> = {};
  if (input.productId !== undefined) notes.productId = input.productId;
  if (input.queueItemId !== undefined) notes.queueItemId = input.queueItemId;
  if (input.linkToken !== undefined) notes.linkToken = input.linkToken;

  return JSON.stringify({
    entity: 'event',
    event: input.event ?? 'payment_link.paid',
    payload: {
      payment: {
        entity: {
          id: input.paymentId,
          entity: 'payment',
          amount: input.amountPaise,
          currency: 'INR',
          status: input.status ?? 'captured',
          order_id: input.orderId ?? null,
          method: 'upi',
          ...(input.email === undefined ? {} : { email: input.email }),
          ...(input.contact === undefined ? {} : { contact: input.contact }),
          notes,
        },
      },
      payment_link: {
        entity: {
          id: input.orderId ?? 'pl_test_0001',
          entity: 'payment_link',
          amount: input.amountPaise,
          currency: 'INR',
          status: 'paid',
          notes,
        },
      },
    },
  });
}

export type RefundBodyInput = {
  refundId: string;
  paymentId: string;
  amountPaise: number;
  event?: string;
};

export function refundBody(input: RefundBodyInput): string {
  return JSON.stringify({
    entity: 'event',
    event: input.event ?? 'refund.processed',
    payload: {
      refund: {
        entity: {
          id: input.refundId,
          entity: 'refund',
          payment_id: input.paymentId,
          amount: input.amountPaise,
          currency: 'INR',
          status: 'processed',
        },
      },
    },
  });
}

/** The signature the provider would send: HMAC-SHA256 over the raw body. */
export function sign(rawBody: string, secret = TEST_WEBHOOK_SECRET): string {
  return createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

/**
 * A signature that is the right shape and the wrong value. "Forged" is not a
 * missing header: it is a caller who read the design and tried anyway.
 */
export function forgedSignature(rawBody: string): string {
  return sign(rawBody, 'not-the-webhook-secret');
}

/* -------------------------------------------------------------------------- *
 * The HTTP adapters, for the client's own tests.
 * -------------------------------------------------------------------------- */

export type FetchCall = { url: string; method: string; body: string | null; headers: Record<string, string> };

export type StubFetch = {
  (input: string, init?: RequestInit): Promise<Response>;
  calls: FetchCall[];
};

function headersOf(init?: RequestInit): Record<string, string> {
  const record: Record<string, string> = {};
  const raw = init?.headers;
  if (raw === undefined) return record;
  if (raw instanceof Headers) {
    raw.forEach((value, key) => {
      record[key.toLowerCase()] = value;
    });
    return record;
  }
  if (Array.isArray(raw)) {
    for (const [key, value] of raw) record[key.toLowerCase()] = String(value);
    return record;
  }
  for (const [key, value] of Object.entries(raw)) record[key.toLowerCase()] = String(value);
  return record;
}

/** A `fetch` that answers with one scripted response and records every call. */
export function stubFetch(
  respond: (call: FetchCall) => { status: number; body?: unknown; text?: string },
): StubFetch {
  const calls: FetchCall[] = [];
  const impl = async (input: string, init?: RequestInit): Promise<Response> => {
    const call: FetchCall = {
      url: input,
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? init.body : null,
      headers: headersOf(init),
    };
    calls.push(call);
    const answer = respond(call);
    if (answer.text !== undefined) {
      return new Response(answer.text, { status: answer.status });
    }
    return new Response(JSON.stringify(answer.body ?? {}), {
      status: answer.status,
      headers: { 'content-type': 'application/json' },
    });
  };
  return Object.assign(impl, { calls });
}

export const ORDER_RESPONSE = {
  id: 'pl_test_0001',
  short_url: 'https://pay.example.test/pl_test_0001',
  amount: 29_900,
  currency: 'INR',
  status: 'created',
};
