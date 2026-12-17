import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql, eq } from 'drizzle-orm';

import type { Db } from '../../src/db/client';
import { auditEntries } from '../../src/foundation/db/schema';
import { overCapAuthorizations } from '../../src/foundation/db/u2-schema';
import {
  confirmOperation,
  consumeOperationConfirmation,
  previewOperation,
  runNow,
  type OperationSnapshot,
} from '../../src/foundation/provider/operations';
import { authorizeOverCap, istDayKey, readCaps } from '../../src/foundation/ledger/ledger';
import { createProviderHub } from '../../src/foundation/provider/hub';
import type { ProviderClient } from '../../src/foundation/provider/types';
import { runResearch } from '../../src/foundation/brain/researchDesk';
import { closeTestDb, openTestDb, NOW } from '../setup';
import { configureProvider, countRows, evaluateProvider } from '../fixtures/u2';
import { freshConsoleDb, type ConsoleFixture } from './helpers';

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
  await configureProvider(db, fx.projectId, 'reasoning', [
    { provider: 'prov-fast', model: 'model-fast', estimateMinor: 250 },
  ]);
  await evaluateProvider(db, { capability: 'reasoning', provider: 'prov-fast', score: 0.9 });
});

async function fillCaps(): Promise<void> {
  await db
    .insert(await import('../../src/foundation/db/u2-schema').then((m) => m.capStates))
    .values([
      { scope: 'portfolio', projectId: null, day: null, limitMinor: 50000, spentMinor: 50000, reservedMinor: 0 },
      {
        scope: 'project',
        projectId: fx.projectId,
        day: istDayKey(NOW),
        limitMinor: 1000,
        spentMinor: 0,
        reservedMinor: 0,
      },
    ])
    .onConflictDoNothing();
  await db.execute(
    sql`UPDATE cap_state SET spent_minor = limit_minor, reserved_minor = 0 WHERE scope = 'portfolio'`,
  );
}

describe('U2 over-cap execution integration', () => {
  it('authorizes one exact overcap operation, confirms it, then runNow reserves and consumes it exactly once', async () => {
    await fillCaps();
    const auth = await authorizeOverCap(db, fx.projectId, 'over-run-1', 250, { now: () => NOW });
    expect(auth.expiresAt).toBe(new Date(NOW.getTime() + 15 * 60 * 1000).toISOString());

    const preview = await previewOperation(
      db,
      fx.ownerId,
      fx.projectId,
      { kind: 'run', operationRef: 'over-run-1' },
      { now: () => NOW },
    );
    expect(preview.withinCap).toBe(false);
    expect(preview.overCapAuthorization?.authorizationId).toBe(auth.authorizationId);

    const confirmed = await confirmOperation(
      db,
      fx.ownerId,
      fx.projectId,
      {
        operationRef: 'over-run-1',
        kind: 'run',
        estimateMinor: 250,
        note: 'one over cap operation',
        overCapAuthorizationId: auth.authorizationId,
      },
      { now: () => NOW },
    );
    expect(confirmed.snapshot.overCapAuthorizationId).toBe(auth.authorizationId);

    const result = await runNow(
      db,
      fx.ownerId,
      fx.projectId,
      { operationRef: 'over-run-1', estimateMinor: 250, authorizationRef: confirmed.authorizationRef },
      { now: () => NOW },
    );
    expect(result.started).toBe(true);

    const [authRow] = await db
      .select()
      .from(overCapAuthorizations)
      .where(eq(overCapAuthorizations.authorizationId, auth.authorizationId));
    expect(authRow?.consumedAt).not.toBeNull();
    const authorizedAudits = await db
      .select()
      .from(auditEntries)
      .where(eq(auditEntries.action, 'OVER_CAP_AUTHORIZED'));
    expect(authorizedAudits).toHaveLength(1);
    expect(authorizedAudits[0]?.subjectId).toBe('over-run-1');

    const caps = await readCaps(db, fx.projectId, { now: () => NOW });
    expect(caps.portfolio.limitMinor).toBe(50000);
    expect(caps.projectDaily.limitMinor).toBe(1000);
    expect(caps.portfolio.spentMinor).toBe(50000);
    expect(caps.portfolio.reservedMinor).toBe(250);
    expect(await countRows(db, 'reservation')).toBe(1);
    expect(await countRows(db, 'job')).toBe(1);

    // A replay with the same confirmation/overcap is refused and creates nothing new.
    await db.execute(sql`UPDATE job SET status = 'succeeded', finished_at = ${NOW}`);
    await expect(
      runNow(
        db,
        fx.ownerId,
        fx.projectId,
        { operationRef: 'over-run-1', estimateMinor: 250, authorizationRef: confirmed.authorizationRef },
        { now: () => new Date(NOW.getTime() + 61_000) },
      ),
    ).rejects.toMatchObject({ code: 'CONFIRMATION_CONSUMED' });
    expect(await countRows(db, 'job')).toBe(1);
  });

  it('refuses a second operation reusing the consumed overcap authorization before any reservation', async () => {
    await fillCaps();
    const auth = await authorizeOverCap(db, fx.projectId, 'over-run-2', 250, { now: () => NOW });
    const confirmed = await confirmOperation(
      db,
      fx.ownerId,
      fx.projectId,
      {
        operationRef: 'over-run-2',
        kind: 'run',
        estimateMinor: 250,
        note: 'one operation',
        overCapAuthorizationId: auth.authorizationId,
      },
      { now: () => NOW },
    );
    await runNow(
      db,
      fx.ownerId,
      fx.projectId,
      { operationRef: 'over-run-2', estimateMinor: 250, authorizationRef: confirmed.authorizationRef },
      { now: () => NOW },
    );
    const consumed = await consumeOperationConfirmation(
      db,
      fx.ownerId,
      fx.projectId,
      {
        authorizationRef: confirmed.authorizationRef,
        operationRef: 'over-run-2',
        kind: 'run',
        estimateMinor: 250,
      },
    ).catch((e: unknown) => e);
    expect((consumed as { code?: string }).code).toBe('CONFIRMATION_CONSUMED');
    await expect(
      confirmOperation(
        db,
        fx.ownerId,
        fx.projectId,
        {
          operationRef: 'over-run-2',
          kind: 'run',
          estimateMinor: 250,
          note: 'reuse',
          overCapAuthorizationId: auth.authorizationId,
        },
        { now: () => NOW },
      ),
    ).rejects.toMatchObject({ code: 'OVER_CAP_NOT_AUTHORIZED' });
    expect(await countRows(db, 'job')).toBe(1);
    expect(await countRows(db, 'reservation')).toBe(1);
  });

  it('refuses an expired overcap authorization before any reservation or job', async () => {
    await fillCaps();
    const auth = await authorizeOverCap(db, fx.projectId, 'over-expired', 250, {
      now: () => new Date(NOW.getTime() - 16 * 60 * 1000),
    });
    await expect(
      confirmOperation(
        db,
        fx.ownerId,
        fx.projectId,
        {
          operationRef: 'over-expired',
          kind: 'run',
          estimateMinor: 250,
          note: 'expired',
          overCapAuthorizationId: auth.authorizationId,
        },
        { now: () => NOW },
      ),
    ).rejects.toMatchObject({ code: 'OVER_CAP_NOT_AUTHORIZED' });
    expect(await countRows(db, 'job')).toBe(0);
    expect(await countRows(db, 'reservation')).toBe(0);
  });

  it('refuses mismatched opRef, amount or foreign project overcap ids', async () => {
    await fillCaps();
    const auth = await authorizeOverCap(db, fx.projectId, 'op-exact', 250, { now: () => NOW });
    const wrongAmount = await authorizeOverCap(db, fx.projectId, 'op-amount', 500, { now: () => NOW });
    for (const [op, overcapId] of [
      ['op-other', auth.authorizationId],
      ['op-amount', wrongAmount.authorizationId],
    ] as const) {
      await expect(
        confirmOperation(
          db,
          fx.ownerId,
          fx.projectId,
          {
            operationRef: op,
            kind: 'run',
            estimateMinor: 250,
            note: 'mismatch',
            overCapAuthorizationId: overcapId,
          },
          { now: () => NOW },
        ),
      ).rejects.toMatchObject({ code: 'OVER_CAP_NOT_AUTHORIZED' });
    }
    const foreign = await authorizeOverCap(db, fx.secondProjectId, 'over-foreign', 250, { now: () => NOW });
    await expect(
      confirmOperation(
        db,
        fx.ownerId,
        fx.projectId,
        {
          operationRef: 'over-foreign',
          kind: 'run',
          estimateMinor: 250,
          note: 'foreign',
          overCapAuthorizationId: foreign.authorizationId,
        },
        { now: () => NOW },
      ),
    ).rejects.toMatchObject({ code: 'OVER_CAP_NOT_AUTHORIZED' });
    expect(await countRows(db, 'job')).toBe(0);
    expect(await countRows(db, 'reservation')).toBe(0);
  });

  it('provider hub uses the confirmed snapshot provider/model and refuses a stale selection before provider dispatch', async () => {
    const confirmed = await confirmOperation(
      db,
      fx.ownerId,
      fx.projectId,
      { operationRef: 'hub-op-1', kind: 'run', estimateMinor: 250, note: 'hub ok' },
      { now: () => NOW },
    );
    const calls: Array<{ provider: string; model: string }> = [];
    const stub: ProviderClient = {
      provider: 'prov-fast',
      supportsHardLimit: true,
      async call(req) {
        calls.push({ provider: req.provider, model: req.model });
        return { output: { ok: true }, costActualMinor: 100, provider: req.provider, model: req.model, usage: {} };
      },
    };
    const hub = createProviderHub({
      db,
      now: () => NOW,
      clients: { 'prov-fast': stub },
      getProviderKey: async () => 'fake-provider-key',
    });
    const response = await hub.complete({
      projectId: fx.projectId,
      capability: 'reasoning',
      operationRef: confirmed.operationRef,
      qualityTarget: 'best',
      costCeilingMinor: 250,
      input: { hello: true },
      confirmedOperation: confirmed.snapshot as OperationSnapshot,
    });
    expect(response.provider).toBe('prov-fast');
    expect(response.model).toBe('model-fast');
    expect(calls).toEqual([{ provider: 'prov-fast', model: 'model-fast' }]);

    // Change the selection after confirm: hub refuses before any client call.
    await configureProvider(db, fx.projectId, 'reasoning', [
      { provider: 'prov-fast', model: 'model-fast-v2', estimateMinor: 250 },
    ]);
    await expect(
      hub.complete({
        projectId: fx.projectId,
        capability: 'reasoning',
        operationRef: 'hub-op-2',
        qualityTarget: 'best',
        costCeilingMinor: 250,
        input: { hello: true },
        confirmedOperation: confirmed.snapshot,
      }),
    ).rejects.toMatchObject({ code: 'CONFIRMATION_STALE' });
    expect(calls).toHaveLength(1);
  });

  it('binds a confirmed over-cap research authorization to its base operationRef so the first real research reservation dispatches once', async () => {
    await fillCaps();
    await configureProvider(db, fx.projectId, 'search', [
      { provider: 'prov-search', model: 'model-search', estimateMinor: 100 },
    ]);
    await evaluateProvider(db, { capability: 'search', provider: 'prov-search', score: 0.9 });
    const baseRef = 'over-research-1';
    const auth = await authorizeOverCap(db, fx.projectId, baseRef, 100, { now: () => NOW });
    expect(auth.expiresAt).toBe(new Date(NOW.getTime() + 15 * 60 * 1000).toISOString());
    const confirmed = await confirmOperation(
      db,
      fx.ownerId,
      fx.projectId,
      {
        operationRef: baseRef,
        kind: 'research',
        estimateMinor: 100,
        note: 'one over cap research',
        overCapAuthorizationId: auth.authorizationId,
      },
      { now: () => NOW },
    );
    expect(confirmed.snapshot.operationRef).toBe(baseRef);
    expect(confirmed.snapshot.overCapAuthorizationId).toBe(auth.authorizationId);

    const dispatched: string[] = [];
    const stub: ProviderClient = {
      provider: 'prov-search',
      supportsHardLimit: true,
      async call(req) {
        dispatched.push(req.operationRef);
        return {
          output: { results: [] },
          costActualMinor: 10,
          provider: req.provider,
          model: req.model,
          usage: {},
        };
      },
    };
    const hub = createProviderHub({
      db,
      now: () => NOW,
      clients: { 'prov-search': stub },
      getProviderKey: async () => 'fake-provider-key',
    });
    await runResearch(
      db,
      fx.projectId,
      hub,
      { niche: 'Fixture overcap research' },
      { now: () => NOW, confirmedOperation: confirmed.snapshot, costCeilingMinor: 100 },
    );

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.startsWith(`${baseRef}:search:`)).toBe(true);
    expect(await countRows(db, 'reservation')).toBe(1);
    const [authRow] = await db
      .select()
      .from(overCapAuthorizations)
      .where(eq(overCapAuthorizations.authorizationId, auth.authorizationId));
    expect(authRow?.consumedAt).not.toBeNull();
    const audits = (await db.select().from(auditEntries))
      .filter((row) => row.action === 'OVER_CAP_AUTHORIZED');
    expect(audits).toHaveLength(1);
    expect(audits[0]?.subjectId).toBe(baseRef);
    const caps = await readCaps(db, fx.projectId, { now: () => NOW });
    expect(caps.portfolio.spentMinor).toBeGreaterThan(50000);
    expect(caps.portfolio.limitMinor).toBe(50000);
  });
});
