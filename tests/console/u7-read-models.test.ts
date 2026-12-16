import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';

import type { Db } from '../../src/db/client';
import { createDecision } from '../../src/foundation/brain/decisionStore';
import { projectRepo } from '../../src/foundation/project/repo';
import {
  insertMetricFactIfAbsent,
  insertPlaybookEntry,
  insertPlaybookEvidenceRow,
  insertWeeklyAnalysis,
  learningPlanChanges,
  reviewItemsFromRepo,
} from './u7-fixtures';
import {
  ProposalRefusalError,
  proposeLatestDecisionPlanChange,
  readCampaignRoi,
  readPatternForDecision,
} from '../../src/foundation/learning/readModels';
import { closeTestDb, openTestDb, NOW } from '../setup';
import { freshConsoleDb, seedStrategy, type ConsoleFixture } from './helpers';

let db: Db;
let fx: ConsoleFixture;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  fx = await freshConsoleDb(db);
});

async function addFact(factId: string, kind: 'sale' | 'spend' | 'reach', payload: Record<string, unknown>) {
  await insertMetricFactIfAbsent(db, {
    projectId: fx.projectId,
    factId,
    kind,
    occurredAt: NOW,
    payload,
    recordedAt: NOW,
  });
}

describe('U7 readCampaignRoi', () => {
  it('returns available:false when there are no attributed facts', async () => {
    const roi = await readCampaignRoi(db, fx.projectId, { now: () => NOW });
    expect(roi).toEqual({ available: false, rows: [] });
  });

  it('aggregates sale and spend facts by campaignId, flags unprofitable, distinguishes no-spend ROI null', async () => {
    await addFact('sale-1', 'sale', { campaignId: 'camp-1', campaignName: 'Launch A', revenueMinor: 50000 });
    await addFact('sale-2', 'sale', { campaignId: 'camp-1', amountMinor: 10000 });
    await addFact('spend-1', 'spend', { campaignId: 'camp-1', amountMinor: 20000 });
    await addFact('sale-3', 'sale', { campaignId: 'camp-2', revenueMinor: 7000 });
    await addFact('spend-2', 'spend', { campaignId: 'camp-2', amountMinor: 10000 });
    await addFact('sale-4', 'sale', { campaignId: 'camp-3', revenueMinor: 5000 });
    // no campaignId -> ignored; invalid payload -> ignored
    await addFact('sale-5', 'sale', { revenueMinor: 99999 });
    await addFact('sale-6', 'sale', { campaignId: 'camp-4', revenueMinor: -5 });
    await addFact('reach-1', 'reach', { campaignId: 'camp-5', value: 100 });

    const roi = await readCampaignRoi(db, fx.projectId, { now: () => NOW });
    expect(roi.available).toBe(true);
    const byId = new Map(roi.rows.map((r) => [r.campaignId, r]));
    expect(byId.get('camp-1')).toMatchObject({
      name: 'Launch A',
      revenueMinor: 60000,
      spendMinor: 20000,
      roi: 2,
      unprofitable: false,
    });
    expect(byId.get('camp-1')?.attributionFacts.length).toBe(3);
    expect(byId.get('camp-2')).toMatchObject({
      revenueMinor: 7000,
      spendMinor: 10000,
      unprofitable: true,
    });
    expect(byId.get('camp-3')).toMatchObject({
      revenueMinor: 5000,
      spendMinor: 0,
      roi: null,
      unprofitable: false,
    });
    expect(byId.has('camp-4')).toBe(false);
    expect(byId.has('camp-5')).toBe(false);
    expect(roi.rows.map((r) => r.campaignId)).toEqual(['camp-1', 'camp-2', 'camp-3']);
  });
});

describe('U7 readPatternForDecision', () => {
  it('returns pattern, confidence and outcome for a decision or null when absent', async () => {
    const decisionId = randomUUID();
    const entry = await insertPlaybookEntry(db, {
      projectId: fx.projectId,
      patternKey: 'weak_gate:clicks',
      kind: 'weak_gate',
      gate: 'clicks',
      pattern: 'Clicks are the weakest gate; tighten the hook and CTA.',
      confidence: 'medium',
      now: NOW,
    });
    await insertPlaybookEvidenceRow(db, {
      projectId: fx.projectId,
      playbookEntryId: entry.entryId,
      decisionId,
      observed: 'clicks rate 0.05',
      expected: 'clicks rate 0.08',
      outcome: 'improved',
      recordedAt: NOW,
    });
    const pattern = await readPatternForDecision(db, fx.projectId, decisionId);
    expect(pattern).toEqual({
      pattern: 'Clicks are the weakest gate; tighten the hook and CTA.',
      patternKey: 'weak_gate:clicks',
      confidence: 'medium',
      outcome: 'improved',
    });
    expect(await readPatternForDecision(db, fx.projectId, randomUUID())).toBeNull();
    expect(await readPatternForDecision(db, fx.projectId, '')).toBeNull();
  });
});

describe('U7 proposeLatestDecisionPlanChange', () => {
  async function decisionWithProposal(strategyId: string, overrides: { proposedChange?: unknown } = {}) {
    const decisionId = randomUUID();
    const proposedChange =
      overrides.proposedChange !== undefined
        ? overrides.proposedChange
        : {
            scope: 'angle',
            isNicheChange: false,
            current: 'Current angle',
            proposed: 'Proposed angle',
            evidence: { decisionId, observed: 'observed facts', expected: 'expected improvement' },
          };
    return createDecision(
      db,
      fx.projectId,
      {
        decisionId,
        strategyId,
        objective: 'Objective',
        hypothesis: 'Hypothesis',
        expected: 'Expected',
        ...(proposedChange === null ? {} : { proposedChange: proposedChange as never }),
      },
      { now: () => NOW },
    );
  }

  it('creates exactly one Waiting ReviewItem from the newest unused DecisionRecord and never approves it', async () => {
    const { strategyId } = await seedStrategy(db, fx.projectId);
    const decision = await decisionWithProposal(strategyId);
    const result = await proposeLatestDecisionPlanChange(db, fx.ownerId, fx.projectId, { now: () => NOW });
    expect(result.planChangeId).toMatch(/^[0-9a-f-]{36}$/);
    expect(result.reviewItemId).toMatch(/^[0-9a-f-]{36}$/);
    const items = await reviewItemsFromRepo(db, fx.projectId);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: 'plan_change',
      state: 'Waiting',
      subjectId: result.planChangeId,
    });
    const plans = await db.select().from(learningPlanChanges);
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({
      planChangeId: result.planChangeId,
      decisionId: decision.decisionId,
      attempt: 1,
      state: 'Proposed',
    });
    // A second proposal refuses while an active plan exists.
    await expect(
      proposeLatestDecisionPlanChange(db, fx.ownerId, fx.projectId, { now: () => NOW }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('refuses with NO_PROPOSED_CHANGE when the decision has no proposal', async () => {
    const { strategyId } = await seedStrategy(db, fx.projectId);
    await decisionWithProposal(strategyId, { proposedChange: null });
    await expect(
      proposeLatestDecisionPlanChange(db, fx.ownerId, fx.projectId, { now: () => NOW }),
    ).rejects.toBeInstanceOf(ProposalRefusalError);
    await expect(
      proposeLatestDecisionPlanChange(db, fx.ownerId, fx.projectId, { now: () => NOW }),
    ).rejects.toMatchObject({ code: 'NO_PROPOSED_CHANGE' });
  });

  it('refuses OWNER_INPUT_REQUIRED when a weekly analysis has an open owner question', async () => {
    const { strategyId } = await seedStrategy(db, fx.projectId);
    await decisionWithProposal(strategyId);
    await insertWeeklyAnalysis(db, {
      projectId: fx.projectId,
      weekKey: '2026-W50',
      windowStart: new Date(NOW.getTime() - 7 * 24 * 60 * 60 * 1000),
      windowEnd: NOW,
      state: 'Ready',
      weakestGate: 'clicks',
      gateNumbers: {
        reach: 100,
        engagement: 20,
        clicks: 1,
        sales: 0,
        rates: { engagement: 0.2, clicks: 0.05, sales: 0 },
        factsUsed: 5,
      },
      ownerInputRequired: true,
      ownerQuestion: 'What should we try next?',
      now: NOW,
    });
    await expect(
      proposeLatestDecisionPlanChange(db, fx.ownerId, fx.projectId, { now: () => NOW }),
    ).rejects.toMatchObject({ code: 'OWNER_INPUT_REQUIRED' });
  });

  it('refuses a paused project and a foreign owner', async () => {
    const repo = projectRepo(fx.ownerId, { db, now: () => NOW });
    await repo.setLifecycle(fx.projectId as never, 'Active', '');
    await repo.setLifecycle(fx.projectId as never, 'Paused', 'paused');
    await expect(
      proposeLatestDecisionPlanChange(db, fx.ownerId, fx.projectId, { now: () => NOW }),
    ).rejects.toMatchObject({ code: 'PROJECT_PAUSED' });
    await expect(
      proposeLatestDecisionPlanChange(db, fx.secondOwnerId, fx.projectId, { now: () => NOW }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
