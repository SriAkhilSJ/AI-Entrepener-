/**
 * Strategy and creative brief tests (plan Step 8, W2, BR3.5, C8).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../src/db/client';
import {
  BrainError,
  createReport,
  finishReport,
  getReport,
} from '../../src/foundation/brain/brainRepo';
import { runResearch } from '../../src/foundation/brain/researchDesk';
import { createStrategy } from '../../src/foundation/brain/strategyMaker';
import { creativeBriefs, strategies } from '../../src/foundation/db/u3-schema';
import { PROJECT_A, seedU2 } from '../fixtures/u2';
import { NOW, clearBrainTables, closeTestDb, openTestDb } from '../setup';
import {
  ACCESSED_AT,
  NICHE,
  aCompleteResearch,
  hubResponse,
  stubHub,
} from './helpers';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  await seedU2(db);
  await clearBrainTables(db);
});

function validStrategyOutput(): Record<string, unknown> {
  return {
    niche: NICHE,
    audience: 'Salaried Indians aged 25-35',
    offer: {
      kind: 'affiliate',
      proposition: 'A budgeting toolkit for salaried Indians',
    },
    angle: 'Show the first salary-month budget on one page',
    alternatives: [
      {
        title: 'Own product',
        summary: 'Sell an own budget kit',
        tradeoff: 'Needs manufacturing time',
      },
      {
        title: 'Content only',
        summary: 'Grow reach first',
        tradeoff: 'Slower to revenue',
      },
    ],
    brief: {
      format: 'carousel',
      objective: 'Get saves',
      keyMessage: 'One page budget',
      callToAction: 'Save this',
      mustInclude: ['the template'],
      mustAvoid: ['guaranteed returns'],
    },
    sources: [
      {
        url: 'https://example.org/invented-source',
        title: 'Invented source',
        accessedAt: ACCESSED_AT,
      },
    ],
  };
}

describe('strategy maker', () => {
  it('refuses an Incomplete report and makes no reasoning call', async () => {
    const emptyHub = stubHub(() => hubResponse('openai', 'gpt-a', { claims: [] }));
    const incomplete = await runResearch(db, PROJECT_A, emptyHub, { niche: NICHE });
    expect(incomplete.report.status).toBe('Incomplete');

    const reasoningHub = stubHub(() => hubResponse('anthropic', 'claude-b', validStrategyOutput()));
    const error = await createStrategy(
      db,
      PROJECT_A,
      reasoningHub,
      incomplete.report.reportId,
    ).then(
      () => null,
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(BrainError);
    expect((error as BrainError).code).toBe('INVALID_STATUS');
    expect(reasoningHub.requests).toHaveLength(0);
    expect(await db.select().from(strategies)).toHaveLength(0);
    expect(await db.select().from(creativeBriefs)).toHaveLength(0);
  });

  it('refuses fewer than two alternatives and leaves the report Complete with no rows', async () => {
    const { result } = await aCompleteResearch(db, PROJECT_A);
    const output = {
      ...validStrategyOutput(),
      alternatives: [
        { title: 'Only one', summary: 'A single direction', tradeoff: 'No comparison' },
      ],
    };
    const hub = stubHub(() => hubResponse('anthropic', 'claude-b', output));

    const error = await createStrategy(db, PROJECT_A, hub, result.report.reportId).then(
      () => null,
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(BrainError);
    expect((error as BrainError).code).toBe('INVALID_INPUT');
    expect(hub.requests).toHaveLength(1);
    expect(await db.select().from(strategies)).toHaveLength(0);
    expect(await db.select().from(creativeBriefs)).toHaveLength(0);
    const report = await getReport(db, PROJECT_A, result.report.reportId);
    expect(report?.status).toBe('Complete');
  });

  it('stores the C8 strategy and brief, names the strategy on the brief, and marks the report StrategyReady', async () => {
    const { result } = await aCompleteResearch(db, PROJECT_A);
    const output = validStrategyOutput();
    const hub = stubHub(() => hubResponse('anthropic', 'claude-b', output));

    const created = await createStrategy(db, PROJECT_A, hub, result.report.reportId, {
      now: () => new Date('2026-12-10T10:00:00.000Z'),
    });

    expect(hub.requests).toHaveLength(1);
    expect(hub.requests[0]?.capability).toBe('reasoning');
    expect(hub.requests[0]?.operationRef).toContain(result.report.reportId);
    expect(created.provider).toBe('anthropic');
    expect(created.model).toBe('claude-b');

    expect(created.report.status).toBe('StrategyReady');
    expect(created.report.provider).toBe('openai');
    expect(created.report.model).toBe('gpt-a');
    expect(created.report.missingSections).toEqual([]);
    expect(created.report.failureReason).toBeNull();

    expect(created.strategy.projectId).toBe(PROJECT_A);
    expect(created.strategy.reportId).toBe(result.report.reportId);
    expect(created.strategy.niche).toBe(NICHE);
    expect(created.strategy.audience).toBe('Salaried Indians aged 25-35');
    expect(created.strategy.offer).toEqual(output['offer']);
    expect(created.strategy.angle).toBe(output['angle']);
    expect(created.strategy.alternatives).toEqual(output['alternatives']);
    expect(created.strategy.sources).toHaveLength(5);
    expect(
      created.strategy.sources.some((source) => source.url.includes('invented-source')),
    ).toBe(false);
    for (const source of created.strategy.sources) {
      expect(source.url).toMatch(/^https:\/\/example\.org\//);
      expect(source.title.trim()).not.toBe('');
      expect(source.accessedAt).toBe(ACCESSED_AT);
    }

    expect(created.brief.strategyId).toBe(created.strategy.strategyId);
    expect(created.brief.projectId).toBe(PROJECT_A);
    expect(created.brief.format).toBe('carousel');
    expect(created.brief.objective).toBe('Get saves');
    expect(created.brief.keyMessage).toBe('One page budget');
    expect(created.brief.callToAction).toBe('Save this');
    expect(created.brief.mustInclude).toEqual(['the template']);
    expect(created.brief.mustAvoid).toEqual(['guaranteed returns']);

    const storedStrategies = await db.select().from(strategies);
    expect(storedStrategies).toHaveLength(1);
    expect(storedStrategies[0]?.strategyId).toBe(created.strategy.strategyId);
    expect(storedStrategies[0]?.offer).toEqual(output['offer']);
    expect(storedStrategies[0]?.alternatives).toEqual(output['alternatives']);
    expect(storedStrategies[0]?.sources).toEqual(created.strategy.sources);

    const storedBriefs = await db.select().from(creativeBriefs);
    expect(storedBriefs).toHaveLength(1);
    expect(storedBriefs[0]?.strategyId).toBe(created.strategy.strategyId);

    const reread = await getReport(db, PROJECT_A, result.report.reportId);
    expect(reread?.status).toBe('StrategyReady');
  });

  it('refuses a strategy when the Complete report has no fetched source', async () => {
    const report = await createReport(
      db,
      PROJECT_A,
      { niche: NICHE },
      { now: () => NOW },
    );
    const sections = {
      problems: [{ claim: 'p', url: 'https://example.org/p', title: 'P', accessedAt: ACCESSED_AT }],
      demand: [{ claim: 'd', url: 'https://example.org/d', title: 'D', accessedAt: ACCESSED_AT }],
      competitors: [
        { claim: 'c', url: 'https://example.org/c', title: 'C', accessedAt: ACCESSED_AT },
      ],
      trends: [{ claim: 't', url: 'https://example.org/t', title: 'T', accessedAt: ACCESSED_AT }],
      gaps: [{ claim: 'g', url: 'https://example.org/g', title: 'G', accessedAt: ACCESSED_AT }],
    };
    await finishReport(db, PROJECT_A, report.reportId, { status: 'Complete', sections });

    const hub = stubHub(() => hubResponse('anthropic', 'claude-b', validStrategyOutput()));
    const error = await createStrategy(db, PROJECT_A, hub, report.reportId).then(
      () => null,
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(BrainError);
    expect((error as BrainError).code).toBe('INVALID_INPUT');
    expect(hub.requests).toHaveLength(0);
    expect(await db.select().from(strategies)).toHaveLength(0);
    const unchanged = await getReport(db, PROJECT_A, report.reportId);
    expect(unchanged?.status).toBe('Complete');
  });

  it('builds a C8-shaped brief naming strategyId when the model omits one', async () => {
    const { result } = await aCompleteResearch(db, PROJECT_A);
    const output = validStrategyOutput();
    delete output['brief'];
    const hub = stubHub(() => hubResponse('anthropic', 'claude-b', output));

    const created = await createStrategy(db, PROJECT_A, hub, result.report.reportId);

    expect(created.brief.strategyId).toBe(created.strategy.strategyId);
    expect(created.brief.projectId).toBe(PROJECT_A);
    expect(created.brief.format).toBe('single_image');
    expect(created.brief.objective.trim()).not.toBe('');
    expect(created.brief.keyMessage).toBe('A budgeting toolkit for salaried Indians');
    expect(created.brief.callToAction.trim()).not.toBe('');
    expect(created.brief.mustInclude).toEqual([]);
    expect(created.brief.mustAvoid).toEqual([]);
    expect(await db.select().from(creativeBriefs)).toHaveLength(1);
  });
});
