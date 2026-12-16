/** Dedicated /api/learning/tick: tick auth/audit, bounded drain, isolation and idempotency. */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Db } from '../../src/db/client';
import { closeTestDb, openTestDb } from '../setup';
import { auditRows } from '../fixtures/u1';
import { POST as learningTick } from '../../src/app/api/learning/tick/route';
import { drainLearningTick } from '../../src/foundation/learning/tick';
import {
  configureLearningRuntime,
  resetLearningRuntime,
} from '../../src/foundation/learning/runtime';
import { LearningError } from '../../src/foundation/learning/errors';
import { learningMetricFacts, learningWeeklyAnalyses } from '../../src/foundation/db/schema';
import * as repo from '../../src/foundation/learning/repo';
import { reviewItems } from '../../src/foundation/db/u4-schema';
import { logger as sharedLogger } from '../../src/shared/logger';
import {
  OWNER_ID,
  PROJECT_A,
  PROJECT_B,
  PROJECT_OTHER,
  captureLogger,
  createDecisionRecord,
  insertLearningProject,
  makeProposedChange,
  seedLearning,
  setProjectAutonomy,
  setProjectLifecycle,
  type LearningFixture,
} from '../learning/helpers';

const TICK_SECRET = process.env.TICK_SECRET ?? 'test-tick-secret-0123456789abcdef';
const FIXED = new Date('2026-12-10T03:30:00.000Z');

let db: Db;
let fx: LearningFixture;
let logs: ReturnType<typeof captureLogger>;
let sharedLines: Array<{ level: string; event: string; fields: Record<string, unknown> }>;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
afterEach(() => {
  vi.restoreAllMocks();
  resetLearningRuntime();
});
beforeEach(async () => {
  fx = await seedLearning(db);
  logs = captureLogger(() => FIXED);
  configureLearningRuntime({ now: () => FIXED, logger: logs.logger });
  sharedLines = [];
  for (const level of ['debug', 'info', 'warn', 'error'] as const) {
    vi.spyOn(sharedLogger, level).mockImplementation((event: string, fields?: Record<string, unknown>) => {
      sharedLines.push({ level, event, fields: fields ?? {} });
    });
  }
});

function tickRequest(token?: string): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== undefined) headers['x-tick-token'] = token;
  return new Request('http://127.0.0.1:3100/api/learning/tick', { method: 'POST', headers });
}

async function insertFact(projectId: string, factId: string, at = new Date('2026-12-09T00:00:00.000Z')) {
  await db.insert(learningMetricFacts).values({
    projectId,
    factId,
    kind: 'reach',
    occurredAt: at,
    payload: { value: 10 },
    recordedAt: FIXED,
  });
}

describe('/api/learning/tick authentication and audit', () => {
  it('rejects missing, empty and wrong token with 401 TICK_UNAUTHORIZED, exact log, portfolio audit and no job', async () => {
    for (const token of [undefined, '', 'wrong-token-value']) {
      const response = await learningTick(tickRequest(token));
      expect(response.status).toBe(401);
      const text = await response.text();
      const body = JSON.parse(text) as { ok: boolean; error: { code: string } };
      expect(body).toEqual({
        ok: false,
        error: { code: 'TICK_UNAUTHORIZED', message: 'The tick token is not valid.', retryable: false },
      });
      expect(text).not.toContain(TICK_SECRET);
      if (token !== undefined && token !== '') expect(text).not.toContain(token);
    }
    // No job ran.
    expect(await db.select().from(learningWeeklyAnalyses)).toHaveLength(0);

    const failureLogs = sharedLines.filter((line) => line.event === 'learning.request_failed');
    expect(failureLogs).toHaveLength(3);
    for (const line of failureLogs) {
      expect(line.level).toBe('warn');
      expect(line.fields).toEqual({ route: 'learning_tick', reasonCode: 'TICK_UNAUTHORIZED' });
      expect(Object.keys(line.fields).sort()).toEqual(['reasonCode', 'route']);
      expect(JSON.stringify(line)).not.toContain(TICK_SECRET);
      expect(JSON.stringify(line)).not.toContain('wrong-token-value');
    }

    const audits = (await auditRows(db)).filter(
      (row) => row.action === 'learning.request_refused',
    );
    expect(audits).toHaveLength(3);
    for (const row of audits) {
      expect(row.projectId).toBeNull();
      expect(row.actor).toBe('system');
      expect(row.subjectKind).toBe('learning_request');
      expect(row.subjectId).toBe('learning_tick');
      expect(row.details).toEqual({ reasonCode: 'TICK_UNAUTHORIZED' });
      expect(JSON.stringify(row)).not.toContain(TICK_SECRET);
      expect(JSON.stringify(row)).not.toContain('wrong-token-value');
    }
  });
});

describe('/api/learning/tick valid bounded run', () => {
  it('processes Active Assisted/Autonomous projects idempotently, skips Advisory/Paused/Error and returns bounded summary', async () => {
    // Project A: Active Assisted with a fact and unused DecisionRecord.
    await insertFact(PROJECT_A, 'tick-a');
    const decisionId = randomUUID();
    await createDecisionRecord(db, PROJECT_A, {
      strategyId: fx.strategyA,
      decisionId,
      proposedChange: makeProposedChange({
        decisionId,
        scope: 'offer',
        current: 'Current offer',
        proposed: 'New offer',
        evidence: { decisionId, observed: 'Observed', expected: 'Expected' },
      }),
    });
    // Project B: Advisory (skipped by tick).
    await setProjectAutonomy(db, PROJECT_B, 'Advisory');
    await insertFact(PROJECT_B, 'tick-b');
    // Other owner's project is Paused (skipped).
    await setProjectLifecycle(db, PROJECT_OTHER, 'Paused');
    // New Active Autonomous project with a fact.
    const autonomousId = randomUUID();
    await insertLearningProject(db, {
      projectId: autonomousId,
      ownerId: OWNER_ID,
      autonomyMode: 'Autonomous',
      lifecycle: 'Active',
    });
    await insertFact(autonomousId, 'tick-c');
    // New Paused and Error projects.
    const pausedId = randomUUID();
    const errorId = randomUUID();
    await insertLearningProject(db, { projectId: pausedId, ownerId: OWNER_ID, lifecycle: 'Paused' });
    await insertLearningProject(db, { projectId: errorId, ownerId: OWNER_ID, lifecycle: 'Error' });

    const first = await learningTick(tickRequest(TICK_SECRET));
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      ok: boolean;
      projectsSelected: number;
      projectsProcessed: number;
      projectsFailed: number;
      deferred: number;
    };
    expect(firstBody.ok).toBe(true);
    expect(firstBody.projectsSelected).toBe(2); // A + autonomous only
    expect(firstBody.projectsProcessed).toBe(2);
    expect(firstBody.projectsFailed).toBe(0);
    expect(firstBody.deferred).toBe(0);

    const analyses = await repo.listWeeklyAnalyses(db, PROJECT_A);
    expect(analyses.items).toHaveLength(1);
    expect(analyses.items[0]?.state).toBe('Ready');
    expect((await repo.listWeeklyAnalyses(db, autonomousId)).items).toHaveLength(1);
    expect((await repo.listWeeklyAnalyses(db, PROJECT_B)).items).toHaveLength(0);
    expect((await repo.listWeeklyAnalyses(db, pausedId)).items).toHaveLength(0);
    expect((await repo.listWeeklyAnalyses(db, errorId)).items).toHaveLength(0);
    const plans = await repo.listPlanChangeHistory(db, PROJECT_A);
    expect(plans).toHaveLength(1);
    expect(await db.select().from(reviewItems)).toHaveLength(1);

    // Rerun the same week: no duplicate analysis, plan or ReviewItem.
    const second = await learningTick(tickRequest(TICK_SECRET));
    expect(second.status).toBe(200);
    expect((await repo.listWeeklyAnalyses(db, PROJECT_A)).items).toHaveLength(1);
    expect(await repo.listPlanChangeHistory(db, PROJECT_A)).toHaveLength(1);
    expect(await db.select().from(reviewItems)).toHaveLength(1);
    expect((await repo.listWeeklyAnalyses(db, autonomousId)).items).toHaveLength(1);
  });

  it('caps selection at 20 projects per invocation', async () => {
    // seedLearning has 3 Active Assisted projects; add 18 more so >20 exist.
    for (let i = 0; i < 18; i += 1) {
      await insertLearningProject(db, {
        projectId: randomUUID(),
        ownerId: OWNER_ID,
        autonomyMode: 'Assisted',
        lifecycle: 'Active',
      });
    }
    const result = await drainLearningTick(db, {
      now: FIXED,
      maxProjects: 999,
      runProject: async () => null,
    });
    expect(result.projectsSelected).toBe(20);
    expect(result.projectsSkipped).toBe(20);
  });

  it('reaches eligible projects beyond the first 20 across repeated ticks (no starvation)', async () => {
    for (let i = 0; i < 18; i += 1) {
      await insertLearningProject(db, {
        projectId: randomUUID(),
        ownerId: OWNER_ID,
        autonomyMode: 'Assisted',
        lifecycle: 'Active',
      });
    }
    const first = await drainLearningTick(db, { now: FIXED });
    expect(first.projectsSelected).toBe(20);
    expect(first.projectsProcessed).toBe(20);
    expect(first.deferred).toBe(1);
    const second = await drainLearningTick(db, { now: FIXED });
    expect(second.projectsSelected).toBe(1);
    expect(second.projectsProcessed).toBe(1);
    expect(second.deferred).toBe(0);
    const analyses = await db.select().from(learningWeeklyAnalyses);
    expect(analyses).toHaveLength(21);
    expect(new Set(analyses.map((row) => row.projectId)).size).toBe(21);
  });

  it('enforces the wall-clock budget and defers remaining projects', async () => {
    let wall = 1000;
    const result = await drainLearningTick(db, {
      now: FIXED,
      maxProjects: 10,
      budgetMs: 100,
      wallNow: () => wall,
      runProject: async () => {
        wall += 5000;
        return null;
      },
    });
    expect(result.projectsProcessed + result.projectsSkipped).toBe(1);
    expect(result.deferred).toBeGreaterThanOrEqual(2);
  });

  it('isolates a per-project failure, logs the exact two-field job_failed event and continues remaining projects', async () => {
    const result = await drainLearningTick(db, {
      now: FIXED,
      runProject: async (_db, projectId) => {
        if (projectId === PROJECT_A) throw new LearningError('CONFLICT', 'boom');
        return null;
      },
    });
    expect(result.projectsSelected).toBe(3);
    expect(result.projectsFailed).toBe(1);
    expect(result.projectsSkipped).toBe(2);
    const failedLogs = logs.lines.filter((line) => line.event === 'learning.job_failed');
    expect(failedLogs).toHaveLength(1);
    expect(failedLogs[0]?.fields).toEqual({
      job: 'learning_weekly_analysis',
      reasonCode: 'CONFLICT',
    });
    expect(Object.keys(failedLogs[0]!.fields).sort()).toEqual(['job', 'reasonCode']);
    expect(JSON.stringify(failedLogs[0])).not.toContain('boom');
    void TICK_SECRET;
  });

  it('enforces the per-project timeout cap', async () => {
    const result = await drainLearningTick(db, {
      now: FIXED,
      maxProjects: 1,
      perProjectMs: 10,
      runProject: () => new Promise(() => undefined),
    });
    expect(result.projectsSelected).toBe(1);
    expect(result.projectsFailed).toBe(1);
    const failedLogs = logs.lines.filter((line) => line.event === 'learning.job_failed');
    expect(failedLogs).toHaveLength(1);
    expect(failedLogs[0]?.fields).toEqual({
      job: 'learning_weekly_analysis',
      reasonCode: 'INVALID_INPUT',
    });
  });
});
