/**
 * C7 MetricsPort implementation over U7's own projection tables.
 *
 * `recordFact` inserts one idempotent project-scoped MetricFact and updates the
 * derived daily rollup in the SAME transaction only when a new row was inserted.
 * `readMetrics` reads only this project's rollup/facts and returns the exact C7
 * MetricsView; nothing measured is `measured: false`, never zero.
 *
 * U7 never reads U3/U5/U6 or retired tables here, never logs payload and makes
 * no external call.
 */

import { and, asc, eq, gt, or, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client';
import {
  emptyMetricsTotals,
  type MetricsFact,
  type MetricsFactKind,
  type MetricsPort,
  type MetricsRange,
  type MetricsView,
} from '../brain/metricsPort';
import { asProjectId, scope } from '../db/tenancy';
import { projectRepo } from '../project/repo';
import {
  incrementMetricDaily,
  insertMetricFactIfAbsent,
  listMetricDaily,
  listMetricFactsInRange,
  upsertMetricDailySnapshot,
} from './repo';
import { LearningError } from './errors';
import { resolveLearningRuntime } from './runtime';
import { parseIsoTimestamp, validateMetricPayload } from './validation';
import { learningMetricFacts, type LearningFactKind } from '../db/u7-schema';

const FACT_KINDS: readonly MetricsFactKind[] = [
  'impression',
  'reach',
  'click',
  'sale',
  'spend',
  'comment',
  'dm',
];

function isFactKind(value: unknown): value is MetricsFactKind {
  return typeof value === 'string' && (FACT_KINDS as readonly string[]).includes(value);
}

function scopedProjectId(rawProjectId: unknown): string {
  try {
    return scope(rawProjectId).projectId;
  } catch {
    throw new LearningError('INVALID_INPUT', 'projectId is required.', { field: 'projectId' });
  }
}

function amountForKind(kind: MetricsFactKind, payload: Record<string, unknown>): number {
  if (kind === 'sale') {
    if (typeof payload['revenueMinor'] === 'number') return payload['revenueMinor'];
    if (typeof payload['amountMinor'] === 'number') return payload['amountMinor'];
    return 0;
  }
  if (kind === 'spend') {
    if (typeof payload['amountMinor'] === 'number') return payload['amountMinor'];
    return 0;
  }
  return 0;
}

export type MetricsVaultOptions = { now?: () => Date };

export type RebuildRollupResult = {
  factsProcessed: number;
  batches: number;
  dailyRows: number;
};

type RollupAccumulator = { count: number; amountMinor: number };

function rollupKey(date: string, kind: LearningFactKind): string {
  return `${date}\u0000${kind}`;
}

function parseRangeBound(value: unknown, field: string): { date: string; at: Date; isDateOnly: boolean } {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new LearningError('INVALID_INPUT', `${field} must be an ISO date or timestamp.`, { field });
  }
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const at = new Date(`${trimmed}T00:00:00.000Z`);
    if (Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== trimmed) {
      throw new LearningError('INVALID_INPUT', `${field} must be a valid ISO date.`, { field });
    }
    return { date: trimmed, at, isDateOnly: true };
  }
  const at = parseIsoTimestamp(trimmed, field);
  return { date: at.toISOString().slice(0, 10), at, isDateOnly: false };
}

function addDay(date: string): string {
  const at = new Date(`${date}T00:00:00.000Z`);
  at.setUTCDate(at.getUTCDate() + 1);
  return at.toISOString().slice(0, 10);
}

export function createMetricsVaultPort(
  db: Db,
  options: MetricsVaultOptions = {},
): MetricsPort {
  const runtime = resolveLearningRuntime(db);
  const now = options.now ?? runtime.now;
  const logger = runtime.logger;

  async function assertProjectScope(rawProjectId: unknown): Promise<string> {
    const projectId = scopedProjectId(rawProjectId);
    let ownerId: string;
    try {
      ownerId = await runtime.ownerIdForProject(projectId);
    } catch {
      throw new LearningError('NOT_FOUND', 'That project was not found.');
    }
    const project = await projectRepo(ownerId, { db, now }).get(asProjectId(projectId));
    if (!project) throw new LearningError('NOT_FOUND', 'That project was not found.');
    return projectId;
  }

  return {
    async recordFact(fact: MetricsFact): Promise<void> {
      if (fact === null || typeof fact !== 'object') {
        throw new LearningError('INVALID_INPUT', 'A metric fact is required.');
      }
      if (typeof fact.factId !== 'string' || fact.factId.trim() === '') {
        throw new LearningError('INVALID_INPUT', 'factId is required.', { field: 'factId' });
      }
      if (fact.factId.length > 200) {
        throw new LearningError('INVALID_INPUT', 'factId must be 200 characters or fewer.', {
          field: 'factId',
        });
      }
      const projectId = await assertProjectScope(fact.projectId);
      if (!isFactKind(fact.kind)) {
        throw new LearningError('INVALID_INPUT', 'kind is not a C7 fact kind.', { field: 'kind' });
      }
      const occurredAt = parseIsoTimestamp(fact.occurredAt, 'occurredAt');
      const payload = validateMetricPayload(fact.payload);
      const recordedAt = now();
      const date = occurredAt.toISOString().slice(0, 10);
      const amountMinor = amountForKind(fact.kind, payload);

      let inserted = false;
      await db.transaction(async (tx) => {
        inserted = await insertMetricFactIfAbsent(tx, {
          projectId,
          factId: fact.factId,
          kind: fact.kind as LearningFactKind,
          occurredAt,
          payload,
          recordedAt,
        });
        if (inserted) {
          await incrementMetricDaily(tx, {
            projectId,
            date,
            kind: fact.kind as LearningFactKind,
            amountMinor,
            updatedAt: recordedAt,
          });
        }
      });

      logger.info('learning.metric_fact', {
        projectId,
        kind: fact.kind,
        duplicate: !inserted,
      });
    },

    async readMetrics(rawProjectId: unknown, range: MetricsRange): Promise<MetricsView> {
      const projectId = await assertProjectScope(rawProjectId);
      if (range === null || typeof range !== 'object') {
        throw new LearningError('INVALID_INPUT', 'range is required.', { field: 'range' });
      }
      const from = parseRangeBound(range.from, 'from');
      const to = parseRangeBound(range.to, 'to');
      const fromMs = from.isDateOnly ? Date.parse(`${from.date}T00:00:00.000Z`) : from.at.getTime();
      const toMs = to.isDateOnly
        ? Date.parse(`${addDay(to.date)}T00:00:00.000Z`) - 1
        : to.at.getTime();
      if (fromMs > toMs) {
        throw new LearningError('INVALID_INPUT', 'from must be before or equal to to.', {
          field: 'from',
        });
      }
      if (from.date > to.date) {
        throw new LearningError('INVALID_INPUT', 'from must be before or equal to to.', {
          field: 'from',
        });
      }

      const rollupRows = await listMetricDaily(db, projectId, {
        fromDate: from.date,
        toDate: to.date,
      });
      const emptyTotals = emptyMetricsTotals();
      if (rollupRows.length === 0) {
        return {
          asOf: now().toISOString(),
          measured: false,
          totals: emptyTotals,
          daily: [],
        };
      }

      const rangeStart = new Date(`${from.date}T00:00:00.000Z`);
      const rangeEnd = new Date(`${addDay(to.date)}T00:00:00.000Z`);
      const facts = await listMetricFactsInRange(db, projectId, rangeStart, rangeEnd);
      let asOfMs: number | null = null;
      for (const fact of facts) {
        const ms = fact.recordedAt.getTime();
        if (asOfMs === null || ms > asOfMs) asOfMs = ms;
      }

      const totals = { ...emptyTotals };
      const dailyMap = new Map<
        string,
        { date: string; impressions: number; clicks: number; sales: number; revenueMinor: number }
      >();
      for (const row of rollupRows) {
        const count = Number(row.count);
        const amount = Number(row.amountMinor);
        switch (row.kind) {
          case 'impression':
            totals.impressions += count;
            break;
          case 'reach':
            totals.reach += count;
            break;
          case 'click':
            totals.clicks += count;
            break;
          case 'sale':
            totals.sales += count;
            totals.revenueMinor += amount;
            break;
          default:
            break;
        }
        const existing = dailyMap.get(row.date) ?? {
          date: row.date,
          impressions: 0,
          clicks: 0,
          sales: 0,
          revenueMinor: 0,
        };
        if (row.kind === 'impression') existing.impressions += count;
        if (row.kind === 'click') existing.clicks += count;
        if (row.kind === 'sale') {
          existing.sales += count;
          existing.revenueMinor += amount;
        }
        dailyMap.set(row.date, existing);
      }
      const daily = [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date));
      return {
        asOf: asOfMs === null ? now().toISOString() : new Date(asOfMs).toISOString(),
        measured: true,
        totals,
        daily,
      };
    },
  };
}

/**
 * Rebuilds the derived daily rollup from MetricFact in keyset batches of at most
 * 5,000 facts. Facts are never deleted or edited; the derived rollup rows are
 * upserted with values identical to the incremental projection.
 */
export async function rebuildMetricDailyRollup(
  db: Db,
  rawProjectId: string,
  options: { batchSize?: number; now?: () => Date } = {},
): Promise<RebuildRollupResult> {
  const projectId = scopedProjectId(rawProjectId);
  const runtime = resolveLearningRuntime(db);
  const now = options.now ?? runtime.now;
  const batchSize = Math.min(5000, Math.max(1, Math.trunc(options.batchSize ?? 5000)));
  const cumulative = new Map<string, RollupAccumulator>();
  let factsProcessed = 0;
  let batches = 0;

  let cursorAt: Date | null = null;
  let cursorId: string | null = null;
  for (;;) {
    const cursorWhere: SQL | undefined =
      cursorAt === null || cursorId === null
        ? undefined
        : or(
            gt(learningMetricFacts.occurredAt, cursorAt),
            and(
              eq(learningMetricFacts.occurredAt, cursorAt),
              gt(learningMetricFacts.factId, cursorId),
            ),
          );
    const where: SQL =
      cursorWhere === undefined
        ? eq(learningMetricFacts.projectId, projectId)
        : and(eq(learningMetricFacts.projectId, projectId), cursorWhere)!;
    const rows = await db
      .select()
      .from(learningMetricFacts)
      .where(where)
      .orderBy(asc(learningMetricFacts.occurredAt), asc(learningMetricFacts.factId))
      .limit(batchSize);
    if (rows.length === 0) break;
    batches += 1;
    const touched = new Set<string>();
    for (const row of rows) {
      factsProcessed += 1;
      const date = row.occurredAt.toISOString().slice(0, 10);
      const payload = row.payload ?? {};
      const amount = amountForKind(row.kind as MetricsFactKind, payload);
      const key = rollupKey(date, row.kind as LearningFactKind);
      const current = cumulative.get(key) ?? { count: 0, amountMinor: 0 };
      current.count += 1;
      current.amountMinor += amount;
      cumulative.set(key, current);
      touched.add(key);
    }
    const last = rows[rows.length - 1];
    if (last === undefined) break;
    const at = now();
    await db.transaction(async (tx) => {
      for (const key of touched) {
        const [date, kind] = key.split('\u0000') as [string, LearningFactKind];
        const value = cumulative.get(key);
        if (!value) continue;
        await upsertMetricDailySnapshot(tx, {
          projectId,
          date,
          kind,
          count: value.count,
          amountMinor: value.amountMinor,
          updatedAt: at,
        });
      }
    });
    cursorAt = last.occurredAt;
    cursorId = last.factId;
    if (rows.length < batchSize) break;
  }

  return { factsProcessed, batches, dailyRows: cumulative.size };
}
