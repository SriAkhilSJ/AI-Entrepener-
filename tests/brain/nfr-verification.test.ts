/**
 * NFR verification tests named by the u3-brain NFR Requirements/Design:
 * timing (NFR11.x), scalability fixtures (NFR12.x), tech constraints
 * (NFR14.x) and observability log shapes (NFR16.x).
 */

import { performance } from 'node:perf_hooks';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../src/db/client';
import { createLogger } from '../../src/shared/logger';
import { askBrain } from '../../src/foundation/brain/brainAsk';
import { createReport, finishReport, listReports } from '../../src/foundation/brain/brainRepo';
import { checkGrounding, type GroundingSource } from '../../src/foundation/brain/grounding';
import {
  emptyMetricsTotals,
  unmeasuredMetricsPort,
  type MetricsPort,
  type MetricsView,
} from '../../src/foundation/brain/metricsPort';
import { runResearch } from '../../src/foundation/brain/researchDesk';
import { createStrategy } from '../../src/foundation/brain/strategyMaker';
import { researchReports, sources } from '../../src/foundation/db/u3-schema';
import { NOW, PROJECT_A, seedU2 } from '../fixtures/u2';
import { clearBrainTables, closeTestDb, openTestDb } from '../setup';
import {
  ACCESSED_AT,
  NICHE,
  aCompleteResearch,
  aCompleteStrategy,
  claimsForRequest,
  hubResponse,
  searchInput,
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

function measuredView(): MetricsView {
  return {
    asOf: NOW.toISOString(),
    measured: true,
    totals: {
      ...emptyMetricsTotals(),
      impressions: 1200,
      reach: 900,
      clicks: 12,
      sales: 2,
      revenueMinor: 19800,
    },
    daily: [],
  };
}

const GROUNDED_ANSWER =
  'Your posts recorded 12 clicks this week (https://example.org/problems).';

function measuredPort(onRead?: () => void): MetricsPort {
  return {
    async recordFact() {},
    async readMetrics() {
      onRead?.();
      return measuredView();
    },
  };
}

const BRAIN_FILES = readdirSync(join(process.cwd(), 'src', 'foundation', 'brain'))
  .filter((file) => file.endsWith('.ts'))
  .map((file) => ({
    file,
    source: readFileSync(join(process.cwd(), 'src', 'foundation', 'brain', file), 'utf8'),
  }));

describe('u3-brain NFR verification', () => {
  it('NFR11.1: a research run finishes within 90 s and uses at most 8 search calls', async () => {
    const hub = stubHub((request) => hubResponse('openai', 'gpt-a', claimsForRequest(request)));
    const started = performance.now();
    const run = await runResearch(db, PROJECT_A, hub, { niche: NICHE }, { now: () => NOW });
    const elapsed = performance.now() - started;

    expect(run.report.status).toBe('Complete');
    expect(hub.requests.length).toBeLessThanOrEqual(8);
    expect(elapsed).toBeLessThan(90_000);
  });

  it('NFR11.2: strategy generation is one reasoning call within 30 s', async () => {
    const { result } = await aCompleteResearch(db, PROJECT_A);
    const hub = stubHub(() => hubResponse('openai', 'gpt-a', strategyResponseOutput()));
    const started = performance.now();
    await createStrategy(db, PROJECT_A, hub, result.report.reportId, { now: () => NOW });
    const elapsed = performance.now() - started;

    expect(hub.requests).toHaveLength(1);
    expect(elapsed).toBeLessThan(30_000);
  });

  it('NFR11.3: an answer returns within 20 s using one reasoning call', async () => {
    await aCompleteStrategy(db, PROJECT_A);
    const hub = stubHub(() => hubResponse('openai', 'gpt-a', { answer: GROUNDED_ANSWER }));
    const started = performance.now();
    const result = await askBrain(
      db,
      PROJECT_A,
      hub,
      { question: 'What worked this week?' },
      { metricsPort: measuredPort(), now: () => NOW },
    );
    const elapsed = performance.now() - started;

    expect(result.ok).toBe(true);
    expect(hub.requests).toHaveLength(1);
    expect(elapsed).toBeLessThan(20_000);
  });

  it('NFR11.4: a metrics read through the port finishes within 200 ms', async () => {
    await aCompleteStrategy(db, PROJECT_A);
    let readMs = 0;
    const port: MetricsPort = {
      async recordFact() {},
      async readMetrics() {
        const started = performance.now();
        const view = measuredView();
        readMs = performance.now() - started;
        return view;
      },
    };
    const hub = stubHub(() => hubResponse('openai', 'gpt-a', { answer: GROUNDED_ANSWER }));
    const result = await askBrain(
      db,
      PROJECT_A,
      hub,
      { question: 'What worked this week?' },
      { metricsPort: port, now: () => NOW },
    );

    expect(result.ok).toBe(true);
    expect(readMs).toBeLessThan(200);
  });

  it('NFR11.5: the grounding check finishes in under 50 ms', () => {
    const sourceList: GroundingSource[] = [
      {
        sourceId: 'src-1',
        url: 'https://example.org/problems',
        title: 'Research',
        accessedAt: ACCESSED_AT,
      },
    ];
    const answer = Array.from(
      { length: 150 },
      () => 'Your posts recorded 12 clicks this week.',
    ).join(' ');
    const started = performance.now();
    const result = checkGrounding(answer, sourceList, measuredView());
    const elapsed = performance.now() - started;

    expect(result.ok).toBe(true);
    expect(elapsed).toBeLessThan(50);
  });

  it('NFR12.1: stores and lists 50 reports newest first in one bounded query', async () => {
    const base = NOW.getTime();
    for (let index = 0; index < 50; index += 1) {
      const at = new Date(base + index * 1000);
      await createReport(
        db,
        PROJECT_A,
        { niche: NICHE, createdAt: at },
        { now: () => at },
      );
    }
    const rows = await listReports(db, PROJECT_A, { limit: 50 });
    expect(rows).toHaveLength(50);
    expect(rows[0]?.createdAt).toBe(new Date(base + 49 * 1000).toISOString());
    expect(rows[49]?.createdAt).toBe(new Date(base).toISOString());
    expect(await db.select().from(researchReports)).toHaveLength(50);
  });

  it('NFR12.2: stores and lists 50 sources for one report', async () => {
    const report = await createReport(
      db,
      PROJECT_A,
      { niche: NICHE, createdAt: NOW },
      { now: () => NOW },
    );
    const sections = {
      problems: [{ claim: 'p', sourceId: 's' }],
      demand: [{ claim: 'd', sourceId: 's' }],
      competitors: [{ claim: 'c', sourceId: 's' }],
      trends: [{ claim: 't', sourceId: 's' }],
      gaps: [{ claim: 'g', sourceId: 's' }],
    };
    await finishReport(db, PROJECT_A, report.reportId, { status: 'Complete', sections });
    await db.insert(sources).values(
      Array.from({ length: 50 }, (_, index) => ({
        projectId: PROJECT_A,
        reportId: report.reportId,
        claimKey: `claim-${index}`,
        url: `https://example.org/src-${index}`,
        title: `Source ${index}`,
        accessedAt: NOW,
        provider: 'openai',
        model: 'gpt-a',
      })),
    );
    const strategyHub = stubHub(() => hubResponse('openai', 'gpt-a', strategyResponseOutput()));
    await createStrategy(db, PROJECT_A, strategyHub, report.reportId, { now: () => NOW });

    const askHub = stubHub(() => hubResponse('openai', 'gpt-a', { answer: 'ok' }));
    const result = await askBrain(
      db,
      PROJECT_A,
      askHub,
      { question: 'What do the sources say?' },
      { metricsPort: unmeasuredMetricsPort(() => NOW), now: () => NOW },
    );

    expect(result.sources).toHaveLength(50);
    expect(result.decision?.evidence).toHaveLength(50);
    expect(await db.select().from(sources)).toHaveLength(50);
  });

  it('NFR14.1: search and reasoning calls only go through ProviderHub (no direct client or fetch)', () => {
    for (const { file, source } of BRAIN_FILES) {
      expect(source, `${file} imports a provider client directly`).not.toMatch(
        /from\s+['"][^'"]*(provider\/clients|openai|openrouter|provider\/http)/,
      );
      expect(source, `${file} calls fetch directly`).not.toMatch(/\bfetch\s*\(/);
    }
    for (const name of ['researchDesk.ts', 'strategyMaker.ts', 'brainAsk.ts']) {
      const source = BRAIN_FILES.find((entry) => entry.file === name)?.source ?? '';
      expect(source).toMatch(/hub\.complete\(/);
    }
  });

  it('NFR14.2: claims are structured section JSON with Source rows', async () => {
    const { result } = await aCompleteResearch(db, PROJECT_A);
    expect(Array.isArray(result.report.problems)).toBe(true);
    const first = result.report.problems[0] as { sourceId?: string; claim?: string };
    expect(typeof first.sourceId).toBe('string');
    expect(typeof first.claim).toBe('string');
    expect(await db.select().from(sources)).toHaveLength(5);
  });

  it('NFR14.3: grounding is a pure deterministic function over its arguments', () => {
    const groundingFile = BRAIN_FILES.find((entry) => entry.file === 'grounding.ts');
    expect(groundingFile?.source).not.toMatch(/^import\s/m);
    const sourceList: GroundingSource[] = [
      { sourceId: 'src-1', url: 'https://example.org/problems', title: 'Research' },
    ];
    const a = checkGrounding('Your posts recorded 12 clicks this week.', sourceList, measuredView());
    const b = checkGrounding('Your posts recorded 12 clicks this week.', sourceList, measuredView());
    expect(a).toEqual(b);
  });

  it('NFR14.4: metrics come only through the MetricsPort and no other unit table is read', async () => {
    await aCompleteStrategy(db, PROJECT_A);
    let reads = 0;
    const port = measuredPort(() => {
      reads += 1;
    });
    const hub = stubHub(() => hubResponse('openai', 'gpt-a', { answer: GROUNDED_ANSWER }));
    const result = await askBrain(
      db,
      PROJECT_A,
      hub,
      { question: 'What worked this week?' },
      { metricsPort: port, now: () => NOW },
    );
    expect(result.ok).toBe(true);
    expect(reads).toBe(1);

    for (const { file, source } of BRAIN_FILES) {
      expect(source, `${file} imports another unit's schema`).not.toMatch(
        /from\s+['"][^'"]*db\/schema['"]/,
      );
      expect(source, `${file} reads another unit's tables`).not.toMatch(
        /insightSnapshots|publications|salesFacts|capStates|deliveryGrants/,
      );
      expect(source, `${file} imports the ledger`).not.toMatch(/from\s+['"][^'"]*ledger\//);
    }
  });

  it('NFR14.5: no vector database or embeddings dependency is present', () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const names = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
    expect(
      names.filter((name) => /vector|embedding|pinecone|weaviate|qdrant|chroma/i.test(name)),
    ).toEqual([]);
    for (const { file, source } of BRAIN_FILES) {
      expect(source, `${file} references a vector store`).not.toMatch(
        /pgvector|pinecone|weaviate|qdrant|chroma/i,
      );
    }
  });

  it('NFR16.1-16.5: emits research.run, research.claim_dropped, brain.answer and brain.answer_refused with safe fields', async () => {
    type Line = { level: string; event: string; fields: Record<string, unknown> };
    const lines: Line[] = [];
    const logger = createLogger((line) => lines.push(line as Line));
    const plantedQuestion = 'PLANTED QUESTION BODY 111';
    const plantedAnswer =
      'Your posts recorded 12 clicks this week (https://example.org/problems). PLANTED ANSWER BODY 222';
    const plantedClaim = 'PLANTED CLAIM BODY 333';

    const researchHub = stubHub((request) => {
      const input = searchInput(request);
      const extras =
        input.section === 'problems' ? [{ claim: plantedClaim }] : [];
      const response = hubResponse('openai', 'gpt-a', claimsForRequest(request, extras));
      return { ...response, costActualMinor: 1 };
    });
    const run = await runResearch(
      db,
      PROJECT_A,
      researchHub,
      { niche: NICHE },
      { now: () => NOW, logger },
    );
    expect(run.searchCalls).toBe(5);

    const runEvent = lines.find((line) => line.event === 'research.run');
    expect(runEvent).toBeDefined();
    expect(runEvent?.fields).toMatchObject({
      projectId: PROJECT_A,
      niche: NICHE,
      claimsKept: 5,
      claimsDropped: 1,
      searchCalls: 5,
      provider: 'openai',
      model: 'gpt-a',
      costActualMinor: 5,
      outcome: 'Complete',
    });
    expect(Array.isArray(runEvent?.fields['sectionsFilled'])).toBe(true);
    expect((runEvent?.fields['sectionsFilled'] as unknown[]).length).toBe(5);
    expect(typeof runEvent?.fields['durationMs']).toBe('number');

    const dropEvent = lines.find((line) => line.event === 'research.claim_dropped');
    expect(dropEvent).toBeDefined();
    expect(dropEvent?.fields).toMatchObject({
      projectId: PROJECT_A,
      reason: 'NO_SOURCE',
    });
    expect(typeof dropEvent?.fields['claimHash']).toBe('string');

    const strategyHub = stubHub(() => hubResponse('openai', 'gpt-a', strategyResponseOutput()));
    await createStrategy(db, PROJECT_A, strategyHub, run.report.reportId, { now: () => NOW });

    const askHub = stubHub(() => {
      const response = hubResponse('anthropic', 'claude-b', { answer: plantedAnswer });
      return { ...response, costActualMinor: 7 };
    });
    const asked = await askBrain(
      db,
      PROJECT_A,
      askHub,
      { question: plantedQuestion },
      { metricsPort: measuredPort(), now: () => NOW, logger },
    );
    expect(asked.ok).toBe(true);

    const answerEvent = lines.find((line) => line.event === 'brain.answer');
    expect(answerEvent).toBeDefined();
    expect(answerEvent?.fields).toMatchObject({
      projectId: PROJECT_A,
      grounded: true,
      sourcesCited: 1,
      provider: 'anthropic',
      model: 'claude-b',
      costActualMinor: 7,
    });
    expect(typeof answerEvent?.fields['durationMs']).toBe('number');

    const beforeRefusal = lines.length;
    const refuseHub = stubHub(() => {
      const response = hubResponse('anthropic', 'claude-b', {
        answer: 'We made 777 sales on day one.',
      });
      return { ...response, costActualMinor: 3 };
    });
    const refused = await askBrain(
      db,
      PROJECT_A,
      refuseHub,
      { question: plantedQuestion },
      { metricsPort: measuredPort(), now: () => NOW, logger },
    );
    expect(refused.refused).toBe(true);
    expect(refused.refusalCode).toBe('UNGROUNDED_ANSWER');

    const refusedEvent = lines
      .slice(beforeRefusal)
      .find((line) => line.event === 'brain.answer_refused');
    expect(refusedEvent).toBeDefined();
    expect(refusedEvent?.fields).toMatchObject({
      projectId: PROJECT_A,
      grounded: false,
      provider: 'anthropic',
      model: 'claude-b',
      costActualMinor: 3,
    });
    expect(Array.isArray(refusedEvent?.fields['reasons'])).toBe(true);
    expect(typeof refusedEvent?.fields['durationMs']).toBe('number');

    const logText = JSON.stringify(lines);
    expect(logText).not.toContain(plantedQuestion);
    expect(logText).not.toContain(plantedAnswer);
    expect(logText).not.toContain(plantedClaim);
    expect(logText).not.toContain('777 sales');
  });
});
