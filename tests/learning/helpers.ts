/**
 * Shared u7-learning fixtures: one owner with projects A and B, one other
 * owner's project, U3 strategies/DecisionRecords via the REAL decisionStore,
 * U4 ReviewItem/Approval fixtures via the REAL reviewDesk/approveItem, U1
 * lifecycle/autonomy fixtures, and a capture logger + clock seam. No test ever
 * makes a live external call.
 */

import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import {
  lifecycleStates,
  projectSettings,
  projects,
} from '../../src/foundation/db/schema';
import { researchReports, strategies, type ProposedChange } from '../../src/foundation/db/u3-schema';
import { createDecision, type DecisionRecord } from '../../src/foundation/brain/decisionStore';
import { approveItem, submitReviewItem } from '../../src/foundation/content/reviewDesk';
import { createLogger, type LogSink } from '../../src/shared/logger';
import {
  clearBrainTables,
  clearContentTables,
  clearInstagramTables,
  clearU2Tables,
  clearU6Tables,
  clearU7Tables,
  NOW,
} from '../setup';
import { resetU1 } from '../fixtures/u1';

export { NOW };

export const OWNER_ID = '11111111-1111-4111-8111-111111111111';
export const OTHER_OWNER_ID = '33333333-3333-4333-8333-333333333333';
export const PROJECT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const PROJECT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const PROJECT_OTHER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
export const NICHE = 'Personal finance for salaried Indians';

export type Autonomy = 'Advisory' | 'Assisted' | 'Autonomous';
export type Lifecycle = 'Not Started' | 'Initializing' | 'Active' | 'Paused' | 'Error';

export type LearningFixture = {
  ownerId: string;
  otherOwnerId: string;
  projectA: string;
  projectB: string;
  otherProject: string;
  strategyA: string;
  strategyB: string;
  strategyOther: string;
};

export async function resetLearningDb(db: Db): Promise<void> {
  await clearU7Tables(db);
  await clearU6Tables(db);
  await clearInstagramTables(db);
  await clearContentTables(db);
  await clearBrainTables(db);
  await clearU2Tables(db);
  await resetU1(db);
}

export async function insertLearningProject(
  db: Db,
  input: {
    projectId: string;
    ownerId: string;
    name?: string;
    niche?: string;
    autonomyMode?: Autonomy;
    lifecycle?: Lifecycle;
    businessModel?: 'affiliate' | 'own_product' | 'content' | 'both';
    at?: Date;
  },
): Promise<void> {
  const at = input.at ?? NOW;
  await db.insert(projects).values({
    projectId: input.projectId,
    ownerId: input.ownerId,
    name: input.name ?? 'Learning Project',
    niche: input.niche ?? NICHE,
    businessModel: input.businessModel ?? 'content',
    autonomyMode: input.autonomyMode ?? 'Assisted',
    createdAt: at,
    updatedAt: at,
  });
  await db.insert(projectSettings).values({
    projectId: input.projectId,
    postingCadence: 'daily',
    approvalSlaHours: 24,
    updatedAt: at,
  });
  await db.insert(lifecycleStates).values({
    projectId: input.projectId,
    state: input.lifecycle ?? 'Active',
    reason: input.lifecycle === 'Error' ? 'stub error' : '',
    changedAt: at,
  });
}

export async function insertStrategy(
  db: Db,
  input: { projectId: string; at?: Date; niche?: string },
): Promise<string> {
  const at = input.at ?? NOW;
  const [report] = await db
    .insert(researchReports)
    .values({
      projectId: input.projectId,
      niche: input.niche ?? NICHE,
      status: 'StrategyReady',
      createdAt: at,
    })
    .returning({ reportId: researchReports.reportId });
  if (!report) throw new Error('research report insert returned no row');
  const [strategy] = await db
    .insert(strategies)
    .values({
      projectId: input.projectId,
      reportId: report.reportId,
      niche: input.niche ?? NICHE,
      audience: 'Salaried professionals',
      offer: { kind: 'content', proposition: 'Practical money guides' },
      angle: 'Simple weekly steps',
      alternatives: [
        { title: 'Alt A', summary: 'Summary A', tradeoff: 'Tradeoff A' },
        { title: 'Alt B', summary: 'Summary B', tradeoff: 'Tradeoff B' },
      ],
      sources: [
        {
          url: 'https://example.com/source',
          title: 'Source',
          accessedAt: at.toISOString(),
        },
      ],
      createdAt: at,
    })
    .returning({ strategyId: strategies.strategyId });
  if (!strategy) throw new Error('strategy insert returned no row');
  return strategy.strategyId;
}

/** Seeds owner + projects A/B and a second owner's project. */
export async function seedLearning(
  db: Db,
  options: { autonomyA?: Autonomy; autonomyB?: Autonomy; at?: Date } = {},
): Promise<LearningFixture> {
  await resetLearningDb(db);
  const at = options.at ?? NOW;
  await insertLearningProject(db, {
    projectId: PROJECT_A,
    ownerId: OWNER_ID,
    name: 'Alpha Learning',
    autonomyMode: options.autonomyA ?? 'Assisted',
    at,
  });
  await insertLearningProject(db, {
    projectId: PROJECT_B,
    ownerId: OWNER_ID,
    name: 'Beta Learning',
    autonomyMode: options.autonomyB ?? 'Assisted',
    at,
  });
  await insertLearningProject(db, {
    projectId: PROJECT_OTHER,
    ownerId: OTHER_OWNER_ID,
    name: 'Gamma Learning',
    autonomyMode: 'Assisted',
    at,
  });
  const strategyA = await insertStrategy(db, { projectId: PROJECT_A, at });
  const strategyB = await insertStrategy(db, { projectId: PROJECT_B, at });
  const strategyOther = await insertStrategy(db, { projectId: PROJECT_OTHER, at });
  return {
    ownerId: OWNER_ID,
    otherOwnerId: OTHER_OWNER_ID,
    projectA: PROJECT_A,
    projectB: PROJECT_B,
    otherProject: PROJECT_OTHER,
    strategyA,
    strategyB,
    strategyOther,
  };
}

export function makeProposedChange(
  input: Partial<ProposedChange> & { decisionId?: string } = {},
): ProposedChange {
  const scope = input.scope ?? 'offer';
  const decisionId = input.decisionId ?? randomUUID();
  return {
    scope,
    isNicheChange: input.isNicheChange ?? scope === 'niche',
    current: input.current ?? 'Current offer',
    proposed: input.proposed ?? 'New offer',
    evidence: {
      decisionId: input.evidence?.decisionId ?? decisionId,
      observed: input.evidence?.observed ?? 'Clicks are low',
      expected: input.evidence?.expected ?? 'More clicks in a week',
    },
  };
}

export async function createDecisionRecord(
  db: Db,
  projectId: string,
  input: {
    strategyId: string;
    proposedChange?: ProposedChange | null;
    decisionId?: string;
    at?: Date;
    objective?: string;
  },
): Promise<DecisionRecord> {
  return createDecision(
    db,
    projectId,
    {
      ...(input.decisionId ? { decisionId: input.decisionId } : {}),
      strategyId: input.strategyId,
      objective: input.objective ?? 'Find the weakest gate',
      hypothesis: 'A clearer offer improves clicks',
      expected: 'Clicks rise in one week',
      proposedChange: input.proposedChange ?? makeProposedChange(),
      createdAt: input.at ?? NOW,
    },
    { now: () => input.at ?? NOW },
  );
}

export async function createReviewItemFixture(
  db: Db,
  projectId: string,
  input: {
    kind: 'plan_change' | 'niche_change';
    subjectId?: string;
    preview?: Record<string, unknown>;
    version?: number;
    at?: Date;
  },
): Promise<{ itemId: string; contentHash: string; version: number; subjectId: string }> {
  const subjectId = input.subjectId ?? randomUUID();
  const preview =
    input.preview ??
    {
      proposed: 'New offer',
      current: 'Current offer',
      scope: input.kind === 'niche_change' ? 'niche' : 'offer',
      evidence: { decisionId: randomUUID(), observed: 'Observed', expected: 'Expected' },
    };
  const at = input.at ?? NOW;
  const item = await submitReviewItem(
    db,
    projectId,
    {
      kind: input.kind,
      subjectId,
      preview,
      ...(input.version !== undefined ? { version: input.version } : {}),
    },
    { actor: 'owner', now: () => at },
  );
  return { itemId: item.itemId, contentHash: item.contentHash, version: item.version, subjectId };
}

export async function approveReviewItemFixture(
  db: Db,
  projectId: string,
  itemId: string,
  version: number,
  contentHash: string,
  options: { ownerId?: string; at?: Date } = {},
): Promise<{ approvalId: string }> {
  const approval = await approveItem(
    db,
    options.ownerId ?? OWNER_ID,
    projectId,
    itemId,
    version,
    contentHash,
    null,
    { actor: 'owner', now: () => options.at ?? NOW },
  );
  return { approvalId: approval.approvalId };
}

export async function setProjectAutonomy(db: Db, projectId: string, mode: Autonomy): Promise<void> {
  await db.update(projects).set({ autonomyMode: mode }).where(eq(projects.projectId, projectId));
}

export async function setProjectLifecycle(
  db: Db,
  projectId: string,
  state: Lifecycle,
  reason = '',
): Promise<void> {
  await db
    .insert(lifecycleStates)
    .values({ projectId, state, reason, changedAt: NOW })
    .onConflictDoUpdate({
      target: lifecycleStates.projectId,
      set: { state, reason, changedAt: NOW },
    });
}

/* -------------------------------------------------------------------------- *
 * Log capture.
 * -------------------------------------------------------------------------- */

export type CapturedLog = { level: string; event: string; fields: Record<string, unknown>; at: string };

export function captureLogger(now: () => Date = () => NOW): {
  logger: ReturnType<typeof createLogger>;
  lines: CapturedLog[];
} {
  const lines: CapturedLog[] = [];
  const sink: LogSink = (line) => {
    lines.push({ level: line.level, event: line.event, fields: line.fields, at: line.at });
  };
  return { logger: createLogger(sink, now), lines };
}

export function stubNoFetch(): { calls: unknown[][]; restore: () => void } {
  const original = globalThis.fetch;
  const calls: unknown[][] = [];
  globalThis.fetch = (async (...args: unknown[]) => {
    calls.push(args);
    throw new Error('network is not allowed in u7-learning tests');
  }) as typeof globalThis.fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}
