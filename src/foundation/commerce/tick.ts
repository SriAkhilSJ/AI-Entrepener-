/**
 * Bounded U6 tick jobs (NFR29, NFR32, plan Step 7).
 *
 * Four runners + orchestrator:
 * - runCheckoutExpiry (<=500, stop starting at 40 s)
 * - runRefundReconcile (<=100, stale Requested local recovery + provider reconcile,
 *   stop starting provider calls at 15 s, per-call abort min(30 s, budget - elapsed))
 * - runFactDrain (<=200 facts, per-fact check, stop at 40 s, C7 abort min(5 s, rem))
 * - runRetentionSweep (<=10 projects, <=500 rows/dataType)
 *
 * drainCommerceTick enforces a 45 s worst-case dedicated tick (<60 s route limit)
 * and a 10 s reserved slice in /api/tick with the same remaining-time checks.
 */

import type { Db } from '../db/client';
import type { MetricsPort } from '../brain/metricsPort';
import type { MediaStore } from '../media/store';
import type { Logger } from '../../shared/logger';
import type { PaymentClient } from './paymentClient';
import { resolveCommerceRuntime } from './runtime';
import { expireCheckouts } from './checkout';
import { reconcileRefunds, type ReconcileResult } from './refund';
import { drainFactOutbox, type DrainOutboxResult } from './outbox';
import { runRetentionSweep as retentionSweep, type RetentionSweepResult } from './retention';

export const DEDICATED_TICK_BUDGET_MS = 45_000;
export const RESERVED_SLICE_BUDGET_MS = 10_000;

export type TickJobOptions = {
  now?: Date;
  deadlineAt?: Date;
  budgetMs?: number;
  wallNow?: () => number;
  logger?: Logger;
};

export type CommerceTickOptions = TickJobOptions & {
  maxSliceMs?: number;
  metricsPort?: MetricsPort;
  paymentClient?: PaymentClient;
  mediaStore?: MediaStore;
  ignoreRetentionDailyGuard?: boolean;
};

export type CommerceTickResult = {
  checkoutExpired: number;
  staleRefundsFailed: number;
  refundsProcessed: number;
  refundsSucceeded: number;
  refundsFailed: number;
  refundsUnresolved: number;
  factsProcessed: number;
  factsSent: number;
  factsFailed: number;
  retentionProjects: number;
  retentionPolicies: number;
  retentionRowsAffected: number;
  durationMs: number;
};

function resolveNow(db: Db, options: TickJobOptions): Date {
  if (options.now) return options.now;
  return resolveCommerceRuntime(db).now();
}

function resolveWallNow(options: TickJobOptions): () => number {
  return options.wallNow ?? (() => Date.now());
}

function budgetFor(now: Date, options: TickJobOptions, fallbackMs: number): number {
  if (options.budgetMs !== undefined) return Math.max(0, options.budgetMs);
  if (options.deadlineAt) return Math.max(0, options.deadlineAt.getTime() - now.getTime());
  return fallbackMs;
}

export async function runCheckoutExpiry(
  db: Db,
  options: TickJobOptions = {},
): Promise<{ expired: number }> {
  const runtime = resolveCommerceRuntime(db);
  const now = resolveNow(db, options);
  const budgetMs = budgetFor(now, options, DEDICATED_TICK_BUDGET_MS);
  return expireCheckouts(db, {
    now,
    deadlineAt: new Date(now.getTime() + budgetMs),
    logger: options.logger ?? runtime.logger,
    wallNow: resolveWallNow(options),
  });
}

export async function runRefundReconcile(
  db: Db,
  options: TickJobOptions = {},
): Promise<ReconcileResult> {
  const runtime = resolveCommerceRuntime(db);
  const now = resolveNow(db, options);
  const budgetMs = budgetFor(now, options, DEDICATED_TICK_BUDGET_MS);
  return reconcileRefunds(db, {
    now,
    deadlineAt: new Date(now.getTime() + budgetMs),
    budgetMs,
    logger: options.logger ?? runtime.logger,
    wallNow: resolveWallNow(options),
    ...(options as { paymentClient?: PaymentClient }).paymentClient
      ? { paymentClient: (options as { paymentClient?: PaymentClient }).paymentClient }
      : {},
  });
}

export async function runFactDrain(
  db: Db,
  options: TickJobOptions & { metricsPort?: MetricsPort; maxFacts?: number } = {},
): Promise<DrainOutboxResult> {
  const runtime = resolveCommerceRuntime(db);
  const now = resolveNow(db, options);
  const budgetMs = budgetFor(now, options, DEDICATED_TICK_BUDGET_MS);
  return drainFactOutbox(db, {
    now,
    deadlineAt: new Date(now.getTime() + budgetMs),
    budgetMs,
    metricsPort: options.metricsPort ?? runtime.metricsPort,
    maxFacts: options.maxFacts ?? 200,
    logger: options.logger ?? runtime.logger,
    wallNow: resolveWallNow(options),
  });
}

export async function runRetentionSweep(
  db: Db,
  options: TickJobOptions & { ignoreDailyGuard?: boolean } = {},
): Promise<RetentionSweepResult> {
  const runtime = resolveCommerceRuntime(db);
  const now = resolveNow(db, options);
  const budgetMs = budgetFor(now, options, DEDICATED_TICK_BUDGET_MS);
  return retentionSweep(db, {
    now,
    deadlineAt: new Date(now.getTime() + budgetMs),
    maxProjects: 10,
    maxRowsPerType: 500,
    logger: options.logger ?? runtime.logger,
    sliceMs: budgetMs,
  });
}

export async function drainCommerceTick(
  db: Db,
  options: CommerceTickOptions = {},
): Promise<CommerceTickResult> {
  const runtime = resolveCommerceRuntime(db);
  const now = options.now ?? runtime.now();
  const logger = options.logger ?? runtime.logger;
  const wallNow = resolveWallNow(options);
  const budgetMs = Math.min(
    options.maxSliceMs ?? DEDICATED_TICK_BUDGET_MS,
    budgetFor(now, options, options.maxSliceMs ?? DEDICATED_TICK_BUDGET_MS),
  );
  const startedWall = wallNow();
  const remaining = (): number => Math.max(0, budgetMs - (wallNow() - startedWall));
  const result: CommerceTickResult = {
    checkoutExpired: 0,
    staleRefundsFailed: 0,
    refundsProcessed: 0,
    refundsSucceeded: 0,
    refundsFailed: 0,
    refundsUnresolved: 0,
    factsProcessed: 0,
    factsSent: 0,
    factsFailed: 0,
    retentionProjects: 0,
    retentionPolicies: 0,
    retentionRowsAffected: 0,
    durationMs: 0,
  };

  if (remaining() > 0) {
    try {
      const expired = await expireCheckouts(db, {
        now,
        deadlineAt: new Date(now.getTime() + remaining()),
        logger,
        wallNow,
      });
      result.checkoutExpired = expired.expired;
    } catch (error) {
      logger.error('commerce.tick_job_failed', {
        job: 'checkout_expiry',
        message: error instanceof Error ? error.message : 'unknown',
      });
    }
  }

  if (remaining() > 0) {
    try {
      const reconciled = await reconcileRefunds(db, {
        now,
        budgetMs: remaining(),
        deadlineAt: new Date(now.getTime() + remaining()),
        logger,
        wallNow,
        ...(options.paymentClient ? { paymentClient: options.paymentClient } : {}),
      });
      result.staleRefundsFailed = reconciled.staleRequestedFailed;
      result.refundsProcessed = reconciled.processed;
      result.refundsSucceeded = reconciled.succeeded;
      result.refundsFailed = reconciled.failed;
      result.refundsUnresolved = reconciled.unresolved;
    } catch (error) {
      logger.error('commerce.tick_job_failed', {
        job: 'refund_reconcile',
        message: error instanceof Error ? error.message : 'unknown',
      });
    }
  }

  if (remaining() > 0) {
    try {
      const drained = await drainFactOutbox(db, {
        now,
        budgetMs: remaining(),
        deadlineAt: new Date(now.getTime() + remaining()),
        metricsPort: options.metricsPort ?? runtime.metricsPort,
        maxFacts: 200,
        logger,
        wallNow,
      });
      result.factsProcessed = drained.processed;
      result.factsSent = drained.sent;
      result.factsFailed = drained.failed;
    } catch (error) {
      logger.error('commerce.tick_job_failed', {
        job: 'fact_drain',
        message: error instanceof Error ? error.message : 'unknown',
      });
    }
  }

  if (remaining() > 0) {
    try {
      const swept = await retentionSweep(db, {
        now,
        deadlineAt: new Date(now.getTime() + remaining()),
        maxProjects: 10,
        maxRowsPerType: 500,
        logger,
        sliceMs: remaining(),
      });
      result.retentionProjects = swept.projectsProcessed;
      result.retentionPolicies = swept.policiesProcessed;
      result.retentionRowsAffected = swept.rowsAffected;
    } catch (error) {
      logger.error('commerce.tick_job_failed', {
        job: 'retention_sweep',
        message: error instanceof Error ? error.message : 'unknown',
      });
    }
  }

  result.durationMs = Math.max(0, wallNow() - startedWall);
  return result;
}
