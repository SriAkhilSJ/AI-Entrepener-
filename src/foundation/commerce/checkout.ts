/**
 * Checkout (W2, BR6.2, NFR32.1).
 *
 * Public checkout requires an Approved listing re-validated through U4, requests
 * and consumes a single-use sell Authorization through U4 approvalGate, then
 * calls C11 createCheckout. Only a Checkout Pending row is written — never a Sale.
 */

import { and, asc, eq, lte } from 'drizzle-orm';
import type { Db } from '../db/client';
import { transaction } from '../db/client';
import { scope } from '../db/tenancy';
import { checkouts, type CheckoutRow } from '../db/u6-schema';
import {
  authorize,
  consumeAuthorization,
  type Authorization,
} from '../content/approvalGate';
import { ContentError } from '../content/contentRepo';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import { CommerceError, mapApprovalCode } from './errors';
import { PaymentProviderError, type PaymentClient } from './paymentClient';
import { resolveCommerceRuntime } from './runtime';
import {
  appendCommerceAudit,
  createCheckoutRow,
  findListingById,
  requireUuid,
} from './repo';
import { requireApprovedListing } from './listing';

export const CHECKOUT_TTL_MS = 30 * 60 * 1000;
export const PAYMENT_CALL_TIMEOUT_MS = 30_000;

export type CheckoutOptions = {
  now?: () => Date;
  logger?: Logger;
  paymentClient?: PaymentClient;
  ownerId?: string;
};

async function withTimeout<T>(work: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new PaymentProviderError('timeout', label));
    }, Math.max(1, timeoutMs));
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function mapProviderCheckoutError(error: unknown): CommerceError {
  if (error instanceof CommerceError) return error;
  if (error instanceof PaymentProviderError) {
    if (error.kind === 'rejected') {
      return new CommerceError('INVALID_INPUT', error.message, { retryable: false });
    }
    if (error.kind === 'timeout' || error.kind === 'network' || error.kind === 'server' || error.kind === 'unknown' || error.kind === 'unavailable') {
      return new CommerceError('DELIVERY_UNAVAILABLE', 'The payment provider is unavailable.', {
        retryable: true,
      });
    }
  }
  return new CommerceError('DELIVERY_UNAVAILABLE', 'The payment provider is unavailable.', {
    retryable: true,
  });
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

export type CreateCheckoutResult = {
  checkout: CheckoutRow;
  checkoutUrl: string;
  providerRef: string;
};

export async function createCheckoutForListing(
  db: Db,
  listingIdInput: string,
  options: CheckoutOptions = {},
): Promise<CreateCheckoutResult> {
  const runtime = resolveCommerceRuntime(db);
  const now = options.now ?? runtime.now;
  const logger = options.logger ?? runtime.logger;
  const paymentClient = options.paymentClient ?? runtime.paymentClient;
  const listingId = requireUuid(listingIdInput, 'listingId');
  const found = await findListingById(db, listingId);
  if (!found) throw new CommerceError('NOT_FOUND', 'That listing was not found.');
  const listing = await requireApprovedListing(db, found.projectId, listingId);
  const projectId = scope(listing.projectId).projectId;
  const ownerId = options.ownerId ?? (await runtime.ownerIdForProject(projectId));

  // BR6.2: request + consume a single-use sell authorization for this listing/version/hash.
  let consumed: Authorization;
  try {
    const issued = await authorize(
      db,
      ownerId,
      {
        projectId,
        approvalId: listing.approvalId!,
        contentHash: listing.contentHash,
        action: 'sell',
        subjectId: listing.listingId,
        amountMinor: listing.priceMinor,
      },
      { now, logger, actor: 'owner' },
    );
    consumed = await consumeAuthorization(
      db,
      ownerId,
      issued.authorizationId,
      {
        projectId,
        approvalId: listing.approvalId!,
        contentHash: listing.contentHash,
        action: 'sell',
        subjectId: listing.listingId,
        version: listing.version,
        amountMinor: listing.priceMinor,
      },
      { now, logger, actor: 'owner' },
    );
  } catch (error) {
    if (error instanceof ContentError) {
      const code = mapApprovalCode(error.code);
      await appendCommerceAudit(db, {
        projectId,
        actor: 'owner',
        action: 'checkout.refused',
        reasonCode: code,
        subjectKind: 'listing',
        subjectId: listing.listingId,
        details: { listingId: listing.listingId },
        occurredAt: now(),
      });
      throw new CommerceError(code, error.message);
    }
    throw error;
  }

  let providerResult: { checkoutUrl: string; providerRef: string };
  try {
    providerResult = await withTimeout(
      paymentClient.createCheckout(projectId, listing.listingId, listing.priceMinor, consumed),
      PAYMENT_CALL_TIMEOUT_MS,
      'The payment provider did not answer in time.',
    );
  } catch (error) {
    const mapped = mapProviderCheckoutError(error);
    await appendCommerceAudit(db, {
      projectId,
      actor: 'system',
      action: 'checkout.refused',
      reasonCode: mapped.code,
      subjectKind: 'listing',
      subjectId: listing.listingId,
      details: { listingId: listing.listingId },
      occurredAt: now(),
    });
    throw mapped;
  }

  if (
    !providerResult ||
    typeof providerResult.checkoutUrl !== 'string' ||
    providerResult.checkoutUrl.trim() === '' ||
    typeof providerResult.providerRef !== 'string' ||
    providerResult.providerRef.trim() === ''
  ) {
    throw new CommerceError('DELIVERY_UNAVAILABLE', 'The payment provider returned no checkout link.', {
      retryable: true,
    });
  }

  const createdAt = now();
  const expiresAt = new Date(createdAt.getTime() + CHECKOUT_TTL_MS);
  let checkout: CheckoutRow;
  try {
    checkout = await transaction(async (tx) => {
      const row = await createCheckoutRow(tx, {
        projectId,
        listingId: listing.listingId,
        listingVersion: listing.version,
        listingContentHash: listing.contentHash,
        provider: 'razorpay',
        providerRef: providerResult.providerRef,
        amountMinor: listing.priceMinor,
        currency: listing.currency,
        state: 'Pending',
        expiresAt,
        createdAt,
      });
      await appendCommerceAudit(tx, {
        projectId,
        actor: 'owner',
        action: 'checkout.created',
        reasonCode: null,
        subjectKind: 'checkout',
        subjectId: row.checkoutId,
        details: {
          checkoutId: row.checkoutId,
          listingId: row.listingId,
          amountMinor: row.amountMinor,
          state: row.state,
        },
        occurredAt: createdAt,
      });
      return row;
    }, db);
  } catch (error) {
    if (sqlState(error) === '23505') {
      throw new CommerceError('INVALID_STATE_TRANSITION', 'That checkout reference already exists.');
    }
    throw error;
  }
  logger.info('shop.checkout', {
    projectId,
    checkoutId: checkout.checkoutId,
    listingId: checkout.listingId,
    amountMinor: checkout.amountMinor,
    state: checkout.state,
    expiresAt: checkout.expiresAt.toISOString(),
  });
  return {
    checkout,
    checkoutUrl: providerResult.checkoutUrl,
    providerRef: providerResult.providerRef,
  };
}

export const createCheckout = createCheckoutForListing;

export type ExpireCheckoutsOptions = {
  now: Date;
  limit?: number;
  deadlineAt?: Date;
  logger?: Logger;
  wallNow?: () => number;
};

export async function expireCheckouts(
  db: Db,
  options: ExpireCheckoutsOptions,
): Promise<{ expired: number }> {
  const now = options.now;
  const limit = Math.min(500, Math.max(1, Math.trunc(options.limit ?? 500)));
  const logger = options.logger ?? sharedLogger;
  const wallNow = options.wallNow ?? (() => Date.now());
  const startedWall = wallNow();
  const budgetMs =
    options.deadlineAt === undefined
      ? 45_000
      : Math.max(0, options.deadlineAt.getTime() - now.getTime());
  const stopAt = Math.min(40_000, budgetMs);
  const rows = await db
    .select()
    .from(checkouts)
    .where(and(eq(checkouts.state, 'Pending'), lte(checkouts.expiresAt, now)))
    .orderBy(asc(checkouts.expiresAt), asc(checkouts.checkoutId))
    .limit(limit);
  let expired = 0;
  for (const row of rows) {
    if (wallNow() - startedWall >= stopAt) break;
    const didExpire = await transaction(async (tx) => {
      const [updated] = await tx
        .update(checkouts)
        .set({ state: 'Expired', expiredAt: now })
        .where(
          and(
            eq(checkouts.projectId, row.projectId),
            eq(checkouts.checkoutId, row.checkoutId),
            eq(checkouts.state, 'Pending'),
          ),
        )
        .returning();
      if (!updated) return null;
      await appendCommerceAudit(tx, {
        projectId: updated.projectId,
        actor: 'worker',
        action: 'checkout.expired',
        reasonCode: null,
        subjectKind: 'checkout',
        subjectId: updated.checkoutId,
        details: {
          checkoutId: updated.checkoutId,
          listingId: updated.listingId,
          state: updated.state,
        },
        occurredAt: now,
      });
      return updated;
    }, db);
    if (!didExpire) continue;
    expired += 1;
    logger.info('shop.checkout', {
      projectId: didExpire.projectId,
      checkoutId: didExpire.checkoutId,
      listingId: didExpire.listingId,
      amountMinor: didExpire.amountMinor,
      state: didExpire.state,
      expiresAt: didExpire.expiresAt.toISOString(),
    });
  }
  return { expired };
}
