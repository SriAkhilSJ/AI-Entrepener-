/**
 * Ask the Brain (plan Step 10, W3, BR3.6, BR3.7).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../src/db/client';
import { createReport } from '../../src/foundation/brain/brainRepo';
import { askBrain, type BrainAskResult } from '../../src/foundation/brain/brainAsk';
import {
  GROUNDING_REFUSAL_CODE,
  METRICS_UNAVAILABLE_ANSWER,
  NOT_MEASURED_ANSWER,
} from '../../src/foundation/brain/grounding';
import {
  unmeasuredMetricsPort,
  type MetricsPort,
  type MetricsRange,
  type MetricsView,
} from '../../src/foundation/brain/metricsPort';
import { runResearch } from '../../src/foundation/brain/researchDesk';
import { createStrategy } from '../../src/foundation/brain/strategyMaker';
import { decisionRecords } from '../../src/foundation/db/u3-schema';
import { createProviderHub, type ModelRequest } from '../../src/foundation/provider/hub';
import type { ProviderClient } from '../../src/foundation/provider/types';
import { createLogger } from '../../src/shared/logger';
import { auditRows } from '../fixtures/u1';
import {
  PROJECT_A,
  configureProvider,
  putProviderKey,
  seedU2,
} from '../fixtures/u2';
import { NOW, clearBrainTables, closeTestDb, openTestDb } from '../setup';
import {
  ACCESSED_AT,
  NICHE,
  aClaimFor,
  aCompleteStrategy,
  hubResponse,
  strategyResponseOutput,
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

function measuredView(overrides: Partial<MetricsView> = {}): MetricsView {
  return {
    asOf: '2026-12-10T09:00:00.000Z',
    measured: true,
    totals: { impressions: 1200, reach: 900, clicks: 12, sales: 2, revenueMinor: 19800 },
    daily: [
      { date: '2026-12-09', impressions: 1200, clicks: 12, sales: 2, revenueMinor: 19800 },
    ],
    ...overrides,
  };
}

function metricsPort(readMetrics: MetricsPort['readMetrics']): MetricsPort {
  return {
    async recordFact() {
      // no-op
    },
    readMetrics,
  };
}

function askHub(answer: string, provider = 'anthropic', model = 'claude-b') {
  return stubHub((request) => {
    if (request.capability !== 'reasoning') {
      return hubResponse('openai', 'gpt-a', { claims: [] });
    }
    return hubResponse(provider, model, { answer });
  });
}

describe('ask the Brain', () => {
  it('returns a grounded answer citing sources, labels estimates and hypotheses, and records provider/model on the DecisionRecord', async () => {
    const { strategy } = await aCompleteStrategy(db, PROJECT_A);
    const question = 'What worked this week and what might work next?';
    const draft = [
      'Your posts recorded 12 clicks this week (https://example.org/problems).',
      'Hypothesis: maybe the audience will love this format.',
      'Estimate: expect a 10–20% lift, assuming three posts a week.',
    ].join(' ');
    const hub = askHub(draft);
    const port = metricsPort(async () => measuredView());

    const result = await askBrain(
      db,
      PROJECT_A,
      hub,
      { question },
      { metricsPort: port, now: () => NOW },
    );

    expect(result.ok).toBe(true);
    expect(result.refused).toBe(false);
    expect(result.refusalCode).toBeNull();
    expect(result.reasons).toEqual([]);
    expect(result.answer).toContain('12 clicks');
    expect(result.answer).toContain('Hypothesis:');
    expect(result.answer).toContain('10–20%');
    expect(result.sources.length).toBeGreaterThanOrEqual(5);

    expect(hub.requests).toHaveLength(1);
    const request = hub.requests[0] as ModelRequest;
    expect(request.capability).toBe('reasoning');
    expect(request.operationRef.trim()).not.toBe('');
    const input = request.input as {
      question: string;
      strategy: { strategyId: string };
      reports: unknown[];
      sources: unknown[];
    };
    expect(input.question).toBe(question);
    expect(input.strategy.strategyId).toBe(strategy.strategyId);
    expect(input.reports).toHaveLength(1);
    expect(input.sources.length).toBeGreaterThanOrEqual(5);

    expect(result.provider).toBe('anthropic');
    expect(result.model).toBe('claude-b');
    expect(result.decision).not.toBeNull();
    expect(result.decision?.provider).toBe('anthropic');
    expect(result.decision?.model).toBe('claude-b');
    expect(result.decision?.strategyId).toBe(strategy.strategyId);
    expect(result.decision?.hypothesis).toMatch(/Hypothesis/i);
    expect(result.decision?.evidence.length).toBeGreaterThan(0);
    expect(await db.select().from(decisionRecords)).toHaveLength(1);
  });

  it('refuses an answer that cannot be grounded with UNGROUNDED_ANSWER and writes brain.answer_refused', async () => {
    await aCompleteStrategy(db, PROJECT_A);
    const hub = askHub('Revenue grew to 999 sales this week.');
    const port = metricsPort(async () => measuredView());

    const result = await askBrain(
      db,
      PROJECT_A,
      hub,
      { question: 'How many sales did we make?' },
      { metricsPort: port, now: () => NOW },
    );

    expect(result.ok).toBe(false);
    expect(result.refused).toBe(true);
    expect(result.refusalCode).toBe(GROUNDING_REFUSAL_CODE);
    expect(result.reasons).toContain(GROUNDING_REFUSAL_CODE);
    expect(result.answer).toBe('');
    expect(result.decision).toBeNull();
    expect(await db.select().from(decisionRecords)).toHaveLength(0);

    const audits = await auditRows(db, PROJECT_A);
    const refusedAudit = audits.find((entry) => entry.action === 'brain.answer_refused');
    expect(refusedAudit).toBeDefined();
    expect(refusedAudit?.details).toMatchObject({
      provider: 'anthropic',
      model: 'claude-b',
    });
  });

  it('answers "not measured yet" and never a number when measured is false', async () => {
    await aCompleteStrategy(db, PROJECT_A);
    const hub = askHub('You have 999 clicks this week.');
    const port = metricsPort(async () =>
      measuredView({
        measured: false,
        totals: { impressions: 999, reach: 999, clicks: 999, sales: 999, revenueMinor: 999 },
      }),
    );

    const result = await askBrain(
      db,
      PROJECT_A,
      hub,
      { question: 'How many clicks did we get?' },
      { metricsPort: port, now: () => NOW },
    );

    expect(result.ok).toBe(true);
    expect(result.refused).toBe(false);
    expect(result.answer).toBe(NOT_MEASURED_ANSWER);
    expect(result.answer.toLowerCase()).toContain('not measured yet');
    expect(result.answer).not.toMatch(/\d/);
    expect(result.answer).not.toContain('999');
    expect(result.reasons).toContain('NOT_MEASURED');
    expect(result.metricsState).toBe('not_measured');
    expect(result.decision?.provider).toBe('anthropic');
    expect(result.decision?.model).toBe('claude-b');
  });

  it('answers temporarily unavailable and never a number when the metrics port throws', async () => {
    await aCompleteStrategy(db, PROJECT_A);
    const hub = askHub('You have 12 clicks this week.');
    const port = metricsPort(async () => {
      throw new Error('metrics timed out');
    });

    const result = await askBrain(
      db,
      PROJECT_A,
      hub,
      { question: 'How many clicks did we get?' },
      { metricsPort: port, now: () => NOW },
    );

    expect(result.ok).toBe(true);
    expect(result.refused).toBe(false);
    expect(result.answer).toBe(METRICS_UNAVAILABLE_ANSWER);
    expect(result.answer.toLowerCase()).toContain('temporarily unavailable');
    expect(result.answer).not.toMatch(/\d/);
    expect(result.reasons).toContain('METRICS_UNAVAILABLE');
    expect(result.metricsState).toBe('unavailable');
    expect(result.decision?.provider).toBe('anthropic');
  });

  it('answers temporarily unavailable when the metrics port times out', async () => {
    await aCompleteStrategy(db, PROJECT_A);
    const hub = askHub('You have 12 clicks this week.');
    const port = metricsPort(() => new Promise<MetricsView>(() => undefined));

    const result = await askBrain(
      db,
      PROJECT_A,
      hub,
      { question: 'How many clicks did we get?' },
      { metricsPort: port, now: () => NOW, metricsTimeoutMs: 15 },
    );

    expect(result.ok).toBe(true);
    expect(result.refused).toBe(false);
    expect(result.answer).toBe(METRICS_UNAVAILABLE_ANSWER);
    expect(result.answer).not.toMatch(/\d/);
    expect(result.metricsState).toBe('unavailable');
  });

  it('reads at most the three newest reports and asks for a rolling 7-day metrics range', async () => {
    await aCompleteStrategy(db, PROJECT_A);
    const newerIds: string[] = [];
    for (let day = 1; day <= 4; day += 1) {
      const createdAt = new Date(Date.UTC(2030, 0, day));
      const report = await createReport(
        db,
        PROJECT_A,
        { niche: NICHE, createdAt },
        { now: () => createdAt },
      );
      newerIds.push(report.reportId);
    }

    let seenRange: MetricsRange | null = null;
    const port = metricsPort(async (_projectId, range) => {
      seenRange = range;
      return measuredView();
    });
    const hub = askHub('A grounded answer based on the recorded research.');
    const now = new Date('2026-12-10T09:00:00.000Z');

    const result: BrainAskResult = await askBrain(
      db,
      PROJECT_A,
      hub,
      { question: 'What does the research say?' },
      { metricsPort: port, now: () => now },
    );

    expect(result.reportsRead).toBe(3);
    const input = hub.requests[0]?.input as { reports: Array<{ reportId: string }> };
    expect(input.reports).toHaveLength(3);
    expect(input.reports.map((report) => report.reportId)).toEqual([
      newerIds[3],
      newerIds[2],
      newerIds[1],
    ]);
    expect(seenRange).toEqual({
      from: '2026-12-03T09:00:00.000Z',
      to: '2026-12-10T09:00:00.000Z',
    });
    expect(result.range).toEqual(seenRange);
  });

  it('never logs the planted provider key, prompt/question body, claim text or answer body across research and ask', async () => {
    const PLANTED_KEY = 'sk-planted-provider-key-0123456789abcdef';
    const PLANTED_QUESTION = 'PLANTED QUESTION BODY 424242';
    const PLANTED_ANSWER = 'PLANTED ANSWER BODY 777777';
    const PLANTED_CLAIM = 'PLANTED CLAIM BODY 31337';

    await configureProvider(db, PROJECT_A, 'search', [
      { provider: 'stub-p1', model: 'stub-model-se', estimateMinor: 0, supportsHardLimit: true },
    ]);
    await configureProvider(db, PROJECT_A, 'reasoning', [
      { provider: 'stub-p1', model: 'stub-model-re', estimateMinor: 0, supportsHardLimit: true },
    ]);
    await putProviderKey(db, PROJECT_A, PLANTED_KEY);

    const client: ProviderClient = {
      provider: 'stub-p1',
      supportsHardLimit: true,
      async call(request) {
        if (request.capability === 'search') {
          const input = request.input as { section: string };
          return {
            output: {
              claims: [
                aClaimFor(input.section, {
                  claim: PLANTED_CLAIM,
                  url: `https://example.org/${input.section}`,
                  title: `${input.section} source`,
                  excerpt: 'Evidence sentence.',
                  accessedAt: ACCESSED_AT,
                }),
              ],
            },
            costActualMinor: 0,
          };
        }
        if (request.capability === 'reasoning') {
          const input = request.input as Record<string, unknown>;
          if (typeof input['question'] === 'string') {
            return { output: { answer: PLANTED_ANSWER }, costActualMinor: 0 };
          }
          return { output: strategyResponseOutput(), costActualMinor: 0 };
        }
        throw new Error(`unexpected capability ${request.capability}`);
      },
    };

    const lines: Array<{ level: string; event: string; fields: Record<string, unknown> }> = [];
    const logger = createLogger((line) => lines.push(line));
    const hub = createProviderHub({
      db,
      now: () => NOW,
      clients: { 'stub-p1': client },
      logger,
    });

    const research = await runResearch(
      db,
      PROJECT_A,
      hub,
      { niche: NICHE },
      { now: () => NOW, logger },
    );
    expect(research.report.status).toBe('Complete');

    await createStrategy(db, PROJECT_A, hub, research.report.reportId, {
      now: () => NOW,
    });

    const result = await askBrain(
      db,
      PROJECT_A,
      hub,
      { question: PLANTED_QUESTION },
      {
        metricsPort: unmeasuredMetricsPort(() => NOW),
        now: () => NOW,
        logger,
      },
    );
    expect(result.refused).toBe(false);
    expect(result.decision?.provider).toBe('stub-p1');
    expect(result.decision?.model).toBe('stub-model-re');

    expect(lines.length).toBeGreaterThan(0);
    const logs = JSON.stringify(lines);
    expect(logs).toContain('brain.ask.answered');
    expect(logs).not.toContain(PLANTED_KEY);
    expect(logs).not.toContain(PLANTED_QUESTION);
    expect(logs).not.toContain(PLANTED_ANSWER);
    expect(logs).not.toContain(PLANTED_CLAIM);
  });
});
