import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { choose } from '../../src/foundation/provider/selection';
import { ProviderError } from '../../src/foundation/provider/types';
import {
  DAY_MS,
  NOW,
  PROJECT_A,
  configureProvider,
  evaluateProvider,
  seedU2,
} from '../fixtures/u2';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await seedU2(db);
});

describe('provider selection', () => {
  it('never selects a lower-scoring provider just because it is cheaper', async () => {
    await configureProvider(db, PROJECT_A, 'reasoning', [
      { provider: 'premium', estimateMinor: 300 },
      { provider: 'cheap', estimateMinor: 50 },
    ]);
    await evaluateProvider(db, { capability: 'reasoning', provider: 'premium', score: 0.9 });
    await evaluateProvider(db, { capability: 'reasoning', provider: 'cheap', score: 0.7 });

    const selection = await choose(db, {
      projectId: PROJECT_A,
      capability: 'reasoning',
      costCeilingMinor: 1_000,
      qualityTarget: 'best',
      now: NOW,
    });

    expect(selection.provider).toBe('premium');
    expect(selection.estimateMinor).toBe(300);
    expect(selection.qualityEvidence.score).toBe(0.9);
    expect(selection.coldStart).toBe(false);
  });

  it('cold start follows the configured order', async () => {
    await configureProvider(db, PROJECT_A, 'copy', [
      { provider: 'first-in-order', estimateMinor: 100 },
      { provider: 'cheaper-later', estimateMinor: 50 },
    ]);

    const selection = await choose(db, {
      projectId: PROJECT_A,
      capability: 'copy',
      costCeilingMinor: 1_000,
      qualityTarget: 'best',
      now: NOW,
    });

    expect(selection.provider).toBe('first-in-order');
    expect(selection.coldStart).toBe(true);
    expect(selection.qualityEvidence.score).toBe(0);
  });

  it('requires an approved quality override for a downgrade and returns QUALITY_OVERRIDE_REQUIRED without one', async () => {
    await configureProvider(db, PROJECT_A, 'copy', [
      { provider: 'good-cheap', estimateMinor: 100 },
      { provider: 'best-expensive', estimateMinor: 500 },
    ]);
    await evaluateProvider(db, { capability: 'copy', provider: 'good-cheap', score: 0.8 });
    await evaluateProvider(db, { capability: 'copy', provider: 'best-expensive', score: 0.95 });

    await expect(
      choose(db, {
        projectId: PROJECT_A,
        capability: 'copy',
        costCeilingMinor: 1_000,
        qualityTarget: 'good',
        now: NOW,
      }),
    ).rejects.toMatchObject({
      code: 'QUALITY_OVERRIDE_REQUIRED',
      bestScore: 0.95,
      candidateScore: 0.8,
    });

    const withOverride = await choose(db, {
      projectId: PROJECT_A,
      capability: 'copy',
      costCeilingMinor: 1_000,
      qualityTarget: 'good',
      now: NOW,
      override: { approved: true, approvalId: 'quality_override:test' },
    });
    expect(withOverride.provider).toBe('good-cheap');
    expect(withOverride.qualityEvidence.score).toBe(0.8);
  });

  it('ignores a stale high score older than 30 days, so a fresh lower scorer earlier in order wins', async () => {
    await configureProvider(db, PROJECT_A, 'image', [
      { provider: 'fresh-lower', estimateMinor: 100 },
      { provider: 'stale-high', estimateMinor: 100 },
    ]);
    await evaluateProvider(db, {
      capability: 'image',
      provider: 'fresh-lower',
      score: 0.6,
      evaluatedAt: new Date(NOW.getTime() - DAY_MS),
      expiresAt: new Date(NOW.getTime() + 29 * DAY_MS),
    });
    await evaluateProvider(db, {
      capability: 'image',
      provider: 'stale-high',
      score: 0.95,
      evaluatedAt: new Date(NOW.getTime() - 31 * DAY_MS),
      // expiresAt is still in the future: the 30-day age rule alone must make it stale.
      expiresAt: new Date(NOW.getTime() + 10 * DAY_MS),
    });

    const selection = await choose(db, {
      projectId: PROJECT_A,
      capability: 'image',
      costCeilingMinor: 1_000,
      qualityTarget: 'best',
      now: NOW,
    });

    expect(selection.provider).toBe('fresh-lower');
    expect(selection.qualityEvidence.score).toBe(0.6);
    expect(selection.coldStart).toBe(false);
  });

  it('among equal top scores picks the cheapest that fits the ceiling', async () => {
    await configureProvider(db, PROJECT_A, 'render', [
      { provider: 'expensive-tie', estimateMinor: 300 },
      { provider: 'cheapest-tie', estimateMinor: 200 },
    ]);
    await evaluateProvider(db, { capability: 'render', provider: 'expensive-tie', score: 0.9 });
    await evaluateProvider(db, { capability: 'render', provider: 'cheapest-tie', score: 0.9 });

    const selection = await choose(db, {
      projectId: PROJECT_A,
      capability: 'render',
      costCeilingMinor: 250,
      qualityTarget: 'best',
      now: NOW,
    });
    expect(selection.provider).toBe('cheapest-tie');
    expect(selection.estimateMinor).toBe(200);

    const wider = await choose(db, {
      projectId: PROJECT_A,
      capability: 'render',
      costCeilingMinor: 400,
      qualityTarget: 'best',
      now: NOW,
    });
    expect(wider.provider).toBe('cheapest-tie');
  });

  it('returns QUALITY_BELOW_TARGET when the best provider exceeds the ceiling and never picks a lower scorer', async () => {
    await configureProvider(db, PROJECT_A, 'video', [
      { provider: 'top-scorer', estimateMinor: 300 },
      { provider: 'lower-cheaper', estimateMinor: 100 },
    ]);
    await evaluateProvider(db, { capability: 'video', provider: 'top-scorer', score: 0.95 });
    await evaluateProvider(db, { capability: 'video', provider: 'lower-cheaper', score: 0.7 });

    let thrown: unknown;
    try {
      await choose(db, {
        projectId: PROJECT_A,
        capability: 'video',
        costCeilingMinor: 200,
        qualityTarget: 'best',
        now: NOW,
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ProviderError);
    expect((thrown as ProviderError).code).toBe('QUALITY_BELOW_TARGET');
    expect((thrown as ProviderError).provider).toBe('top-scorer');
    expect((thrown as ProviderError).score).toBe(0.95);
  });
});
