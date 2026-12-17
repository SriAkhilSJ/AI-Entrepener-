/**
 * Signed payment webhook (W2/W4, BR6.3/BR6.5, C12, NFR33.2).
 *
 * Raw-body signature verification runs before parsing. Refusals 401/400/404 write
 * a portfolio-level U1 audit (projectId null, actor system, action payment.webhook,
 * reasonCode = refusal code, details {providerEventId, eventType} nullable) and
 * no domain row. Composite event key is `pay:<event.id>`.
 */

import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { transaction } from '../db/client';
import {
  commerceCheckouts,
  commerceWebhookEvents,
  sales,
  type RefundRow,
  type SaleRow,
} from '../db/u6-schema';
import { isCommerceError } from './errors';
import type { Logger } from '../../shared/logger';
import type { PaymentClient } from './paymentClient';
import { resolveCommerceRuntime } from './runtime';
import {
  appendCommerceAudit,
  createBuyer,
  createRefundRow,
  createSaleRow,
  findBuyerByRef,
  findCheckoutByProviderRef,
  findSaleByProviderKeys,
  findUnresolvedRefundForSale,
  findRefundByProviderRefundId,
  getListing,
  insertWebhookEventIfNew,
  updateCheckout,
} from './repo';
import { enqueueFact } from './outbox';
import { applyRefundSucceededTx, emitRefundLog, emitSaleLog } from './refund';

export type PaymentWebhookOutcome =
  | 'accepted'
  | 'duplicate'
  | 'amount_mismatch'
  | 'bad_signature'
  | 'invalid_body'
  | 'unknown_ref';

export type PaymentWebhookResult = {
  status: 200 | 400 | 401 | 404;
  outcome: PaymentWebhookOutcome;
  code?: 'BAD_SIGNATURE' | 'INVALID_WEBHOOK_BODY' | 'UNKNOWN_REF' | 'AMOUNT_MISMATCH';
  body: Record<string, unknown>;
};

export type PaymentWebhookOptions = {
  rawBody: Uint8Array | string;
  signature?: string | null;
  now?: Date | (() => Date);
  logger?: Logger;
  paymentClient?: PaymentClient;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function nonBlankString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function nonNegInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function maskEmail(value: string): string {
  const at = value.indexOf('@');
  if (at <= 0) return '***';
  return `${value[0]}***${value.slice(at)}`;
}

function maskName(value: string): string {
  const trimmed = value.trim();
  if (trimmed === '') return '***';
  return `${trimmed[0]}***`;
}

function sqlState(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4; depth += 1) {
    if (current && typeof current === 'object') {
      const code = (current as { code?: unknown }).code;
      if (typeof code === 'string') return code;
      current = (current as { cause?: unknown }).cause;
    } else break;
  }
  return undefined;
}

function logWebhook(
  logger: Logger,
  fields: {
    projectId: string | null;
    providerEventId: string | null;
    eventType: string | null;
    outcome: PaymentWebhookOutcome;
    httpStatus: 200 | 400 | 401 | 404;
  },
): void {
  if (fields.httpStatus === 200) logger.info('payment.webhook', fields);
  else logger.warn('payment.webhook', fields);
}

async function portfolioRefusal(
  db: Db,
  logger: Logger,
  at: Date,
  input: {
    code: 'BAD_SIGNATURE' | 'INVALID_WEBHOOK_BODY' | 'UNKNOWN_REF';
    status: 400 | 401 | 404;
    outcome: PaymentWebhookOutcome;
    providerEventId: string | null;
    eventType: string | null;
  },
): Promise<PaymentWebhookResult> {
  await appendCommerceAudit(db, {
    projectId: null,
    actor: 'system',
    action: 'payment.webhook',
    reasonCode: input.code,
    subjectKind: 'webhook_security',
    subjectId:
      input.code === 'BAD_SIGNATURE'
        ? 'signature_failure'
        : input.code === 'INVALID_WEBHOOK_BODY'
          ? 'invalid_body'
          : 'unknown_ref',
    details: { providerEventId: input.providerEventId, eventType: input.eventType },
    occurredAt: at,
  });
  logWebhook(logger, {
    projectId: null,
    providerEventId: input.providerEventId,
    eventType: input.eventType,
    outcome: input.outcome,
    httpStatus: input.status,
  });
  return {
    status: input.status,
    outcome: input.outcome,
    code: input.code,
    body: { ok: false, code: input.code },
  };
}

function buyerIdentity(
  projectId: string,
  paymentId: string,
  entity: Record<string, unknown>,
): { buyerRef: string; emailMasked: string | null; nameMasked: string | null } {
  const email = nonBlankString(entity['email']);
  const contact = nonBlankString(entity['contact']);
  const customerId = nonBlankString(entity['customer_id']);
  const sourceRef = customerId ?? email ?? contact ?? paymentId;
  return {
    buyerRef: `buyer_${sha256(`buyer:v1:${projectId}:${sourceRef}`)}`,
    emailMasked: email === null ? null : maskEmail(email),
    nameMasked:
      nonBlankString(entity['name']) === null
        ? null
        : maskName(nonBlankString(entity['name']) as string),
  };
}

type PaymentEvent = {
  providerEventId: string;
  paymentId: string;
  providerRef: string;
  amountMinor: number;
  currency: string;
  entity: Record<string, unknown>;
};

function parsePaymentEvent(body: Record<string, unknown>): PaymentEvent | null {
  const payload = asRecord(body['payload']);
  const payment = asRecord(payload['payment']);
  const entity = asRecord(payment['entity']);
  const paymentId = nonBlankString(entity['id']);
  const providerRef =
    nonBlankString(entity['provider_ref']) ??
    nonBlankString(entity['payment_link_id']) ??
    nonBlankString(entity['order_id']);
  const amountMinor = nonNegInt(entity['amount']);
  const currency = nonBlankString(entity['currency']);
  if (!paymentId || !providerRef || amountMinor === null || !currency) return null;
  return {
    providerEventId: `pay:${String(body['id'])}`,
    paymentId,
    providerRef,
    amountMinor,
    currency,
    entity,
  };
}

type RefundEvent = {
  providerEventId: string;
  providerRefundId: string;
  paymentId: string;
  providerRef: string | null;
  amountMinor: number;
  currency: string;
  receipt: string;
};

function parseRefundEvent(body: Record<string, unknown>): RefundEvent | null {
  const payload = asRecord(body['payload']);
  const refund = asRecord(payload['refund']);
  const entity = asRecord(refund['entity']);
  const providerRefundId = nonBlankString(entity['id']);
  const paymentId = nonBlankString(entity['payment_id']);
  const amountMinor = nonNegInt(entity['amount']);
  const currency = nonBlankString(entity['currency']);
  const receipt = nonBlankString(entity['receipt']);
  if (!providerRefundId || !paymentId || amountMinor === null || !currency || !receipt) {
    return null;
  }
  return {
    providerEventId: `pay:${String(body['id'])}`,
    providerRefundId,
    paymentId,
    providerRef: nonBlankString(entity['provider_ref']) ?? nonBlankString(entity['order_id']),
    amountMinor,
    currency,
    receipt,
  };
}

export async function handlePaymentWebhook(
  db: Db,
  options: PaymentWebhookOptions,
): Promise<PaymentWebhookResult> {
  const runtime = resolveCommerceRuntime(db);
  const logger = options.logger ?? runtime.logger;
  const at =
    options.now instanceof Date
      ? options.now
      : typeof options.now === 'function'
        ? options.now()
        : runtime.now();
  const paymentClient = options.paymentClient ?? runtime.paymentClient;
  const rawText =
    typeof options.rawBody === 'string'
      ? options.rawBody
      : new TextDecoder().decode(options.rawBody);
  const rawBytes =
    typeof options.rawBody === 'string'
      ? new TextEncoder().encode(options.rawBody)
      : options.rawBody;

  if (!paymentClient.verifyWebhook(rawBytes, options.signature ?? '')) {
    return portfolioRefusal(db, logger, at, {
      code: 'BAD_SIGNATURE',
      status: 401,
      outcome: 'bad_signature',
      providerEventId: null,
      eventType: null,
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText) as unknown;
  } catch {
    return portfolioRefusal(db, logger, at, {
      code: 'INVALID_WEBHOOK_BODY',
      status: 400,
      outcome: 'invalid_body',
      providerEventId: null,
      eventType: null,
    });
  }
  const body = asRecord(parsed);
  const eventId = nonBlankString(body['id']);
  const eventType = nonBlankString(body['event']);
  if (!eventId || !eventType) {
    return portfolioRefusal(db, logger, at, {
      code: 'INVALID_WEBHOOK_BODY',
      status: 400,
      outcome: 'invalid_body',
      providerEventId: null,
      eventType: null,
    });
  }
  const providerEventId = `pay:${eventId}`;

  if (eventType !== 'payment.captured' && eventType !== 'refund.processed') {
    await appendCommerceAudit(db, {
      projectId: null,
      actor: 'system',
      action: 'payment.webhook',
      reasonCode: null,
      subjectKind: 'webhook_event',
      subjectId: providerEventId,
      details: { providerEventId, eventType },
      occurredAt: at,
    });
    logWebhook(logger, {
      projectId: null,
      providerEventId,
      eventType,
      outcome: 'accepted',
      httpStatus: 200,
    });
    return { status: 200, outcome: 'accepted', body: { ok: true, outcome: 'accepted' } };
  }

  if (eventType === 'payment.captured') {
    return handlePaymentCaptured(db, logger, at, providerEventId, eventType, body);
  }
  return handleRefundProcessed(db, logger, at, providerEventId, eventType, body);
}

async function handlePaymentCaptured(
  db: Db,
  logger: Logger,
  at: Date,
  providerEventId: string,
  eventType: string,
  body: Record<string, unknown>,
): Promise<PaymentWebhookResult> {
  const event = parsePaymentEvent(body);
  if (!event) {
    return portfolioRefusal(db, logger, at, {
      code: 'INVALID_WEBHOOK_BODY',
      status: 400,
      outcome: 'invalid_body',
      providerEventId: null,
      eventType: null,
    });
  }
  const checkout = await findCheckoutByProviderRef(db, event.providerRef, 'razorpay');
  if (!checkout) {
    return portfolioRefusal(db, logger, at, {
      code: 'UNKNOWN_REF',
      status: 404,
      outcome: 'unknown_ref',
      providerEventId: event.providerEventId,
      eventType,
    });
  }
  type Outcome =
    | { kind: 'duplicate' }
    | { kind: 'amount_mismatch' }
    | { kind: 'accepted'; sale: SaleRow };
  let outcome: Outcome;
  try {
    outcome = await transaction(async (tx) => {
      const inserted = await insertWebhookEventIfNew(tx, {
        projectId: checkout.projectId,
        providerEventId: event.providerEventId,
        eventType,
        receivedAt: at,
      });
      if (!inserted) return { kind: 'duplicate' as const };
      const [lockedCheckout] = await tx
        .select()
        .from(commerceCheckouts)
        .where(
          and(
            eq(commerceCheckouts.projectId, checkout.projectId),
            eq(commerceCheckouts.checkoutId, checkout.checkoutId),
          ),
        )
        .for('update')
        .limit(1);
      const currentCheckout = lockedCheckout ?? checkout;
      if (currentCheckout.state === 'Confirmed' || currentCheckout.saleId !== null) {
        await tx
          .update(commerceWebhookEvents)
          .set({ processedAt: at })
          .where(
            and(
              eq(commerceWebhookEvents.projectId, checkout.projectId),
              eq(commerceWebhookEvents.providerEventId, event.providerEventId),
            ),
          );
        return { kind: 'duplicate' as const };
      }
      if (
        event.amountMinor !== currentCheckout.amountMinor ||
        event.currency !== currentCheckout.currency
      ) {
        await appendCommerceAudit(tx, {
          projectId: checkout.projectId,
          actor: 'system',
          action: 'payment.webhook',
          reasonCode: 'AMOUNT_MISMATCH',
          subjectKind: 'checkout',
          subjectId: currentCheckout.checkoutId,
          details: {
            providerEventId: event.providerEventId,
            eventType,
            checkoutId: currentCheckout.checkoutId,
          },
          occurredAt: at,
        });
        await tx
          .update(commerceWebhookEvents)
          .set({ processedAt: at })
          .where(
            and(
              eq(commerceWebhookEvents.projectId, checkout.projectId),
              eq(commerceWebhookEvents.providerEventId, event.providerEventId),
            ),
          );
        return { kind: 'amount_mismatch' as const };
      }
      const listing = await getListing(tx, checkout.projectId, currentCheckout.listingId);
      const identity = buyerIdentity(checkout.projectId, event.paymentId, event.entity);
      let buyer = await findBuyerByRef(tx, checkout.projectId, identity.buyerRef);
      if (!buyer) {
        buyer = await createBuyer(tx, {
          projectId: checkout.projectId,
          buyerRef: identity.buyerRef,
          emailMasked: identity.emailMasked,
          nameMasked: identity.nameMasked,
          at,
        });
      }
      const saleState: SaleRow['state'] = listing.fileMediaId ? 'DeliveryPending' : 'Paid';
      const sale = await createSaleRow(tx, {
        projectId: checkout.projectId,
        checkoutId: currentCheckout.checkoutId,
        listingId: currentCheckout.listingId,
        listingVersion: currentCheckout.listingVersion,
        listingContentHash: currentCheckout.listingContentHash,
        buyerId: buyer.buyerId,
        provider: currentCheckout.provider,
        providerPaymentId: event.paymentId,
        providerRef: currentCheckout.providerRef,
        amountMinor: currentCheckout.amountMinor,
        currency: currentCheckout.currency,
        state: saleState,
        paidAt: at,
        at,
      });
      await updateCheckout(tx, checkout.projectId, currentCheckout.checkoutId, {
        state: 'Confirmed',
        saleId: sale.saleId,
        completedAt: at,
        expiredAt: null,
      });
      await enqueueFact(tx, {
        projectId: checkout.projectId,
        fact: {
          kind: 'sale',
          saleId: sale.saleId,
          checkoutId: sale.checkoutId,
          listingId: sale.listingId,
          providerPaymentId: sale.providerPaymentId,
          amountMinor: sale.amountMinor,
          currency: sale.currency,
          paidAt: at,
        },
      });
      await appendCommerceAudit(tx, {
        projectId: checkout.projectId,
        actor: 'system',
        action: 'sale.confirmed',
        reasonCode: null,
        subjectKind: 'sale',
        subjectId: sale.saleId,
        details: {
          saleId: sale.saleId,
          checkoutId: sale.checkoutId,
          listingId: sale.listingId,
          amountMinor: sale.amountMinor,
          providerPaymentId: sale.providerPaymentId,
        },
        occurredAt: at,
      });
      await tx
        .update(commerceWebhookEvents)
        .set({ processedAt: at })
        .where(
          and(
            eq(commerceWebhookEvents.projectId, checkout.projectId),
            eq(commerceWebhookEvents.providerEventId, event.providerEventId),
          ),
        );
      return { kind: 'accepted' as const, sale };
    }, db);
  } catch (error) {
    if (sqlState(error) === '23505') {
      logWebhook(logger, {
        projectId: checkout.projectId,
        providerEventId: event.providerEventId,
        eventType,
        outcome: 'duplicate',
        httpStatus: 200,
      });
      return { status: 200, outcome: 'duplicate', body: { ok: true, outcome: 'duplicate' } };
    }
    throw error;
  }
  if (outcome.kind === 'duplicate') {
    logWebhook(logger, {
      projectId: checkout.projectId,
      providerEventId: event.providerEventId,
      eventType,
      outcome: 'duplicate',
      httpStatus: 200,
    });
    return { status: 200, outcome: 'duplicate', body: { ok: true, outcome: 'duplicate' } };
  }
  if (outcome.kind === 'amount_mismatch') {
    logWebhook(logger, {
      projectId: checkout.projectId,
      providerEventId: event.providerEventId,
      eventType,
      outcome: 'amount_mismatch',
      httpStatus: 200,
    });
    return {
      status: 200,
      outcome: 'amount_mismatch',
      body: { ok: true, outcome: 'amount_mismatch' },
    };
  }
  emitSaleLog(logger, outcome.sale);
  logWebhook(logger, {
    projectId: checkout.projectId,
    providerEventId: event.providerEventId,
    eventType,
    outcome: 'accepted',
    httpStatus: 200,
  });
  return {
    status: 200,
    outcome: 'accepted',
    body: { ok: true, outcome: 'accepted', saleId: outcome.sale.saleId },
  };
}

async function handleRefundProcessed(
  db: Db,
  logger: Logger,
  at: Date,
  providerEventId: string,
  eventType: string,
  body: Record<string, unknown>,
): Promise<PaymentWebhookResult> {
  const event = parseRefundEvent(body);
  if (!event) {
    return portfolioRefusal(db, logger, at, {
      code: 'INVALID_WEBHOOK_BODY',
      status: 400,
      outcome: 'invalid_body',
      providerEventId: null,
      eventType: null,
    });
  }
  const resolvedSale = await findSaleByProviderKeys(db, {
    providerPaymentId: event.paymentId,
    providerRef: event.providerRef,
    provider: 'razorpay',
  });
  if (!resolvedSale) {
    return portfolioRefusal(db, logger, at, {
      code: 'UNKNOWN_REF',
      status: 404,
      outcome: 'unknown_ref',
      providerEventId: event.providerEventId,
      eventType,
    });
  }
  type RefundOutcome =
    | { kind: 'duplicate' }
    | { kind: 'amount_mismatch' }
    | { kind: 'exceeds' }
    | { kind: 'mismatch'; refund: RefundRow }
    | { kind: 'noop' }
    | { kind: 'accepted'; refund: RefundRow; sale: SaleRow; changed: boolean };
  let outcome: RefundOutcome;
  try {
    outcome = await transaction(async (tx) => {
      const inserted = await insertWebhookEventIfNew(tx, {
        projectId: resolvedSale.projectId,
        providerEventId: event.providerEventId,
        eventType,
        receivedAt: at,
      });
      if (!inserted) return { kind: 'duplicate' as const };
      const [lockedSale] = await tx
        .select()
        .from(sales)
        .where(and(eq(sales.projectId, resolvedSale.projectId), eq(sales.saleId, resolvedSale.saleId)))
        .for('update')
        .limit(1);
      const sale = lockedSale ?? resolvedSale;
      const markProcessed = async (): Promise<void> => {
        await tx
          .update(commerceWebhookEvents)
          .set({ processedAt: at })
          .where(
            and(
              eq(commerceWebhookEvents.projectId, resolvedSale.projectId),
              eq(commerceWebhookEvents.providerEventId, event.providerEventId),
            ),
          );
      };
      const existingByProvider = await findRefundByProviderRefundId(
        tx,
        sale.provider,
        event.providerRefundId,
      );
      if (existingByProvider && existingByProvider.state === 'Succeeded') {
        await markProcessed();
        return { kind: 'noop' as const };
      }
      const unresolved = await findUnresolvedRefundForSale(tx, sale.projectId, sale.saleId);
      const localRefund = existingByProvider ?? unresolved;
      if (localRefund) {
        const receiptMatches = event.receipt === localRefund.operationKey;
        const paymentMatches = event.paymentId === sale.providerPaymentId;
        const amountMatches = event.amountMinor === localRefund.amountMinor;
        const currencyMatches = event.currency === sale.currency;
        const providerRefundMatches =
          (localRefund.providerRefundId === null ||
            localRefund.providerRefundId === event.providerRefundId) &&
          (localRefund.refundRef === null || localRefund.refundRef === event.providerRefundId);
        if (
          !receiptMatches ||
          !paymentMatches ||
          !amountMatches ||
          !currencyMatches ||
          !providerRefundMatches
        ) {
          await appendCommerceAudit(tx, {
            projectId: sale.projectId,
            actor: 'system',
            action: 'refund.webhook_mismatch',
            reasonCode: 'UNKNOWN_REF',
            subjectKind: 'refund',
            subjectId: localRefund.refundId,
            details: {
              refundId: localRefund.refundId,
              providerRefundId: event.providerRefundId,
              saleId: sale.saleId,
              amountMinor: event.amountMinor,
            },
            occurredAt: at,
          });
          await markProcessed();
          return { kind: 'mismatch' as const, refund: localRefund };
        }
        if (sale.refundedMinor + localRefund.amountMinor > sale.amountMinor) {
          await appendCommerceAudit(tx, {
            projectId: sale.projectId,
            actor: 'system',
            action: 'payment.webhook',
            reasonCode: 'REFUND_EXCEEDS_AMOUNT',
            subjectKind: 'refund',
            subjectId: localRefund.refundId,
            details: {
              providerEventId: event.providerEventId,
              eventType,
              refundId: localRefund.refundId,
              saleId: sale.saleId,
            },
            occurredAt: at,
          });
          await markProcessed();
          return { kind: 'exceeds' as const };
        }
        const applied = await applyRefundSucceededTx(tx, localRefund.refundId, {
          refundRef: event.providerRefundId,
          providerRefundId: event.providerRefundId,
          at,
          actor: 'system',
        });
        await markProcessed();
        return {
          kind: 'accepted' as const,
          refund: applied.refund,
          sale: applied.sale,
          changed: applied.changed,
        };
      }
      // No local Refund/operation exists: validate and create direct Succeeded
      // with operation_key = webhook-<providerRefundId>.
      if (
        event.paymentId !== sale.providerPaymentId ||
        event.currency !== sale.currency
      ) {
        await appendCommerceAudit(tx, {
          projectId: sale.projectId,
          actor: 'system',
          action: 'payment.webhook',
          reasonCode: 'AMOUNT_MISMATCH',
          subjectKind: 'sale',
          subjectId: sale.saleId,
          details: {
            providerEventId: event.providerEventId,
            eventType,
            saleId: sale.saleId,
          },
          occurredAt: at,
        });
        await markProcessed();
        return { kind: 'amount_mismatch' as const };
      }
      if (sale.refundedMinor + event.amountMinor > sale.amountMinor) {
        await appendCommerceAudit(tx, {
          projectId: sale.projectId,
          actor: 'system',
          action: 'payment.webhook',
          reasonCode: 'REFUND_EXCEEDS_AMOUNT',
          subjectKind: 'sale',
          subjectId: sale.saleId,
          details: {
            providerEventId: event.providerEventId,
            eventType,
            saleId: sale.saleId,
            amountMinor: event.amountMinor,
          },
          occurredAt: at,
        });
        await markProcessed();
        return { kind: 'exceeds' as const };
      }
      const direct = await createRefundRow(tx, {
        projectId: sale.projectId,
        saleId: sale.saleId,
        provider: sale.provider,
        amountMinor: event.amountMinor,
        reason: 'provider-reported refund',
        operationKey: `webhook-${event.providerRefundId}`,
        refundRef: event.providerRefundId,
        providerRefundId: event.providerRefundId,
        dispatchStartedAt: at,
        state: 'Processing',
        requestedAt: at,
        updatedAt: at,
      });
      const applied = await applyRefundSucceededTx(tx, direct.refundId, {
        refundRef: event.providerRefundId,
        providerRefundId: event.providerRefundId,
        at,
        actor: 'system',
      });
      await markProcessed();
      return {
        kind: 'accepted' as const,
        refund: applied.refund,
        sale: applied.sale,
        changed: applied.changed,
      };
    }, db);
  } catch (error) {
    if (sqlState(error) === '23505') {
      logWebhook(logger, {
        projectId: resolvedSale.projectId,
        providerEventId: event.providerEventId,
        eventType,
        outcome: 'duplicate',
        httpStatus: 200,
      });
      return { status: 200, outcome: 'duplicate', body: { ok: true, outcome: 'duplicate' } };
    }
    if (isCommerceError(error) && error.code === 'REFUND_EXCEEDS_AMOUNT') {
      outcome = { kind: 'exceeds' };
    } else {
      throw error;
    }
  }
  if (outcome.kind === 'duplicate') {
    logWebhook(logger, {
      projectId: resolvedSale.projectId,
      providerEventId: event.providerEventId,
      eventType,
      outcome: 'duplicate',
      httpStatus: 200,
    });
    return { status: 200, outcome: 'duplicate', body: { ok: true, outcome: 'duplicate' } };
  }
  if (outcome.kind === 'amount_mismatch') {
    logWebhook(logger, {
      projectId: resolvedSale.projectId,
      providerEventId: event.providerEventId,
      eventType,
      outcome: 'amount_mismatch',
      httpStatus: 200,
    });
    return { status: 200, outcome: 'amount_mismatch', body: { ok: true, outcome: 'amount_mismatch' } };
  }
  if (outcome.kind === 'exceeds' || outcome.kind === 'noop') {
    logWebhook(logger, {
      projectId: resolvedSale.projectId,
      providerEventId: event.providerEventId,
      eventType,
      outcome: 'accepted',
      httpStatus: 200,
    });
    return { status: 200, outcome: 'accepted', body: { ok: true, outcome: 'accepted' } };
  }
  if (outcome.kind === 'mismatch') {
    logWebhook(logger, {
      projectId: resolvedSale.projectId,
      providerEventId: event.providerEventId,
      eventType,
      outcome: 'accepted',
      httpStatus: 200,
    });
    emitRefundLog(logger, outcome.refund);
    return { status: 200, outcome: 'accepted', body: { ok: true, outcome: 'accepted' } };
  }
  logWebhook(logger, {
    projectId: resolvedSale.projectId,
    providerEventId: event.providerEventId,
    eventType,
    outcome: 'accepted',
    httpStatus: 200,
  });
  emitRefundLog(logger, outcome.refund);
  if (outcome.changed) emitSaleLog(logger, outcome.sale);
  return {
    status: 200,
    outcome: 'accepted',
    body: {
      ok: true,
      outcome: 'accepted',
      refundId: outcome.refund.refundId,
      saleId: outcome.sale.saleId,
    },
  };
}


