/**
 * /api/brain — owner, project and validation boundaries on real requests
 * (plan Step 12). No session is refused before the database; another owner's
 * project is NotFound; validation rejects unknown fields.
 */

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../src/db/client';
import { GET as readBrain, POST as postBrain } from '../../src/app/api/brain/route';
import { SESSION_COOKIE, sealCookieValue } from '../../src/foundation/auth/session';
import { configureBrainDepsForTests } from '../../src/foundation/brain/runtime';
import { emptyMetricsTotals, type MetricsPort } from '../../src/foundation/brain/metricsPort';
import { createStrategy } from '../../src/foundation/brain/strategyMaker';
import { createLogger } from '../../src/shared/logger';
import { decisionRecords, researchReports } from '../../src/foundation/db/u3-schema';
import { projectRepo } from '../../src/foundation/project/repo';
import { sessionStore } from '../../src/foundation/session/store';
import { NOW, OWNER_ID, PROJECT_A, PROJECT_B, seedU2 } from '../fixtures/u2';
import { clearBrainTables, closeTestDb, openTestDb } from '../setup';
import {
  aCompleteStrategy,
  claimsForRequest,
  hubResponse,
  strategyResponseOutput,
  stubHub,
} from '../brain/helpers';

const ORIGIN = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100';
const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret-0123456789abcdef';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  configureBrainDepsForTests(null);
  await closeTestDb();
});

beforeEach(async () => {
  await seedU2(db);
  await clearBrainTables(db);

  const hub = stubHub((request) => {
    if (request.capability === 'search') {
      return hubResponse('openai', 'gpt-a', claimsForRequest(request));
    }
    if (request.capability === 'reasoning') {
      const input = request.input as Record<string, unknown>;
      if (typeof input['question'] === 'string') {
        return hubResponse('anthropic', 'claude-b', {
          answer:
            'Your posts recorded 12 clicks this week (https://example.org/problems).',
        });
      }
      return hubResponse('openai', 'gpt-a', strategyResponseOutput());
    }
    return hubResponse('openai', 'gpt-a', {});
  });
  const metricsPort: MetricsPort = {
    async recordFact() {},
    async readMetrics() {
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
    },
  };
  configureBrainDepsForTests({ hub, metricsPort, now: () => NOW });
});

async function cookieFor(owner: string = OWNER_ID): Promise<string> {
  const session = await sessionStore(db).issue(owner, { now: NOW });
  const sealed = await sealCookieValue(session.sessionId, SECRET);
  return `${SESSION_COOKIE}=${sealed}`;
}

function request(
  path: string,
  options: { method?: string; body?: unknown; cookie?: string | null; origin?: string | null } = {},
): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.origin = origin;
  if (options.cookie) headers.cookie = options.cookie;
  return new Request(`http://127.0.0.1:3100${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

describe('the brain route', () => {
  it('refuses requests with no session on both POST actions and GET before touching the database', async () => {
    const ask = await postBrain(
      request('/api/brain', {
        method: 'POST',
        body: { action: 'ask', projectId: PROJECT_A, question: 'What worked?' },
      }),
    );
    expect(ask.status).toBe(401);
    expect(((await ask.json()) as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');

    const research = await postBrain(
      request('/api/brain', {
        method: 'POST',
        body: { action: 'research', projectId: PROJECT_A, niche: 'Personal finance' },
      }),
    );
    expect(research.status).toBe(401);
    expect(((await research.json()) as { error: { code: string } }).error.code).toBe(
      'UNAUTHENTICATED',
    );

    const get = await readBrain(request(`/api/brain?projectId=${PROJECT_A}`));
    expect(get.status).toBe(401);
    expect(((await get.json()) as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');

    expect(await db.select().from(researchReports)).toHaveLength(0);
    expect(await db.select().from(decisionRecords)).toHaveLength(0);
  });

  it('rejects unknown fields, unknown actions and missing fields with 400', async () => {
    const cookie = await cookieFor();

    const unknownAsk = await postBrain(
      request('/api/brain', {
        method: 'POST',
        cookie,
        body: { action: 'ask', projectId: PROJECT_A, question: 'Hi', surprise: true },
      }),
    );
    expect(unknownAsk.status).toBe(400);

    const unknownResearch = await postBrain(
      request('/api/brain', {
        method: 'POST',
        cookie,
        body: { action: 'research', projectId: PROJECT_A, niche: NICHE, extra: 1 },
      }),
    );
    expect(unknownResearch.status).toBe(400);

    const badAction = await postBrain(
      request('/api/brain', {
        method: 'POST',
        cookie,
        body: { action: 'delete', projectId: PROJECT_A },
      }),
    );
    expect(badAction.status).toBe(400);

    const missingQuestion = await postBrain(
      request('/api/brain', {
        method: 'POST',
        cookie,
        body: { action: 'ask', projectId: PROJECT_A },
      }),
    );
    expect(missingQuestion.status).toBe(400);

    const crossOrigin = await postBrain(
      request('/api/brain', {
        method: 'POST',
        cookie,
        origin: 'https://evil.example',
        body: { action: 'ask', projectId: PROJECT_A, question: 'Hi' },
      }),
    );
    expect(crossOrigin.status).toBe(403);

    const missingProject = await readBrain(request('/api/brain', { cookie }));
    expect(missingProject.status).toBe(400);
    expect(
      ((await missingProject.json()) as { error: { code: string } }).error.code,
    ).toBe('MISSING_PROJECT_SCOPE');

    expect(await db.select().from(researchReports)).toHaveLength(0);
    expect(await db.select().from(decisionRecords)).toHaveLength(0);
  });

  it('answers NotFound for another owner’s project and never leaks another project’s data', async () => {
    const cookie = await cookieFor();
    const { report, strategy } = await aCompleteStrategy(db, PROJECT_A);

    const ownGet = await readBrain(request(`/api/brain?projectId=${PROJECT_A}`, { cookie }));
    expect(ownGet.status).toBe(200);
    const ownBody = (await ownGet.json()) as {
      ok: boolean;
      report: { reportId: string };
      strategy: { strategyId: string };
    };
    expect(ownBody.report.reportId).toBe(report.reportId);
    expect(ownBody.strategy.strategyId).toBe(strategy.strategyId);

    const otherProjectGet = await readBrain(
      request(`/api/brain?projectId=${PROJECT_B}`, { cookie }),
    );
    expect(otherProjectGet.status).toBe(200);
    const otherBody = (await otherProjectGet.json()) as {
      report: unknown;
      strategy: unknown;
    };
    expect(otherBody.report).toBeNull();
    expect(otherBody.strategy).toBeNull();

    const otherOwner = randomUUID();
    const theirs = await projectRepo(otherOwner, { db, now: () => NOW }).create({
      name: 'Theirs',
      niche: 'Another niche',
      businessModel: 'content',
    });

    const postResearch = await postBrain(
      request('/api/brain', {
        method: 'POST',
        cookie,
        body: { action: 'research', projectId: theirs.projectId, niche: NICHE },
      }),
    );
    expect(postResearch.status).toBe(404);
    expect(((await postResearch.json()) as { error: { code: string } }).error.code).toBe(
      'NOT_FOUND',
    );

    const postAsk = await postBrain(
      request('/api/brain', {
        method: 'POST',
        cookie,
        body: { action: 'ask', projectId: theirs.projectId, question: 'What worked?' },
      }),
    );
    expect(postAsk.status).toBe(404);

    const get = await readBrain(
      request(`/api/brain?projectId=${theirs.projectId}`, { cookie }),
    );
    expect(get.status).toBe(404);
  });

  it('runs research on POST research and returns the latest report and strategy on GET', async () => {
    const cookie = await cookieFor();
    const created = await postBrain(
      request('/api/brain', {
        method: 'POST',
        cookie,
        body: { action: 'research', projectId: PROJECT_A, niche: NICHE },
      }),
    );
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      ok: boolean;
      report: { reportId: string; status: string; provider: string; model: string };
      droppedClaims: number;
      searchCalls: number;
    };
    expect(createdBody.ok).toBe(true);
    expect(createdBody.report.status).toBe('Complete');
    expect(createdBody.report.provider).toBe('openai');
    expect(createdBody.report.model).toBe('gpt-a');
    expect(createdBody.droppedClaims).toBe(0);
    expect(createdBody.searchCalls).toBe(5);

    const read = await readBrain(request(`/api/brain?projectId=${PROJECT_A}`, { cookie }));
    expect(read.status).toBe(200);
    const readBody = (await read.json()) as {
      ok: boolean;
      report: { reportId: string; status: string };
      strategy: unknown;
    };
    expect(readBody.report.reportId).toBe(createdBody.report.reportId);
    expect(readBody.report.status).toBe('Complete');
    expect(readBody.strategy).toBeNull();
  });

  it('answers a grounded ask, records provider/model on the DecisionRecord, and exposes the latest strategy', async () => {
    const cookie = await cookieFor();
    const { strategy } = await aCompleteStrategy(db, PROJECT_A);

    const asked = await postBrain(
      request('/api/brain', {
        method: 'POST',
        cookie,
        body: { action: 'ask', projectId: PROJECT_A, question: 'What worked this week?' },
      }),
    );
    expect(asked.status).toBe(200);
    const body = (await asked.json()) as {
      ok: boolean;
      answer: string;
      refused: boolean;
      provider: string;
      model: string;
      decision: { decisionId: string; provider: string; model: string; strategyId: string };
    };
    expect(body.ok).toBe(true);
    expect(body.refused).toBe(false);
    expect(body.answer).toContain('12 clicks');
    expect(body.provider).toBe('anthropic');
    expect(body.model).toBe('claude-b');
    expect(body.decision.provider).toBe('anthropic');
    expect(body.decision.model).toBe('claude-b');
    expect(body.decision.strategyId).toBe(strategy.strategyId);

    const storedDecisions = await db.select().from(decisionRecords);
    expect(storedDecisions).toHaveLength(1);
    expect(storedDecisions[0]?.decisionId).toBe(body.decision.decisionId);

    const read = await readBrain(request(`/api/brain?projectId=${PROJECT_A}`, { cookie }));
    expect(read.status).toBe(200);
    const readBody = (await read.json()) as { strategy: { strategyId: string } };
    expect(readBody.strategy.strategyId).toBe(strategy.strategyId);
  });

  it('wires the shared logger into research and ask so structured events are emitted', async () => {
    const lines: Array<{ level: string; event: string; fields: Record<string, unknown> }> = [];
    const logger = createLogger((line) => lines.push(line));
    const hub = stubHub((req) => {
      if (req.capability === 'search') {
        return hubResponse('openai', 'gpt-a', claimsForRequest(req));
      }
      const input = req.input as Record<string, unknown>;
      if (typeof input['question'] === 'string') {
        return hubResponse('anthropic', 'claude-b', {
          answer: 'Your posts recorded 12 clicks this week (https://example.org/problems).',
        });
      }
      return hubResponse('openai', 'gpt-a', strategyResponseOutput());
    });
    const metricsPort: MetricsPort = {
      async recordFact() {},
      async readMetrics() {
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
      },
    };
    const cookie = await cookieFor();
    configureBrainDepsForTests({ hub, metricsPort, now: () => NOW, logger });

    const created = await postBrain(
      request('/api/brain', {
        method: 'POST',
        cookie,
        body: { action: 'research', projectId: PROJECT_A, niche: NICHE },
      }),
    );
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as { report: { reportId: string } };
    await createStrategy(db, PROJECT_A, hub, createdBody.report.reportId, { now: () => NOW });

    const asked = await postBrain(
      request('/api/brain', {
        method: 'POST',
        cookie,
        body: { action: 'ask', projectId: PROJECT_A, question: 'What worked this week?' },
      }),
    );
    expect(asked.status).toBe(200);

    const events = lines.map((line) => line.event);
    expect(events).toContain('research.run');
    expect(events).toContain('brain.answer');
    const researchEvent = lines.find((line) => line.event === 'research.run');
    expect(researchEvent?.fields).toMatchObject({
      projectId: PROJECT_A,
      niche: NICHE,
      outcome: 'Complete',
    });
    const answerEvent = lines.find((line) => line.event === 'brain.answer');
    expect(answerEvent?.fields).toMatchObject({
      projectId: PROJECT_A,
      grounded: true,
      provider: 'anthropic',
      model: 'claude-b',
    });
  });
});

const NICHE = 'Personal finance for salaried Indians';
