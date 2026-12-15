/**
 * Transactional C7 fact outbox (NFR32.9, NFR33.5).
 *
 * Facts are enqueued in the same transaction as the domain write with exact
 * deterministic factId formulas and closed payloads (no PII). `drainFactOutbox`
 * calls C7 MetricsPort.recordFact asynchronously with per-fact remaining-time
 * checks, a 40 s start cutoff and min(5 s, 45 s - elapsed) abort; failure keeps
 * the row Pending with attempts + 1 and exponential backoff (30 s base, max 1 h).
 * C7 is never called inline by webhook, /go redirect or import.
 */

import type { Db, Tx } from '../db/client';
import type { MetricsPort } from '../brain/metricsPort';
import { scope } from '../db/tenancy';
import type { FactOutboxRow } from '../db/u6-schema';
import { sha256Hex } from '../../shared/contracts/v1';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import {
  listDueOutboxFacts,
  markOutboxFailed,
  markOutboxSent,
  insertOutboxFactIfNew,
} from './repo';
import { transaction } from '../db/client';

type Handle = Db | Tx;

export const FACT_BACKOFF_BASE_MS = 30_000;
export const FACT_BACKOFF_MAX_MS = 60 * 60 * 1000;

export function clickFactId(projectId: string, clickId: string): string {
  return sha256Hex(`fact:u6-click:v1:${projectId}:${clickId}`);
}

export function saleFactId(projectId: string, saleId: string): string {
  return sha256Hex(`fact:u6-sale:v1:${projectId}:${saleId}`);
}

export function commissionFactId(projectId: string, rowRef: string): string {
  return sha256Hex(`fact:u6-commission:v1:${projectId}:${rowRef}`);
}

export type EnqueueFact =
  | {
      kind: 'click';
      clickId: string;
      linkId: string;
      occurredAt: Date;
    }
  | {
      kind: 'sale';
      saleId: string;
      checkoutId: string;
      listingId: string;
      providerPaymentId: string;
      amountMinor: number;
      revenueMinor?: number;
      currency: string;
      paidAt: Date;
    }
  | {
      kind: 'commission';
      importId: string;
      offerId: string;
      rowRef: string;
      source: 'program_report' | 'owner_csv';
      amountMinor: number;
      revenueMinor?: number;
      currency: string;
      importedAt: Date;
    };

export function enqueueFact(
  tx: Handle,
  input: { projectId: string; fact: EnqueueFact; at?: Date },
): Promise<FactOutboxRow | null> {
  const projectId = scope(input.projectId).projectId;
  const fact = input.fact;
  if (fact.kind === 'click') {
    return insertOutboxFactIfNew(tx, {
      factId: clickFactId(projectId, fact.clickId),
      projectId,
      kind: 'click',
      occurredAt: fact.occurredAt,
      payload: { source: 'own_go_redirect', clickId: fact.clickId, linkId: fact.linkId },
      nextAttemptAt: fact.occurredAt,
      createdAt: fact.occurredAt,
    });
  }
  if (fact.kind === 'sale') {
    const revenueMinor = fact.revenueMinor ?? fact.amountMinor;
    return insertOutboxFactIfNew(tx, {
      factId: saleFactId(projectId, fact.saleId),
      projectId,
      kind: 'sale',
      occurredAt: fact.paidAt,
      payload: {
        saleId: fact.saleId,
        checkoutId: fact.checkoutId,
        listingId: fact.listingId,
        providerPaymentId: fact.providerPaymentId,
        amountMinor: fact.amountMinor,
        revenueMinor,
        currency: fact.currency,
      },
      nextAttemptAt: fact.paidAt,
      createdAt: fact.paidAt,
    });
  }
  const revenueMinor = fact.revenueMinor ?? fact.amountMinor;
  return insertOutboxFactIfNew(tx, {
    factId: commissionFactId(projectId, fact.rowRef),
    projectId,
    kind: 'sale',
    occurredAt: fact.importedAt,
    payload: {
      importId: fact.importId,
      offerId: fact.offerId,
      rowRef: fact.rowRef,
      source: fact.source,
      amountMinor: fact.amountMinor,
      revenueMinor,
      currency: fact.currency,
      confirmedCommission: true,
    },
    nextAttemptAt: fact.importedAt,
    createdAt: fact.importedAt,
  });
}

/** Convenience wrapper used by the /go redirect path. */
export function enqueueClickFact(
  tx: Handle,
  input: { projectId: string; clickId: string; linkId: string; occurredAt: Date },
): Promise<FactOutboxRow | null> {
  return enqueueFact(tx, {
    projectId: input.projectId,
    fact: {
      kind: 'click',
      clickId: input.clickId,
      linkId: input.linkId,
      occurredAt: input.occurredAt,
    },
  });
}

export function enqueueSaleFact(
  tx: Handle,
  input: {
    projectId: string;
    saleId: string;
    checkoutId: string;
    listingId: string;
    providerPaymentId: string;
    amountMinor: number;
    currency: string;
    paidAt: Date;
  },
): Promise<FactOutboxRow | null> {
  return enqueueFact(tx, {
    projectId: input.projectId,
    fact: {
      kind: 'sale',
      saleId: input.saleId,
      checkoutId: input.checkoutId,
      listingId: input.listingId,
      providerPaymentId: input.providerPaymentId,
      amountMinor: input.amountMinor,
      currency: input.currency,
      paidAt: input.paidAt,
    },
  });
}

export function nextBackoffAt(now: Date, attempts: number): Date {
  const exponent = Math.max(0, attempts - 1);
  const delay = Math.min(FACT_BACKOFF_MAX_MS, FACT_BACKOFF_BASE_MS * 2 ** exponent);
  return new Date(now.getTime() + delay);
}

export type DrainOutboxOptions = {
  now?: Date;
  deadlineAt?: Date;
  metricsPort: MetricsPort;
  maxFacts?: number;
  logger?: Logger;
  budgetMs?: number;
  /** Test seam; defaults to wall clock for elapsed budget. */
  wallNow?: () => number;
};

export type DrainOutboxResult = {
  processed: number;
  sent: number;
  failed: number;
  durationMs: number;
};

async function callWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('C7_TIMEOUT')), Math.max(1, timeoutMs));
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function drainFactOutbox(
  db: Db,
  options: DrainOutboxOptions,
): Promise<DrainOutboxResult> {
  const now = options.now ?? new Date();
  const logger = options.logger ?? sharedLogger;
  const maxFacts = Math.min(200, Math.max(1, Math.trunc(options.maxFacts ?? 200)));
  const wallNow = options.wallNow ?? (() => Date.now());
  const startedWall = wallNow();
  const budgetMs = options.budgetMs ?? (options.deadlineAt ? Math.max(0, options.deadlineAt.getTime() - now.getTime()) : 45_000);
  const sliceCutoffMs = Math.min(40_000, budgetMs);
  const facts = await listDueOutboxFacts(db, { now, limit: maxFacts });
  let processed = 0;
  let sent = 0;
  let failed = 0;
  const perProject = new Map<string, { processed: number; sent: number; failed: number }>();

  for (const fact of facts) {
    const elapsed = wallNow() - startedWall;
    if (elapsed >= sliceCutoffMs || elapsed >= budgetMs) break;
    const remaining = Math.max(1, budgetMs - elapsed);
    const callTimeout = Math.min(5_000, remaining);
    const projectBucket = perProject.get(fact.projectId) ?? { processed: 0, sent: 0, failed: 0 };
    processed += 1;
    projectBucket.processed += 1;
    const factInput = {
      factId: fact.factId,
      projectId: scope(fact.projectId).projectId,
      kind: fact.kind as 'click' | 'sale',
      occurredAt: fact.occurredAt.toISOString(),
      payload: fact.payload,
    };
    try {
      await callWithTimeout(
        options.metricsPort.recordFact({
          factId: factInput.factId,
          projectId: factInput.projectId,
          kind: factInput.kind,
          occurredAt: factInput.occurredAt,
          payload: factInput.payload,
        }),
        callTimeout,
      );
      await transaction(async (tx) => {
        await markOutboxSent(tx, fact.factId, now);
      }, db);
      sent += 1;
      projectBucket.sent += 1;
    } catch {
      const attempts = fact.attempts + 1;
      const nextAttemptAt = nextBackoffAt(now, attempts);
      await transaction(async (tx) => {
        await markOutboxFailed(tx, fact.factId, { attempts, nextAttemptAt });
      }, db);
      failed += 1;
      projectBucket.failed += 1;
    }
    perProject.set(fact.projectId, projectBucket);
  }

  const durationMs = Math.max(0, wallNow() - startedWall);
  for (const [projectId, bucket] of perProject) {
    logger.info('shop.fact_drain', {
      projectId,
      processed: bucket.processed,
      sent: bucket.sent,
      failed: bucket.failed,
      durationMs,
    });
  }
  return { processed, sent, failed, durationMs };
}
