/**
 * U7 additive read models for U8 Console. Read-only over U7-owned
 * `learning_*` records (plus U3 decisions through its typed store and U1
 * ownership/lifecycle checks); no U8 imports, no retired tables.
 */

import type { Db } from '../db/client';
import { listDecisions } from '../brain/decisionStore';
import { projectRepo } from '../project/repo';
import { scope } from '../db/tenancy';
import { LearningError, type LearningErrorCode } from './errors';
import { proposePlanChangeDetailed } from './planChange';
import {
  getActivePlanChange,
  getOpenOwnerQuestion,
  listMetricFacts,
  listPlanChangeDecisionIds,
  listPlanChanges,
  listPlaybookEntries,
} from './repo';

export type CampaignRoiRow = {
  campaignId: string;
  name: string;
  revenueMinor: number;
  spendMinor: number;
  roi: number | null;
  unprofitable: boolean;
  attributionFacts: string[];
};

export type CampaignRoi = {
  available: boolean;
  rows: CampaignRoiRow[];
};

function safeAmount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return null;
  return value;
}

export async function readCampaignRoi(
  db: Db,
  rawProjectId: string,
  _options: { now?: () => Date } = {},
): Promise<CampaignRoi> {
  const projectId = scope(rawProjectId).projectId;
  const groups = new Map<
    string,
    { campaignId: string; name: string; revenueMinor: number; spendMinor: number; facts: string[] }
  >();
  let cursor: string | undefined;
  let pages = 0;
  do {
    const page = await listMetricFacts(db, projectId, {
      limit: 50,
      ...(cursor ? { cursor } : {}),
    });
    for (const fact of page.items) {
      const payload = fact.payload ?? {};
      const campaignIdRaw = payload['campaignId'];
      if (typeof campaignIdRaw !== 'string' || campaignIdRaw.trim() === '') continue;
      const campaignId = campaignIdRaw.trim();
      if (fact.kind === 'sale') {
        const amount =
          safeAmount(payload['revenueMinor']) ?? safeAmount(payload['amountMinor']);
        if (amount === null) continue;
        const existing = groups.get(campaignId) ?? {
          campaignId,
          name:
            typeof payload['campaignName'] === 'string' && payload['campaignName'].trim() !== ''
              ? payload['campaignName'].trim()
              : campaignId,
          revenueMinor: 0,
          spendMinor: 0,
          facts: [],
        };
        existing.revenueMinor += amount;
        existing.facts.push(`sale:${fact.factId}`);
        groups.set(campaignId, existing);
      } else if (fact.kind === 'spend') {
        const amount = safeAmount(payload['amountMinor']);
        if (amount === null) continue;
        const existing = groups.get(campaignId) ?? {
          campaignId,
          name:
            typeof payload['campaignName'] === 'string' && payload['campaignName'].trim() !== ''
              ? payload['campaignName'].trim()
              : campaignId,
          revenueMinor: 0,
          spendMinor: 0,
          facts: [],
        };
        existing.spendMinor += amount;
        existing.facts.push(`spend:${fact.factId}`);
        groups.set(campaignId, existing);
      }
    }
    cursor = page.nextCursor ?? undefined;
    pages += 1;
  } while (cursor !== undefined && pages < 10);

  if (groups.size === 0) return { available: false, rows: [] };
  const rows: CampaignRoiRow[] = Array.from(groups.values())
    .map((group) => ({
      campaignId: group.campaignId,
      name: group.name,
      revenueMinor: group.revenueMinor,
      spendMinor: group.spendMinor,
      roi:
        group.spendMinor > 0 ? (group.revenueMinor - group.spendMinor) / group.spendMinor : null,
      unprofitable: group.spendMinor > 0 && group.revenueMinor < group.spendMinor,
      attributionFacts: group.facts.slice(0, 50),
    }))
    .sort((a, b) => a.campaignId.localeCompare(b.campaignId));
  return { available: true, rows };
}

export type PatternForDecision = {
  pattern: string;
  patternKey: string;
  confidence: string;
  outcome: string | null;
};

export async function readPatternForDecision(
  db: Db,
  rawProjectId: string,
  decisionId: string,
): Promise<PatternForDecision | null> {
  const projectId = scope(rawProjectId).projectId;
  if (typeof decisionId !== 'string' || decisionId.trim() === '') return null;
  const page = await listPlaybookEntries(db, projectId, { limit: 50 });
  for (const entry of page.items) {
    const evidence = entry.evidence.find((row) => row.decisionId === decisionId.trim());
    if (evidence) {
      return {
        pattern: entry.pattern,
        patternKey: entry.patternKey,
        confidence: entry.confidence,
        outcome: evidence.outcome ?? null,
      };
    }
  }
  return null;
}

export class ProposalRefusalError extends Error {
  readonly code: 'NO_PROPOSED_CHANGE' | LearningErrorCode;
  readonly retryable = false;
  constructor(code: 'NO_PROPOSED_CHANGE' | LearningErrorCode, message: string) {
    super(message);
    this.name = 'ProposalRefusalError';
    this.code = code;
  }
}

function estimateStreak(history: Array<{ state: string }>): number {
  let streak = 0;
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (history[index]?.state === 'Failed') streak += 1;
    else break;
  }
  return streak;
}

export async function proposeLatestDecisionPlanChange(
  db: Db,
  ownerId: string,
  rawProjectId: string,
  options: { now?: () => Date } = {},
): Promise<{ reviewItemId: string; planChangeId: string }> {
  const projectId = scope(rawProjectId).projectId;
  const now = options.now ?? (() => new Date());
  if (typeof ownerId !== 'string' || ownerId.trim() === '') {
    throw new ProposalRefusalError('NOT_FOUND', 'That project was not found.');
  }
  const project = await projectRepo(ownerId.trim(), { db, now }).get(projectId as never);
  if (!project) {
    throw new ProposalRefusalError('NOT_FOUND', 'That project was not found.');
  }
  if (project.lifecycle === 'Paused') {
    throw new ProposalRefusalError('PROJECT_PAUSED', 'The project is paused.');
  }
  const openQuestion = await getOpenOwnerQuestion(db, projectId);
  if (openQuestion) {
    throw new ProposalRefusalError(
      'OWNER_INPUT_REQUIRED',
      'The owner must answer the open question before another change is proposed.',
    );
  }
  const active = await getActivePlanChange(db, projectId);
  if (active) {
    throw new ProposalRefusalError(
      'CONFLICT',
      'An active plan change already exists for this project.',
    );
  }
  const [decisions, used, history] = await Promise.all([
    listDecisions(db, projectId, { limit: 50 }),
    listPlanChangeDecisionIds(db, projectId),
    listPlanChanges(db, projectId, { limit: 50 }),
  ]);
  const streak = estimateStreak(history.items);
  if (streak >= 3) {
    throw new ProposalRefusalError(
      'OWNER_INPUT_REQUIRED',
      'Three consecutive changes failed; the owner question must be answered first.',
    );
  }
  const candidate = decisions.find(
    (decision) => decision.proposedChange !== null && !used.has(decision.decisionId),
  );
  if (!candidate || !candidate.proposedChange) {
    throw new ProposalRefusalError('NO_PROPOSED_CHANGE', 'No change waiting.');
  }
  const change = candidate.proposedChange;
  try {
    const result = await proposePlanChangeDetailed(
      db,
      {
        projectId,
        scope: change.scope,
        current: change.current,
        proposed: change.proposed,
        evidence: {
          decisionId: change.evidence.decisionId || candidate.decisionId,
          observed: change.evidence.observed,
          expected: change.evidence.expected,
        },
        attempt: 1 + streak,
      },
      { now, ownerId: ownerId.trim() },
    );
    return { reviewItemId: result.reviewItemId, planChangeId: result.planChangeId };
  } catch (error) {
    if (error instanceof LearningError) {
      throw new ProposalRefusalError(error.code, error.message);
    }
    throw error;
  }
}
