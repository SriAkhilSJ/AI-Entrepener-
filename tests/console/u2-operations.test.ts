import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';

import type { Db } from '../../src/db/client';
import { auditEntries } from '../../src/foundation/db/schema';
import { capStates, operationConfirmations, overCapAuthorizations, providerConfigs } from '../../src/foundation/db/u2-schema';
import {
  OperationError,
  confirmOperation,
  consumeOperationConfirmation,
  previewOperation,
  readProviderControls,
  runNow,
  snapshotFingerprint,
  switchProvider,
} from '../../src/foundation/provider/operations';
import { readCapsView } from '../../src/foundation/ledger/caps-view';
import { authorizeOverCap, istDayKey, readCaps, reserve } from '../../src/foundation/ledger/ledger';
import { projectRepo } from '../../src/foundation/project/repo';
import { closeTestDb, openTestDb, NOW } from '../setup';
import { configureProvider, countRows, evaluateProvider } from '../fixtures/u2';
import { freshConsoleDb, type ConsoleFixture } from './helpers';

let db: Db;
let fx: ConsoleFixture;
const spyOnFetch = () =>
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('live fetch forbidden'));
let fetchSpy: ReturnType<typeof spyOnFetch>;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  vi.restoreAllMocks();
  await closeTestDb();
});

beforeEach(async () => {
  fx = await freshConsoleDb(db);
  fetchSpy = spyOnFetch();
  await configureProvider(db, fx.projectId, 'reasoning', [
    { provider: 'prov-fast', model: 'model-fast', estimateMinor: 250 },
  ]);
  await evaluateProvider(db, { capability: 'reasoning', provider: 'prov-fast', score: 0.9 });
});

async function fillCaps(projectId: string = fx.projectId): Promise<void> {
  await db
    .insert(capStates)
    .values([
      {
        scope: 'portfolio',
        projectId: null,
        day: null,
        limitMinor: 50000,
        spentMinor: 50000,
        reservedMinor: 0,
      },
      {
        scope: 'project',
        projectId,
        day: istDayKey(NOW),
        limitMinor: 1000,
        spentMinor: 1000,
        reservedMinor: 0,
      },
    ])
    .onConflictDoNothing();
  await db.execute(
    sql`UPDATE cap_state SET spent_minor = limit_minor, reserved_minor = 0
        WHERE scope = 'portfolio' OR (scope = 'project' AND project_id = ${projectId})`,
  );
}

async function confirmRun(operationRef: string, estimateMinor = 250, extra: { overCapAuthorizationId?: string; targetId?: string } = {}) {
  return confirmOperation(
    db,
    fx.ownerId,
    fx.projectId,
    {
      operationRef,
      kind: 'run',
      estimateMinor,
      note: 'owner confirmed fixture',
      ...extra,
    },
    { now: () => NOW },
  );
}

describe('U2 previewOperation', () => {
  it('maps kind to capability with expected benefit, quality, caps and matching overcap, with zero writes', async () => {
    const before = {
      confirmations: await countRows(db, 'operation_confirmation'),
      jobs: await countRows(db, 'job'),
      reservations: await countRows(db, 'reservation'),
    };
    const preview = await previewOperation(
      db,
      fx.ownerId,
      fx.projectId,
      { kind: 'run', operationRef: 'preview-1' },
      { now: () => NOW },
    );
    expect(preview.provider).toBe('prov-fast');
    expect(preview.model).toBe('model-fast');
    expect(preview.capability).toBe('reasoning');
    expect(preview.estimatedCostMinor).toBe(250);
    expect(preview.expectedBenefit).toMatch(/drafts/i);
    expect(preview.qualityEvaluation.score).toBe(0.9);
    expect(preview.withinCap).toBe(true);
    expect(preview.overCapRequired).toBe(false);
    expect(preview.operationRef).toBe('preview-1');
    expect(await countRows(db, 'operation_confirmation')).toBe(before.confirmations);
    expect(await countRows(db, 'job')).toBe(before.jobs);
    expect(await countRows(db, 'reservation')).toBe(before.reservations);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('includes matching active overcap metadata when cap is reached', async () => {
    await fillCaps();
    const auth = await authorizeOverCap(db, fx.projectId, 'preview-over', 250, { now: () => NOW });
    const preview = await previewOperation(
      db,
      fx.ownerId,
      fx.projectId,
      { kind: 'run', operationRef: 'preview-over' },
      { now: () => NOW },
    );
    expect(preview.withinCap).toBe(false);
    expect(preview.overCapRequired).toBe(true);
    expect(preview.capImpact.cap).not.toBeNull();
    expect(preview.overCapAuthorization).toMatchObject({
      authorizationId: auth.authorizationId,
      operationRef: 'preview-over',
      amountMinor: 250,
    });
  });

  it('refuses with a plain OperationError when no provider is configured', async () => {
    await expect(
      previewOperation(db, fx.ownerId, fx.projectId, { kind: 'research', operationRef: 'p1' }),
    ).rejects.toMatchObject({ code: 'NO_PROVIDER_CONFIGURED' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('U2 confirmOperation and snapshot binding', () => {
  it('stores an immutable snapshot with deterministic fingerprint and OPERATION_CONFIRMED audit without the note', async () => {
    const note = 'private note value should not reach audit';
    const result = await confirmOperation(
      db,
      fx.ownerId,
      fx.projectId,
      { operationRef: 'confirm-1', kind: 'run', estimateMinor: 250, note },
      { now: () => NOW },
    );
    expect(result.authorizationRef).toMatch(/^[0-9a-f-]{36}$/);
    expect(result.snapshot).toMatchObject({
      projectId: fx.projectId,
      operationRef: 'confirm-1',
      kind: 'run',
      capability: 'reasoning',
      provider: 'prov-fast',
      model: 'model-fast',
      estimateMinor: 250,
    });
    expect(result.snapshotFingerprint).toBe(snapshotFingerprint(result.snapshot));
    expect(result.snapshotFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(result.expiresAt).toBe(new Date(NOW.getTime() + 15 * 60 * 1000).toISOString());
    const [stored] = await db
      .select()
      .from(operationConfirmations)
      .where(eq(operationConfirmations.authorizationRef, result.authorizationRef));
    expect(stored?.expectedBenefit).toContain('drafts');
    expect(stored?.note).toBe(note);
    const audits = await db
      .select()
      .from(auditEntries)
      .where(eq(auditEntries.action, 'OPERATION_CONFIRMED'));
    expect(audits).toHaveLength(1);
    expect(audits[0]?.subjectKind).toBe('operation_confirmation');
    expect(audits[0]?.subjectId).toBe(result.authorizationRef);
    const details = audits[0]?.details ?? {};
    expect(details).toMatchObject({
      authorizationRef: result.authorizationRef,
      operationRef: 'confirm-1',
      kind: 'run',
      capability: 'reasoning',
      provider: 'prov-fast',
      model: 'model-fast',
      estimateMinor: 250,
      snapshotFingerprint: result.snapshotFingerprint,
    });
    expect(details).not.toHaveProperty('note');
    expect(JSON.stringify(details)).not.toContain(note);
  });

  it('refuses a stale estimate with ESTIMATE_STALE and writes nothing', async () => {
    await expect(
      confirmOperation(db, fx.ownerId, fx.projectId, {
        operationRef: 'confirm-stale',
        kind: 'run',
        estimateMinor: 999,
        note: 'n',
      }),
    ).rejects.toMatchObject({ code: 'ESTIMATE_STALE' });
    expect(await countRows(db, 'operation_confirmation')).toBe(0);
  });

  it('requires a matching overcap authorization at cap and refuses mismatched, expired, consumed or foreign ids', async () => {
    await fillCaps();
    await expect(confirmRun('cap-op', 250)).rejects.toMatchObject({ code: 'CAP_REACHED' });
    const matching = await authorizeOverCap(db, fx.projectId, 'cap-op', 250, { now: () => NOW });
    const confirmed = await confirmRun('cap-op', 250, {
      overCapAuthorizationId: matching.authorizationId,
    });
    expect(confirmed.snapshot.overCapAuthorizationId).toBe(matching.authorizationId);

    // opRef mismatch
    const otherOp = await authorizeOverCap(db, fx.projectId, 'other-op', 250, { now: () => NOW });
    await expect(
      confirmRun('cap-op-2', 250, { overCapAuthorizationId: otherOp.authorizationId }),
    ).rejects.toMatchObject({ code: 'OVER_CAP_NOT_AUTHORIZED' });
    // amount mismatch
    const otherAmount = await authorizeOverCap(db, fx.projectId, 'cap-op-3', 500, { now: () => NOW });
    await expect(
      confirmRun('cap-op-3', 250, { overCapAuthorizationId: otherAmount.authorizationId }),
    ).rejects.toMatchObject({ code: 'OVER_CAP_NOT_AUTHORIZED' });
    // expired
    const expired = await authorizeOverCap(db, fx.projectId, 'cap-op-4', 250, {
      now: () => new Date(NOW.getTime() - 16 * 60 * 1000),
    });
    await expect(
      confirmRun('cap-op-4', 250, { overCapAuthorizationId: expired.authorizationId }),
    ).rejects.toMatchObject({ code: 'OVER_CAP_NOT_AUTHORIZED' });
    // consumed
    const consumed = await authorizeOverCap(db, fx.projectId, 'cap-op-5', 250, { now: () => NOW });
    await db
      .update(overCapAuthorizations)
      .set({ consumedAt: NOW })
      .where(eq(overCapAuthorizations.authorizationId, consumed.authorizationId));
    await expect(
      confirmRun('cap-op-5', 250, { overCapAuthorizationId: consumed.authorizationId }),
    ).rejects.toMatchObject({ code: 'OVER_CAP_NOT_AUTHORIZED' });
    // foreign project
    const foreign = await authorizeOverCap(db, fx.secondProjectId, 'cap-op-6', 250, { now: () => NOW });
    await expect(
      confirmRun('cap-op-6', 250, { overCapAuthorizationId: foreign.authorizationId }),
    ).rejects.toMatchObject({ code: 'OVER_CAP_NOT_AUTHORIZED' });
  });

  it('rejects an unrelated overcap id even when the operation is within cap', async () => {
    const other = await authorizeOverCap(db, fx.projectId, 'unrelated-op', 250, { now: () => NOW });
    await expect(
      confirmRun('within-cap-op', 250, { overCapAuthorizationId: other.authorizationId }),
    ).rejects.toMatchObject({ code: 'OVER_CAP_NOT_AUTHORIZED' });
  });

  it('rolls back the confirmation when the audit append fails', async () => {
    const auditSpy = vi
      .spyOn(await import('../../src/foundation/audit/writer'), 'appendAudit')
      .mockRejectedValueOnce(new Error('audit down'));
    await expect(confirmRun('rollback-op')).rejects.toThrow('audit down');
    auditSpy.mockRestore();
    const rows = await db.query.operationConfirmations.findMany();
    expect(rows).toHaveLength(0);
  });
});

describe('U2 consumeOperationConfirmation', () => {
  it('validates ref/project/opRef/kind/estimate and is single-use', async () => {
    const confirmed = await confirmRun('consume-1');
    await expect(
      consumeOperationConfirmation(db, fx.ownerId, fx.projectId, {
        authorizationRef: confirmed.authorizationRef,
        operationRef: 'different-op',
        kind: 'run',
        estimateMinor: 250,
      }),
    ).rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' });
    await expect(
      consumeOperationConfirmation(db, fx.secondOwnerId, fx.projectId, {
        authorizationRef: confirmed.authorizationRef,
        operationRef: 'consume-1',
        kind: 'run',
        estimateMinor: 250,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      consumeOperationConfirmation(db, fx.ownerId, fx.projectId, {
        authorizationRef: confirmed.authorizationRef,
        operationRef: 'consume-1',
        kind: 'render',
        estimateMinor: 250,
      }),
    ).rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' });
    await expect(
      consumeOperationConfirmation(db, fx.ownerId, fx.projectId, {
        authorizationRef: confirmed.authorizationRef,
        operationRef: 'consume-1',
        kind: 'run',
        estimateMinor: 999,
      }),
    ).rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' });
    const consumed = await consumeOperationConfirmation(
      db,
      fx.ownerId,
      fx.projectId,
      {
        authorizationRef: confirmed.authorizationRef,
        operationRef: 'consume-1',
        kind: 'run',
        estimateMinor: 250,
      },
      { now: () => NOW },
    );
    expect(consumed.snapshotFingerprint).toBe(confirmed.snapshotFingerprint);
    expect(consumed.snapshot.provider).toBe('prov-fast');
    await expect(
      consumeOperationConfirmation(db, fx.ownerId, fx.projectId, {
        authorizationRef: confirmed.authorizationRef,
        operationRef: 'consume-1',
        kind: 'run',
        estimateMinor: 250,
      }),
    ).rejects.toMatchObject({ code: 'CONFIRMATION_CONSUMED' });
  });

  it('refuses an expired confirmation', async () => {
    const confirmed = await confirmRun('expire-1');
    await expect(
      consumeOperationConfirmation(
        db,
        fx.ownerId,
        fx.projectId,
        {
          authorizationRef: confirmed.authorizationRef,
          operationRef: 'expire-1',
          kind: 'run',
          estimateMinor: 250,
        },
        { now: () => new Date(NOW.getTime() + 16 * 60 * 1000) },
      ),
    ).rejects.toMatchObject({ code: 'CONFIRMATION_EXPIRED' });
  });

  it('re-previews and refuses CONFIRMATION_STALE when provider, model, quality or estimate changed', async () => {
    const confirmed = await confirmRun('stale-1');
    await configureProvider(db, fx.projectId, 'reasoning', [
      { provider: 'prov-fast', model: 'model-fast', estimateMinor: 300 },
    ]);
    await expect(
      consumeOperationConfirmation(
        db,
        fx.ownerId,
        fx.projectId,
        {
          authorizationRef: confirmed.authorizationRef,
          operationRef: 'stale-1',
          kind: 'run',
          estimateMinor: 250,
        },
        { now: () => NOW },
      ),
    ).rejects.toMatchObject({ code: 'CONFIRMATION_STALE' });
  });

  it('refuses CONFIRMATION_STALE when the quality evaluation changed after confirm', async () => {
    const confirmed = await confirmRun('stale-q');
    await evaluateProvider(db, {
      capability: 'reasoning',
      provider: 'prov-fast',
      score: 0.5,
      basis: 're-evaluated lower',
      evaluatedAt: new Date(NOW.getTime() - 1000),
      expiresAt: new Date(NOW.getTime() + 10 * 24 * 60 * 60 * 1000),
    });
    await expect(
      consumeOperationConfirmation(
        db,
        fx.ownerId,
        fx.projectId,
        {
          authorizationRef: confirmed.authorizationRef,
          operationRef: 'stale-q',
          kind: 'run',
          estimateMinor: 250,
        },
        { now: () => NOW },
      ),
    ).rejects.toMatchObject({ code: 'CONFIRMATION_STALE' });
  });
});

describe('U2 runNow manual-only', () => {
  it('consumes the confirmation, reserves, enqueues a run.manual job with snapshot and audits run.started', async () => {
    const confirmed = await confirmRun('run-1');
    const result = await runNow(
      db,
      fx.ownerId,
      fx.projectId,
      { operationRef: 'run-1', estimateMinor: 250, authorizationRef: confirmed.authorizationRef },
      { now: () => NOW },
    );
    expect(result.started).toBe(true);
    expect(result.jobId).toMatch(/^[0-9a-f-]{36}$/);
    expect(result.reservationId).toMatch(/^[0-9a-f-]{36}$/);
    const [row] = await db
      .select()
      .from(operationConfirmations)
      .where(eq(operationConfirmations.authorizationRef, confirmed.authorizationRef));
    expect(row?.consumedAt).not.toBeNull();
    const jobs = await db.query.jobs.findMany();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.kind).toBe('run.manual');
    expect(jobs[0]?.payload).toMatchObject({
      operationRef: 'run-1',
      estimateMinor: 250,
      snapshotFingerprint: confirmed.snapshotFingerprint,
      reservationId: result.reservationId,
    });
    expect((jobs[0]?.payload['snapshot'] as Record<string, unknown>)['provider']).toBe('prov-fast');
    const audits = await db
      .select()
      .from(auditEntries)
      .where(eq(auditEntries.action, 'run.started'));
    expect(audits).toHaveLength(1);
    expect(audits[0]?.details).toMatchObject({
      jobId: result.jobId,
      operationRef: 'run-1',
      snapshotFingerprint: confirmed.snapshotFingerprint,
      reservationId: result.reservationId,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses a paused project without consuming the confirmation or creating a job', async () => {
    const repo = projectRepo(fx.ownerId, { db, now: () => NOW });
    await repo.setLifecycle(fx.projectId as never, 'Active', '');
    await repo.setLifecycle(fx.projectId as never, 'Paused', 'fixture pause');
    const confirmed = await confirmRun('run-paused');
    await expect(
      runNow(
        db,
        fx.ownerId,
        fx.projectId,
        { operationRef: 'run-paused', estimateMinor: 250, authorizationRef: confirmed.authorizationRef },
        { now: () => NOW },
      ),
    ).rejects.toMatchObject({ code: 'PROJECT_PAUSED' });
    const [row] = await db
      .select()
      .from(operationConfirmations)
      .where(eq(operationConfirmations.authorizationRef, confirmed.authorizationRef));
    expect(row?.consumedAt).toBeNull();
    expect(await countRows(db, 'job')).toBe(0);
  });

  it('refuses an in-flight manual run without consuming the confirmation', async () => {
    const confirmed = await confirmRun('run-inflight');
    await db.execute(sql`
      INSERT INTO job (project_id, kind, status, attempt, payload)
      VALUES (${fx.projectId}, 'run.manual', 'queued', 1, '{}'::jsonb)
    `);
    await expect(
      runNow(
        db,
        fx.ownerId,
        fx.projectId,
        { operationRef: 'run-inflight', estimateMinor: 250, authorizationRef: confirmed.authorizationRef },
        { now: () => NOW },
      ),
    ).rejects.toMatchObject({ code: 'RUN_IN_FLIGHT' });
    const [row] = await db
      .select()
      .from(operationConfirmations)
      .where(eq(operationConfirmations.authorizationRef, confirmed.authorizationRef));
    expect(row?.consumedAt).toBeNull();
  });

  it('rate-limits one manual run per minute without consuming the second confirmation', async () => {
    const first = await confirmRun('run-rate-1');
    await runNow(
      db,
      fx.ownerId,
      fx.projectId,
      { operationRef: 'run-rate-1', estimateMinor: 250, authorizationRef: first.authorizationRef },
      { now: () => NOW },
    );
    await db.execute(sql`UPDATE job SET status = 'succeeded', finished_at = ${NOW}`);
    const second = await confirmRun('run-rate-2');
    await expect(
      runNow(
        db,
        fx.ownerId,
        fx.projectId,
        { operationRef: 'run-rate-2', estimateMinor: 250, authorizationRef: second.authorizationRef },
        { now: () => new Date(NOW.getTime() + 30_000) },
      ),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    const [row] = await db
      .select()
      .from(operationConfirmations)
      .where(eq(operationConfirmations.authorizationRef, second.authorizationRef));
    expect(row?.consumedAt).toBeNull();
  });

  it('refuses when the cap is reached without consuming the confirmation', async () => {
    const confirmed = await confirmRun('run-cap');
    await fillCaps();
    await expect(
      runNow(
        db,
        fx.ownerId,
        fx.projectId,
        { operationRef: 'run-cap', estimateMinor: 250, authorizationRef: confirmed.authorizationRef },
        { now: () => NOW },
      ),
    ).rejects.toMatchObject({ code: 'CAP_REACHED' });
    const [row] = await db
      .select()
      .from(operationConfirmations)
      .where(eq(operationConfirmations.authorizationRef, confirmed.authorizationRef));
    expect(row?.consumedAt).toBeNull();
    const activeJobs = await db.execute(sql`SELECT count(*)::int AS c FROM job WHERE kind = 'run.manual'`);
    expect((activeJobs as unknown as { rows: Array<{ c: number }> }).rows[0]?.c).toBe(0);
  });
});

describe('U2 readProviderControls / switchProvider', () => {
  it('readProviderControls exposes provider groups without keys or secrets', async () => {
    const controls = await readProviderControls(db, fx.ownerId, fx.projectId, { now: () => NOW });
    expect(controls.groups).toHaveLength(1);
    expect(controls.groups[0]?.current?.provider).toBe('prov-fast');
    expect(controls.groups[0]?.evaluations[0]).toMatchObject({
      provider: 'prov-fast',
      score: 0.9,
      fresh: true,
    });
    const json = JSON.stringify(controls);
    expect(json.toLowerCase()).not.toContain('api_key');
    expect(json.toLowerCase()).not.toContain('secret');
  });

  it('requires fresh evaluation, refuses a below-target provider leaving order unchanged, and reorders on success with audit', async () => {
    await configureProvider(db, fx.projectId, 'reasoning', [
      { provider: 'prov-fast', model: 'model-fast', estimateMinor: 250 },
      { provider: 'prov-slow', model: 'model-slow', estimateMinor: 250 },
    ]);
    await expect(
      switchProvider(db, fx.ownerId, fx.projectId, { capability: 'reasoning', provider: 'prov-slow' }, { now: () => NOW }),
    ).rejects.toMatchObject({ code: 'QUALITY_EVALUATION_REQUIRED' });

    await evaluateProvider(db, { capability: 'reasoning', provider: 'prov-slow', score: 0.5 });
    await expect(
      switchProvider(db, fx.ownerId, fx.projectId, { capability: 'reasoning', provider: 'prov-slow' }, { now: () => NOW }),
    ).rejects.toMatchObject({ code: 'QUALITY_BELOW_TARGET' });
    const controls = await readProviderControls(db, fx.ownerId, fx.projectId, { now: () => NOW });
    expect(controls.groups[0]?.entries.map((e) => e.provider)).toEqual(['prov-fast', 'prov-slow']);

    await evaluateProvider(db, {
      capability: 'reasoning',
      provider: 'prov-slow',
      score: 0.9,
      evaluatedAt: new Date(NOW.getTime() - 1000),
    });
    const switched = await switchProvider(
      db,
      fx.ownerId,
      fx.projectId,
      { capability: 'reasoning', provider: 'prov-slow' },
      { now: () => NOW },
    );
    expect(switched.groups[0]?.entries.map((e) => e.provider)).toEqual(['prov-slow', 'prov-fast']);
    const audits = await db
      .select()
      .from(auditEntries)
      .where(eq(auditEntries.action, 'PROVIDER_SWITCHED'));
    expect(audits).toHaveLength(1);
    expect(audits[0]?.details).toMatchObject({
      capability: 'reasoning',
      from: 'prov-fast',
      to: 'prov-slow',
      score: 0.9,
    });
  });

  it('refuses unknown provider and foreign project', async () => {
    await expect(
      switchProvider(db, fx.ownerId, fx.projectId, { capability: 'reasoning', provider: 'nope' }, { now: () => NOW }),
    ).rejects.toMatchObject({ code: 'PROVIDER_NOT_CONFIGURED' });
    await expect(
      switchProvider(db, fx.secondOwnerId, fx.projectId, { capability: 'reasoning', provider: 'prov-fast' }, { now: () => NOW }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('a provider switch after confirm makes the confirmation stale on consume', async () => {
    await configureProvider(db, fx.projectId, 'reasoning', [
      { provider: 'prov-fast', model: 'model-fast', estimateMinor: 250 },
      { provider: 'prov-slow', model: 'model-slow', estimateMinor: 250 },
    ]);
    await evaluateProvider(db, {
      capability: 'reasoning',
      provider: 'prov-slow',
      score: 0.9,
      evaluatedAt: new Date(NOW.getTime() - 1000),
    });
    const confirmed = await confirmRun('switch-stale');
    expect(confirmed.snapshot.provider).toBe('prov-fast');
    await switchProvider(db, fx.ownerId, fx.projectId, { capability: 'reasoning', provider: 'prov-slow' }, { now: () => NOW });
    await expect(
      consumeOperationConfirmation(
        db,
        fx.ownerId,
        fx.projectId,
        {
          authorizationRef: confirmed.authorizationRef,
          operationRef: 'switch-stale',
          kind: 'run',
          estimateMinor: 250,
        },
        { now: () => NOW },
      ),
    ).rejects.toMatchObject({ code: 'CONFIRMATION_STALE' });
  });
});

describe('U2 readCapsView and expired overcap enforcement', () => {
  it('lists Active / Consumed / Expired states read-only and refuses an expired overcap in ledger reserve', async () => {
    const active = await authorizeOverCap(db, fx.projectId, 'vc-active', 250, { now: () => NOW });
    const consumed = await authorizeOverCap(db, fx.projectId, 'vc-consumed', 250, { now: () => NOW });
    await db
      .update(overCapAuthorizations)
      .set({ consumedAt: NOW })
      .where(eq(overCapAuthorizations.authorizationId, consumed.authorizationId));
    const expired = await authorizeOverCap(db, fx.projectId, 'vc-expired', 250, {
      now: () => new Date(NOW.getTime() - 16 * 60 * 1000),
    });
    const beforeConfirmations = await countRows(db, 'operation_confirmation');
    const view = await readCapsView(db, fx.ownerId, fx.projectId, { now: () => NOW });
    const byId = new Map(view.pendingOverCap.map((p) => [p.authorizationId, p]));
    expect(byId.get(active.authorizationId)?.state).toBe('Active');
    expect(byId.get(consumed.authorizationId)?.state).toBe('Consumed');
    expect(byId.get(expired.authorizationId)?.state).toBe('Expired');
    expect(view.pendingOverCap.every((p) => p.owner === 'Owner')).toBe(true);
    expect(view.caps.portfolio.limitMinor).toBe(50000);
    expect(await countRows(db, 'operation_confirmation')).toBe(beforeConfirmations);

    await fillCaps();
    await expect(
      reserve(
        db,
        fx.projectId,
        250,
        'vc-expired',
        new Date(NOW.getTime() + 10 * 60 * 1000),
        {
          authorizationId: expired.authorizationId,
          requireAuthorization: true,
          now: () => NOW,
        },
      ),
    ).rejects.toMatchObject({ code: 'OVER_CAP_NOT_AUTHORIZED' });
    await expect(
      readCapsView(db, fx.secondOwnerId, fx.projectId, { now: () => NOW }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
