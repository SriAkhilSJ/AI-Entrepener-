/**
 * Reconciliation sweep (W4, NFR4.3, NFR4.7, NFR10.6).
 *
 * An operation is revisable when
 *   now > dispatchedAt + capabilityTimeout × (maxAttempts + 1) + 10 minutes
 * or when it is `released` and less than 24 hours old (functional-spec W4).
 * That one expression is built from the capability table so a call still inside
 * its own window is never closed early.
 *
 * Each batch of up to 100 candidates is one transaction. Every candidate's
 * operation row is locked with `FOR UPDATE SKIP LOCKED` before the usage record
 * is read, so two reconcilers never work the same row at once. The outcome is
 * one of:
 *   - usage present        → settle (a correction when the operation was released)
 *   - provider says zero   → release a dispatched operation with proof, leave a
 *                            released one as it is, or settle a zero that closes
 *                            an open exception
 *   - unreadable / failed  → open (or reuse) a MoneyException and its OpsHold
 *
 * Settling an operation that has an open MoneyException goes through the
 * Ledger's own transaction, which closes the exception and releases the OpsHold
 * in the same transaction as the Settlement.
 */

import { sql, type SQL } from 'drizzle-orm';

import { logger as sharedLogger, type Logger } from '../../shared/logger';
import type { Db } from '../db/client';
import type { Capability } from '../db/u2-schema';
import {
  openException,
  release,
  settleForOperation,
} from '../ledger/ledger';
import { CAPABILITY_TIMEOUT_SECONDS, MAX_ATTEMPTS } from '../provider/capability';

export const DEFAULT_RECONCILE_BATCH = 100;
/** The revision rule's extra ten minutes on top of the worst-case call window. */
export const RECONCILE_REVISION_GRACE_SECONDS = 10 * 60;
/** Released operations are revisited for one day. */
export const RELEASED_REVISIT_MS = 24 * 60 * 60 * 1000;

const FALLBACK_CAPABILITY_SECONDS = Math.max(...Object.values(CAPABILITY_TIMEOUT_SECONDS));

/* -------------------------------------------------------------------------- *
 * The provider usage seam.
 * -------------------------------------------------------------------------- */

export type UsageReadOperation = {
  projectId: string;
  operationRef: string;
  provider: string;
  model: string | null;
  capability: Capability | null;
  state: 'dispatched' | 'released' | 'exception';
  dispatchedAt: string;
  recordedUsage: Record<string, unknown> | null;
};

export type UsageReadResult =
  | { status: 'charged'; actualMinor: number; providerRef: string }
  | { status: 'no_charge'; reference?: string }
  | { status: 'unreadable'; reason?: string };

export interface UsageReader {
  read(operation: UsageReadOperation): Promise<UsageReadResult>;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * The default reader: fails closed. It accepts an actual cost only when the
 * operation row already carries one; anything else is `unreadable`, which opens
 * a MoneyException rather than booking a zero.
 */
export const recordedUsageReader: UsageReader = {
  async read(operation) {
    const usage = operation.recordedUsage;
    if (usage === null || typeof usage !== 'object') {
      return { status: 'unreadable', reason: 'the operation carries no usage record' };
    }
    const candidate = usage.actualMinor ?? usage.costActualMinor ?? usage.cost_actual_minor;
    if (!isNonNegativeInteger(candidate)) {
      return { status: 'unreadable', reason: 'the usage record carries no readable actual cost' };
    }
    const ref =
      typeof usage.providerRef === 'string' && usage.providerRef.trim() !== ''
        ? usage.providerRef.trim()
        : `${operation.provider}:${operation.operationRef}`;
    return { status: 'charged', actualMinor: candidate, providerRef: ref };
  },
};

/* -------------------------------------------------------------------------- *
 * Public shapes.
 * -------------------------------------------------------------------------- */

export type SweepOutcome =
  | 'settled'
  | 'released'
  | 'stayed_released'
  | 'exception'
  | 'skipped';

export type SweepResult = {
  batches: number;
  scanned: number;
  settled: number;
  released: number;
  stayedReleased: number;
  exceptions: number;
  skipped: number;
  outcomes: Array<{ projectId: string; operationRef: string; outcome: SweepOutcome }>;
};

export type SweepOptions = {
  now?: () => Date;
  /** Batch size; default 100. Each batch is one transaction. */
  limit?: number;
  usageReader?: UsageReader;
  logger?: Logger;
};

/* -------------------------------------------------------------------------- *
 * Raw rows and helpers.
 * -------------------------------------------------------------------------- */

type Handle = Db;

type CandidateRow = {
  project_id: string;
  operation_ref: string;
  provider: string;
  model: string | null;
  usage: Record<string, unknown> | string | null;
  state: string;
  dispatched_at: Date | string;
  reservation_id: string | null;
  released_at: Date | string | null;
  capability: Capability | null;
};

type LockedOperationRow = {
  project_id: string;
  operation_ref: string;
  provider: string;
  model: string | null;
  usage: Record<string, unknown> | string | null;
  state: string;
  dispatched_at: Date | string;
};

type Cursor = { dispatchedAt: Date; projectId: string; operationRef: string };

function asDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function asUsage(value: Record<string, unknown> | string | null): Record<string, unknown> | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return value;
}

async function queryRows<T>(handle: Handle, statement: SQL): Promise<T[]> {
  const result = (await handle.execute(statement)) as unknown;
  if (Array.isArray(result)) return result as T[];
  const rows = (result as { rows?: unknown[] }).rows;
  return (rows ?? []) as T[];
}

function capabilityTimeoutCase(): SQL {
  const cases = Object.entries(CAPABILITY_TIMEOUT_SECONDS).map(
    ([capability, seconds]) => sql`WHEN ${capability}::text THEN ${seconds}::integer`,
  );
  return sql`(CASE ce.capability::text ${sql.join(cases, sql` `)} ELSE ${FALLBACK_CAPABILITY_SECONDS}::integer END)::integer`;
}

function positiveBatchSize(value: number | undefined): number {
  if (value === undefined) return DEFAULT_RECONCILE_BATCH;
  if (!Number.isFinite(value)) return DEFAULT_RECONCILE_BATCH;
  return Math.min(1_000, Math.max(1, Math.trunc(value)));
}

/* -------------------------------------------------------------------------- *
 * The sweep.
 * -------------------------------------------------------------------------- */

export async function sweepReconcile(db: Db, options: SweepOptions = {}): Promise<SweepResult> {
  const now = options.now ?? (() => new Date());
  const batchSize = positiveBatchSize(options.limit);
  const reader = options.usageReader ?? recordedUsageReader;
  const log = options.logger ?? sharedLogger;

  const result: SweepResult = {
    batches: 0,
    scanned: 0,
    settled: 0,
    released: 0,
    stayedReleased: 0,
    exceptions: 0,
    skipped: 0,
    outcomes: [],
  };

  const timeoutSeconds = capabilityTimeoutCase();
  let cursor: Cursor | null = null;

  for (;;) {
    const batch = await db.transaction(async (tx) => {
      const handle = tx as unknown as Db;
      const at = now();

      const cursorCondition =
        cursor === null
          ? sql``
          : sql`AND (o.dispatched_at, o.project_id, o.operation_ref) > (${cursor.dispatchedAt}::timestamptz, ${cursor.projectId}::uuid, ${cursor.operationRef}::text)`;

      const rows = await queryRows<CandidateRow>(
        handle,
        sql`SELECT o.project_id,
                   o.operation_ref,
                   o.provider,
                   o.model,
                   o.usage,
                   o.state::text AS state,
                   o.dispatched_at,
                   r.reservation_id,
                   r.released_at,
                   ce.capability
              FROM operation o
              LEFT JOIN reservation r
                     ON r.project_id = o.project_id
                    AND r.operation_ref = o.operation_ref
              LEFT JOIN cost_estimate ce
                     ON ce.estimate_id = r.estimate_id
             WHERE (
                     (o.state IN ('dispatched', 'exception')
                      AND o.dispatched_at + ((${timeoutSeconds}) * ${MAX_ATTEMPTS + 1}::integer + ${RECONCILE_REVISION_GRACE_SECONDS}::integer) * interval '1 second' < ${at})
                     OR
                     (o.state = 'released'
                      AND r.released_at IS NOT NULL
                      AND r.released_at > ${new Date(at.getTime() - RELEASED_REVISIT_MS)}
                      AND r.released_at <= ${at})
                   )
                   ${cursorCondition}
             ORDER BY o.dispatched_at, o.project_id, o.operation_ref
             LIMIT ${batchSize}`,
      );

      if (rows.length === 0) {
        return { rows: 0, outcomes: [], last: null as CandidateRow | null };
      }

      const batchOutcomes: Array<{
        projectId: string;
        operationRef: string;
        outcome: SweepOutcome;
        actualMinor?: number;
      }> = [];

      for (const candidate of rows) {
        const projectId = candidate.project_id;
        const operationRef = candidate.operation_ref;

        // Lock the operation row before doing anything: a second reconciler
        // skips it rather than reading the same usage twice.
        const lockedRows = await queryRows<LockedOperationRow>(
          handle,
          sql`SELECT project_id, operation_ref, provider, model, usage, state::text AS state, dispatched_at
                FROM operation
               WHERE project_id = ${projectId}::uuid AND operation_ref = ${operationRef}
               FOR UPDATE SKIP LOCKED`,
        );
        const locked = lockedRows[0];
        if (!locked) {
          batchOutcomes.push({ projectId, operationRef, outcome: 'skipped' });
          log.info('reconcile.operation', {
            projectId,
            operationRef,
            outcome: 'skipped',
            reason: 'operation is locked by another worker',
          });
          continue;
        }

        const state = locked.state;
        if (state !== 'dispatched' && state !== 'released' && state !== 'exception') {
          batchOutcomes.push({ projectId, operationRef, outcome: 'skipped' });
          continue;
        }

        const reservationId = candidate.reservation_id;
        if (!reservationId) {
          // The hub always reserves before writing an operation; an operation
          // without a reservation cannot be settled or held safely.
          batchOutcomes.push({ projectId, operationRef, outcome: 'skipped' });
          log.warn('reconcile.operation', {
            projectId,
            operationRef,
            outcome: 'skipped',
            reason: 'operation has no reservation',
          });
          continue;
        }

        const lockedUsage = asUsage(locked.usage);
        let usage: UsageReadResult;
        try {
          usage = await reader.read({
            projectId,
            operationRef,
            provider: locked.provider,
            model: locked.model,
            capability: candidate.capability,
            state,
            dispatchedAt: asDate(locked.dispatched_at).toISOString(),
            recordedUsage: lockedUsage,
          });
        } catch (error) {
          usage = {
            status: 'unreadable',
            reason: error instanceof Error ? error.message : 'usage reader failed',
          };
        }

        // Validate the reader's answer: a malformed charge is unreadable.
        if (
          usage.status === 'charged' &&
          (!isNonNegativeInteger(usage.actualMinor) ||
            typeof usage.providerRef !== 'string' ||
            usage.providerRef.trim() === '')
        ) {
          usage = { status: 'unreadable', reason: 'usage reader returned a malformed charge' };
        }

        const clock = { now: () => at };

        if (usage.status === 'charged') {
          const settlement = await settleForOperation(
            handle,
            projectId,
            operationRef,
            usage.actualMinor,
            usage.providerRef.trim(),
            clock,
          );
          batchOutcomes.push({
            projectId,
            operationRef,
            outcome: 'settled',
            actualMinor: settlement.settledMinor,
          });
          log.info('reconcile.operation', {
            projectId,
            operationRef,
            state,
            provider: locked.provider,
            outcome: 'settled',
            actualMinor: settlement.settledMinor,
          });
          continue;
        }

        if (usage.status === 'no_charge') {
          const reference =
            typeof usage.reference === 'string' && usage.reference.trim() !== ''
              ? usage.reference.trim()
              : `reconcile-no-charge:${locked.provider}:${operationRef}`;

          if (state === 'released') {
            batchOutcomes.push({ projectId, operationRef, outcome: 'stayed_released' });
            log.info('reconcile.operation', {
              projectId,
              operationRef,
              state,
              provider: locked.provider,
              outcome: 'stayed_released',
            });
            continue;
          }

          if (state === 'exception') {
            // A definite zero closes the exception and its hold, like any other
            // confirmed actual.
            const settlement = await settleForOperation(
              handle,
              projectId,
              operationRef,
              0,
              reference,
              clock,
            );
            batchOutcomes.push({
              projectId,
              operationRef,
              outcome: 'settled',
              actualMinor: settlement.settledMinor,
            });
            log.info('reconcile.operation', {
              projectId,
              operationRef,
              state,
              provider: locked.provider,
              outcome: 'settled',
              actualMinor: 0,
            });
            continue;
          }

          // Dispatched: release with the provider's own confirmation as proof.
          if (candidate.released_at !== null) {
            await handle.execute(
              sql`UPDATE operation SET state = 'released'
                  WHERE project_id = ${projectId}::uuid
                    AND operation_ref = ${operationRef}
                    AND state = 'dispatched'`,
            );
            batchOutcomes.push({ projectId, operationRef, outcome: 'stayed_released' });
            log.info('reconcile.operation', {
              projectId,
              operationRef,
              state,
              provider: locked.provider,
              outcome: 'stayed_released',
            });
            continue;
          }

          await release(
            handle,
            reservationId,
            'reconciliation: provider confirmed no charge',
            { kind: 'provider_confirmation', reference },
            clock,
          );
          batchOutcomes.push({ projectId, operationRef, outcome: 'released' });
          log.info('reconcile.operation', {
            projectId,
            operationRef,
            state,
            provider: locked.provider,
            outcome: 'released',
          });
          continue;
        }

        // Unreadable: never a zero. Open (or reuse) the exception and its hold.
        const exception = await openException(handle, projectId, operationRef, clock);
        batchOutcomes.push({ projectId, operationRef, outcome: 'exception' });
        log.info('reconcile.operation', {
          projectId,
          operationRef,
          state,
          provider: locked.provider,
          outcome: 'exception',
          exceptionId: exception.exceptionId,
          ...(usage.reason ? { reason: usage.reason } : {}),
        });
      }

      return { rows: rows.length, outcomes: batchOutcomes, last: rows[rows.length - 1] ?? null };
    });

    if (batch.rows === 0) break;
    result.batches += 1;
    result.scanned += batch.rows;

    for (const entry of batch.outcomes) {
      result.outcomes.push({
        projectId: entry.projectId,
        operationRef: entry.operationRef,
        outcome: entry.outcome,
      });
      switch (entry.outcome) {
        case 'settled':
          result.settled += 1;
          break;
        case 'released':
          result.released += 1;
          break;
        case 'stayed_released':
          result.stayedReleased += 1;
          break;
        case 'exception':
          result.exceptions += 1;
          break;
        case 'skipped':
          result.skipped += 1;
          break;
      }
    }

    if (batch.rows < batchSize || batch.last === null) break;
    cursor = {
      dispatchedAt: asDate(batch.last.dispatched_at),
      projectId: batch.last.project_id,
      operationRef: batch.last.operation_ref,
    };
  }

  return result;
}

/** The reconciler's `run(limit)` facade (logical-components.md). */
export function createReconciler(options: { db: Db } & SweepOptions) {
  const { db, ...rest } = options;
  return {
    run: (limit?: number) => sweepReconcile(db, { ...rest, ...(limit === undefined ? {} : { limit }) }),
  };
}

export const runSweep = sweepReconcile;
