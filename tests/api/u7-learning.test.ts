/** Owner /api/learning/* routes: session/CSRF, strict Zod, project isolation, exact flows. */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from '../../src/db/client';
import { closeTestDb, openTestDb } from '../setup';
import { auditRows } from '../fixtures/u1';
import { SESSION_COOKIE, sealCookieValue } from '../../src/foundation/auth/session';
import { sessionStore } from '../../src/foundation/session/store';
import {
  configureLearningRuntime,
  resetLearningRuntime,
} from '../../src/foundation/learning/runtime';
import { createMetricsVaultPort } from '../../src/foundation/learning/metricsVault';
import * as repo from '../../src/foundation/learning/repo';
import { approveItem, getReviewItem } from '../../src/foundation/content/reviewDesk';
import { approvals, reviewItems } from '../../src/foundation/db/u4-schema';
import { learningMetricFacts } from '../../src/foundation/db/schema';
import { logger as sharedLogger } from '../../src/shared/logger';
import { GET as metricsGet } from '../../src/app/api/learning/metrics/route';
import { GET as playbookGet, POST as playbookPost } from '../../src/app/api/learning/playbook/route';
import { POST as retirePost } from '../../src/app/api/learning/playbook/[entryId]/retire/route';
import { GET as analysesGet } from '../../src/app/api/learning/analyses/route';
import { POST as weeklyRunPost } from '../../src/app/api/learning/weekly/run/route';
import { POST as answerPost } from '../../src/app/api/learning/weekly/[analysisId]/answer/route';
import {
  GET as planChangesGet,
  POST as planChangesPost,
} from '../../src/app/api/learning/plan-changes/route';
import { POST as syncPost } from '../../src/app/api/learning/plan-changes/[planChangeId]/sync/route';
import { GET as experimentsGet } from '../../src/app/api/learning/experiments/route';
import { GET as opsGet } from '../../src/app/api/learning/ops/route';
import {
  OWNER_ID,
  OTHER_OWNER_ID,
  PROJECT_A,
  PROJECT_B,
  PROJECT_OTHER,
  captureLogger,
  createDecisionRecord,
  makeProposedChange,
  seedLearning,
  setProjectAutonomy,
  setProjectLifecycle,
  type LearningFixture,
} from '../learning/helpers';

const ORIGIN = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100';
const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret-0123456789abcdef';
const FIXED = new Date('2026-12-10T03:30:00.000Z');

let db: Db;
let fx: LearningFixture;
let cookie: string;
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
  configureLearningRuntime({
    now: () => FIXED,
    logger: logs.logger,
    ownerIdForProject: async (projectId) =>
      projectId === PROJECT_OTHER ? OTHER_OWNER_ID : OWNER_ID,
  });
  sharedLines = [];
  for (const level of ['debug', 'info', 'warn', 'error'] as const) {
    vi.spyOn(sharedLogger, level).mockImplementation((event: string, fields?: Record<string, unknown>) => {
      sharedLines.push({ level, event, fields: fields ?? {} });
    });
  }
  const session = await sessionStore(db).issue(OWNER_ID, { now: new Date() });
  const sealed = await sealCookieValue(session.sessionId, SECRET);
  cookie = `${SESSION_COOKIE}=${sealed}`;
});

function request(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    withCookie?: boolean;
    origin?: string | null;
  } = {},
): Request {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-forwarded-for': '203.0.113.5',
  };
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers['origin'] = origin;
  if (options.withCookie !== false) headers['cookie'] = cookie;
  return new Request(`http://127.0.0.1:3100${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

const context = { params: Promise.resolve({}) };

describe('owner learning route auth, CSRF and validation', () => {
  it('returns 401 unauthenticated on every owner route', async () => {
    const item = randomUUID();
    const calls: Array<[Promise<Response>, number]> = [
      [metricsGet(request(`/api/learning/metrics?projectId=${PROJECT_A}&from=2026-12-10&to=2026-12-10`, { withCookie: false })), 401],
      [playbookGet(request(`/api/learning/playbook?projectId=${PROJECT_A}`, { withCookie: false })), 401],
      [playbookPost(request('/api/learning/playbook', { method: 'POST', body: {}, withCookie: false })), 401],
      [retirePost(request(`/api/learning/playbook/${item}/retire`, { method: 'POST', body: { projectId: PROJECT_A }, withCookie: false }), { params: Promise.resolve({ entryId: item }) }), 401],
      [analysesGet(request(`/api/learning/analyses?projectId=${PROJECT_A}`, { withCookie: false })), 401],
      [weeklyRunPost(request('/api/learning/weekly/run', { method: 'POST', body: { projectId: PROJECT_A }, withCookie: false })), 401],
      [answerPost(request(`/api/learning/weekly/${item}/answer?projectId=${PROJECT_A}`, { method: 'POST', body: { answer: 'x' }, withCookie: false }), { params: Promise.resolve({ analysisId: item }) }), 401],
      [planChangesGet(request(`/api/learning/plan-changes?projectId=${PROJECT_A}`, { withCookie: false })), 401],
      [planChangesPost(request('/api/learning/plan-changes', { method: 'POST', body: {}, withCookie: false })), 401],
      [syncPost(request(`/api/learning/plan-changes/${item}/sync`, { method: 'POST', body: { projectId: PROJECT_A }, withCookie: false }), { params: Promise.resolve({ planChangeId: item }) }), 401],
      [experimentsGet(request(`/api/learning/experiments?projectId=${PROJECT_A}`, { withCookie: false })), 401],
      [opsGet(request(`/api/learning/ops?projectId=${PROJECT_A}`, { withCookie: false })), 401],
    ];
    const responses = await Promise.all(calls.map(([call]) => call));
    responses.forEach((response, i) => {
      expect(response.status, `route #${i}`).toBe(401);
      void calls[i];
    });
  });

  it('returns 403 on missing or wrong Origin for every mutating owner POST', async () => {
    const item = randomUUID();
    const targets: Array<() => Promise<Response>> = [
      () => playbookPost(request('/api/learning/playbook', { method: 'POST', body: {}, origin: null })),
      () => retirePost(request(`/api/learning/playbook/${item}/retire`, { method: 'POST', body: { projectId: PROJECT_A }, origin: null }), { params: Promise.resolve({ entryId: item }) }),
      () => weeklyRunPost(request('/api/learning/weekly/run', { method: 'POST', body: { projectId: PROJECT_A }, origin: 'http://evil.example' })),
      () => answerPost(request(`/api/learning/weekly/${item}/answer?projectId=${PROJECT_A}`, { method: 'POST', body: { answer: 'x' }, origin: null }), { params: Promise.resolve({ analysisId: item }) }),
      () => planChangesPost(request('/api/learning/plan-changes', { method: 'POST', body: {}, origin: 'http://evil.example' })),
      () => syncPost(request(`/api/learning/plan-changes/${item}/sync`, { method: 'POST', body: { projectId: PROJECT_A }, origin: null }), { params: Promise.resolve({ planChangeId: item }) }),
    ];
    for (const call of targets) {
      const response = await call();
      expect(response.status).toBe(403);
    }
    void context;
  });

  it('returns 400 INVALID_INPUT for unknown or missing strict-Zod fields', async () => {
    const item = randomUUID();
    const badPlaybookExtra = await playbookPost(
      request('/api/learning/playbook', {
        method: 'POST',
        body: { projectId: PROJECT_A, patternKey: 'k', kind: 'hook', pattern: 'p', extra: 1 },
      }),
    );
    expect(badPlaybookExtra.status).toBe(400);
    expect(((await badPlaybookExtra.json()) as { error: { code: string } }).error.code).toBe('INVALID_INPUT');
    const badPlaybookMissing = await playbookPost(
      request('/api/learning/playbook', {
        method: 'POST',
        body: { projectId: PROJECT_A, kind: 'hook', pattern: 'p' },
      }),
    );
    expect(badPlaybookMissing.status).toBe(400);
    expect(
      (await weeklyRunPost(request('/api/learning/weekly/run', { method: 'POST', body: { projectId: PROJECT_A, extra: true } }))).status,
    ).toBe(400);
    expect(
      (await retirePost(request(`/api/learning/playbook/${item}/retire`, { method: 'POST', body: { projectId: PROJECT_A, extra: 1 } }), { params: Promise.resolve({ entryId: item }) })).status,
    ).toBe(400);
    expect(
      (await answerPost(request(`/api/learning/weekly/${item}/answer?projectId=${PROJECT_A}`, { method: 'POST', body: { answer: 'ok', extra: 1 } }), { params: Promise.resolve({ analysisId: item }) })).status,
    ).toBe(400);
    expect(
      (await planChangesPost(request('/api/learning/plan-changes', { method: 'POST', body: { projectId: PROJECT_A } }))).status,
    ).toBe(400);
    expect(
      (await planChangesPost(request('/api/learning/plan-changes', {
        method: 'POST',
        body: {
          projectId: PROJECT_A,
          scope: 'offer',
          current: 'c',
          proposed: 'p',
          evidence: { decisionId: 'd', observed: 'o', expected: 'e', extra: 1 },
          attempt: 1,
        },
      }))).status,
    ).toBe(400);
    expect(
      (await syncPost(request(`/api/learning/plan-changes/${item}/sync`, { method: 'POST', body: { projectId: PROJECT_A, extra: 1 } }), { params: Promise.resolve({ planChangeId: item }) })).status,
    ).toBe(400);
  });

  it('returns 404 for a foreign/non-owner project on reads and writes', async () => {
    const item = randomUUID();
    const reads = await Promise.all([
      metricsGet(request(`/api/learning/metrics?projectId=${PROJECT_OTHER}&from=2026-12-10&to=2026-12-10`)),
      playbookGet(request(`/api/learning/playbook?projectId=${PROJECT_OTHER}`)),
      analysesGet(request(`/api/learning/analyses?projectId=${PROJECT_OTHER}`)),
      planChangesGet(request(`/api/learning/plan-changes?projectId=${PROJECT_OTHER}`)),
      experimentsGet(request(`/api/learning/experiments?projectId=${PROJECT_OTHER}`)),
      opsGet(request(`/api/learning/ops?projectId=${PROJECT_OTHER}`)),
    ]);
    for (const response of reads) {
      expect(response.status).toBe(404);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe('NOT_FOUND');
    }
    const writes = await Promise.all([
      playbookPost(request('/api/learning/playbook', {
        method: 'POST',
        body: { projectId: PROJECT_OTHER, patternKey: 'k', kind: 'hook', pattern: 'p' },
      })),
      weeklyRunPost(request('/api/learning/weekly/run', { method: 'POST', body: { projectId: PROJECT_OTHER } })),
      retirePost(request(`/api/learning/playbook/${item}/retire`, { method: 'POST', body: { projectId: PROJECT_OTHER } }), { params: Promise.resolve({ entryId: item }) }),
      syncPost(request(`/api/learning/plan-changes/${item}/sync`, { method: 'POST', body: { projectId: PROJECT_OTHER } }), { params: Promise.resolve({ planChangeId: item }) }),
    ]);
    for (const response of writes) expect(response.status).toBe(404);
  });
});

describe('owner learning route flows', () => {
  it('serves exact C7 metrics with range validation and project isolation', async () => {
    const port = createMetricsVaultPort(db, { now: () => FIXED });
    await port.recordFact({
      factId: 'api-1',
      projectId: PROJECT_A as never,
      kind: 'sale',
      occurredAt: '2026-12-10T01:00:00.000Z',
      payload: { revenueMinor: 5000 },
    });
    await port.recordFact({
      factId: 'api-2',
      projectId: PROJECT_A as never,
      kind: 'click',
      occurredAt: '2026-12-10T02:00:00.000Z',
      payload: { value: 1 },
    });
    const response = await metricsGet(
      request(`/api/learning/metrics?projectId=${PROJECT_A}&from=2026-12-10&to=2026-12-10`),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      projectId: string;
      measured: boolean;
      asOf: string;
      totals: Record<string, number>;
      daily: Array<Record<string, unknown>>;
    };
    expect(body.ok).toBe(true);
    expect(body.projectId).toBe(PROJECT_A);
    expect(body.measured).toBe(true);
    expect(body.totals).toEqual({ impressions: 0, reach: 0, clicks: 1, sales: 1, revenueMinor: 5000 });
    expect(body.daily).toEqual([
      { date: '2026-12-10', impressions: 0, clicks: 1, sales: 1, revenueMinor: 5000 },
    ]);
    expect('reach' in body.daily[0]!).toBe(false);

    const other = await metricsGet(
      request(`/api/learning/metrics?projectId=${PROJECT_B}&from=2026-12-10&to=2026-12-10`),
    );
    const otherBody = (await other.json()) as { measured: boolean; daily: unknown[] };
    expect(otherBody.measured).toBe(false);
    expect(otherBody.daily).toEqual([]);

    expect(
      (await metricsGet(request(`/api/learning/metrics?projectId=${PROJECT_A}&from=bad&to=2026-12-10`))).status,
    ).toBe(400);
    expect(
      (await metricsGet(request(`/api/learning/metrics?projectId=${PROJECT_A}&from=2026-12-12&to=2026-12-10`))).status,
    ).toBe(400);
    expect(
      (await metricsGet(request(`/api/learning/metrics?projectId=${PROJECT_A}&from=2026-12-10`))).status,
    ).toBe(400);
  });

  it('handles manual playbook upsert, list, retire and evidence retention (no delete route)', async () => {
    const created = await playbookPost(
      request('/api/learning/playbook', {
        method: 'POST',
        body: {
          projectId: PROJECT_A,
          patternKey: 'manual:pattern',
          kind: 'hook',
          gate: null,
          pattern: 'A clear hook works',
          evidence: { observed: 'obs', expected: 'exp', outcome: 'improved' },
        },
      }),
    );
    expect(created.status).toBe(200);
    const createdBody = (await created.json()) as { entry: { entryId: string; evidence: unknown[]; confidence: string } };
    expect(createdBody.entry.evidence).toHaveLength(1);
    expect(createdBody.entry.confidence).toBe('medium');
    const entryId = createdBody.entry.entryId;

    const again = await playbookPost(
      request('/api/learning/playbook', {
        method: 'POST',
        body: {
          projectId: PROJECT_A,
          patternKey: 'manual:pattern',
          kind: 'hook',
          pattern: 'A clear hook works',
          evidence: { observed: 'obs2', expected: 'exp', outcome: 'improved' },
        },
      }),
    );
    const againBody = (await again.json()) as { entry: { entryId: string; evidence: unknown[]; confidence: string } };
    expect(againBody.entry.entryId).toBe(entryId);
    expect(againBody.entry.evidence).toHaveLength(2);
    expect(againBody.entry.confidence).toBe('high');

    const list = await playbookGet(request(`/api/learning/playbook?projectId=${PROJECT_A}&limit=10`));
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as { items: Array<{ entryId: string }>; nextCursor: string | null };
    expect(listBody.items.map((item) => item.entryId)).toContain(entryId);
    expect(listBody.nextCursor).toBeNull();

    const retired = await retirePost(
      request(`/api/learning/playbook/${entryId}/retire`, {
        method: 'POST',
        body: { projectId: PROJECT_A },
      }),
      { params: Promise.resolve({ entryId }) },
    );
    expect(retired.status).toBe(200);
    const retiredBody = (await retired.json()) as { changed: boolean; entry: { state: string; evidence: unknown[] } };
    expect(retiredBody.changed).toBe(true);
    expect(retiredBody.entry.state).toBe('Retired');
    expect(retiredBody.entry.evidence).toHaveLength(2);

    const retiredAgain = await retirePost(
      request(`/api/learning/playbook/${entryId}/retire`, {
        method: 'POST',
        body: { projectId: PROJECT_A },
      }),
      { params: Promise.resolve({ entryId }) },
    );
    const retiredAgainBody = (await retiredAgain.json()) as { changed: boolean; entry: { state: string; evidence: unknown[] } };
    expect(retiredAgainBody.changed).toBe(false);
    expect(retiredAgainBody.entry.evidence).toHaveLength(2);

    const badRetire = await retirePost(
      request('/api/learning/playbook/not-a-uuid/retire', {
        method: 'POST',
        body: { projectId: PROJECT_A },
      }),
      { params: Promise.resolve({ entryId: 'not-a-uuid' }) },
    );
    expect(badRetire.status).toBe(404);
    expect(((await badRetire.json()) as { error: { code: string } }).error.code).toBe('NOT_FOUND');
  });

  it('runs weekly analysis for the owner (Advisory allowed), lists analyses without answer text, refuses Paused', async () => {
    // Project A has no facts -> NotEnoughData.
    const runA = await weeklyRunPost(
      request('/api/learning/weekly/run', { method: 'POST', body: { projectId: PROJECT_A } }),
    );
    expect(runA.status).toBe(200);
    const runABody = (await runA.json()) as { analysis: { state: string; analysisId: string } };
    expect(runABody.analysis.state).toBe('NotEnoughData');

    // Project B in Advisory still runs on explicit owner request.
    await setProjectAutonomy(db, PROJECT_B, 'Advisory');
    await db.insert(learningMetricFacts).values({
      projectId: PROJECT_B,
      factId: 'adj-fact',
      kind: 'reach',
      occurredAt: new Date('2026-12-09T00:00:00.000Z'),
      payload: { value: 10 },
      recordedAt: FIXED,
    });
    const runB = await weeklyRunPost(
      request('/api/learning/weekly/run', { method: 'POST', body: { projectId: PROJECT_B } }),
    );
    expect(runB.status).toBe(200);
    const runBBody = (await runB.json()) as { analysis: { state: string } };
    expect(runBBody.analysis.state).toBe('Ready');

    const analyses = await analysesGet(request(`/api/learning/analyses?projectId=${PROJECT_A}`));
    expect(analyses.status).toBe(200);
    const analysesBody = (await analyses.json()) as { items: Array<Record<string, unknown>> };
    expect(analysesBody.items).toHaveLength(1);
    expect(analysesBody.items[0]).not.toHaveProperty('ownerAnswer');
    expect(analysesBody.items[0]?.['weekKey']).toBe('2026-W50');

    await setProjectLifecycle(db, PROJECT_A, 'Paused');
    const paused = await weeklyRunPost(
      request('/api/learning/weekly/run', { method: 'POST', body: { projectId: PROJECT_A } }),
    );
    expect(paused.status).toBe(409);
    expect(((await paused.json()) as { error: { code: string } }).error.code).toBe('PROJECT_PAUSED');
  });

  it('persists an owner answer without exposing it in responses, logs or audit', async () => {
    const analysis = await repo.insertWeeklyAnalysis(db, {
      projectId: PROJECT_A,
      weekKey: '2026-W50',
      windowStart: new Date(FIXED.getTime() - 7 * 86400000),
      windowEnd: FIXED,
      state: 'Ready',
      weakestGate: 'clicks',
      gateNumbers: { clicks: 1, factsUsed: 1 },
      patternSummary: 'Weakest gate is clicks.',
      ownerInputRequired: true,
      ownerQuestion: 'What next?',
      now: FIXED,
    });
    const planted = 'Try a direct offer for new buyers secret-token-x@y.com';
    const response = await answerPost(
      request(`/api/learning/weekly/${analysis.analysisId}/answer?projectId=${PROJECT_A}`, {
        method: 'POST',
        body: { answer: planted },
      }),
      { params: Promise.resolve({ analysisId: analysis.analysisId }) },
    );
    expect(response.status).toBe(200);
    const responseText = await response.text();
    expect(responseText).not.toContain(planted);
    const body = JSON.parse(responseText) as { analysis: Record<string, unknown> };
    expect(body.analysis).not.toHaveProperty('ownerAnswer');
    expect(body.analysis['ownerInputRequired']).toBe(false);
    const stored = await repo.getWeeklyAnalysis(db, PROJECT_A, analysis.analysisId);
    expect(stored?.ownerAnswer).toBe(planted);
    expect(stored?.answeredAt).toBe(FIXED.toISOString());
    const audit = (await auditRows(db, PROJECT_A)).find(
      (row) => row.action === 'learning.owner_answered',
    );
    expect(audit?.details).toEqual({});
    expect(JSON.stringify(audit)).not.toContain(planted);
    for (const line of logs.lines) {
      expect(JSON.stringify(line)).not.toContain(planted);
    }

    const blank = await answerPost(
      request(`/api/learning/weekly/${analysis.analysisId}/answer?projectId=${PROJECT_A}`, {
        method: 'POST',
        body: { answer: '   ' },
      }),
      { params: Promise.resolve({ analysisId: analysis.analysisId }) },
    );
    expect(blank.status).toBe(400);
    const tooLong = await answerPost(
      request(`/api/learning/weekly/${analysis.analysisId}/answer?projectId=${PROJECT_A}`, {
        method: 'POST',
        body: { answer: 'x'.repeat(501) },
      }),
      { params: Promise.resolve({ analysisId: analysis.analysisId }) },
    );
    expect(tooLong.status).toBe(400);
  });

  it('proposes plan changes and syncs approval with exact U4 binding, experiments and exact ops shape', async () => {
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
    const proposal = await planChangesPost(
      request('/api/learning/plan-changes', {
        method: 'POST',
        body: {
          projectId: PROJECT_A,
          scope: 'offer',
          current: 'Current offer',
          proposed: 'New offer',
          evidence: { decisionId, observed: 'Observed', expected: 'Expected' },
          attempt: 1,
        },
      }),
    );
    expect(proposal.status).toBe(200);
    const proposalBody = (await proposal.json()) as {
      reviewItemId: string;
      planChangeId: string;
      planChange: { state: string };
    };
    expect(proposalBody.planChange.state).toBe('Proposed');
    expect(await db.select().from(approvals)).toHaveLength(0);
    expect(await db.select().from(reviewItems)).toHaveLength(1);

    const listBefore = await planChangesGet(request(`/api/learning/plan-changes?projectId=${PROJECT_A}`));
    expect(((await listBefore.json()) as { items: unknown[] }).items).toHaveLength(1);

    const syncBefore = await syncPost(
      request(`/api/learning/plan-changes/${proposalBody.planChangeId}/sync`, {
        method: 'POST',
        body: { projectId: PROJECT_A },
      }),
      { params: Promise.resolve({ planChangeId: proposalBody.planChangeId }) },
    );
    expect(syncBefore.status).toBe(409);
    expect(((await syncBefore.json()) as { error: { code: string } }).error.code).toBe('APPROVAL_NOT_ACTIVE');

    const item = await getReviewItem(db, PROJECT_A, proposalBody.reviewItemId);
    await approveItem(db, OWNER_ID, PROJECT_A, item!.itemId, item!.version, item!.contentHash, null, {
      actor: 'owner',
      now: () => FIXED,
    });
    const syncAfter = await syncPost(
      request(`/api/learning/plan-changes/${proposalBody.planChangeId}/sync`, {
        method: 'POST',
        body: { projectId: PROJECT_A },
      }),
      { params: Promise.resolve({ planChangeId: proposalBody.planChangeId }) },
    );
    expect(syncAfter.status).toBe(200);
    const syncBody = (await syncAfter.json()) as {
      planChange: { state: string };
      experiment: { status: string };
    };
    expect(syncBody.planChange.state).toBe('Applied');
    expect(syncBody.experiment.status).toBe('Running');

    const experiments = await experimentsGet(
      request(`/api/learning/experiments?projectId=${PROJECT_A}`),
    );
    const expBody = (await experiments.json()) as { items: Array<{ status: string }> };
    expect(expBody.items).toHaveLength(1);
    expect(expBody.items[0]?.status).toBe('Running');

    const ops = await opsGet(request(`/api/learning/ops?projectId=${PROJECT_A}`));
    expect(ops.status).toBe(200);
    const opsBody = (await ops.json()) as Record<string, unknown>;
    expect(Object.keys(opsBody).sort()).toEqual([
      'activePlanState',
      'lastAnalysisState',
      'lastAnalysisWeekKey',
      'ownerInputRequired',
      'playbookActive',
      'playbookRetired',
      'projectId',
      'runningExperiments',
    ]);
    expect(opsBody['projectId']).toBe(PROJECT_A);
    expect(opsBody['activePlanState']).toBe('Applied');
    expect(opsBody['runningExperiments']).toBe(1);
    expect(opsBody['ownerInputRequired']).toBe(false);
    expect(opsBody['playbookActive']).toBe(0);
    expect(opsBody['playbookRetired']).toBe(0);
    const opsText = JSON.stringify(opsBody);
    expect(opsText).not.toMatch(/email|token|secret|NICHE/i);
  });

  it('keeps no secrets/PII in refusal logs and U7 routes never mint approvals or public actions', async () => {
    const planted = 'planted-secret-token-abc@example.com';
    const response = await planChangesPost(
      request('/api/learning/plan-changes', {
        method: 'POST',
        body: { projectId: PROJECT_A, scope: 'offer', extra: planted },
      }),
    );
    expect(response.status).toBe(400);
    const bodyText = await response.text();
    expect(bodyText).not.toContain(planted);
    for (const line of sharedLines) {
      expect(JSON.stringify(line)).not.toContain(planted);
    }
    for (const line of logs.lines) {
      expect(JSON.stringify(line)).not.toContain(planted);
    }

    // Retired /api/plan-change route still exports POST untouched.
    const legacy = readFileSync(
      join(process.cwd(), 'src/app/api/plan-change/route.ts'),
      'utf8',
    );
    expect(legacy).toContain('export async function POST');

    // Scan every U7 route module for forbidden cross-unit/approval/public calls.
    const root = join(process.cwd(), 'src/app/api/learning');
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (entry.endsWith('.ts')) files.push(full);
      }
    };
    walk(root);
    expect(files.length).toBeGreaterThanOrEqual(10);
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const banned of [
        'approveItem',
        'authorizations',
        'createCheckout',
        'publishToInstagram',
        'sendDm',
        'refundSale',
        'insert(approvals)',
        'update(approvals)',
        'fetch(',
        '.delete(',
      ]) {
        expect(source, `${file} contains ${banned}`).not.toContain(banned);
      }
    }
  });
});
