/** C7 MetricsVault: idempotent facts + derived rollup, exact view, rebuild, runtime wiring. */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { closeTestDb, openTestDb } from '../setup';
import {
  createMetricsVaultPort,
  rebuildMetricDailyRollup,
} from '../../src/foundation/learning/metricsVault';
import { LearningError } from '../../src/foundation/learning/errors';
import {
  configureLearningRuntime,
  resetLearningRuntime,
} from '../../src/foundation/learning/runtime';
import {
  learningMetricDaily,
  learningMetricFacts,
} from '../../src/foundation/db/schema';
import type { MetricsFact } from '../../src/foundation/brain/metricsPort';
import { configureBrainDepsForTests, resolveBrainDeps } from '../../src/foundation/brain/runtime';
import {
  configureInstagramDepsForTests,
  resetInstagramDepsForTests,
  resolveInstagramDeps,
} from '../../src/foundation/instagram/runtime';
import {
  configureCommerceRuntime,
  resetCommerceRuntime,
  resolveCommerceRuntime,
} from '../../src/foundation/commerce/runtime';
import {
  PROJECT_A,
  PROJECT_B,
  NOW,
  seedLearning,
  captureLogger,
  stubNoFetch,
  type LearningFixture,
} from './helpers';

let db: Db;
let fx: LearningFixture;

const DAY = 86400000;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  fx = await seedLearning(db);
});
afterEach(() => {
  resetLearningRuntime();
  configureBrainDepsForTests(null);
  resetInstagramDepsForTests();
  resetCommerceRuntime();
});

function fact(
  overrides: {
    factId?: string;
    projectId?: string;
    kind?: MetricsFact['kind'];
    occurredAt?: string;
    payload?: Record<string, unknown>;
  } = {},
): MetricsFact {
  return {
    factId: overrides.factId ?? randomUUID(),
    projectId: (overrides.projectId ?? PROJECT_A) as MetricsFact['projectId'],
    kind: overrides.kind ?? 'click',
    occurredAt: overrides.occurredAt ?? NOW.toISOString(),
    payload: overrides.payload ?? { value: 1 },
  };
}

async function rejected(promise: Promise<unknown>): Promise<LearningError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(LearningError);
    return error as LearningError;
  }
  throw new Error('expected LearningError');
}

describe('C7 metric facts and rollup', () => {
  it('records a fact and its derived rollup in one transaction with kind amount mapping', async () => {
    const logs = captureLogger(() => NOW);
    configureLearningRuntime({ now: () => NOW, logger: logs.logger });
    const port = createMetricsVaultPort(db, { now: () => NOW });

    const facts: MetricsFact[] = [
      fact({ factId: 'imp-1', kind: 'impression', payload: { value: 3 } }),
      fact({ factId: 'reach-1', kind: 'reach', payload: { value: 10 } }),
      fact({ factId: 'click-1', kind: 'click', payload: { value: 2 } }),
      fact({ factId: 'comment-1', kind: 'comment', payload: { value: 1 } }),
      fact({ factId: 'dm-1', kind: 'dm', payload: { value: 1 } }),
      fact({ factId: 'sale-rev', kind: 'sale', payload: { revenueMinor: 9900 } }),
      fact({ factId: 'sale-amt', kind: 'sale', payload: { amountMinor: 5000 } }),
      fact({ factId: 'sale-zero', kind: 'sale', payload: {} }),
      fact({ factId: 'spend-1', kind: 'spend', payload: { amountMinor: 1200 } }),
    ];
    for (const item of facts) await port.recordFact(item);

    const rows = await db.select().from(learningMetricFacts);
    expect(rows).toHaveLength(facts.length);
    const daily = await db.select().from(learningMetricDaily);
    const byKind = new Map(daily.map((row) => [row.kind, row]));
    expect(Number(byKind.get('impression')?.count)).toBe(1);
    expect(Number(byKind.get('reach')?.count)).toBe(1);
    expect(Number(byKind.get('click')?.count)).toBe(1);
    expect(Number(byKind.get('comment')?.count)).toBe(1);
    expect(Number(byKind.get('dm')?.count)).toBe(1);
    expect(Number(byKind.get('sale')?.count)).toBe(3);
    expect(Number(byKind.get('sale')?.amountMinor)).toBe(14900);
    expect(Number(byKind.get('spend')?.amountMinor)).toBe(1200);
    expect(byKind.get('click')?.amountMinor).toBe(0);

    const metricLogs = logs.lines.filter((line) => line.event === 'learning.metric_fact');
    expect(metricLogs).toHaveLength(facts.length);
    for (const line of metricLogs) {
      expect(Object.keys(line.fields).sort()).toEqual(['duplicate', 'kind', 'projectId']);
      expect(JSON.stringify(line.fields)).not.toContain('9900');
    }
    expect(metricLogs[0]?.fields).toEqual({
      projectId: PROJECT_A,
      kind: 'impression',
      duplicate: false,
    });
  });

  it('treats replay and concurrent duplicates idempotently and keeps another project separate', async () => {
    const logs = captureLogger(() => NOW);
    configureLearningRuntime({ now: () => NOW, logger: logs.logger });
    const port = createMetricsVaultPort(db, { now: () => NOW });
    const item = fact({ factId: 'dup-1', kind: 'sale', payload: { revenueMinor: 1000 } });

    await Promise.all(Array.from({ length: 5 }, () => port.recordFact(item)));
    await port.recordFact(item);
    await port.recordFact({ ...item, projectId: PROJECT_B as MetricsFact['projectId'] });

    expect(await db.select().from(learningMetricFacts)).toHaveLength(2);
    const daily = await db.select().from(learningMetricDaily);
    const a = daily.find((row) => row.projectId === PROJECT_A);
    const b = daily.find((row) => row.projectId === PROJECT_B);
    expect(Number(a?.count)).toBe(1);
    expect(Number(a?.amountMinor)).toBe(1000);
    expect(Number(b?.count)).toBe(1);
    expect(Number(b?.amountMinor)).toBe(1000);
    const logsForDup = logs.lines.filter(
      (line) => line.event === 'learning.metric_fact' && line.fields['projectId'] === PROJECT_A,
    );
    expect(logsForDup.filter((line) => line.fields['duplicate'] === false)).toHaveLength(1);
    expect(logsForDup.filter((line) => line.fields['duplicate'] === true).length).toBeGreaterThanOrEqual(5);
  });

  it('rolls back both fact and rollup when the safe-integer rollup bound would overflow', async () => {
    const port = createMetricsVaultPort(db, { now: () => NOW });
    await db.insert(learningMetricDaily).values({
      projectId: PROJECT_A,
      date: '2026-12-10',
      kind: 'sale',
      count: 9007199254740991,
      amountMinor: 9007199254740991,
      updatedAt: NOW,
    });
    const error = await rejected(
      port.recordFact(
        fact({ factId: 'overflow', kind: 'sale', payload: { revenueMinor: 1 }, occurredAt: NOW.toISOString() }),
      ),
    );
    expect(error.code).toBe('INVALID_INPUT');
    const facts = await db.select().from(learningMetricFacts);
    expect(facts).toHaveLength(0);
    const [daily] = await db.select().from(learningMetricDaily);
    expect(Number(daily?.count)).toBe(9007199254740991);
    expect(Number(daily?.amountMinor)).toBe(9007199254740991);
  });

  it('rejects missing/foreign projects, invalid factId/kind/occurredAt and writes nothing', async () => {
    const port = createMetricsVaultPort(db, { now: () => NOW });
    expect((await rejected(port.recordFact(fact({ projectId: randomUUID() })))).code).toBe('NOT_FOUND');
    expect((await rejected(port.recordFact(fact({ projectId: 'not-a-project' })))).code).toBe('INVALID_INPUT');
    expect((await rejected(port.recordFact(fact({ factId: '' })))).code).toBe('INVALID_INPUT');
    expect((await rejected(port.recordFact(fact({ factId: 'x'.repeat(201) })))).code).toBe('INVALID_INPUT');
    expect(
      (await rejected(port.recordFact(fact({ kind: 'bogus' as MetricsFact['kind'] })))).code,
    ).toBe('INVALID_INPUT');
    expect(
      (await rejected(port.recordFact(fact({ occurredAt: 'not-a-date' })))).code,
    ).toBe('INVALID_INPUT');
    expect(
      (await rejected(port.recordFact(fact({ occurredAt: '2026-12-10' })))).code,
    ).toBe('INVALID_INPUT');
    const rows = await db.select().from(learningMetricFacts);
    expect(rows).toHaveLength(0);
    expect(await db.select().from(learningMetricDaily)).toHaveLength(0);
  });

  it('enforces exact payload bounds: size, depth, string, keys, arrays, forbidden/prototype/values', async () => {
    const port = createMetricsVaultPort(db, { now: () => NOW });

    // Exact accepted limits.
    await port.recordFact(fact({ factId: 'ok-string', payload: { note: 'a'.repeat(512) } }));
    const keys32: Record<string, number> = {};
    for (let i = 0; i < 31; i += 1) keys32[`k${i}`] = 1;
    keys32['value'] = 2;
    expect(Object.keys(keys32)).toHaveLength(32);
    await port.recordFact(fact({ factId: 'ok-keys', payload: keys32 }));
    await port.recordFact(
      fact({ factId: 'ok-array', payload: { items: Array.from({ length: 50 }, () => 1) } }),
    );
    await port.recordFact(
      fact({ factId: 'ok-depth', payload: { a: { b: { c: { value: 1 } } } } }),
    );
    const sized = (targetBytes: number): Record<string, string> => {
      const base: Record<string, string> = {};
      for (let i = 0; i < 8; i += 1) base[`k${i}`] = '';
      let extra = targetBytes - JSON.stringify(base).length;
      for (let i = 0; i < 8; i += 1) {
        const take = Math.min(512, extra);
        base[`k${i}`] = 'a'.repeat(take);
        extra -= take;
      }
      if (extra !== 0) throw new Error('cannot size payload');
      return base;
    };
    const exact = sized(4096);
    expect(Buffer.byteLength(JSON.stringify(exact), 'utf8')).toBe(4096);
    await port.recordFact(fact({ factId: 'ok-bytes', payload: exact }));

    // Just-over rejections.
    const cases: Array<[string, Record<string, unknown>]> = [
      ['str-over', { note: 'a'.repeat(513) }],
      ['value-string', { value: '1' }],
      ['array-over', { items: Array.from({ length: 51 }, () => 1) }],
      ['depth-over', { a: { b: { c: { d: { value: 1 } } } } }],
      ['bytes-over', sized(4097)],
      ['keys-over', { ...keys32, extra: 1 }],
      ['forbidden-email', { Email: 'x' }],
      ['forbidden-name', { NAME: 'x' }],
      ['forbidden-rawBody', { rawBody: 'x' }],
      ['forbidden-raw_body', { raw_body: 'x' }],
      ['forbidden-caption', { Caption: 'x' }],
      ['forbidden-message', { message: 'x' }],
      ['forbidden-freeText', { freeText: 'x' }],
      ['forbidden-free_text', { free_text: 'x' }],
      ['forbidden-password', { password: 'x' }],
      ['forbidden-token', { token: 'x' }],
      ['forbidden-secret', { secret: 'x' }],
      ['forbidden-card', { card: 'x' }],
      ['function', { fn: () => 1 }],
      ['nan', { value: Number.NaN }],
      ['infinity', { value: Number.POSITIVE_INFINITY }],
      ['fraction', { value: 1.5 }],
      ['unsafe', { value: Number.MAX_SAFE_INTEGER + 1 }],
      ['negative-value', { value: -1 }],
      ['negative-revenue', { revenueMinor: -1 }],
      ['negative-amount', { amountMinor: -1 }],
      ['undefined-value', { value: undefined }],
    ];
    const protoObj = JSON.parse('{"__proto__":1}') as Record<string, unknown>;
    cases.push(['proto', protoObj]);
    const ctorObj = JSON.parse('{"constructor":1}') as Record<string, unknown>;
    cases.push(['constructor', ctorObj]);
    const prototypeObj = JSON.parse('{"prototype":1}') as Record<string, unknown>;
    cases.push(['prototype', prototypeObj]);

    for (const [label, payload] of cases) {
      const error = await rejected(port.recordFact(fact({ factId: `bad-${label}`, payload })));
      expect(error.code, label).toBe('INVALID_INPUT');
    }
    expect(await db.select().from(learningMetricFacts)).toHaveLength(5);
  });
});

describe('readMetrics exact C7 view', () => {
  it('returns exact totals/daily without a reach daily field, max recordedAt asOf and inclusive dates', async () => {
    let nowValue = new Date('2026-12-09T10:00:00.000Z');
    configureLearningRuntime({ now: () => nowValue });
    const port = createMetricsVaultPort(db, { now: () => nowValue });
    await port.recordFact(
      fact({
        factId: 'a-imp',
        kind: 'impression',
        occurredAt: '2026-12-08T23:59:59.000Z',
        payload: { value: 1 },
      }),
    );
    nowValue = new Date('2026-12-09T11:00:00.000Z');
    await port.recordFact(
      fact({
        factId: 'a-reach',
        kind: 'reach',
        occurredAt: '2026-12-09T00:00:00.000Z',
        payload: { value: 10 },
      }),
    );
    nowValue = new Date('2026-12-10T12:00:00.000Z');
    await port.recordFact(
      fact({
        factId: 'a-sale',
        kind: 'sale',
        occurredAt: '2026-12-10T12:00:00.000Z',
        payload: { revenueMinor: 9900 },
      }),
    );
    await port.recordFact(
      fact({
        factId: 'a-click',
        kind: 'click',
        occurredAt: '2026-12-10T12:00:00.000Z',
        payload: { value: 1 },
      }),
    );
    // Outside the requested inclusive range (to = 2026-12-10).
    await port.recordFact(
      fact({
        factId: 'a-out',
        kind: 'click',
        occurredAt: '2026-12-11T00:00:00.000Z',
        payload: { value: 5 },
      }),
    );
    await port.recordFact(
      fact({
        factId: 'b-only',
        projectId: PROJECT_B,
        kind: 'click',
        occurredAt: '2026-12-10T01:00:00.000Z',
        payload: { value: 7 },
      }),
    );

    const view = await port.readMetrics(PROJECT_A as never, {
      from: '2026-12-09',
      to: '2026-12-10',
    });
    expect(view.measured).toBe(true);
    expect(view.totals).toEqual({
      impressions: 0,
      reach: 1,
      clicks: 1,
      sales: 1,
      revenueMinor: 9900,
    });
    expect(view.daily).toEqual([
      { date: '2026-12-09', impressions: 0, clicks: 0, sales: 0, revenueMinor: 0 },
      { date: '2026-12-10', impressions: 0, clicks: 1, sales: 1, revenueMinor: 9900 },
    ]);
    for (const row of view.daily) {
      expect(Object.keys(row).sort()).toEqual(['clicks', 'date', 'impressions', 'revenueMinor', 'sales']);
      expect('reach' in row).toBe(false);
    }
    expect(view.asOf).toBe('2026-12-10T12:00:00.000Z');

    const emptyNow = new Date('2026-12-20T00:00:00.000Z');
    nowValue = emptyNow;
    const empty = await port.readMetrics(PROJECT_A as never, {
      from: '2026-12-20',
      to: '2026-12-21',
    });
    expect(empty).toEqual({
      asOf: '2026-12-20T00:00:00.000Z',
      measured: false,
      totals: { impressions: 0, reach: 0, clicks: 0, sales: 0, revenueMinor: 0 },
      daily: [],
    });

    expect(
      (await rejected(port.readMetrics(PROJECT_A as never, { from: 'bad', to: '2026-12-10' }))).code,
    ).toBe('INVALID_INPUT');
    expect(
      (await rejected(port.readMetrics(PROJECT_A as never, { from: '2026-12-12', to: '2026-12-10' })))
        .code,
    ).toBe('INVALID_INPUT');
    expect(
      (await rejected(port.readMetrics(randomUUID() as never, { from: '2026-12-09', to: '2026-12-10' })))
        .code,
    ).toBe('NOT_FOUND');
  });
});

describe('derived rollup rebuild and production wiring', () => {
  it('rebuilds daily rollup from facts in bounded batches with identical output', async () => {
    const port = createMetricsVaultPort(db, { now: () => NOW });
    for (let i = 0; i < 7; i += 1) {
      await port.recordFact(
        fact({
          factId: `rb-${i}`,
          kind: i % 2 === 0 ? 'sale' : 'click',
          occurredAt: new Date(Date.parse('2026-12-10T00:00:00.000Z') + i * 3600000).toISOString(),
          payload: i % 2 === 0 ? { revenueMinor: 100 + i } : { value: 2 },
        }),
      );
    }
    const before = await port.readMetrics(PROJECT_A as never, {
      from: '2026-12-10',
      to: '2026-12-10',
    });
    await db.delete(learningMetricDaily);
    const started = Date.now();
    const rebuilt = await rebuildMetricDailyRollup(db, PROJECT_A, { batchSize: 2, now: () => NOW });
    expect(Date.now() - started).toBeLessThan(60_000);
    expect(rebuilt.factsProcessed).toBe(7);
    expect(rebuilt.batches).toBe(4);
    expect(rebuilt.dailyRows).toBe(2);
    const after = await port.readMetrics(PROJECT_A as never, {
      from: '2026-12-10',
      to: '2026-12-10',
    });
    expect(after).toEqual(before);
    // Batch size is capped at 5,000.
    const capped = await rebuildMetricDailyRollup(db, PROJECT_A, { batchSize: 999_999 });
    expect(capped.factsProcessed).toBe(7);
    expect(capped.batches).toBe(1);
  });

  it('wires createMetricsVaultPort as the default in brain, instagram and commerce while stubs still win', async () => {
    const spy = stubNoFetch();
    try {
      configureBrainDepsForTests(null);
      resetInstagramDepsForTests();
      resetCommerceRuntime();
      const brain = resolveBrainDeps(db);
      const instagram = resolveInstagramDeps(db);
      const commerce = resolveCommerceRuntime(db);
      for (const [port, factId] of [
        [brain.metricsPort, 'wire-brain'],
        [instagram.metricsPort, 'wire-ig'],
        [commerce.metricsPort, 'wire-commerce'],
      ] as const) {
        await port.recordFact(
          fact({
            factId,
            kind: 'click',
            occurredAt: '2026-12-10T00:00:00.000Z',
            payload: { value: 1 },
          }),
        );
      }
      const view = await brain.metricsPort.readMetrics(PROJECT_A as never, {
        from: '2026-12-10',
        to: '2026-12-10',
      });
      expect(view.measured).toBe(true);
      expect(view.totals.clicks).toBe(3);

      const stub = {
        recordFact: async () => undefined,
        readMetrics: async () => ({
          asOf: NOW.toISOString(),
          measured: false,
          totals: { impressions: 0, reach: 0, clicks: 0, sales: 0, revenueMinor: 0 },
          daily: [],
        }),
      };
      configureBrainDepsForTests({ metricsPort: stub, now: () => NOW });
      expect(resolveBrainDeps(db).metricsPort).toBe(stub);
      configureInstagramDepsForTests({ metricsPort: stub, now: () => NOW });
      expect(resolveInstagramDeps(db).metricsPort).toBe(stub);
      configureCommerceRuntime({ metricsPort: stub, now: () => NOW });
      expect(resolveCommerceRuntime(db).metricsPort).toBe(stub);
      resetLearningRuntime();
    } finally {
      spy.restore();
    }
    expect(spy.calls).toHaveLength(0);
  });

  it('never references source-unit tables or fetch in its production modules', () => {
    const files = [
      join(process.cwd(), 'src/foundation/learning/metricsVault.ts'),
      join(process.cwd(), 'src/foundation/learning/validation.ts'),
      join(process.cwd(), 'src/foundation/learning/repo.ts'),
    ];
    const banned = [
      /instagram_/,
      /commerce_/,
      /\bdecision_record\b/,
      /\breview_item\b/,
      /"approval"/,
      /\bplaybook_entry\b/,
      /\bweekly_analysis\b/,
      /\bstop_loss_state\b/,
      /fetch\(/,
    ];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const pattern of banned) {
        expect(pattern.test(source), `${file} contains ${String(pattern)}`).toBe(false);
      }
    }
    void sql;
    void DAY;
    void fx;
  });
});
