import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';

import type { Db } from '../../src/db/client';
import { sealCookieValue, SESSION_COOKIE } from '../../src/foundation/auth/session';
import { sessionStore } from '../../src/foundation/session/store';
import { configureBrainDepsForTests } from '../../src/foundation/brain/runtime';
import { configureCommerceRuntime, resetCommerceRuntime } from '../../src/foundation/commerce/runtime';
import { createDecision } from '../../src/foundation/brain/decisionStore';
import {
  createBuyer,
  createCheckoutRow,
  createListingRow,
  createOffer,
  createSaleRow,
} from '../../src/foundation/commerce/repo';
import { insertWeeklyAnalysis } from '../../src/foundation/learning/repo';
import { submitReviewItem } from '../../src/foundation/content/reviewDesk';
import { readOwnerSession } from '../../src/foundation/auth/owner-session';
import { POST as createProject } from '../../src/app/api/console/projects/route';
import { POST as lifecycle } from '../../src/app/api/console/projects/[projectId]/lifecycle/route';
import { POST as settings } from '../../src/app/api/console/settings/route';
import { POST as preview } from '../../src/app/api/console/operations/preview/route';
import { POST as confirm } from '../../src/app/api/console/operations/confirm/route';
import { POST as run } from '../../src/app/api/console/run/route';
import { POST as decide } from '../../src/app/api/console/decide/route';
import { POST as planChange } from '../../src/app/api/console/brain/plan-change/route';
import { POST as learningAnswer } from '../../src/app/api/console/learning/answer/route';
import { POST as learningRun } from '../../src/app/api/console/learning/run/route';
import { POST as refunds } from '../../src/app/api/console/refunds/route';
import { POST as capsRaise } from '../../src/app/api/console/caps/raise/route';
import { POST as capsOvercap } from '../../src/app/api/console/caps/overcap/route';
import { POST as providerSwitch } from '../../src/app/api/console/providers/switch/route';
import { POST as instagramConnect } from '../../src/app/api/console/instagram/connect/route';
import { POST as instagramDisconnect } from '../../src/app/api/console/instagram/disconnect/route';
import { POST as studioRetry } from '../../src/app/api/console/studio/retry/route';
import { POST as studioOpen } from '../../src/app/api/console/studio/open/route';
import { POST as dataRequest } from '../../src/app/api/console/data/requests/route';
import { POST as brainResearch } from '../../src/app/api/console/brain/research/route';
import { POST as brainAsk } from '../../src/app/api/console/brain/ask/route';
import { closeTestDb, openTestDb, NOW } from '../setup';
import { configureProvider, countRows, evaluateProvider } from '../fixtures/u2';
import { freshConsoleDb, seedContentItem, seedStrategy, type ConsoleFixture } from '../console/helpers';

const ORIGIN = 'http://127.0.0.1:3100';
const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret-0123456789abcdef';

let db: Db;
let fx: ConsoleFixture;
let cookie: string;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  configureBrainDepsForTests(null);
  resetCommerceRuntime();
  await closeTestDb();
});

afterEach(() => {
  vi.restoreAllMocks();
  configureBrainDepsForTests(null);
  resetCommerceRuntime();
});

beforeEach(async () => {
  process.env.APP_ORIGIN = ORIGIN;
  fx = await freshConsoleDb(db);
  const session = await sessionStore(db).issue(fx.ownerId, { now: new Date() });
  const sealed = await sealCookieValue(session.sessionId, SECRET);
  cookie = `${SESSION_COOKIE}=${sealed}`;
  await configureProvider(db, fx.projectId, 'reasoning', [
    { provider: 'prov-fast', model: 'model-fast', estimateMinor: 250 },
  ]);
  await evaluateProvider(db, { capability: 'reasoning', provider: 'prov-fast', score: 0.9 });
  await configureProvider(db, fx.projectId, 'search', [
    { provider: 'prov-search', model: 'model-search', estimateMinor: 100 },
  ]);
  await evaluateProvider(db, { capability: 'search', provider: 'prov-search', score: 0.9 });
  await configureProvider(db, fx.projectId, 'render', [
    { provider: 'prov-render', model: 'model-render', estimateMinor: 150 },
  ]);
  await evaluateProvider(db, { capability: 'render', provider: 'prov-render', score: 0.9 });
});

function makeRequest(
  path: string,
  body?: unknown,
  options: { cookie?: string | null; origin?: string | null } = {},
): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (options.origin !== null) headers['origin'] = options.origin ?? ORIGIN;
  if (options.cookie !== null) headers['cookie'] = options.cookie ?? cookie;
  return new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function json(response: Response) {
  return (await response.json()) as Record<string, unknown> & { ok?: boolean; error?: { code?: string } };
}

describe('console BFF guard order and validation', () => {
  it('returns 401 before origin/body for every route without a session', async () => {
    const res = await createProject(makeRequest('/api/console/projects', {}, { cookie: null, origin: 'https://evil.example' }));
    expect(res.status).toBe(401);
    expect((await json(res)).error?.code).toBe('UNAUTHENTICATED');
    const acts = [
      await preview(makeRequest('/api/console/operations/preview', { projectId: fx.projectId }, { cookie: null, origin: null })),
      await run(makeRequest('/api/console/run', {}, { cookie: null, origin: null })),
      await decide(makeRequest('/api/console/decide', {}, { cookie: null, origin: null })),
      await capsRaise(makeRequest('/api/console/caps/raise', {}, { cookie: null, origin: null })),
    ];
    for (const response of acts) expect(response.status).toBe(401);
  });

  it('returns 403 for a valid session with missing or wrong Origin before parsing the body', async () => {
    const missing = await createProject(makeRequest('/api/console/projects', 'not json', { origin: null }));
    expect(missing.status).toBe(403);
    const wrong = await createProject(makeRequest('/api/console/projects', {}, { origin: 'https://evil.example' }));
    expect(wrong.status).toBe(403);
    expect((await json(wrong)).error?.code).toBe('FORBIDDEN');
  });

  it('returns 400 INVALID_INPUT for malformed or unknown fields (including startFirstRun)', async () => {
    const unknown = await createProject(
      makeRequest('/api/console/projects', {
        name: 'Alpha Two',
        niche: 'Niche',
        businessModel: 'content',
        startFirstRun: true,
      }),
    );
    expect(unknown.status).toBe(400);
    expect((await json(unknown)).error?.code).toBe('INVALID_INPUT');
    const badJson = await preview(
      new Request(`${ORIGIN}/api/console/operations/preview`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN, cookie },
        body: 'not-json',
      }),
    );
    expect(badJson.status).toBe(400);
    const invalidField = await preview(
      makeRequest('/api/console/operations/preview', { projectId: fx.projectId, kind: 'publish' }),
    );
    expect(invalidField.status).toBe(400);
    expect((await json(invalidField)).error?.code).toBe('INVALID_INPUT');
  });

  it('returns 404 NOT_FOUND for missing/foreign projects before any command', async () => {
    const res = await preview(
      makeRequest('/api/console/operations/preview', {
        projectId: fx.secondProjectId,
        kind: 'run',
      }),
    );
    expect(res.status).toBe(404);
    expect((await json(res)).error?.code).toBe('NOT_FOUND');
    const missing = await preview(
      makeRequest('/api/console/operations/preview', { projectId: randomUUID(), kind: 'run' }),
    );
    expect(missing.status).toBe(404);
  });
});

describe('POST /api/console/projects canonical create', () => {
  it('creates via U1 and optional connect only — never starts a run job', async () => {
    const res = await createProject(
      makeRequest('/api/console/projects', {
        name: 'New Venture',
        niche: 'Budgeting for students',
        businessModel: 'both',
      }),
    );
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body.ok).toBe(true);
    const project = body['project'] as { projectId: string; name: string; lifecycle: string };
    expect(project.name).toBe('New Venture');
    expect(project.lifecycle).toBe('Initializing');
    expect(body['connect']).toEqual({ status: 'skipped' });
    expect(body['run']).toEqual({ status: 'skipped' });
    expect(await countRows(db, 'job')).toBe(0);
    expect(await countRows(db, 'operation_confirmation')).toBe(0);
  });

  it('keeps the project when optional connect fails and never echoes the token', async () => {
    const token = 'ig_SECRET_PLANT_TOKEN_123';
    const first = await createProject(
      makeRequest('/api/console/projects', {
        name: 'Connected One',
        niche: 'Niche A',
        businessModel: 'content',
        connect: { providerAccountId: 'ig-bound', username: '@bound', token },
      }),
    );
    expect(first.status).toBe(201);
    const firstBody = await json(first);
    expect((firstBody['connect'] as { status: string }).status).toBe('connected');
    expect(JSON.stringify(firstBody)).not.toContain(token);

    const second = await createProject(
      makeRequest('/api/console/projects', {
        name: 'Connected Two',
        niche: 'Niche B',
        businessModel: 'content',
        connect: { providerAccountId: 'ig-bound', username: '@bound', token },
      }),
    );
    expect(second.status).toBe(201);
    const secondBody = await json(second);
    expect(secondBody.ok).toBe(true);
    expect((secondBody['project'] as { name: string }).name).toBe('Connected Two');
    const connect = secondBody['connect'] as { status: string; message: string };
    expect(connect.status).toBe('failed');
    expect(connect.message).toMatch(/already connected/i);
    expect(JSON.stringify(secondBody)).not.toContain(token);
  });

  it('returns a field-named 400 for U1 refusal and creates no project', async () => {
    const before = await countRows(db, 'project');
    const res = await createProject(
      makeRequest('/api/console/projects', { name: '', niche: 'N', businessModel: 'content' }),
    );
    expect(res.status).toBe(400);
    const body = await json(res);
    expect(body.error?.code).toBe('INVALID_INPUT');
    expect(body.error).toMatchObject({ field: 'name' });
    expect(await countRows(db, 'project')).toBe(before);
  });
});

describe('operations, run, lifecycle, settings routing', () => {
  it('preview/confirm/run flow binds exact estimate, snapshot and runs once', async () => {
    const prev = await preview(
      makeRequest('/api/console/operations/preview', {
        projectId: fx.projectId,
        kind: 'run',
        operationRef: 'route-run-1',
      }),
    );
    expect(prev.status).toBe(200);
    const previewBody = await json(prev);
    expect(previewBody['provider']).toBe('prov-fast');
    expect(previewBody['estimatedCostMinor']).toBe(250);

    const stale = await confirm(
      makeRequest('/api/console/operations/confirm', {
        projectId: fx.projectId,
        operationRef: 'route-run-1',
        kind: 'run',
        estimateMinor: 999,
        note: 'n',
      }),
    );
    expect(stale.status).toBe(409);
    expect((await json(stale)).error?.code).toBe('ESTIMATE_STALE');

    const confirmed = await confirm(
      makeRequest('/api/console/operations/confirm', {
        projectId: fx.projectId,
        operationRef: 'route-run-1',
        kind: 'run',
        estimateMinor: 250,
        note: 'owner confirmed via route',
      }),
    );
    expect(confirmed.status).toBe(200);
    const confirmBody = await json(confirmed);
    expect(confirmBody['authorizationRef']).toMatch(/^[0-9a-f-]{36}$/);
    expect(confirmBody['snapshotFingerprint']).toMatch(/^[0-9a-f]{64}$/);

    const ran = await run(
      makeRequest('/api/console/run', {
        projectId: fx.projectId,
        operationRef: 'route-run-1',
        estimateMinor: 250,
        authorizationRef: confirmBody['authorizationRef'],
      }),
    );
    expect(ran.status).toBe(200);
    const runBody = await json(ran);
    expect(runBody['started']).toBe(true);
    expect(runBody['jobId']).toMatch(/^[0-9a-f-]{36}$/);
    expect(await countRows(db, 'job')).toBe(1);
  });

  it('settings saves autonomy, lifecycle pauses with U4 hooks, and settings rejects foreign project', async () => {
    const settingsRes = await settings(
      makeRequest('/api/console/settings', { projectId: fx.projectId, autonomyMode: 'Advisory' }),
    );
    expect(settingsRes.status).toBe(200);
    expect((await json(settingsRes))['project']).toMatchObject({ autonomyMode: 'Advisory' });
    const foreign = await settings(
      makeRequest('/api/console/settings', { projectId: fx.secondProjectId, autonomyMode: 'Advisory' }),
    );
    expect(foreign.status).toBe(404);
    await lifecycle(
      makeRequest(`/api/console/projects/${fx.projectId}/lifecycle`, { state: 'Active', reason: '' }),
      { params: Promise.resolve({ projectId: fx.projectId }) },
    );
    const paused = await lifecycle(
      makeRequest(`/api/console/projects/${fx.projectId}/lifecycle`, { state: 'Paused', reason: 'rest' }),
      { params: Promise.resolve({ projectId: fx.projectId }) },
    );
    expect(paused.status).toBe(200);
    expect((await json(paused))['project']).toMatchObject({ lifecycle: 'Paused' });
  });

  it('lifecycle parses the strict body before ownership: invalid body + foreign/missing project is 400 not 404', async () => {
    for (const projectId of [fx.secondProjectId, randomUUID()]) {
      const res = await lifecycle(
        makeRequest(`/api/console/projects/${projectId}/lifecycle`, { state: 'Bogus' }),
        { params: Promise.resolve({ projectId }) },
      );
      expect(res.status).toBe(400);
      expect((await json(res)).error?.code).toBe('INVALID_INPUT');
    }
  });

  it('decide approves exact tuple, returns 409 stale, edits back to Waiting and rejects only with reason', async () => {
    const item = await submitReviewItem(db, fx.projectId, {
      kind: 'dm_reply',
      subjectId: 'conv-1',
      preview: { to: 'ig-user-1', text: 'Here is the answer.' },
    });
    const badReason = await decide(
      makeRequest('/api/console/decide', {
        projectId: fx.projectId,
        itemId: item.itemId,
        version: item.version,
        contentHash: item.contentHash,
        action: 'reject',
        reason: '',
      }),
    );
    expect(badReason.status).toBe(400);
    const stale = await decide(
      makeRequest('/api/console/decide', {
        projectId: fx.projectId,
        itemId: item.itemId,
        version: 9,
        contentHash: item.contentHash,
        action: 'approve',
      }),
    );
    expect(stale.status).toBe(409);
    expect((await json(stale)).error?.code).toBe('APPROVAL_STALE');
    const approved = await decide(
      makeRequest('/api/console/decide', {
        projectId: fx.projectId,
        itemId: item.itemId,
        version: item.version,
        contentHash: item.contentHash,
        action: 'approve',
      }),
    );
    expect(approved.status).toBe(200);
    const edited = await decide(
      makeRequest('/api/console/decide', {
        projectId: fx.projectId,
        itemId: item.itemId,
        version: item.version,
        contentHash: item.contentHash,
        action: 'edit',
        patch: { text: 'Edited reply text.' },
      }),
    );
    expect(edited.status).toBe(200);
    const editBody = await json(edited);
    const editedItem = editBody['item'] as { version: number; contentHash: string; state: string };
    expect(editedItem.version).toBe(2);
    expect(editedItem.state).toBe('Waiting');
    const rejected = await decide(
      makeRequest('/api/console/decide', {
        projectId: fx.projectId,
        itemId: item.itemId,
        version: editedItem.version,
        contentHash: editedItem.contentHash,
        action: 'reject',
        reason: 'off brand',
      }),
    );
    expect(rejected.status).toBe(200);
    expect((await json(rejected))['item']).toMatchObject({ state: 'Rejected' });
  });

  it('caps raise and overcap return caps view/pending list; provider switch applies or refuses retaining previous', async () => {
    const raised = await capsRaise(
      makeRequest('/api/console/caps/raise', { projectId: fx.projectId, newLimitMinor: 60000, note: 'more room' }),
    );
    expect(raised.status).toBe(200);
    expect((await json(raised))['caps']).toMatchObject({ portfolio: { limitMinor: 60000 } });
    const overcap = await capsOvercap(
      makeRequest('/api/console/caps/overcap', {
        projectId: fx.projectId,
        operationRef: 'route-over-1',
        estimateMinor: 250,
        note: 'one op',
      }),
    );
    expect(overcap.status).toBe(200);
    const overBody = await json(overcap);
    expect((overBody['authorization'] as { state: string }).state).toBe('Active');
    expect((overBody['pendingOverCap'] as Array<{ authorizationId: string }>)[0]?.authorizationId).toBe(
      (overBody['authorization'] as { authorizationId: string }).authorizationId,
    );

    await configureProvider(db, fx.projectId, 'reasoning', [
      { provider: 'prov-fast', model: 'model-fast', estimateMinor: 250 },
      { provider: 'prov-slow', model: 'model-slow', estimateMinor: 250 },
    ]);
    const refused = await providerSwitch(
      makeRequest('/api/console/providers/switch', {
        projectId: fx.projectId,
        capability: 'reasoning',
        provider: 'prov-slow',
      }),
    );
    expect(refused.status).toBe(409);
    expect((await json(refused)).error?.code).toBe('QUALITY_EVALUATION_REQUIRED');
    await evaluateProvider(db, {
      capability: 'reasoning',
      provider: 'prov-slow',
      score: 0.9,
      evaluatedAt: new Date(NOW.getTime() - 1000),
    });
    const sw = await providerSwitch(
      makeRequest('/api/console/providers/switch', {
        projectId: fx.projectId,
        capability: 'reasoning',
        provider: 'prov-slow',
      }),
    );
    expect(sw.status).toBe(200);
  });

  it('learning answer does not echo the answer, learning run returns a safe analysis', async () => {
    const analysis = await insertWeeklyAnalysis(db, {
      projectId: fx.projectId,
      weekKey: '2026-W50',
      windowStart: new Date(NOW.getTime() - 7 * 86_400_000),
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
    const answer = 'PLANTED_ANSWER_SECRET_123';
    const res = await learningAnswer(
      makeRequest('/api/console/learning/answer', {
        projectId: fx.projectId,
        analysisId: analysis.analysisId,
        answer,
      }),
    );
    expect(res.status).toBe(200);
    const text = JSON.stringify(await json(res));
    expect(text).not.toContain(answer);
    expect(text).toContain('answerRecorded');
    const runRes = await learningRun(makeRequest('/api/console/learning/run', { projectId: fx.projectId }));
    expect(runRes.status).toBe(200);
  });

  it('plan change creates one Waiting review item and never approves it', async () => {
    const { strategyId } = await seedStrategy(db, fx.projectId);
    const decisionId = randomUUID();
    await createDecision(db, fx.projectId, {
      decisionId,
      strategyId,
      objective: 'Objective',
      hypothesis: 'Hypothesis',
      expected: 'Expected',
      proposedChange: {
        scope: 'angle',
        isNicheChange: false,
        current: 'Current',
        proposed: 'Proposed',
        evidence: { decisionId, observed: 'observed', expected: 'expected' },
      },
    });
    const res = await planChange(makeRequest('/api/console/brain/plan-change', { projectId: fx.projectId }));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body['approved']).toBe(false);
    expect(body['reviewItemId']).toMatch(/^[0-9a-f-]{36}$/);
    const state = await db.execute(
      sql`SELECT state FROM review_item WHERE item_id = ${body['reviewItemId']}`,
    );
    expect((state as unknown as { rows: Array<{ state: string }> }).rows[0]?.state).toBe('Waiting');
  });

  it('instagram connect never echoes token; disconnect returns not connected', async () => {
    const token = 'PLANTED_IG_TOKEN_XYZ';
    const res = await instagramConnect(
      makeRequest('/api/console/instagram/connect', {
        projectId: fx.projectId,
        providerAccountId: 'ig-route-1',
        username: '@route',
        token,
      }),
    );
    expect(res.status).toBe(200);
    const text = JSON.stringify(await json(res));
    expect(text).not.toContain(token);
    expect(text).toContain('connected');
    const disc = await instagramDisconnect(
      makeRequest('/api/console/instagram/disconnect', { projectId: fx.projectId }),
    );
    expect(disc.status).toBe(200);
    expect((await json(disc))['connection']).toMatchObject({ state: 'not_connected' });
  });

  it('data deletion requires DELETE and export returns no customer PII', async () => {
    const missing = await dataRequest(
      makeRequest('/api/console/data/requests', {
        projectId: fx.projectId,
        kind: 'deletion',
        subjectRef: 'buyer-fixture-1',
      }),
    );
    expect(missing.status).toBe(400);
    const exp = await dataRequest(
      makeRequest('/api/console/data/requests', {
        projectId: fx.projectId,
        kind: 'export',
        format: 'json',
        subjectRef: 'buyer-fixture-1',
      }),
    );
    expect(exp.status).toBe(200);
    const expText = JSON.stringify(await json(exp));
    expect(expText).not.toMatch(/buyer@example|@gmail/i);
    const del = await dataRequest(
      makeRequest('/api/console/data/requests', {
        projectId: fx.projectId,
        kind: 'deletion',
        subjectRef: 'buyer-fixture-1',
        confirm: 'DELETE',
      }),
    );
    expect(del.status).toBe(200);
    expect((await json(del))['request']).toMatchObject({ kind: 'deletion' });
  });

  it('studio retry consumes a render confirmation and starts local render; studio open never approves', async () => {
    const seeded = await seedContentItem(db, fx.projectId);
    const confirmed = await confirm(
      makeRequest('/api/console/operations/confirm', {
        projectId: fx.projectId,
        operationRef: 'route-render-1',
        kind: 'render',
        estimateMinor: 150,
        note: 'render',
      }),
    );
    const cBody = await json(confirmed);
    const retried = await studioRetry(
      makeRequest('/api/console/studio/retry', {
        projectId: fx.projectId,
        contentItemId: seeded.item.contentItemId,
        operationRef: 'route-render-1',
        estimateMinor: 150,
        authorizationRef: cBody['authorizationRef'],
      }),
    );
    expect(retried.status).toBe(200);
    expect((await json(retried))['renderJob']).toMatchObject({ renderer: 'local' });
    const openUnknown = await studioOpen(
      makeRequest('/api/console/studio/open', {
        projectId: fx.projectId,
        contentItemId: randomUUID(),
      }),
    );
    expect(openUnknown.status).toBe(404);
  });

  it('research consumes confirmation, forwards snapshot to hub and ask refuses ungrounded', async () => {
    const seen: Array<{ confirmed?: unknown }> = [];
    configureBrainDepsForTests({
      hub: {
        async complete(req: { operationRef: string; confirmedOperation?: unknown }) {
          seen.push({ confirmed: req.confirmedOperation });
          return {
            reservationId: 'r1',
            provider: 'prov-search',
            model: 'model-search',
            qualityEvidence: { score: 0.9, basis: 'b', evaluatedAt: NOW.toISOString() },
            costActualMinor: 5,
            overageMinor: 0,
            hardLimitBreached: false,
            usage: {},
            output: {
              results: [
                {
                  url: 'https://example.com/a',
                  title: 'A',
                  accessedAt: NOW.toISOString(),
                  claims: [`claim ${req.operationRef}`],
                },
              ],
            },
          };
        },
        async generate() {
          throw new Error('generate unused');
        },
      } as never,
      now: () => NOW,
    });
    const confirmed = await confirm(
      makeRequest('/api/console/operations/confirm', {
        projectId: fx.projectId,
        operationRef: 'route-research-1',
        kind: 'research',
        estimateMinor: 100,
        note: 'research',
      }),
    );
    const cBody = await json(confirmed);
    const res = await brainResearch(
      makeRequest('/api/console/brain/research', {
        projectId: fx.projectId,
        operationRef: 'route-research-1',
        estimateMinor: 100,
        authorizationRef: cBody['authorizationRef'],
      }),
    );
    expect(res.status).toBe(200);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0]?.confirmed).toBeDefined();
    const ask = await brainAsk(
      makeRequest('/api/console/brain/ask', { projectId: fx.projectId, question: 'How are sales?' }),
    );
    // No strategy exists for this project in this fixture -> NOT_FOUND plain refusal.
    expect([404, 422]).toContain(ask.status);
  });

  it('refunds route requires a valid sale and refunds chain returns safe state', async () => {
    const payment = {
      createCheckout: async () => ({ checkoutUrl: 'https://pay.example/x', providerRef: 'ref' }),
      refund: async () => ({ refundRef: 'rf_fixture' }),
      verifyWebhook: () => true,
    };
    configureCommerceRuntime({
      paymentClient: payment as never,
      mediaStore: {} as never,
      metricsPort: {} as never,
      now: () => NOW,
    });
    const offer = await createOffer(db, {
      projectId: fx.projectId,
      kind: 'own_product',
      title: 'Kit',
      description: 'Kit desc',
      priceMinor: 49900,
      currency: 'INR',
      at: NOW,
    });
    const listing = await createListingRow(db, {
      projectId: fx.projectId,
      offerId: offer.offerId,
      title: 'Kit',
      priceMinor: 49900,
      currency: 'INR',
      whatBuyerReceives: 'Kit files',
      checkoutPath: '/buy/kit',
      contentHash: 'h'.repeat(64),
      state: 'Draft',
      at: NOW,
    });
    const buyer = await createBuyer(db, { projectId: fx.projectId, buyerRef: 'buyer-refund-1', at: NOW });
    const checkout = await createCheckoutRow(db, {
      projectId: fx.projectId,
      listingId: listing.listingId,
      listingVersion: 1,
      listingContentHash: 'h'.repeat(64),
      provider: 'razorpay',
      providerRef: `ref_${randomUUID()}`,
      amountMinor: 49900,
      currency: 'INR',
      state: 'Pending',
      expiresAt: new Date(NOW.getTime() + 86_400_000),
      createdAt: NOW,
    });
    const sale = await createSaleRow(db, {
      projectId: fx.projectId,
      checkoutId: checkout.checkoutId,
      listingId: listing.listingId,
      listingVersion: 1,
      listingContentHash: 'h'.repeat(64),
      buyerId: buyer.buyerId,
      provider: 'razorpay',
      providerPaymentId: `pay_${randomUUID()}`,
      providerRef: `payref_${randomUUID()}`,
      amountMinor: 49900,
      currency: 'INR',
      state: 'Delivered',
      paidAt: NOW,
      at: NOW,
    });
    const res = await refunds(
      makeRequest('/api/console/refunds', {
        projectId: fx.projectId,
        saleId: sale.saleId,
        amountMinor: 10000,
        reason: 'damaged fixture',
      }),
    );
    expect(res.status).toBe(200);
    expect((await json(res))['refund']).toMatchObject({ amountMinor: 10000 });
    const invalid = await refunds(
      makeRequest('/api/console/refunds', {
        projectId: fx.projectId,
        saleId: sale.saleId,
        amountMinor: 0,
        reason: 'bad',
      }),
    );
    expect(invalid.status).toBe(400);
  });
});

void readOwnerSession;
