/** NFR35–NFR40 verification: timing, volumes, consistency, security, closed log/audit shapes, module graph. */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { closeTestDb, openTestDb } from '../setup';
import { auditRows, refusal } from '../fixtures/u1';
import {
  configureLearningRuntime,
  resetLearningRuntime,
} from '../../src/foundation/learning/runtime';
import { createMetricsVaultPort, rebuildMetricDailyRollup } from '../../src/foundation/learning/metricsVault';
import {
  LEARNING_AUDIT_ACTIONS,
  LEARNING_AUDIT_SUBJECT_KINDS,
  LEARNING_ERROR_CODES,
  LEARNING_JOB_NAME,
  LEARNING_LOG_EVENTS,
  LearningError,
  isLearningErrorCode,
  jobFailureLogFields,
  learningHttpStatus,
  mapCrossUnitCode,
  requestFailureLogFields,
} from '../../src/foundation/learning/errors';
import { runWeeklyAnalysis } from '../../src/foundation/learning/weeklyAnalysis';
import { proposePlanChangeDetailed, syncPlanChangeApproval } from '../../src/foundation/learning/planChange';
import { upsertPatternEntry, appendPlaybookEvidence, retirePlaybookEntry, listPlaybookEntries } from '../../src/foundation/learning/playbook';
import { evaluateDueExperiments } from '../../src/foundation/learning/experiment';
import * as repo from '../../src/foundation/learning/repo';
import {
  LEARNING_TICK_BUDGET_MS,
  LEARNING_TICK_MAX_PROJECTS,
  LEARNING_TICK_PER_PROJECT_MS,
} from '../../src/foundation/learning/tick';
import { validateMetricPayload, FORBIDDEN_KEYS, MAX_PAYLOAD_BYTES } from '../../src/foundation/learning/validation';
import { weekKeyFor } from '../../src/foundation/learning/domain';
import { reviewContentHash } from '../../src/shared/contracts/v1';
import { redact } from '../../src/shared/logger';
import { approveItem, getApprovalForItem, getReviewItem } from '../../src/foundation/content/reviewDesk';
import { applyApprovedNicheChange } from '../../src/foundation/project/repo';
import { learningWeeklyAnalyses, learningPlaybookEvidence } from '../../src/foundation/db/schema';
import { researchReports, strategies } from '../../src/foundation/db/u3-schema';
import {
  OWNER_ID,
  PROJECT_A,
  PROJECT_B,
  captureLogger,
  createDecisionRecord,
  makeProposedChange,
  seedLearning,
  setProjectLifecycle,
  stubNoFetch,
  type LearningFixture,
} from './helpers';

let db: Db;
let fx: LearningFixture;
let logs: ReturnType<typeof captureLogger>;
const FIXED = new Date('2026-12-10T03:30:00.000Z');
const DAY = 86400000;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  fx = await seedLearning(db);
  logs = captureLogger(() => FIXED);
  configureLearningRuntime({ now: () => FIXED, logger: logs.logger, ownerIdForProject: async () => OWNER_ID });
});
afterEach(() => {
  resetLearningRuntime();
});

async function insertFact(projectId: string, factId: string, kind: string, payload: Record<string, unknown>, at = new Date('2026-12-09T00:00:00.000Z')) {
  await db.insert((await import('../../src/foundation/db/schema')).learningMetricFacts).values({
    projectId,
    factId,
    kind: kind as never,
    occurredAt: at,
    payload,
    recordedAt: FIXED,
  });
}

describe('NFR35 performance budgets with deterministic zero-fetch execution', () => {
  it('meets recordFact/replay/readMetrics/weekly/propose/sync budgets and makes zero fetch calls', async () => {
    const spy = stubNoFetch();
    try {
      const port = createMetricsVaultPort(db, { now: () => FIXED });
      // Warm up PGlite statement cache.
      await port.recordFact({
        factId: 'warm',
        projectId: PROJECT_A as never,
        kind: 'click',
        occurredAt: FIXED.toISOString(),
        payload: { value: 1 },
      });
      let started = Date.now();
      await port.recordFact({
        factId: 'perf-1',
        projectId: PROJECT_A as never,
        kind: 'sale',
        occurredAt: FIXED.toISOString(),
        payload: { revenueMinor: 1000 },
      });
      expect(Date.now() - started).toBeLessThanOrEqual(500);

      started = Date.now();
      await port.recordFact({
        factId: 'perf-1',
        projectId: PROJECT_A as never,
        kind: 'sale',
        occurredAt: FIXED.toISOString(),
        payload: { revenueMinor: 1000 },
      });
      expect(Date.now() - started).toBeLessThanOrEqual(100);

      started = Date.now();
      const view = await port.readMetrics(PROJECT_A as never, { from: '2026-12-10', to: '2026-12-10' });
      expect(Date.now() - started).toBeLessThanOrEqual(300);
      expect(view.measured).toBe(true);

      started = Date.now();
      await port.readMetrics(PROJECT_A as never, { from: '2026-01-01', to: '2026-01-02' });
      expect(Date.now() - started).toBeLessThanOrEqual(50);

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
      started = Date.now();
      const proposed = await proposePlanChangeDetailed(
        db,
        {
          projectId: PROJECT_A,
          scope: 'offer',
          current: 'Current offer',
          proposed: 'New offer',
          evidence: { decisionId, observed: 'Observed', expected: 'Expected' },
          attempt: 1,
        },
        { now: () => FIXED, ownerId: OWNER_ID },
      );
      expect(Date.now() - started).toBeLessThanOrEqual(500);

      const item = await getReviewItem(db, PROJECT_A, proposed.reviewItemId);
      await approveItem(db, OWNER_ID, PROJECT_A, item!.itemId, item!.version, item!.contentHash, null, {
        actor: 'owner',
        now: () => FIXED,
      });
      started = Date.now();
      await syncPlanChangeApproval(db, OWNER_ID, PROJECT_A, proposed.planChangeId, { now: () => FIXED });
      expect(Date.now() - started).toBeLessThanOrEqual(500);

      await insertFact(PROJECT_B, 'perf-week', 'reach', { value: 10 });
      started = Date.now();
      const analysis = await runWeeklyAnalysis(db, PROJECT_B, {
        now: FIXED,
        trigger: 'owner',
        ownerId: OWNER_ID,
      });
      expect(Date.now() - started).toBeLessThanOrEqual(3000);
      expect(analysis?.state).toBe('Ready');
    } finally {
      spy.restore();
    }
    expect(spy.calls).toHaveLength(0);
  });
});

describe('NFR36 volumes, pagination, rebuild and tick bounds', () => {
  it('keeps pagination max 50, bounded rebuild batches and exact tick constants', async () => {
    await insertFact(PROJECT_A, 'v1', 'click', { value: 1 });
    await insertFact(PROJECT_A, 'v2', 'click', { value: 2 });
    const page = await repo.listMetricFacts(db, PROJECT_A, { limit: 999 });
    expect(page.items.length).toBeLessThanOrEqual(50);

    const rebuilt = await rebuildMetricDailyRollup(db, PROJECT_A, { batchSize: 1, now: () => FIXED });
    expect(rebuilt.batches).toBe(2);
    expect(rebuilt.factsProcessed).toBe(2);

    expect(LEARNING_TICK_MAX_PROJECTS).toBe(20);
    expect(LEARNING_TICK_BUDGET_MS).toBe(45_000);
    expect(LEARNING_TICK_PER_PROJECT_MS).toBe(10_000);
    const mainTick = readFileSync(join(process.cwd(), 'src/app/api/tick/route.ts'), 'utf8');
    expect(mainTick).not.toContain('learning');
    const learningTick = readFileSync(
      join(process.cwd(), 'src/app/api/learning/tick/route.ts'),
      'utf8',
    );
    expect(learningTick).toContain('export const maxDuration = 60');
  });
});

describe('NFR37 consistency and typed boundaries', () => {
  it('keeps idempotent facts, one analysis per week, approval binding, playbook immutability and pivot behavior', async () => {
    const port = createMetricsVaultPort(db, { now: () => FIXED });
    for (let i = 0; i < 2; i += 1) {
      await port.recordFact({
        factId: 'same',
        projectId: PROJECT_A as never,
        kind: 'click',
        occurredAt: FIXED.toISOString(),
        payload: { value: 1 },
      });
    }
    const daily = await repo.listMetricDaily(db, PROJECT_A);
    expect(Number(daily.find((row) => row.kind === 'click')?.count)).toBe(1);

    await insertFact(PROJECT_B, 'week-fact', 'reach', { value: 10 });
    const first = await runWeeklyAnalysis(db, PROJECT_B, {
      now: FIXED,
      trigger: 'owner',
      ownerId: OWNER_ID,
    });
    const second = await runWeeklyAnalysis(db, PROJECT_B, {
      now: new Date(FIXED.getTime() + 2 * DAY),
      trigger: 'owner',
      ownerId: OWNER_ID,
    });
    expect(second?.analysisId).toBe(first?.analysisId);
    expect(second?.windowEnd).toBe(first?.windowEnd);
    expect(await db.select().from(learningWeeklyAnalyses)).toHaveLength(1);

    expect(typeof getApprovalForItem).toBe('function');
    expect(typeof applyApprovedNicheChange).toBe('function');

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
    const proposed = await proposePlanChangeDetailed(
      db,
      {
        projectId: PROJECT_A,
        scope: 'offer',
        current: 'Current offer',
        proposed: 'New offer',
        evidence: { decisionId, observed: 'Observed', expected: 'Expected' },
        attempt: 1,
      },
      { now: () => FIXED, ownerId: OWNER_ID },
    );
    await expect(
      syncPlanChangeApproval(db, OWNER_ID, PROJECT_A, proposed.planChangeId, { now: () => FIXED }),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_ACTIVE' });
    expect((await repo.getPlanChange(db, PROJECT_A, proposed.planChangeId))?.state).toBe('Proposed');

    const pattern = await upsertPatternEntry(db, {
      projectId: PROJECT_A,
      patternKey: 'nfr:pattern',
      kind: 'hook',
      gate: null,
      pattern: 'Pattern',
      evidence: { observed: 'obs', expected: 'exp', outcome: 'improved' },
      now: FIXED,
    });
    await appendPlaybookEvidence(db, {
      projectId: PROJECT_A,
      entryId: pattern.entryId,
      evidence: { observed: 'obs', expected: 'exp', outcome: 'worse' },
      now: FIXED,
    });
    const retired = await retirePlaybookEntry(db, PROJECT_A, pattern.entryId, FIXED);
    expect(retired.entry.state).toBe('Retired');
    expect(retired.entry.evidence).toHaveLength(2);
    const evidenceRow = (await db.select().from(learningPlaybookEvidence)).filter(
      (row) => row.playbookEntryId === pattern.entryId,
    );
    expect(evidenceRow).toHaveLength(2);
    await expect(
      refusal(
        db
          .update(learningPlaybookEvidence)
          .set({ observed: 'edit' })
          .where(sql`evidence_id = ${evidenceRow[0]!.evidenceId}`),
      ),
    ).resolves.toContain('append-only');
    expect((await listPlaybookEntries(db, PROJECT_A)).items.every((item) => item.state !== 'Active' || item.patternKey === 'nfr:pattern')).toBe(true);

    // Terminal plan/experiment cannot be overwritten; failure evaluation is deterministic.
    await repo.insertPlanChange(db, {
      projectId: PROJECT_B,
      scope: 'angle',
      decisionId: randomUUID(),
      current: 'C',
      proposed: 'P',
      evidence: { decisionId: randomUUID(), observed: 'o', expected: 'e' },
      attempt: 1,
      state: 'Applied',
      reviewItemId: randomUUID(),
      contentHash: 'h',
      version: 1,
      now: FIXED,
    });
    const analysisReady = await repo.insertWeeklyAnalysis(db, {
      projectId: PROJECT_B,
      weekKey: '2026-W48',
      windowStart: new Date(FIXED.getTime() - 14 * DAY),
      windowEnd: new Date(FIXED.getTime() - 7 * DAY),
      state: 'Ready',
      weakestGate: 'reach',
      gateNumbers: { reach: 1, factsUsed: 1 },
      patternSummary: 'Weakest gate is reach.',
      now: FIXED,
    });
    const planForExp = (await repo.getActivePlanChange(db, PROJECT_B))!;
    const exp = await repo.insertExperiment(db, {
      projectId: PROJECT_B,
      planChangeId: planForExp.planChangeId,
      analysisId: analysisReady.analysisId,
      hypothesis: 'H',
      gate: 'reach',
      baselineValue: 10,
      targetValue: 12,
      status: 'Running',
      startedAt: new Date(FIXED.getTime() - 8 * DAY),
      now: FIXED,
    });
    const evaluated = await evaluateDueExperiments(
      db,
      PROJECT_B,
      { reach: 5, engagement: 0, clicks: 0, sales: 0, rates: { engagement: 0, clicks: 0, sales: 0 }, factsUsed: 1 },
      'reach',
      analysisReady.analysisId,
      FIXED,
    );
    expect(evaluated[0]?.outcome).toBe('Failed');
    await expect(
      repo.updateExperiment(db, PROJECT_B, exp.experimentId, { status: 'Succeeded' }, FIXED),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });
});

describe('NFR38 security controls and payload bounds', () => {
  it('rejects forbidden payload shapes, keeps PII out of logs/audit, and never exposes delete paths', async () => {
    expect(MAX_PAYLOAD_BYTES).toBe(4096);
    for (const key of ['email', 'name', 'phone', 'address', 'card', 'token', 'secret', 'rawBody', 'raw_body', 'caption', 'message', 'freeText', 'free_text', 'password']) {
      expect(FORBIDDEN_KEYS.has(key.toLowerCase())).toBe(true);
      expect(() => validateMetricPayload({ [key]: 'x' })).toThrow(LearningError);
    }
    expect(() => validateMetricPayload({ __proto__: 1 })).not.toThrow();
    expect(() => validateMetricPayload(JSON.parse('{"__proto__":1}'))).toThrow(LearningError);
    expect(() => validateMetricPayload({ constructor: 1 })).toThrow(LearningError);
    expect(() => validateMetricPayload({ value: -1 })).toThrow(LearningError);
    expect(() => validateMetricPayload({ value: 1.5 })).toThrow(LearningError);
    expect(() => validateMetricPayload({ value: Number.POSITIVE_INFINITY })).toThrow(LearningError);

    const planted = 'hidden-secret@example.com';
    const pattern = await upsertPatternEntry(db, {
      projectId: PROJECT_A,
      patternKey: 'nfr:secret',
      kind: 'hook',
      gate: null,
      pattern: `Pattern ${planted}`,
      evidence: { observed: planted, expected: planted },
      now: FIXED,
    });
    await retirePlaybookEntry(db, PROJECT_A, pattern.entryId, FIXED);
    for (const line of logs.lines) expect(JSON.stringify(line)).not.toContain(planted);
    for (const row of await auditRows(db, PROJECT_A)) {
      expect(JSON.stringify(row.details)).not.toContain(planted);
    }
    expect(Object.keys(repo).some((name) => /delete|remove/i.test(name))).toBe(false);

    await setProjectLifecycle(db, PROJECT_A, 'Paused');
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
    await expect(
      proposePlanChangeDetailed(
        db,
        {
          projectId: PROJECT_A,
          scope: 'offer',
          current: 'Current offer',
          proposed: 'New offer',
          evidence: { decisionId, observed: 'Observed', expected: 'Expected' },
          attempt: 1,
        },
        { now: () => FIXED, ownerId: OWNER_ID },
      ),
    ).rejects.toMatchObject({ code: 'PROJECT_PAUSED' });
  });
});

describe('NFR39 closed log/audit shapes and refusal code set', () => {
  it('enumerates the exact 9-code set, status map, closed event/action/subject sets and exact failure shapes', async () => {
    expect(LEARNING_ERROR_CODES).toEqual([
      'INVALID_INPUT',
      'NOT_FOUND',
      'CONFLICT',
      'INVALID_STATE_TRANSITION',
      'OWNER_INPUT_REQUIRED',
      'APPROVAL_NOT_ACTIVE',
      'APPROVAL_STALE',
      'PROJECT_PAUSED',
      'TICK_UNAUTHORIZED',
    ]);
    for (const code of LEARNING_ERROR_CODES) expect(isLearningErrorCode(code)).toBe(true);
    expect(isLearningErrorCode('OTHER')).toBe(false);
    expect(learningHttpStatus('TICK_UNAUTHORIZED')).toBe(401);
    expect(learningHttpStatus('INVALID_INPUT')).toBe(400);
    expect(learningHttpStatus('NOT_FOUND')).toBe(404);
    for (const code of ['CONFLICT', 'INVALID_STATE_TRANSITION', 'OWNER_INPUT_REQUIRED', 'APPROVAL_NOT_ACTIVE', 'APPROVAL_STALE', 'PROJECT_PAUSED'] as const) {
      expect(learningHttpStatus(code)).toBe(409);
    }
    expect(mapCrossUnitCode({ code: 'APPROVAL_SCOPE_MISMATCH' })).toBe('INVALID_INPUT');
    expect(mapCrossUnitCode({ code: 'PROJECT_PAUSED' })).toBe('PROJECT_PAUSED');
    expect(mapCrossUnitCode({ code: 'AUTHORIZATION_EXPIRED' })).toBe('APPROVAL_STALE');
    expect(mapCrossUnitCode({ code: 'NOT_FOUND' })).toBe('NOT_FOUND');

    expect(LEARNING_LOG_EVENTS).toEqual([
      'learning.metric_fact',
      'learning.weekly_analysis',
      'learning.playbook',
      'learning.plan_change',
      'learning.experiment',
      'learning.owner_question',
      'learning.owner_answered',
      'learning.job_failed',
      'learning.request_failed',
    ]);
    expect(LEARNING_AUDIT_ACTIONS).toEqual([
      'learning.weekly_analysis',
      'learning.plan_change',
      'learning.experiment',
      'learning.playbook',
      'learning.owner_question',
      'learning.owner_answered',
      'learning.request_refused',
    ]);
    expect(LEARNING_AUDIT_SUBJECT_KINDS).toEqual([
      'learning_analysis',
      'learning_plan_change',
      'learning_experiment',
      'learning_playbook',
      'learning_request',
    ]);
    expect(LEARNING_JOB_NAME).toBe('learning_weekly_analysis');
    expect(jobFailureLogFields(new LearningError('CONFLICT'))).toEqual({
      job: 'learning_weekly_analysis',
      reasonCode: 'CONFLICT',
    });
    expect(jobFailureLogFields('TICK_UNAUTHORIZED')).toEqual({
      job: 'learning_weekly_analysis',
      reasonCode: 'TICK_UNAUTHORIZED',
    });
    expect(requestFailureLogFields('learning_tick', 'TICK_UNAUTHORIZED')).toEqual({
      route: 'learning_tick',
      reasonCode: 'TICK_UNAUTHORIZED',
    });
    expect(requestFailureLogFields('learning_owner_route')).toEqual({
      route: 'learning_owner_route',
      reasonCode: 'INVALID_INPUT',
    });

    // C2 audit input shape: reasonCode inside details, no top-level reasonCode.
    await repo.appendLearningAudit(db, {
      projectId: PROJECT_A,
      actor: 'system',
      action: 'learning.plan_change',
      subjectKind: 'learning_plan_change',
      subjectId: randomUUID(),
      details: { reasonCode: 'CONFLICT', scope: 'offer' },
      occurredAt: FIXED,
    });
    const row = (await auditRows(db, PROJECT_A)).find(
      (entry) => entry.action === 'learning.plan_change',
    );
    expect(Object.prototype.hasOwnProperty.call(row, 'reasonCode')).toBe(false);
    expect((row?.details as Record<string, unknown>)['reasonCode']).toBe('CONFLICT');
  });
});

describe('NFR40 contract addendum, additive wiring, shared hash and module graph', () => {
  it('records the U4/U1 addendum, wires C7 additively, keeps shared hash binding and thresholds unchanged', async () => {
    const contract = readFileSync(
      join(
        process.cwd(),
        'aidlc/spaces/default/intents/261209-ai-digital-business/inception/contract-design/contract-summary.md',
      ),
      'utf8',
    );
    expect(contract).toContain('getApprovalForItem');
    expect(contract).toContain('applyApprovedNicheChange');
    expect(contract).toContain('preview exactly');

    for (const runtimeFile of [
      'src/foundation/brain/runtime.ts',
      'src/foundation/instagram/runtime.ts',
      'src/foundation/commerce/runtime.ts',
    ]) {
      const source = readFileSync(join(process.cwd(), runtimeFile), 'utf8');
      expect(source).toContain('createMetricsVaultPort');
      expect(source).not.toContain('unmeasuredMetricsPort');
    }

    const vitestConfig = readFileSync(join(process.cwd(), 'vitest.config.ts'), 'utf8');
    expect(vitestConfig).toMatch(/lines:\s*80/);
    expect(vitestConfig).toMatch(/statements:\s*80/);
    expect(vitestConfig).toMatch(/functions:\s*80/);
    expect(vitestConfig).toMatch(/branches:\s*75/);

    // Shared hash + exact preview shape binding.
    const preview = {
      proposed: 'New offer',
      current: 'Current offer',
      scope: 'offer',
      evidence: { decisionId: randomUUID(), observed: 'Observed', expected: 'Expected' },
    };
    const hash = reviewContentHash('plan_change', preview);
    expect(hash).toBe(reviewContentHash('plan_change', { ...preview }));
    expect(hash).not.toBe(reviewContentHash('niche_change', preview));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);

    // Migration is additive and touches only learning_* objects.
    const migration = readFileSync(join(process.cwd(), 'drizzle/0012_u7_learning.sql'), 'utf8');
    expect(migration).not.toMatch(/\bDROP\b/i);
    expect(migration).not.toMatch(/DELETE FROM/i);
    for (const table of [
      'learning_metric_fact',
      'learning_metric_daily',
      'learning_playbook_entry',
      'learning_playbook_evidence',
      'learning_weekly_analysis',
      'learning_plan_change',
      'learning_experiment',
    ]) {
      expect(migration).toContain(`CREATE TABLE "${table}"`);
    }
    expect(migration).not.toMatch(/ALTER TABLE "(playbook_entry|weekly_analysis|plan_change|stop_loss_state)"/);

    // Module graph scan: U7 production code touches only learning_* plus typed ports.
    const roots = [join(process.cwd(), 'src/foundation/learning'), join(process.cwd(), 'src/app/api/learning')];
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (entry.endsWith('.ts')) files.push(full);
      }
    };
    roots.forEach(walk);
    expect(files.length).toBeGreaterThanOrEqual(15);
    const bannedPatterns = [
      /instagram_/,
      /commerce_/,
      /\bdecision_record\b/,
      /\breview_item\b/,
      /\bapproval\b.*\.(insert|update|delete)\(/,
      /\.insert\(approvals\)/,
      /\.update\(approvals\)/,
      /\.insert\(reviewItems\)/,
      /\.update\(reviewItems\)/,
      /from ['"][^'"]*\/provider\//,
      /from ['"][^'"]*\/instagram\//,
      /from ['"][^'"]*\/commerce\//,
      /from ['"][^'"]*\/mind\//,
      /from ['"][^'"]*\/shop\//,
      /from ['"][^'"]*\/queue\//,
      /from ['"][^'"]*\/rules\//,
      /from ['"][^'"]*\/clock\//,
      /from ['"][^'"]*\/face\//,
      /fetch\(/,
      /approveItem/,
      /\.delete\(/,
    ];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const pattern of bannedPatterns) {
        expect(pattern.test(source), `${file} matched ${String(pattern)}`).toBe(false);
      }
    }

    // Tick uses the additive U1 project port, not direct U1 table reads; runtime uses U1 owner port.
    const tickSource = readFileSync(
      join(process.cwd(), 'src/foundation/learning/tick.ts'),
      'utf8',
    );
    expect(tickSource).toContain('listLearningTickProjects');
    expect(tickSource).not.toContain('lifecycleStates');
    expect(tickSource).not.toContain('from \'../db/schema\'');
    const runtimeSource = readFileSync(
      join(process.cwd(), 'src/foundation/learning/runtime.ts'),
      'utf8',
    );
    expect(runtimeSource).toContain('findProjectOwnerId');
    expect(runtimeSource).not.toContain('from \'../db/schema\'');

    // Shared-logger redaction: safe closed event keys stay visible; key-named secrets are masked.
    const redacted = redact({
      weekKey: '2026-W50',
      patternKey: 'weak-gate:clicks',
      key: 'sbp_live_value',
      accessKey: 'access-value',
      privateKey: 'private-value',
      'x-api-key': 'header-value',
      encryptionKey: 'enc-value',
      signingKey: 'sign-value',
    });
    expect(redacted['weekKey']).toBe('2026-W50');
    expect(redacted['patternKey']).toBe('weak-gate:clicks');
    for (const secretField of ['key', 'accessKey', 'privateKey', 'x-api-key', 'encryptionKey', 'signingKey']) {
      expect(redacted[secretField]).toBe('[masked]');
    }

    // Deterministic clock/week helper and weekly analysis zero fetch.
    expect(weekKeyFor(FIXED)).toBe('2026-W50');
    expect(files.some((file) => file.includes('tick'))).toBe(true);
    void researchReports;
    void strategies;
  });
});
