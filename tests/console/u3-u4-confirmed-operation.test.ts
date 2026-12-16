import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Db } from '../../src/db/client';
import { runResearch } from '../../src/foundation/brain/researchDesk';
import type { ModelRequest, ProviderHub } from '../../src/foundation/provider/hub';
import { createProviderHub } from '../../src/foundation/provider/hub';
import type { OperationSnapshot } from '../../src/foundation/provider/operations';
import type { ProviderClient } from '../../src/foundation/provider/types';
import { retryRender } from '../../src/foundation/content/renderService';
import { closeTestDb, openTestDb, NOW } from '../setup';
import { configureProvider, evaluateProvider } from '../fixtures/u2';
import { freshConsoleDb, seedContentItem, type ConsoleFixture } from './helpers';

let db: Db;
let fx: ConsoleFixture;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  vi.restoreAllMocks();
  await closeTestDb();
});

beforeEach(async () => {
  fx = await freshConsoleDb(db);
  await configureProvider(db, fx.projectId, 'search', [
    { provider: 'prov-search', model: 'model-search', estimateMinor: 100 },
  ]);
  await evaluateProvider(db, { capability: 'search', provider: 'prov-search', score: 0.9 });
  await configureProvider(db, fx.projectId, 'reasoning', [
    { provider: 'prov-think', model: 'model-think', estimateMinor: 200 },
  ]);
  await evaluateProvider(db, { capability: 'reasoning', provider: 'prov-think', score: 0.9 });
});

function researchSnapshot(overrides: Partial<OperationSnapshot> = {}): OperationSnapshot {
  return {
    projectId: fx.projectId,
    operationRef: 'console:research:snap-1',
    kind: 'research',
    capability: 'search',
    provider: 'prov-search',
    model: 'model-search',
    estimateMinor: 100,
    expectedBenefit: 'Researches the niche with sourced claims for your strategy.',
    qualityEvaluation: { score: 0.9, basis: 'owner judged 10 sampled tasks', evaluatedAt: new Date(NOW.getTime() - 24 * 60 * 60 * 1000).toISOString() },
    ...overrides,
  };
}

function researchHub(calls: ModelRequest[]): ProviderHub {
  return {
    async complete(req: ModelRequest) {
      calls.push(req);
      return {
        reservationId: `res-${calls.length}`,
        provider: 'prov-search',
        model: 'model-search',
        qualityEvidence: { score: 0.9, basis: 'b', evaluatedAt: NOW.toISOString() },
        costActualMinor: 10,
        overageMinor: 0,
        hardLimitBreached: false,
        usage: {},
        output: {
          results: [
            {
              url: 'https://example.com/source-a',
              title: 'Source A',
              accessedAt: NOW.toISOString(),
              claims: [`Fixture claim for ${req.operationRef}`],
            },
          ],
        },
      };
    },
    async generate(req: ModelRequest) {
      return this.complete(req);
    },
  };
}

describe('U3/U4 confirmedOperation context', () => {
  it('runResearch forwards confirmedOperation to every hub call and keeps old behavior without it', async () => {
    const snapshot = researchSnapshot();
    const calls: ModelRequest[] = [];
    const result = await runResearch(
      db,
      fx.projectId,
      researchHub(calls),
      { niche: 'fixture niche' },
      { now: () => NOW, confirmedOperation: snapshot, costCeilingMinor: 500 },
    );
    expect(calls.length).toBeGreaterThan(0);
    expect(result.searchCalls).toBe(calls.length);
    for (const call of calls) {
      expect(call.confirmedOperation).toEqual(snapshot);
      expect(call.operationRef.startsWith(`${snapshot.operationRef}:search:`)).toBe(true);
    }

    const plainCalls: ModelRequest[] = [];
    await runResearch(
      db,
      fx.projectId,
      researchHub(plainCalls),
      { niche: 'fixture niche two' },
      { now: () => NOW, costCeilingMinor: 500 },
    );
    expect(plainCalls.length).toBeGreaterThan(0);
    expect(plainCalls.every((call) => call.confirmedOperation === undefined)).toBe(true);
  });

  it('real ProviderHub refuses stale provider, model, capability, quality or estimate snapshots before any client call', async () => {
    const calls: string[] = [];
    const stub: ProviderClient = {
      provider: 'prov-search',
      supportsHardLimit: true,
      async call(req) {
        calls.push(req.model);
        return { output: {}, costActualMinor: 10, provider: req.provider, model: req.model, usage: {} };
      },
    };
    const hub = createProviderHub({
      db,
      now: () => NOW,
      clients: { 'prov-search': stub },
      getProviderKey: async () => 'fake-key',
    });
    const base = researchSnapshot({
      qualityEvaluation: {
        score: 0.9,
        basis: 'owner judged 10 sampled tasks',
        evaluatedAt: NEWEST_EVAL,
      },
    });
    const badSnapshots: OperationSnapshot[] = [
      { ...base, provider: 'old-provider' },
      { ...base, model: 'old-model' },
      { ...base, capability: 'reasoning' },
      { ...base, estimateMinor: 99 },
      { ...base, qualityEvaluation: { ...base.qualityEvaluation, score: 0.5 } },
      { ...base, projectId: fx.secondProjectId },
    ];
    for (const snapshot of badSnapshots) {
      await expect(
        hub.complete({
          projectId: fx.projectId,
          capability: 'search',
          operationRef: snapshot.operationRef,
          qualityTarget: 'best',
          costCeilingMinor: 500,
          input: {},
          confirmedOperation: snapshot,
        }),
      ).rejects.toMatchObject({ code: 'CONFIRMATION_STALE' });
    }
    expect(calls).toHaveLength(0);
  });

  it('local retryRender makes no provider call with or without a confirmed snapshot', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no fetch'));
    const seeded = await seedContentItem(db, fx.projectId, 'single_image');
    const snapshot: OperationSnapshot = {
      projectId: fx.projectId,
      operationRef: 'console:render:snap-1',
      kind: 'render',
      capability: 'render',
      provider: 'prov-render',
      model: 'model-render',
      estimateMinor: 150,
      expectedBenefit: 'Renders the selected content.',
      qualityEvaluation: { score: 0.9, basis: 'b', evaluatedAt: NOW.toISOString() },
    };
    const result = await retryRender(db, fx.ownerId, fx.projectId, seeded.item.contentItemId, {
      now: () => NOW,
      confirmedOperation: snapshot,
    });
    expect(result.renderJob.renderer).toBe('local');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

const NEWEST_EVAL = new Date(NOW.getTime() - 24 * 60 * 60 * 1000).toISOString();
