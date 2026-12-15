/**
 * Durable, recoverable refunds (W4, BR6.5, NFR32.3, revision 5).
 *
 * State machine: Requested -> Dispatching -> Uncertain/Processing -> Succeeded/Failed.
 * - U6 never mints refund authorizations; it consumes only an existing U4
 *   console authorization (getAuthorization + consumeAuthorization).
 * - Durable Requested row with stable operation_key = "u6r-" + refundId is
 *   committed BEFORE auth consumption/provider call.
 * - Dispatching with dispatch_started_at is claimed by a conditional single-row
 *   update before the provider call; zero claimed rows => no provider call.
 * - Stale Requested (>2 min, never dispatched) recovers to Failed APPROVAL_STALE
 *   with zero provider calls.
 * - Reconciliation is read-only (getRefund when refundRef known, lookupRefund
 *   exact receipt/payment/amount/currency match when null); NotFound/Ambiguous/
 *   Unavailable stay Uncertain and NEVER auto-release the Sale.
 * - Only explicit owner confirm_not_refunded after fresh NotFound releases it.
 - */

import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { Db, Tx } from '../db/client';
import { transaction } from '../db/client';
import { scope } from '../db/tenancy';
import {
  refunds,
  sales,
  type RefundRow,
  type SaleRow,
} from '../db/u6-schema';
import { getAuthorization, consumeAuthorization } from '../content/approvalGate';
import { ContentError } from '../content/contentRepo';
import { refundContentHash } from '../../shared/contracts/v1';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import {
  CommerceError,
  isCommerceErrorCode,
  mapApprovalCode,
  type CommerceErrorCode,
} from './errors';
import {
  PaymentProviderError,
  type PaymentClient,
  type GetRefundResult,
  type RefundLookupResult,
} from './paymentClient';
import { resolveCommerceRuntime } from './runtime';
import {
  appendCommerceAudit,
  createRefundRow,
  findRefundByProviderRefundId,
  findUnresolvedRefundForSale,
  getRefund,
  getSale,
  listSales,
  requireNonBlank,
  requireUuid,
  selectRefundsForReconcile,
  selectStaleRequestedRefunds,
  updateUnresolvedRefund,
} from './repo';

type Handle = Db | Tx;

export const UNRESOLVED_REFUND_STATES = [
  'Requested',
  'Dispatching',
  'Uncertain',
  'Processing',
] as const;
export const REFUND_RECONCILE_STALE_MS = 2 * 60 * 1000;
export const REFUND_CALL_TIMEOUT_MS = 30_000;
export const REFUND_RECONCILE_START_CUTOFF_MS = 15_000;

export function isUnresolvedRefundState(state: RefundRow['state']): boolean {
  return (UNRESOLVED_REFUND_STATES as readonly string[]).includes(state);
}

export type LogRefundState = 'Requested' | 'Processing' | 'Succeeded' | 'Failed';

export function logRefundState(state: RefundRow['state']): LogRefundState {
  if (state === 'Requested') return 'Requested';
  if (state === 'Succeeded') return 'Succeeded';
  if (state === 'Failed') return 'Failed';
  return 'Processing';
}

export function emitRefundLog(
  logger: Logger,
  row: Pick<RefundRow, 'projectId' | 'refundId' | 'saleId' | 'amountMinor' | 'state' | 'failureCode'>,
  failureOverride?: string | null,
): void {
  logger.info('shop.refund', {
    projectId: row.projectId,
    refundId: row.refundId,
    saleId: row.saleId,
    amountMinor: row.amountMinor,
    state: logRefundState(row.state),
    failureCode: failureOverride === undefined ? row.failureCode ?? null : failureOverride,
  });
}

export function emitSaleLog(logger: Logger, row: SaleRow): void {
  logger.info('shop.sale', {
    projectId: row.projectId,
    saleId: row.saleId,
    checkoutId: row.checkoutId,
    listingId: row.listingId,
    amountMinor: row.amountMinor,
    currency: row.currency,
    state: row.state,
    providerPaymentId: row.providerPaymentId,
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

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new PaymentProviderError('timeout', label)),
      Math.max(1, timeoutMs),
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export type RefundOptions = {
  now?: () => Date;
  logger?: Logger;
  paymentClient?: PaymentClient;
  actor?: 'owner' | 'system' | 'worker';
  timeoutMs?: number;
  wallNow?: () => number;
};

export function refundOperationKey(refundId: string): string {
  return `u6r-${refundId}`;
}

import { REFUND_OPERATION_KEY_RE } from './refundKey';

export { REFUND_OPERATION_KEY_RE };

function closedFailureCode(value: string | null | undefined, fallback: CommerceErrorCode): CommerceErrorCode {
  return isCommerceErrorCode(value) ? value : fallback;
}

/* -------------------------------------------------------------------------- *
 * Atomic success transition.
 * -------------------------------------------------------------------------- */

export type ApplyRefundResult = {
  refund: RefundRow;
  sale: SaleRow;
  changed: boolean;
};

export async function applyRefundSucceededTx(
  tx: Handle,
  refundId: string,
  options: {
    refundRef?: string | null;
    providerRefundId?: string | null;
    at?: Date;
    actor?: 'owner' | 'system' | 'worker';
  } = {},
): Promise<ApplyRefundResult> {
  const at = options.at ?? new Date();
  const [refund] = await tx
    .select()
    .from(refunds)
    .where(eq(refunds.refundId, refundId))
    .for('update')
    .limit(1);
  if (!refund) throw new CommerceError('NOT_FOUND', 'That refund was not found.');
  const [sale] = await tx
    .select()
    .from(sales)
    .where(and(eq(sales.projectId, refund.projectId), eq(sales.saleId, refund.saleId)))
    .for('update')
    .limit(1);
  if (!sale) throw new CommerceError('NOT_FOUND', 'The named sale was not found.');
  if (refund.state === 'Succeeded') {
    return { refund, sale, changed: false };
  }
  if (sale.refundedMinor + refund.amountMinor > sale.amountMinor) {
    await appendCommerceAudit(tx, {
      projectId: refund.projectId,
      actor: options.actor ?? 'system',
      action: 'refund.reconciled',
      reasonCode: 'REFUND_EXCEEDS_AMOUNT',
      subjectKind: 'refund',
      subjectId: refund.refundId,
      details: {
        refundId: refund.refundId,
        saleId: sale.saleId,
        amountMinor: refund.amountMinor,
      },
      occurredAt: at,
    });
    throw new CommerceError(
      'REFUND_EXCEEDS_AMOUNT',
      'The refund amount exceeds the remaining refundable amount.',
    );
  }
  const providerRefundId =
    options.providerRefundId === undefined ? refund.providerRefundId : options.providerRefundId;
  const refundRef = options.refundRef === undefined ? refund.refundRef : options.refundRef;
  const [updatedRefund] = await tx
    .update(refunds)
    .set({
      state: 'Succeeded',
      completedAt: at,
      providerRefundId,
      refundRef,
      failureCode: null,
      updatedAt: at,
    })
    .where(eq(refunds.refundId, refund.refundId))
    .returning();
  if (!updatedRefund) throw new Error('refund success update wrote no row');
  const newRefunded = sale.refundedMinor + refund.amountMinor;
  const newState: SaleRow['state'] =
    newRefunded === sale.amountMinor ? 'Refunded' : 'PartiallyRefunded';
  const [updatedSale] = await tx
    .update(sales)
    .set({ refundedMinor: newRefunded, state: newState, updatedAt: at })
    .where(and(eq(sales.projectId, sale.projectId), eq(sales.saleId, sale.saleId)))
    .returning();
  if (!updatedSale) throw new Error('sale refund update wrote no row');
  await appendCommerceAudit(tx, {
    projectId: refund.projectId,
    actor: options.actor ?? 'system',
    action: 'refund.reconciled',
    reasonCode: null,
    subjectKind: 'refund',
    subjectId: updatedRefund.refundId,
    details: {
      refundId: updatedRefund.refundId,
      saleId: updatedSale.saleId,
      amountMinor: updatedRefund.amountMinor,
      refundedMinor: updatedSale.refundedMinor,
      providerRefundId: updatedRefund.providerRefundId,
    },
    occurredAt: at,
  });
  return { refund: updatedRefund, sale: updatedSale, changed: true };
}

export async function applyRefundSucceeded(
  db: Db,
  refundId: string,
  options: {
    refundRef?: string | null;
    providerRefundId?: string | null;
    at?: Date;
    now?: Date;
    actor?: 'owner' | 'system' | 'worker';
    logger?: Logger;
  } = {},
): Promise<RefundRow> {
  const now = options.at ?? options.now ?? new Date();
  const logger = options.logger ?? sharedLogger;
  const result = await transaction(async (tx) => {
    return applyRefundSucceededTx(tx, refundId, {
      ...(options.refundRef === undefined ? {} : { refundRef: options.refundRef }),
      ...(options.providerRefundId === undefined ? {} : { providerRefundId: options.providerRefundId }),
      at: now,
      actor: options.actor ?? 'system',
    });
  }, db);
  if (result.changed) {
    emitRefundLog(logger, result.refund);
    emitSaleLog(logger, result.sale);
  }
  return result.refund;
}

/* -------------------------------------------------------------------------- *
 * Durable dispatch claim and stale-Requested recovery.
 * -------------------------------------------------------------------------- */

export async function claimRefundDispatch(
  handle: Handle,
  projectId: string,
  refundId: string,
  at: Date,
): Promise<RefundRow | null> {
  const scoped = scope(projectId).projectId;
  const [row] = await handle
    .update(refunds)
    .set({ state: 'Dispatching', dispatchStartedAt: at, updatedAt: at })
    .where(
      and(
        eq(refunds.projectId, scoped),
        eq(refunds.refundId, refundId),
        eq(refunds.state, 'Requested'),
        isNull(refunds.dispatchStartedAt),
      ),
    )
    .returning();
  return row ?? null;
}

export async function recoverStaleRequestedRefunds(
  db: Db,
  options: { now: Date; cutoffMs?: number; limit?: number; logger?: Logger },
): Promise<{ failed: number; refundIds: string[] }> {
  const cutoffMs = options.cutoffMs ?? REFUND_RECONCILE_STALE_MS;
  const staleCutoff = new Date(options.now.getTime() - cutoffMs);
  const logger = options.logger ?? sharedLogger;
  const rows = await selectStaleRequestedRefunds(db, {
    staleCutoff,
    limit: options.limit ?? 100,
  });
  const refundIds: string[] = [];
  for (const row of rows) {
    const updated = await transaction(async (tx) => {
      const [claimed] = await tx
        .update(refunds)
        .set({
          state: 'Failed',
          failureCode: 'APPROVAL_STALE',
          completedAt: options.now,
          updatedAt: options.now,
        })
        .where(
          and(
            eq(refunds.projectId, row.projectId),
            eq(refunds.refundId, row.refundId),
            eq(refunds.state, 'Requested'),
            isNull(refunds.dispatchStartedAt),
          ),
        )
        .returning();
      if (!claimed) return null;
      await appendCommerceAudit(tx, {
        projectId: row.projectId,
        actor: 'worker',
        action: 'refund.stale_requested_failed',
        reasonCode: 'APPROVAL_STALE',
        subjectKind: 'refund',
        subjectId: claimed.refundId,
        details: { refundId: claimed.refundId, saleId: claimed.saleId },
        occurredAt: options.now,
      });
      return claimed;
    }, db);
    if (!updated) continue;
    refundIds.push(updated.refundId);
    emitRefundLog(logger, updated);
  }
  return { failed: refundIds.length, refundIds };
}

/* -------------------------------------------------------------------------- *
 * executeRefund: consume existing console authorization, then provider refund.
 * -------------------------------------------------------------------------- */

export async function executeRefund(
  db: Db,
  projectIdInput: string,
  ownerId: string,
  input: {
    saleId: string;
    amountMinor: number;
    authorizationId: string;
    reason: string;
  },
  options: RefundOptions = {},
): Promise<RefundRow> {
  const projectId = scope(projectIdInput).projectId;
  const runtime = resolveCommerceRuntime(db);
  const now = options.now ?? runtime.now;
  const logger = options.logger ?? runtime.logger;
  const paymentClient = options.paymentClient ?? runtime.paymentClient;
  const actor = options.actor ?? 'owner';
  const saleId = requireUuid(input.saleId, 'saleId');
  if (
    typeof input.amountMinor !== 'number' ||
    !Number.isInteger(input.amountMinor) ||
    input.amountMinor <= 0
  ) {
    throw new CommerceError('INVALID_INPUT', 'amountMinor must be a positive integer.', {
      field: 'amountMinor',
    });
  }
  const amountMinor = input.amountMinor;
  const reason = requireNonBlank(input.reason, 'reason', 500);
  const authorizationId = requireNonBlank(input.authorizationId, 'authorizationId', 200);
  const sale = await getSale(db, projectId, saleId);
  const at = now();

  const unresolved = await findUnresolvedRefundForSale(db, projectId, saleId);
  if (unresolved) {
    await appendCommerceAudit(db, {
      projectId,
      actor,
      action: 'refund.refused',
      reasonCode: 'REFUND_PROCESSING',
      subjectKind: 'sale',
      subjectId: saleId,
      details: { saleId, refundId: unresolved.refundId },
      occurredAt: at,
    });
    emitRefundLog(logger, unresolved, 'REFUND_PROCESSING');
    throw new CommerceError(
      'REFUND_PROCESSING',
      'This sale already has an unresolved refund in progress.',
    );
  }

  const refundId = randomUUID();
  const operationKey = refundOperationKey(refundId);

  if (sale.refundedMinor + amountMinor > sale.amountMinor) {
    const failed = await transaction(async (tx) => {
      const row = await createRefundRow(tx, {
        projectId,
        refundId,
        saleId: sale.saleId,
        provider: sale.provider,
        amountMinor,
        reason,
        operationKey,
        state: 'Failed',
        requestedAt: at,
        completedAt: at,
        failureCode: 'REFUND_EXCEEDS_AMOUNT',
        updatedAt: at,
      });
      await appendCommerceAudit(tx, {
        projectId,
        actor,
        action: 'refund.failed',
        reasonCode: 'REFUND_EXCEEDS_AMOUNT',
        subjectKind: 'refund',
        subjectId: row.refundId,
        details: { refundId: row.refundId, saleId: row.saleId, amountMinor: row.amountMinor },
        occurredAt: at,
      });
      return row;
    }, db);
    emitRefundLog(logger, failed);
    throw new CommerceError(
      'REFUND_EXCEEDS_AMOUNT',
      'The refund amount exceeds the remaining refundable amount.',
    );
  }

  // 1) Durable Requested row + audit committed BEFORE auth consumption/provider call.
  let requested: RefundRow;
  try {
    requested = await transaction(async (tx) => {
      const row = await createRefundRow(tx, {
        projectId,
        refundId,
        saleId: sale.saleId,
        provider: sale.provider,
        amountMinor,
        reason,
        operationKey,
        state: 'Requested',
        requestedAt: at,
        updatedAt: at,
      });
      await appendCommerceAudit(tx, {
        projectId,
        actor,
        action: 'refund.requested',
        reasonCode: null,
        subjectKind: 'refund',
        subjectId: row.refundId,
        details: { refundId: row.refundId, saleId: row.saleId, amountMinor: row.amountMinor },
        occurredAt: at,
      });
      return row;
    }, db);
  } catch (error) {
    if (sqlState(error) === '23505') {
      throw new CommerceError(
        'REFUND_PROCESSING',
        'This sale already has an unresolved refund in progress.',
      );
    }
    throw error;
  }
  emitRefundLog(logger, requested);

  const failRequest = async (failureCode: CommerceErrorCode, message?: string): Promise<never> => {
    const failedAt = now();
    const failed = await transaction(async (tx) => {
      const row = await updateUnresolvedRefund(tx, projectId, refundId, {
        state: 'Failed',
        failureCode,
        completedAt: failedAt,
        updatedAt: failedAt,
      });
      if (!row) return null;
      await appendCommerceAudit(tx, {
        projectId,
        actor,
        action: 'refund.failed',
        reasonCode: failureCode,
        subjectKind: 'refund',
        subjectId: row.refundId,
        details: { refundId: row.refundId, saleId: row.saleId, amountMinor: row.amountMinor },
        occurredAt: failedAt,
      });
      return row;
    }, db);
    if (!failed) {
      // A terminal row (for example Succeeded by webhook or Failed by stale
      // recovery) is never overwritten by a late refusal path.
      const current = await getRefund(db, projectId, refundId);
      const code = isCommerceErrorCode(current.failureCode) ? current.failureCode : failureCode;
      throw new CommerceError(code, message ?? code);
    }
    emitRefundLog(logger, failed);
    throw new CommerceError(failureCode, message ?? failureCode);
  };

  // 2) Read + validate existing U4 authorization; U6 never calls authorize for refunds.
  const authorization = await getAuthorization(db, projectId, authorizationId);
  if (authorization === null) {
    return failRequest('APPROVAL_NOT_ACTIVE', 'That refund authorization was not found.');
  }
  const expectedHash = refundContentHash(sale.saleId, amountMinor);
  if (
    authorization.action !== 'refund' ||
    authorization.subjectId !== sale.saleId ||
    authorization.amountMinor !== amountMinor ||
    authorization.contentHash !== expectedHash
  ) {
    return failRequest(
      'APPROVAL_SCOPE_MISMATCH',
      'The refund authorization does not match this sale and amount.',
    );
  }

  let consumed;
  try {
    consumed = await consumeAuthorization(
      db,
      ownerId,
      authorization.authorizationId,
      {
        projectId,
        approvalId: authorization.approvalId,
        contentHash: authorization.contentHash,
        action: 'refund',
        subjectId: sale.saleId,
        version: authorization.version,
        amountMinor,
      },
      { now, logger, actor: 'owner' },
    );
  } catch (error) {
    if (error instanceof ContentError) {
      let mapped = mapApprovalCode(error.code);
      if (
        mapped !== 'APPROVAL_STALE' &&
        mapped !== 'APPROVAL_NOT_ACTIVE' &&
        mapped !== 'APPROVAL_SCOPE_MISMATCH' &&
        mapped !== 'PROJECT_PAUSED' &&
        mapped !== 'REFUND_EXCEEDS_AMOUNT'
      ) {
        mapped = 'APPROVAL_SCOPE_MISMATCH';
      }
      await failRequest(mapped, error.message);
    }
    throw error;
  }

  // 3) Conditional single-row claim committed BEFORE provider call.
  const claimAt = now();
  const claimed = await claimRefundDispatch(db, projectId, refundId, claimAt);
  if (!claimed) {
    const current = await getRefund(db, projectId, refundId);
    const code = isCommerceErrorCode(current.failureCode) ? current.failureCode : 'APPROVAL_STALE';
    throw new CommerceError(code, 'The refund dispatch could not be claimed.');
  }

  // 4) Provider refund with 30 s timeout; never generate a new key or resend.
  try {
    const result = await withTimeout(
      paymentClient.refund(projectId, sale.saleId, amountMinor, consumed, operationKey),
      options.timeoutMs ?? REFUND_CALL_TIMEOUT_MS,
      'The payment provider did not answer in time.',
    );
    if (!result || typeof result.refundRef !== 'string' || result.refundRef.trim() === '') {
      throw new PaymentProviderError('unknown', 'The provider returned no refund reference.');
    }
    const processingAt = now();
    const processing = await transaction(async (tx) => {
      const row = await updateUnresolvedRefund(tx, projectId, refundId, {
        state: 'Processing',
        refundRef: result.refundRef,
        failureCode: null,
        updatedAt: processingAt,
      });
      if (!row) return null;
      await appendCommerceAudit(tx, {
        projectId,
        actor,
        action: 'refund.processing',
        reasonCode: null,
        subjectKind: 'refund',
        subjectId: row.refundId,
        details: { refundId: row.refundId, saleId: row.saleId, amountMinor: row.amountMinor },
        occurredAt: processingAt,
      });
      return row;
    }, db);
    if (!processing) {
      // A webhook or manual confirmation already made the row terminal while the
      // provider call was in flight; never regress Succeeded/Failed.
      return getRefund(db, projectId, refundId);
    }
    emitRefundLog(logger, processing);
    return processing;
  } catch (error) {
    const failedAt = now();
    if (error instanceof PaymentProviderError && error.definitive) {
      const failureCode = closedFailureCode(error.failureCode, 'INVALID_INPUT');
      const failed = await transaction(async (tx) => {
        const row = await updateUnresolvedRefund(tx, projectId, refundId, {
          state: 'Failed',
          failureCode,
          completedAt: failedAt,
          updatedAt: failedAt,
        });
        if (!row) return null;
        await appendCommerceAudit(tx, {
          projectId,
          actor,
          action: 'refund.failed',
          reasonCode: failureCode,
          subjectKind: 'refund',
          subjectId: row.refundId,
          details: { refundId: row.refundId, saleId: row.saleId, amountMinor: row.amountMinor },
          occurredAt: failedAt,
        });
        return row;
      }, db);
      if (!failed) return getRefund(db, projectId, refundId);
      emitRefundLog(logger, failed);
      return failed;
    }
    const uncertain = await transaction(async (tx) => {
      const row = await updateUnresolvedRefund(tx, projectId, refundId, {
        state: 'Uncertain',
        refundRef: null,
        updatedAt: failedAt,
      });
      if (!row) return null;
      await appendCommerceAudit(tx, {
        projectId,
        actor,
        action: 'refund.unresolved',
        reasonCode: null,
        subjectKind: 'refund',
        subjectId: row.refundId,
        details: { refundId: row.refundId, saleId: row.saleId, amountMinor: row.amountMinor },
        occurredAt: failedAt,
      });
      return row;
    }, db);
    if (!uncertain) return getRefund(db, projectId, refundId);
    emitRefundLog(logger, uncertain);
    return uncertain;
  }
}

/* -------------------------------------------------------------------------- *
 * Read-only reconciliation (tick + manual check).
 * -------------------------------------------------------------------------- */

type ReconcileOneOutcome = 'Succeeded' | 'Failed' | 'Processing' | 'Unresolved';

function outcomeFromRefundState(state: RefundRow['state']): ReconcileOneOutcome {
  if (state === 'Succeeded') return 'Succeeded';
  if (state === 'Failed') return 'Failed';
  if (state === 'Processing') return 'Processing';
  return 'Unresolved';
}

function shouldLogNonTerminal(row: RefundRow): boolean {
  return row.state !== 'Succeeded' && row.state !== 'Failed';
}

async function applyProviderProcessing(
  db: Db,
  row: RefundRow,
  result: { refundRef: string | null; providerRefundId?: string | null; status: string },
  at: Date,
  actor: 'owner' | 'system' | 'worker',
): Promise<RefundRow> {
  const updated = await transaction(async (tx) => {
    const next = await updateUnresolvedRefund(tx, row.projectId, row.refundId, {
      state: 'Processing',
      refundRef: result.refundRef,
      ...(result.providerRefundId ? { providerRefundId: result.providerRefundId } : {}),
      failureCode: null,
      updatedAt: at,
    });
    if (!next) return null;
    await appendCommerceAudit(tx, {
      projectId: row.projectId,
      actor,
      action: 'refund.reconciled',
      reasonCode: null,
      subjectKind: 'refund',
      subjectId: next.refundId,
      details: { refundId: next.refundId, saleId: next.saleId, state: 'Processing' },
      occurredAt: at,
    });
    return next;
  }, db);
  return updated ?? getRefund(db, row.projectId, row.refundId);
}

async function applyProviderFailed(
  db: Db,
  row: RefundRow,
  failureCodeInput: string | null | undefined,
  providerRefundId: string | null | undefined,
  at: Date,
  actor: 'owner' | 'system' | 'worker',
  logger: Logger,
): Promise<RefundRow> {
  const failureCode = closedFailureCode(failureCodeInput, 'INVALID_INPUT');
  const updated = await transaction(async (tx) => {
    const next = await updateUnresolvedRefund(tx, row.projectId, row.refundId, {
      state: 'Failed',
      failureCode,
      completedAt: at,
      ...(providerRefundId ? { providerRefundId } : {}),
      updatedAt: at,
    });
    if (!next) return null;
    await appendCommerceAudit(tx, {
      projectId: row.projectId,
      actor,
      action: 'refund.failed',
      reasonCode: failureCode,
      subjectKind: 'refund',
      subjectId: next.refundId,
      details: { refundId: next.refundId, saleId: next.saleId, amountMinor: next.amountMinor },
      occurredAt: at,
    });
    return next;
  }, db);
  if (!updated) {
    // Terminal state (Succeeded/Failed) won the race; do not overwrite or log.
    return getRefund(db, row.projectId, row.refundId);
  }
  emitRefundLog(logger, updated);
  return updated;
}

async function markUnresolved(
  db: Db,
  row: RefundRow,
  at: Date,
  actor: 'owner' | 'system' | 'worker',
  lookupStatus: string,
  keepRefundRef: string | null,
): Promise<RefundRow> {
  const updated = await transaction(async (tx) => {
    const next = await updateUnresolvedRefund(tx, row.projectId, row.refundId, {
      state: 'Uncertain',
      refundRef: keepRefundRef,
      updatedAt: at,
    });
    if (!next) return null;
    await appendCommerceAudit(tx, {
      projectId: row.projectId,
      actor,
      action: 'refund.unresolved',
      reasonCode: null,
      subjectKind: 'refund',
      subjectId: next.refundId,
      details: {
        refundId: next.refundId,
        saleId: next.saleId,
        status: lookupStatus,
      },
      occurredAt: at,
    });
    return next;
  }, db);
  return updated ?? getRefund(db, row.projectId, row.refundId);
}

function getRefundMatches(
  row: RefundRow,
  sale: SaleRow,
  result: GetRefundResult,
): boolean {
  return (
    result.paymentId === sale.providerPaymentId &&
    result.amountMinor === row.amountMinor &&
    result.currency === sale.currency &&
    result.receipt === row.operationKey
  );
}

async function reconcileOneRow(
  db: Db,
  row: RefundRow,
  sale: SaleRow,
  context: {
    now: Date;
    paymentClient: PaymentClient;
    logger: Logger;
    timeoutMs: number;
    actor: 'owner' | 'system' | 'worker';
  },
): Promise<{ row: RefundRow; outcome: ReconcileOneOutcome }> {
  const { now, paymentClient, logger, timeoutMs, actor } = context;
  if (row.refundRef !== null) {
    let result: GetRefundResult;
    try {
      result = await withTimeout(
        paymentClient.getRefund(row.projectId, row.refundRef),
        timeoutMs,
        'getRefund timed out',
      );
    } catch {
      const next = await markUnresolved(db, row, now, actor, 'Unavailable', row.refundRef);
      if (shouldLogNonTerminal(next)) emitRefundLog(logger, next);
      return { row: next, outcome: outcomeFromRefundState(next.state) };
    }
    if (!getRefundMatches(row, sale, result)) {
      const next = await markUnresolved(db, row, now, actor, 'Mismatch', row.refundRef);
      if (shouldLogNonTerminal(next)) emitRefundLog(logger, next);
      return { row: next, outcome: outcomeFromRefundState(next.state) };
    }
    if (result.status === 'Succeeded') {
      const applied = await transaction(async (tx) => {
        return applyRefundSucceededTx(tx, row.refundId, {
          refundRef: result.refundRef,
          providerRefundId: result.providerRefundId,
          at: now,
          actor,
        });
      }, db);
      if (applied.changed) {
        emitRefundLog(logger, applied.refund);
        emitSaleLog(logger, applied.sale);
      }
      return { row: applied.refund, outcome: 'Succeeded' };
    }
    if (result.status === 'Failed') {
      const next = await applyProviderFailed(
        db,
        row,
        result.failureCode,
        result.providerRefundId,
        now,
        actor,
        logger,
      );
      return { row: next, outcome: outcomeFromRefundState(next.state) };
    }
    const next = await applyProviderProcessing(
      db,
      row,
      { refundRef: result.refundRef, providerRefundId: result.providerRefundId, status: 'Processing' },
      now,
      actor,
    );
    if (shouldLogNonTerminal(next)) emitRefundLog(logger, next);
    return { row: next, outcome: outcomeFromRefundState(next.state) };
  }

  let result: RefundLookupResult;
  try {
    result = await withTimeout(
      paymentClient.lookupRefund(row.projectId, row.saleId, row.operationKey, {
        amountMinor: row.amountMinor,
        currency: sale.currency,
      }),
      timeoutMs,
      'lookupRefund timed out',
    );
  } catch {
    const next = await markUnresolved(db, row, now, actor, 'Unavailable', null);
    if (shouldLogNonTerminal(next)) emitRefundLog(logger, next);
    return { row: next, outcome: outcomeFromRefundState(next.state) };
  }
  if (result.status === 'Succeeded' && result.found) {
    const applied = await transaction(async (tx) => {
      return applyRefundSucceededTx(tx, row.refundId, {
        refundRef: result.refundRef,
        providerRefundId: result.providerRefundId,
        at: now,
        actor,
      });
    }, db);
    if (applied.changed) {
      emitRefundLog(logger, applied.refund);
      emitSaleLog(logger, applied.sale);
    }
    return { row: applied.refund, outcome: 'Succeeded' };
  }
  if (result.status === 'Failed' && result.found) {
    const next = await applyProviderFailed(
      db,
      row,
      result.failureCode,
      result.providerRefundId,
      now,
      actor,
      logger,
    );
    return { row: next, outcome: outcomeFromRefundState(next.state) };
  }
  if (result.status === 'Processing' && result.found) {
    const next = await applyProviderProcessing(
      db,
      row,
      {
        refundRef: result.refundRef,
        providerRefundId: result.providerRefundId,
        status: 'Processing',
      },
      now,
      actor,
    );
    if (shouldLogNonTerminal(next)) emitRefundLog(logger, next);
    return { row: next, outcome: outcomeFromRefundState(next.state) };
  }
  const next = await markUnresolved(db, row, now, actor, result.status, null);
  if (shouldLogNonTerminal(next)) emitRefundLog(logger, next);
  return { row: next, outcome: outcomeFromRefundState(next.state) };
}

export type ReconcileOptions = {
  now?: Date;
  paymentClient?: PaymentClient;
  logger?: Logger;
  deadlineAt?: Date;
  budgetMs?: number;
  wallNow?: () => number;
  limit?: number;
  timeoutMs?: number;
};

export type ReconcileResult = {
  staleRequestedFailed: number;
  processed: number;
  succeeded: number;
  failed: number;
  processing: number;
  unresolved: number;
};

export async function reconcileRefunds(
  db: Db,
  options: ReconcileOptions = {},
): Promise<ReconcileResult> {
  const runtime = resolveCommerceRuntime(db);
  const now = options.now ?? runtime.now();
  const logger = options.logger ?? runtime.logger;
  const paymentClient = options.paymentClient ?? runtime.paymentClient;
  const wallNow = options.wallNow ?? (() => Date.now());
  const startedWall = wallNow();
  const budgetMs =
    options.budgetMs ??
    (options.deadlineAt
      ? Math.max(0, options.deadlineAt.getTime() - now.getTime())
      : 45_000);
  const staleCutoff = new Date(now.getTime() - REFUND_RECONCILE_STALE_MS);

  const stale = await recoverStaleRequestedRefunds(db, {
    now,
    cutoffMs: REFUND_RECONCILE_STALE_MS,
    limit: Math.min(100, options.limit ?? 100),
    logger,
  });

  const rows = await selectRefundsForReconcile(db, {
    now,
    staleCutoff,
    limit: Math.min(100, options.limit ?? 100),
  });
  const result: ReconcileResult = {
    staleRequestedFailed: stale.failed,
    processed: 0,
    succeeded: 0,
    failed: 0,
    processing: 0,
    unresolved: 0,
  };
  for (const row of rows) {
    if (row.state !== 'Dispatching' && row.state !== 'Uncertain' && row.state !== 'Processing') {
      continue;
    }
    const elapsed = wallNow() - startedWall;
    if (elapsed >= REFUND_RECONCILE_START_CUTOFF_MS || elapsed >= budgetMs) break;
    const timeoutMs = Math.min(options.timeoutMs ?? REFUND_CALL_TIMEOUT_MS, Math.max(1, budgetMs - elapsed));
    let sale: SaleRow;
    try {
      sale = await getSale(db, row.projectId, row.saleId);
    } catch {
      result.unresolved += 1;
      continue;
    }
    result.processed += 1;
    try {
      const outcome = await reconcileOneRow(db, row, sale, {
        now,
        paymentClient,
        logger,
        timeoutMs,
        actor: 'worker',
      });
      if (outcome.outcome === 'Succeeded') result.succeeded += 1;
      else if (outcome.outcome === 'Failed') result.failed += 1;
      else if (outcome.outcome === 'Processing') result.processing += 1;
      else result.unresolved += 1;
    } catch {
      result.unresolved += 1;
    }
  }
  return result;
}

/* -------------------------------------------------------------------------- *
 * Owner/manual reconciliation.
 * -------------------------------------------------------------------------- */

export type ManualResolveAction = 'check' | 'confirm_refund' | 'confirm_not_refunded';

export async function resolveUncertainRefund(
  db: Db,
  ownerId: string,
  input: { refundId: string; action: ManualResolveAction; refundRef?: string },
  options: RefundOptions = {},
): Promise<{ refund: RefundRow; outcome: string }> {
  const runtime = resolveCommerceRuntime(db);
  const now = options.now ?? runtime.now;
  const logger = options.logger ?? runtime.logger;
  const paymentClient = options.paymentClient ?? runtime.paymentClient;
  const refundId = requireUuid(input.refundId, 'refundId');
  if (
    input.action !== 'check' &&
    input.action !== 'confirm_refund' &&
    input.action !== 'confirm_not_refunded'
  ) {
    throw new CommerceError('INVALID_INPUT', 'Unknown manual resolve action.', { field: 'action' });
  }
  const [row] = await db.select().from(refunds).where(eq(refunds.refundId, refundId)).limit(1);
  if (!row) throw new CommerceError('NOT_FOUND', 'That refund was not found.');
  const ownerForProject = await runtime.ownerIdForProject(row.projectId);
  if (ownerForProject !== ownerId) {
    throw new CommerceError('NOT_FOUND', 'That refund was not found.');
  }
  const at = now();
  const sale = await getSale(db, row.projectId, row.saleId);

  if (input.action === 'check') {
    if (row.state !== 'Dispatching' && row.state !== 'Uncertain' && row.state !== 'Processing') {
      throw new CommerceError('INVALID_STATE_TRANSITION', `The refund is already ${row.state}.`);
    }
    const timeoutMs = options.timeoutMs ?? REFUND_CALL_TIMEOUT_MS;
    const outcome = await reconcileOneRow(db, row, sale, {
      now: at,
      paymentClient,
      logger,
      timeoutMs,
      actor: 'owner',
    });
    const updated = await transaction(async (tx) => {
      await appendCommerceAudit(tx, {
        projectId: row.projectId,
        actor: 'owner',
        action: 'refund.manual_resolved',
        reasonCode: null,
        subjectKind: 'refund',
        subjectId: outcome.row.refundId,
        details: { refundId: outcome.row.refundId, action: 'check', outcome: outcome.outcome },
        occurredAt: at,
      });
      return outcome.row;
    }, db);
    if (outcome.outcome !== 'Succeeded' && outcome.outcome !== 'Failed') {
      emitRefundLog(logger, updated);
    }
    return { refund: updated, outcome: outcome.outcome };
  }

  if (input.action === 'confirm_refund') {
    if (row.state !== 'Dispatching' && row.state !== 'Uncertain' && row.state !== 'Processing') {
      throw new CommerceError('INVALID_STATE_TRANSITION', `The refund is already ${row.state}.`);
    }
    const refundRef = requireNonBlank(input.refundRef, 'refundRef', 200);
    let result: GetRefundResult;
    try {
      result = await withTimeout(
        paymentClient.getRefund(row.projectId, refundRef),
        options.timeoutMs ?? REFUND_CALL_TIMEOUT_MS,
        'getRefund timed out',
      );
    } catch {
      await appendCommerceAudit(db, {
        projectId: row.projectId,
        actor: 'owner',
        action: 'refund.manual_resolved',
        reasonCode: 'DELIVERY_UNAVAILABLE',
        subjectKind: 'refund',
        subjectId: row.refundId,
        details: { refundId: row.refundId, action: 'confirm_refund', outcome: 'Unavailable' },
        occurredAt: at,
      });
      throw new CommerceError('DELIVERY_UNAVAILABLE', 'The payment provider is unavailable.');
    }
    const matches =
      result.refundRef === refundRef &&
      result.providerRefundId === refundRef &&
      result.paymentId === sale.providerPaymentId &&
      result.amountMinor === row.amountMinor &&
      result.currency === sale.currency &&
      result.receipt === row.operationKey;
    if (!matches || result.status === 'Failed') {
      await appendCommerceAudit(db, {
        projectId: row.projectId,
        actor: 'owner',
        action: 'refund.manual_resolved',
        reasonCode: 'UNKNOWN_REF',
        subjectKind: 'refund',
        subjectId: row.refundId,
        details: { refundId: row.refundId, action: 'confirm_refund', outcome: 'Mismatch' },
        occurredAt: at,
      });
      emitRefundLog(logger, row, 'UNKNOWN_REF');
      throw new CommerceError('UNKNOWN_REF', 'That provider refund does not match this operation.');
    }
    if (result.status === 'Succeeded') {
      const applied = await applyRefundSucceeded(db, row.refundId, {
        refundRef: result.refundRef,
        providerRefundId: result.providerRefundId,
        at,
        actor: 'owner',
        logger,
      });
      await appendCommerceAudit(db, {
        projectId: row.projectId,
        actor: 'owner',
        action: 'refund.manual_resolved',
        reasonCode: null,
        subjectKind: 'refund',
        subjectId: applied.refundId,
        details: { refundId: applied.refundId, action: 'confirm_refund', outcome: 'Succeeded' },
        occurredAt: at,
      });
      return { refund: applied, outcome: 'Succeeded' };
    }
    const processing = await transaction(async (tx) => {
      const next = await updateUnresolvedRefund(tx, row.projectId, row.refundId, {
        state: 'Processing',
        refundRef: result.refundRef,
        providerRefundId: result.providerRefundId,
        failureCode: null,
        updatedAt: at,
      });
      if (!next) return null;
      await appendCommerceAudit(tx, {
        projectId: row.projectId,
        actor: 'owner',
        action: 'refund.manual_resolved',
        reasonCode: null,
        subjectKind: 'refund',
        subjectId: next.refundId,
        details: { refundId: next.refundId, action: 'confirm_refund', outcome: 'Processing' },
        occurredAt: at,
      });
      return next;
    }, db);
    if (!processing) {
      const current = await getRefund(db, row.projectId, row.refundId);
      return { refund: current, outcome: outcomeFromRefundState(current.state) };
    }
    emitRefundLog(logger, processing);
    return { refund: processing, outcome: 'Processing' };
  }

  // confirm_not_refunded
  if (row.state !== 'Uncertain' || row.refundRef !== null) {
    throw new CommerceError(
      'INVALID_STATE_TRANSITION',
      'confirm_not_refunded is allowed only from Uncertain with no refund_ref.',
    );
  }
  let lookup: RefundLookupResult;
  try {
    lookup = await withTimeout(
      paymentClient.lookupRefund(row.projectId, row.saleId, row.operationKey, {
        amountMinor: row.amountMinor,
        currency: sale.currency,
      }),
      options.timeoutMs ?? REFUND_CALL_TIMEOUT_MS,
      'lookupRefund timed out',
    );
  } catch {
    await appendCommerceAudit(db, {
      projectId: row.projectId,
      actor: 'owner',
      action: 'refund.manual_resolved',
      reasonCode: 'REFUND_PROCESSING',
      subjectKind: 'refund',
      subjectId: row.refundId,
      details: { refundId: row.refundId, action: 'confirm_not_refunded', outcome: 'Unavailable' },
      occurredAt: at,
    });
    throw new CommerceError('REFUND_PROCESSING', 'The provider lookup was not available.');
  }
  if (lookup.status !== 'NotFound' || lookup.found) {
    await appendCommerceAudit(db, {
      projectId: row.projectId,
      actor: 'owner',
      action: 'refund.manual_resolved',
      reasonCode: 'REFUND_PROCESSING',
      subjectKind: 'refund',
      subjectId: row.refundId,
      details: { refundId: row.refundId, action: 'confirm_not_refunded', outcome: lookup.status },
      occurredAt: at,
    });
    emitRefundLog(logger, row, 'REFUND_PROCESSING');
    throw new CommerceError(
      'REFUND_PROCESSING',
      'A fresh provider lookup did not return NotFound; the refund remains unresolved.',
    );
  }
  const failed = await transaction(async (tx) => {
    const next = await updateUnresolvedRefund(
      tx,
      row.projectId,
      row.refundId,
      {
        state: 'Failed',
        failureCode: 'NOT_FOUND',
        completedAt: at,
        updatedAt: at,
      },
      ['Uncertain'],
    );
    if (!next) return null;
    await appendCommerceAudit(tx, {
      projectId: row.projectId,
      actor: 'owner',
      action: 'refund.manual_resolved',
      reasonCode: 'NOT_FOUND',
      subjectKind: 'refund',
      subjectId: next.refundId,
      details: { refundId: next.refundId, saleId: next.saleId, action: 'confirm_not_refunded' },
      occurredAt: at,
    });
    return next;
  }, db);
  if (!failed) {
    const current = await getRefund(db, row.projectId, row.refundId);
    return { refund: current, outcome: outcomeFromRefundState(current.state) };
  }
  emitRefundLog(logger, failed);
  return { refund: failed, outcome: 'Failed' };
}

/* -------------------------------------------------------------------------- *
 * Shop query port (sale state / refundedMinor / net for U8/U7 displays).
 * -------------------------------------------------------------------------- */

export type ShopSaleView = {
  saleId: string;
  projectId: string;
  checkoutId: string;
  listingId: string;
  providerPaymentId: string;
  amountMinor: number;
  refundedMinor: number;
  netMinor: number;
  currency: string;
  state: SaleRow['state'];
  paidAt: string | null;
  updatedAt: string;
};

export function shopSaleView(row: SaleRow): ShopSaleView {
  return {
    saleId: row.saleId,
    projectId: row.projectId,
    checkoutId: row.checkoutId,
    listingId: row.listingId,
    providerPaymentId: row.providerPaymentId,
    amountMinor: row.amountMinor,
    refundedMinor: row.refundedMinor,
    netMinor: row.amountMinor - row.refundedMinor,
    currency: row.currency,
    state: row.state,
    paidAt: row.paidAt === null ? null : row.paidAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listShopSales(
  db: Db,
  projectId: string,
  options: { limit?: number; cursor?: string; state?: SaleRow['state'] } = {},
): Promise<{ items: ShopSaleView[]; nextCursor: string | null }> {
  const page = await listSales(db, projectId, options);
  return { items: page.items.map(shopSaleView), nextCursor: page.nextCursor };
}

export async function findExistingRefundForWebhook(
  db: Handle,
  provider: string,
  providerRefundId: string,
): Promise<RefundRow | null> {
  return findRefundByProviderRefundId(db, provider, providerRefundId);
}
