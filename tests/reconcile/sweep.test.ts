import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { createLogger } from '../../src/shared/logger';
import { istDayKey, release, reserve } from '../../src/foundation/ledger/ledger';
import {
  createReconciler,
  recordedUsageReader,
  sweepReconcile,
  type UsageReadOperation,
  type UsageReadResult,
  type UsageReader,
} from '../../src/foundation/reconcile/sweep';
import {
  capStates,
  moneyExceptions,
  operations,
  opsHolds,
  reservations,
  settlements,
} from '../../src/foundation/db/u2-schema';
import { DAY_MS, MINUTE_MS, NOW, PROJECT_A, seedU2 } from '../fixtures/u2';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await seedU2(db);
});

/** reasoning: 120 s × (2 + 1) + 10 min = 960 s */
const REVISION_MS = (120 * 3 + 10 * 60) * 1_000;
const at = (ms: number) => new Date(NOW.getTime() + ms);

function stubUsageReader(
  handler: UsageReadResult | ((operation: UsageReadOperation) => UsageReadResult | Promise<UsageReadResult>),
): UsageReader & { calls: UsageReadOperation[] } {
  const calls: UsageReadOperation[] = [];
  return {
    calls,
    async read(operation) {
      calls.push(operation);
      return typeof handler === 'function' ? handler(operation) : handler;
    },
  };
}

async function caps(projectId: string) {
  const rows = await db.select().from(capStates);
  return {
    portfolio: rows.find((row) => row.scope === 'portfolio')!,
    projectDay: rows.find(
      (row) => row.scope === 'project' && row.projectId === projectId && row.day === istDayKey(NOW),
    )!,
  };
}

async function reserveAndDispatch(
  operationRef: string,
  options: { estimateMinor?: number; dispatchedAt?: Date; capability?: 'reasoning' | 'video' } = {},
) {
  const estimate = options.estimateMinor ?? 100;
  const reservation = await reserve(
    db,
    PROJECT_A,
    estimate,
    operationRef,
    new Date(NOW.getTime() + 10 * MINUTE_MS),
    {
      capability: options.capability ?? 'reasoning',
      now: () => NOW,
    },
  );
  await db.insert(operations).values({
    projectId: PROJECT_A,
    operationRef,
    provider: 'stub-p1',
    model: 'stub-model-1',
    state: 'dispatched',
    dispatchedAt: options.dispatchedAt ?? NOW,
  });
  return reservation;
}

async function operationState(operationRef: string) {
  const [row] = await db
    .select()
    .from(operations)
    .where(eq(operations.operationRef, operationRef));
  return row?.state ?? null;
}

describe('reconciliation sweep', () => {
  it('settles a crashed process once past the revision window, never inside it', async () => {
    await reserveAndDispatch('op-crash');

    // Exactly at dispatchedAt + the revision window: not yet revisable.
    const early = await sweepReconcile(db, {
      now: () => at(REVISION_MS),
      usageReader: stubUsageReader({ status: 'charged', actualMinor: 90, providerRef: 'usage-crash-1' }),
    });
    expect(early.scanned).toBe(0);
    expect(await operationState('op-crash')).toBe('dispatched');

    const result = await sweepReconcile(db, {
      now: () => at(REVISION_MS + 1_000),
      usageReader: stubUsageReader({ status: 'charged', actualMinor: 90, providerRef: 'usage-crash-1' }),
    });
    expect(result.scanned).toBe(1);
    expect(result.settled).toBe(1);
    expect(await operationState('op-crash')).toBe('settled');

    const settlementRows = await db.select().from(settlements);
    expect(settlementRows).toHaveLength(1);
    expect(settlementRows[0]?.actualMinor).toBe(90);
    expect(settlementRows[0]?.lateSettlement).toBe(true);
    expect(settlementRows[0]?.correctsRelease).toBe(false);

    const [reservationRow] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.operationRef, 'op-crash'));
    expect(reservationRow?.settledAt).not.toBeNull();

    const current = await caps(PROJECT_A);
    expect(current.portfolio.spentMinor).toBe(90);
    expect(current.portfolio.reservedMinor).toBe(0);
    expect(current.projectDay.spentMinor).toBe(90);
    expect(current.projectDay.reservedMinor).toBe(0);
  });

  it('opens a MoneyException with an OpsHold on unreadable cost and blocks new reserves', async () => {
    await reserveAndDispatch('op-unreadable');
    const lines: Array<{ level: string; event: string; fields: Record<string, unknown> }> = [];
    const logger = createLogger((line) => lines.push(line));

    const result = await sweepReconcile(db, {
      now: () => at(REVISION_MS + 1_000),
      usageReader: stubUsageReader({ status: 'unreadable', reason: 'provider returned 503' }),
      logger,
    });
    expect(result.scanned).toBe(1);
    expect(result.exceptions).toBe(1);

    const exceptionRows = await db.select().from(moneyExceptions);
    expect(exceptionRows).toHaveLength(1);
    expect(exceptionRows[0]?.resolvedAt).toBeNull();

    const holdRows = await db.select().from(opsHolds);
    expect(holdRows).toHaveLength(1);
    expect(holdRows[0]?.heldMinor).toBe(100);
    expect(holdRows[0]?.releasedAt).toBeNull();

    expect(await operationState('op-unreadable')).toBe('exception');
    const current = await caps(PROJECT_A);
    expect(current.portfolio.reservedMinor).toBe(100);
    expect(current.projectDay.reservedMinor).toBe(100);

    await expect(
      reserve(db, PROJECT_A, 50, 'op-blocked-by-exception', new Date(NOW.getTime() + 10 * MINUTE_MS), {
        now: () => at(REVISION_MS + 2_000),
      }),
    ).rejects.toMatchObject({ code: 'MONEY_EXCEPTION_OPEN' });

    const trace = lines.find((line) => line.event === 'reconcile.operation');
    expect(trace?.fields.outcome).toBe('exception');
  });

  it('corrects a wrong release: a later confirmed charge books one Settlement with correctsRelease', async () => {
    const reservation = await reserveAndDispatch('op-wrong-release');
    await release(
      db,
      reservation.reservationId,
      'provider confirmed no charge',
      { kind: 'provider_confirmation', reference: 'usage-none-wrong' },
      { now: () => at(MINUTE_MS) },
    );
    expect(await operationState('op-wrong-release')).toBe('released');

    let current = await caps(PROJECT_A);
    expect(current.portfolio.reservedMinor).toBe(0);
    expect(current.portfolio.spentMinor).toBe(0);

    const result = await sweepReconcile(db, {
      now: () => at(2 * MINUTE_MS),
      usageReader: stubUsageReader({
        status: 'charged',
        actualMinor: 80,
        providerRef: 'usage-late-charge',
      }),
    });
    expect(result.scanned).toBe(1);
    expect(result.settled).toBe(1);

    const settlementRows = await db.select().from(settlements);
    expect(settlementRows).toHaveLength(1);
    expect(settlementRows[0]?.actualMinor).toBe(80);
    expect(settlementRows[0]?.correctsRelease).toBe(true);
    expect(settlementRows[0]?.lateSettlement).toBe(false);
    expect(await operationState('op-wrong-release')).toBe('settled');

    current = await caps(PROJECT_A);
    expect(current.portfolio.spentMinor).toBe(80);
    expect(current.portfolio.reservedMinor).toBe(0);
    expect(current.projectDay.spentMinor).toBe(80);
    expect(current.projectDay.reservedMinor).toBe(0);

    const [reservationRow] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.reservationId, reservation.reservationId));
    expect(reservationRow?.releasedAt).not.toBeNull();
    expect(reservationRow?.settledAt).not.toBeNull();

    // A second sweep finds nothing left to do and books nothing again.
    const replay = await sweepReconcile(db, {
      now: () => at(3 * MINUTE_MS),
      usageReader: stubUsageReader({
        status: 'charged',
        actualMinor: 80,
        providerRef: 'usage-late-charge-again',
      }),
    });
    expect(replay.scanned).toBe(0);
    expect(await db.select().from(settlements)).toHaveLength(1);
    expect((await caps(PROJECT_A)).portfolio.spentMinor).toBe(80);
  });

  it('leaves a released operation older than 24 hours outside sweep eligibility', async () => {
    const reservation = await reserveAndDispatch('op-old-release');
    await release(
      db,
      reservation.reservationId,
      'provider confirmed no charge',
      { kind: 'provider_confirmation', reference: 'usage-none-old' },
      { now: () => NOW },
    );

    const result = await sweepReconcile(db, {
      now: () => at(DAY_MS + MINUTE_MS),
      usageReader: stubUsageReader({
        status: 'charged',
        actualMinor: 70,
        providerRef: 'usage-too-late-for-sweep',
      }),
    });
    expect(result.scanned).toBe(0);
    expect(await db.select().from(settlements)).toHaveLength(0);
    expect(await operationState('op-old-release')).toBe('released');
  });

  it('settles an operation with an open exception, closing the exception and releasing the OpsHold in the same transaction', async () => {
    await reserveAndDispatch('op-exc-settle');

    const first = await sweepReconcile(db, {
      now: () => at(REVISION_MS + 1_000),
      usageReader: stubUsageReader({ status: 'unreadable' }),
    });
    expect(first.exceptions).toBe(1);
    expect(await operationState('op-exc-settle')).toBe('exception');

    await db.execute(
      sql.raw(`CREATE OR REPLACE FUNCTION test_block_settlement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'settlement blocked for test';
END;
$$`),
    );
    await db.execute(
      sql.raw(
        `CREATE TRIGGER test_block_settlement_trigger BEFORE INSERT ON settlement FOR EACH ROW EXECUTE FUNCTION test_block_settlement()`,
      ),
    );

    try {
      await expect(
        sweepReconcile(db, {
          now: () => at(REVISION_MS + 2_000),
          usageReader: stubUsageReader({
            status: 'charged',
            actualMinor: 70,
            providerRef: 'usage-exc-1',
          }),
        }),
      ).rejects.toBeDefined();

      // Nothing from the failed settle committed: exception still open, hold
      // still standing, no Settlement, caps untouched.
      const [exceptionRow] = await db.select().from(moneyExceptions);
      expect(exceptionRow?.resolvedAt).toBeNull();
      const [holdRow] = await db.select().from(opsHolds);
      expect(holdRow?.releasedAt).toBeNull();
      expect(await db.select().from(settlements)).toHaveLength(0);
      expect(await operationState('op-exc-settle')).toBe('exception');
      const held = await caps(PROJECT_A);
      expect(held.portfolio.reservedMinor).toBe(100);
      expect(held.portfolio.spentMinor).toBe(0);
    } finally {
      await db.execute(sql.raw(`DROP TRIGGER IF EXISTS test_block_settlement_trigger ON settlement`));
      await db.execute(sql.raw(`DROP FUNCTION IF EXISTS test_block_settlement()`));
    }

    const resolved = await sweepReconcile(db, {
      now: () => at(REVISION_MS + 3_000),
      usageReader: stubUsageReader({
        status: 'charged',
        actualMinor: 70,
        providerRef: 'usage-exc-1',
      }),
    });
    expect(resolved.scanned).toBe(1);
    expect(resolved.settled).toBe(1);

    const settlementRows = await db.select().from(settlements);
    expect(settlementRows).toHaveLength(1);
    expect(settlementRows[0]?.actualMinor).toBe(70);
    expect(await operationState('op-exc-settle')).toBe('settled');

    const exceptionRows = await db.select().from(moneyExceptions);
    expect(exceptionRows).toHaveLength(1);
    expect(exceptionRows[0]?.resolvedAt).not.toBeNull();
    const holdRows = await db.select().from(opsHolds);
    expect(holdRows).toHaveLength(1);
    expect(holdRows[0]?.releasedAt).not.toBeNull();

    const current = await caps(PROJECT_A);
    expect(current.portfolio.spentMinor).toBe(70);
    expect(current.portfolio.reservedMinor).toBe(0);
    expect(current.projectDay.spentMinor).toBe(70);
    expect(current.projectDay.reservedMinor).toBe(0);
  });

  it('keeps a released operation released when the provider confirms no charge', async () => {
    const reservation = await reserveAndDispatch('op-release-stays');
    await release(
      db,
      reservation.reservationId,
      'provider confirmed no charge',
      { kind: 'provider_confirmation', reference: 'usage-none-stays' },
      { now: () => at(MINUTE_MS) },
    );

    const result = await sweepReconcile(db, {
      now: () => at(2 * MINUTE_MS),
      usageReader: stubUsageReader({ status: 'no_charge', reference: 'usage-none-stays-again' }),
    });
    expect(result.scanned).toBe(1);
    expect(result.stayedReleased).toBe(1);
    expect(await db.select().from(settlements)).toHaveLength(0);
    expect(await db.select().from(moneyExceptions)).toHaveLength(0);
    expect(await operationState('op-release-stays')).toBe('released');

    const current = await caps(PROJECT_A);
    expect(current.portfolio.spentMinor).toBe(0);
    expect(current.portfolio.reservedMinor).toBe(0);
  });

  it('releases a dispatched operation with the provider confirmation as proof, and releases in batches', async () => {
    await reserveAndDispatch('op-dispatch-nocharge');
    const noCharge = await sweepReconcile(db, {
      now: () => at(REVISION_MS + 1_000),
      usageReader: stubUsageReader({ status: 'no_charge', reference: 'usage-none-dispatched' }),
    });
    expect(noCharge.released).toBe(1);
    expect(await operationState('op-dispatch-nocharge')).toBe('released');
    expect(await db.select().from(settlements)).toHaveLength(0);
    expect(await db.select().from(moneyExceptions)).toHaveLength(0);
    const afterRelease = await caps(PROJECT_A);
    expect(afterRelease.portfolio.reservedMinor).toBe(0);

    // Two old operations in a clean store, one per batch of one.
    await seedU2(db);
    await reserveAndDispatch('op-batch-a', { estimateMinor: 100 });
    await reserveAndDispatch('op-batch-b', { estimateMinor: 100 });
    const result = await createReconciler({
      db,
      now: () => at(REVISION_MS + 2_000),
      limit: 1,
      usageReader: stubUsageReader({
        status: 'charged',
        actualMinor: 40,
        providerRef: 'usage-batch',
      }),
    }).run();
    expect(result.batches).toBe(2);
    expect(result.scanned).toBe(2);
    expect(result.settled).toBe(2);
    expect(await db.select().from(settlements)).toHaveLength(2);
    const current = await caps(PROJECT_A);
    expect(current.portfolio.spentMinor).toBe(80);
    expect(current.portfolio.reservedMinor).toBe(0);
  });

  it('fails closed: the default reader with no usage opens an exception, and a malformed charge or missing reservation is never booked', async () => {
    await reserveAndDispatch('op-default-unreadable');
    const defaultRead = await sweepReconcile(db, {
      now: () => at(REVISION_MS + 1_000),
    });
    expect(defaultRead.exceptions).toBe(1);
    expect(await db.select().from(moneyExceptions)).toHaveLength(1);

    const recorded = await recordedUsageReader.read({
      projectId: PROJECT_A,
      operationRef: 'op-recorded',
      provider: 'stub-p1',
      model: 'stub-model-1',
      capability: 'reasoning',
      state: 'dispatched',
      dispatchedAt: NOW.toISOString(),
      recordedUsage: { actualMinor: 15, providerRef: 'usage-recorded' },
    });
    expect(recorded).toEqual({ status: 'charged', actualMinor: 15, providerRef: 'usage-recorded' });

    // A malformed charged answer is treated as unreadable, not booked.
    await seedU2(db);
    await reserveAndDispatch('op-malformed-charge');
    const malformed = await sweepReconcile(db, {
      now: () => at(REVISION_MS + 1_000),
      usageReader: stubUsageReader({ status: 'charged', actualMinor: -5, providerRef: 'x' }),
    });
    expect(malformed.exceptions).toBe(1);
    expect(await db.select().from(settlements)).toHaveLength(0);

    // An operation row with no reservation is skipped, not crashed on.
    await seedU2(db);
    await db.insert(operations).values({
      projectId: PROJECT_A,
      operationRef: 'op-orphan',
      provider: 'stub-p1',
      state: 'dispatched',
      dispatchedAt: NOW,
    });
    // With no estimate the fallback is the longest capability timeout: 600 s × 3 + 10 min.
    const orphan = await sweepReconcile(db, {
      now: () => at((600 * 3 + 10 * 60) * 1_000 + 1_000),
      usageReader: stubUsageReader({ status: 'charged', actualMinor: 10, providerRef: 'usage-orphan' }),
    });
    expect(orphan.skipped).toBe(1);
    expect(await db.select().from(settlements)).toHaveLength(0);
  });

  it('uses the video capability timeout for the revision window', async () => {
    await reserveAndDispatch('op-video', { capability: 'video', dispatchedAt: NOW });
    // video: 600 s × 3 + 10 min = 2400 s.
    const VIDEO_REVISION_MS = (600 * 3 + 10 * 60) * 1_000;
    const early = await sweepReconcile(db, {
      now: () => at(VIDEO_REVISION_MS - 1_000),
      usageReader: stubUsageReader({ status: 'charged', actualMinor: 50, providerRef: 'usage-video' }),
    });
    expect(early.scanned).toBe(0);

    const eligible = await sweepReconcile(db, {
      now: () => at(VIDEO_REVISION_MS + 1_000),
      usageReader: stubUsageReader({ status: 'charged', actualMinor: 50, providerRef: 'usage-video' }),
    });
    expect(eligible.scanned).toBe(1);
    expect(eligible.settled).toBe(1);
  });
});
