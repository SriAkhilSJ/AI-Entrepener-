/**
 * C11 PaymentClient — the ONLY module allowed to speak to the payment provider.
 *
 * Razorpay mapping (plan Step 7, revision 5):
 * - createCheckout: POST {baseUrl}/payment_links -> { checkoutUrl: short_url, providerRef: id }
 * - refund:   POST {baseUrl}/payments/{provider_payment_id}/refund with
 *             X-Refund-Idempotency: operationKey and body
 *             { amount, speed: "normal", receipt: operationKey }; never generates a key,
 *             never auto-resends.
 * - getRefund: GET {baseUrl}/refunds/{refundRef} (read-only)
 * - lookupRefund: GET {baseUrl}/payments/{provider_payment_id}/refunds?count=100&skip=N
 *   (paginated bounded; exact receipt + payment_id + amount + currency match only)
 * - verifyWebhook: HMAC-SHA256 over raw bytes with RAZORPAY_WEBHOOK_SECRET, timing-safe.
 *
 * Timeout: 30 s on every call. Credentials come only from server env and are
 * never logged.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { commerceSales, type SaleRow } from '../db/u6-schema';
import { scope } from '../db/tenancy';
import type { Authorization } from '../content/approvalGate';
import { paymentProviderEnv, type PaymentProviderEnv } from './config';

export const PAYMENT_TIMEOUT_MS = 30_000;
export const LOOKUP_PAGE_SIZE = 100;
export const LOOKUP_MAX_PAGES = 10;

export type PaymentCheckoutResult = {
  checkoutUrl: string;
  providerRef: string;
};

export type ProviderRefundStatus = 'Succeeded' | 'Failed' | 'Processing';

export type GetRefundResult = {
  refundRef: string;
  providerRefundId: string;
  status: ProviderRefundStatus;
  amountMinor: number;
  currency: string;
  paymentId: string;
  receipt: string | null;
  failureCode?: string | null;
};

export type RefundLookupStatus =
  | 'Succeeded'
  | 'Failed'
  | 'Processing'
  | 'NotFound'
  | 'Ambiguous'
  | 'Unavailable';

export type RefundLookupResult = {
  found: boolean;
  refundRef: string | null;
  providerRefundId: string | null;
  status: RefundLookupStatus;
  amountMinor: number | null;
  currency: string | null;
  paymentId: string | null;
  failureCode?: string | null;
};

export interface PaymentClient {
  createCheckout(
    projectId: string,
    listingId: string,
    amountMinor: number,
    auth: Authorization,
  ): Promise<PaymentCheckoutResult>;
  refund(
    projectId: string,
    saleId: string,
    amountMinor: number,
    auth: Authorization,
    operationKey: string,
  ): Promise<{ refundRef: string }>;
  verifyWebhook(rawBody: Uint8Array, signature: string): boolean;
  getRefund(projectId: string, refundRef: string): Promise<GetRefundResult>;
  lookupRefund(
    projectId: string,
    saleId: string,
    operationKey: string,
    expected: { amountMinor: number; currency: string },
  ): Promise<RefundLookupResult>;
}

export type PaymentErrorKind =
  | 'rejected'
  | 'timeout'
  | 'network'
  | 'server'
  | 'unknown'
  | 'not_found'
  | 'unavailable';

/** Typed provider error; `rejected` is the only definitive outcome. */
export class PaymentProviderError extends Error {
  readonly kind: PaymentErrorKind;
  readonly httpStatus?: number;
  readonly definitive: boolean;
  readonly failureCode?: string;

  constructor(
    kind: PaymentErrorKind,
    message?: string,
    options: { httpStatus?: number; failureCode?: string } = {},
  ) {
    super(message ?? kind);
    this.name = 'PaymentProviderError';
    this.kind = kind;
    this.httpStatus = options.httpStatus;
    this.definitive = kind === 'rejected';
    this.failureCode = options.failureCode;
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type RazorpayClientOptions = {
  db: Db;
  env?: PaymentProviderEnv;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  now?: () => Date;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function isTimeoutError(error: unknown): boolean {
  if (error instanceof PaymentProviderError && error.kind === 'timeout') return true;
  if (!(error instanceof Error)) return false;
  return (
    error.name === 'AbortError' ||
    error.name === 'TimeoutError' ||
    /timeout|aborted/i.test(error.message)
  );
}

function normalizeStatus(raw: unknown): ProviderRefundStatus {
  if (raw === 'processed') return 'Succeeded';
  if (raw === 'failed') return 'Failed';
  return 'Processing';
}

/** Performs a bounded fetch with AbortController + race timeout (fake-timer safe). */
async function fetchWithTimeout(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new PaymentProviderError('timeout', 'The payment provider did not answer in time.'));
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      fetchImpl(url, { ...init, signal: controller.signal }),
      timeoutPromise,
    ]);
  } catch (error) {
    if (timedOut || isTimeoutError(error)) {
      throw new PaymentProviderError('timeout', 'The payment provider did not answer in time.');
    }
    if (error instanceof PaymentProviderError) throw error;
    throw new PaymentProviderError('network', 'The payment provider could not be reached.');
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function basicAuth(env: PaymentProviderEnv): string {
  return `Basic ${Buffer.from(`${env.keyId}:${env.keySecret}`, 'utf8').toString('base64')}`;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    throw new PaymentProviderError('unknown', 'The payment provider returned an unreadable response.', {
      httpStatus: response.status,
    });
  }
}

function errorForStatus(status: number): PaymentProviderError {
  if (status === 408 || status === 429) {
    return new PaymentProviderError('unknown', 'The payment provider outcome is unknown.', {
      httpStatus: status,
    });
  }
  if (status >= 500) {
    return new PaymentProviderError('server', 'The payment provider failed.', { httpStatus: status });
  }
  if (status === 404) {
    return new PaymentProviderError('not_found', 'The payment provider resource was not found.', {
      httpStatus: status,
      failureCode: 'NOT_FOUND',
    });
  }
  if (status >= 400 && status < 500) {
    return new PaymentProviderError('rejected', 'The payment provider rejected the request.', {
      httpStatus: status,
      failureCode: 'INVALID_INPUT',
    });
  }
  return new PaymentProviderError('unknown', 'The payment provider answered unexpectedly.', {
    httpStatus: status,
  });
}

export function createRazorpayPaymentClient(options: RazorpayClientOptions): PaymentClient {
  const db = options.db;
  const env = options.env ?? paymentProviderEnv();
  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? PAYMENT_TIMEOUT_MS;
  const baseUrl = env.baseUrl.replace(/\/+$/, '');

  async function loadSale(projectId: string, saleId: string): Promise<SaleRow | null> {
    const scoped = scope(projectId).projectId;
    const [row] = await db
      .select()
      .from(commerceSales)
      .where(and(eq(commerceSales.projectId, scoped), eq(commerceSales.saleId, saleId)))
      .limit(1);
    return row ?? null;
  }

  async function postJson(
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; body: unknown }> {
    const response = await fetchWithTimeout(
      fetchImpl,
      `${baseUrl}${path}`,
      {
        method: 'POST',
        headers: {
          authorization: basicAuth(env),
          'content-type': 'application/json',
          ...headers,
        },
        body: JSON.stringify(body),
        redirect: 'manual',
      },
      timeoutMs,
    );
    if (!response.ok) throw errorForStatus(response.status);
    return { status: response.status, body: await readJson(response) };
  }

  async function getJson(path: string): Promise<{ status: number; body: unknown }> {
    const response = await fetchWithTimeout(
      fetchImpl,
      `${baseUrl}${path}`,
      {
        method: 'GET',
        headers: { authorization: basicAuth(env) },
        redirect: 'manual',
      },
      timeoutMs,
    );
    if (!response.ok) throw errorForStatus(response.status);
    return { status: response.status, body: await readJson(response) };
  }

  return {
    async createCheckout(projectId, listingId, amountMinor, auth) {
      if (
        !auth ||
        auth.action !== 'sell' ||
        auth.projectId !== projectId ||
        auth.subjectId !== listingId
      ) {
        throw new PaymentProviderError('rejected', 'A valid sell authorization is required.', {
          failureCode: 'APPROVAL_SCOPE_MISMATCH',
        });
      }
      if (!Number.isInteger(amountMinor) || amountMinor < 0) {
        throw new PaymentProviderError('rejected', 'amountMinor must be a non-negative integer.', {
          failureCode: 'INVALID_INPUT',
        });
      }
      const result = await postJson('/payment_links', {
        amount: amountMinor,
        currency: 'INR',
        description: `Listing ${listingId}`,
        reference_id: `u6c-${auth.authorizationId}`,
        callback_url: `${process.env.APP_ORIGIN ?? ''}/buy/${listingId}?paid=1`,
        callback_method: 'get',
      });
      const record = asRecord(result.body);
      const id = record['id'];
      const shortUrl = record['short_url'];
      if (typeof id !== 'string' || id.trim() === '' || typeof shortUrl !== 'string' || shortUrl.trim() === '') {
        throw new PaymentProviderError('unknown', 'The payment provider answer was not a checkout link.');
      }
      return { checkoutUrl: shortUrl, providerRef: id };
    },

    async refund(projectId, saleId, amountMinor, auth, operationKey) {
      if (
        !auth ||
        auth.action !== 'refund' ||
        auth.projectId !== projectId ||
        auth.subjectId !== saleId ||
        auth.amountMinor !== amountMinor
      ) {
        throw new PaymentProviderError('rejected', 'A matching refund authorization is required.', {
          failureCode: 'APPROVAL_SCOPE_MISMATCH',
        });
      }
      if (typeof operationKey !== 'string' || operationKey.trim() === '') {
        throw new PaymentProviderError('rejected', 'An operation key is required.', {
          failureCode: 'INVALID_INPUT',
        });
      }
      const sale = await loadSale(projectId, saleId);
      if (!sale) {
        throw new PaymentProviderError('unknown', 'The named sale was not found.');
      }
      const encodedPayment = encodeURIComponent(sale.providerPaymentId);
      const result = await postJson(
        `/payments/${encodedPayment}/refund`,
        { amount: amountMinor, speed: 'normal', receipt: operationKey },
        { 'X-Refund-Idempotency': operationKey },
      );
      const record = asRecord(result.body);
      const id = record['id'];
      if (typeof id !== 'string' || id.trim() === '') {
        throw new PaymentProviderError(
          'unknown',
          'The payment provider accepted the refund call but did not return a refund id.',
        );
      }
      return { refundRef: id };
    },

    verifyWebhook(rawBody, signature) {
      if (!signature || typeof signature !== 'string' || env.webhookSecret === '') return false;
      const provided = signature.startsWith('sha256=') ? signature.slice(7) : signature;
      const expected = createHmac('sha256', env.webhookSecret).update(rawBody).digest('hex');
      const a = Buffer.from(expected, 'utf8');
      const b = Buffer.from(provided, 'utf8');
      if (a.length !== b.length) return false;
      try {
        return timingSafeEqual(a, b);
      } catch {
        return false;
      }
    },

    async getRefund(_projectId, refundRef) {
      if (typeof refundRef !== 'string' || refundRef.trim() === '') {
        throw new PaymentProviderError('not_found', 'A refund reference is required.');
      }
      const result = await getJson(`/refunds/${encodeURIComponent(refundRef)}`);
      const record = asRecord(result.body);
      const id = record['id'];
      const paymentId = record['payment_id'];
      const amount = record['amount'];
      const currency = record['currency'];
      const receipt = record['receipt'];
      if (
        typeof id !== 'string' ||
        typeof paymentId !== 'string' ||
        typeof amount !== 'number' ||
        typeof currency !== 'string'
      ) {
        throw new PaymentProviderError('unavailable', 'The payment provider refund answer was incomplete.');
      }
      const status = normalizeStatus(record['status']);
      return {
        refundRef,
        providerRefundId: id,
        status,
        amountMinor: amount,
        currency,
        paymentId,
        receipt: typeof receipt === 'string' ? receipt : null,
        ...(status === 'Failed' ? { failureCode: 'INVALID_INPUT' } : {}),
      };
    },

    async lookupRefund(projectId, saleId, operationKey, expected) {
      const sale = await loadSale(projectId, saleId);
      if (!sale) {
        return {
          found: false,
          refundRef: null,
          providerRefundId: null,
          status: 'Unavailable',
          amountMinor: null,
          currency: null,
          paymentId: null,
        };
      }
      const paymentId = sale.providerPaymentId;
      let skip = 0;
      let sawFullPage = false;
      const exact: Record<string, unknown>[] = [];
      let mismatch = false;
      try {
        for (let page = 0; page < LOOKUP_MAX_PAGES; page += 1) {
          const result = await getJson(
            `/payments/${encodeURIComponent(paymentId)}/refunds?count=${LOOKUP_PAGE_SIZE}&skip=${skip}`,
          );
          const record = asRecord(result.body);
          const items = Array.isArray(record['items']) ? record['items'] : null;
          if (items === null) {
            return {
              found: false,
              refundRef: null,
              providerRefundId: null,
              status: 'Unavailable',
              amountMinor: null,
              currency: null,
              paymentId: null,
            };
          }
          for (const rawItem of items) {
            const item = asRecord(rawItem);
            const receipt = item['receipt'];
            if (receipt !== operationKey) continue;
            const itemPaymentId = item['payment_id'];
            const itemAmount = item['amount'];
            const itemCurrency = item['currency'];
            if (
              itemPaymentId !== paymentId ||
              itemAmount !== expected.amountMinor ||
              itemCurrency !== expected.currency ||
              typeof item['id'] !== 'string'
            ) {
              mismatch = true;
              continue;
            }
            exact.push(item);
          }
          const itemCount = items.length;
          if (itemCount < LOOKUP_PAGE_SIZE) {
            sawFullPage = false;
            break;
          }
          sawFullPage = true;
          skip += itemCount;
          if (page === LOOKUP_MAX_PAGES - 1) {
            // Paged past the bounded page limit: incomplete pagination.
            return {
              found: false,
              refundRef: null,
              providerRefundId: null,
              status: 'Unavailable',
              amountMinor: null,
              currency: null,
              paymentId: null,
            };
          }
        }
      } catch (error) {
        if (error instanceof PaymentProviderError && error.kind === 'not_found') {
          return {
            found: false,
            refundRef: null,
            providerRefundId: null,
            status: 'NotFound',
            amountMinor: null,
            currency: null,
            paymentId: null,
          };
        }
        return {
          found: false,
          refundRef: null,
          providerRefundId: null,
          status: 'Unavailable',
          amountMinor: null,
          currency: null,
          paymentId: null,
        };
      }
      if (mismatch || exact.length > 1) {
        return {
          found: false,
          refundRef: null,
          providerRefundId: null,
          status: 'Ambiguous',
          amountMinor: null,
          currency: null,
          paymentId: null,
        };
      }
      if (exact.length === 0) {
        void sawFullPage;
        return {
          found: false,
          refundRef: null,
          providerRefundId: null,
          status: 'NotFound',
          amountMinor: null,
          currency: null,
          paymentId: null,
        };
      }
      const match = exact[0]!;
      const status = normalizeStatus(match['status']);
      return {
        found: true,
        refundRef: typeof match['id'] === 'string' ? match['id'] : null,
        providerRefundId: typeof match['id'] === 'string' ? match['id'] : null,
        status,
        amountMinor: expected.amountMinor,
        currency: expected.currency,
        paymentId,
        ...(status === 'Failed' ? { failureCode: 'INVALID_INPUT' } : {}),
      };
    },
  };
}
