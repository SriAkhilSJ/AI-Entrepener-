import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import {
  MoneyError,
  expire,
  istDayKey,
  reserve,
  settle,
} from '../../src/foundation/ledger/ledger';
import { auditEntries } from '../../src/foundation/db/schema';
import {
  capStates,
  overages,
  reservations,
  settlements,
} from '../../src/foundation/db/u2-schema';
import { MINUTE_MS, NOW, PROJECT_A, seedU2 } from '../fixtures/u2';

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

const at = (ms: number) => new Date(NOW.getTime() + ms);
const expiry = (ms: number) => new Date(NOW.getTime() + ms);

async function caps(projectId: string, now: Date = NOW) {
  const rows = await db.select().from(capStates);
  return {
    portfolio: rows.find((row) => row.scope === 'portfolio')!,
    projectDay: rows.find(
      (row) => row.scope === 'project' && row.projectId === projectId && row.day === istDayKey(now),
    )!,
  };
}

async function actions(): Promise<string[]> {
  const rows = await db.select().from(auditEntries);
  return rows.map((row) => row.action);
}

describe('settle', () => {
  it('returns the persisted Settlement on replay and never double-books', async () => {
    const r = await reserve(db, PROJECT_A, 100, 'op-settle-replay', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    const first = await settle(db, r.reservationId, 80, 'provider-ref-1', { now: () => at(MINUTE_MS) });
    const replay = await settle(db, r.reservationId, 95, 'provider-ref-2', { now: () => at(2 * MINUTE_MS) });

    expect(first.settledMinor).toBe(80);
    expect(first.overageMinor).toBe(0);
    expect(first.hardLimitBreached).toBe(false);
    expect(first.lateSettlement).toBe(false);
    expect(replay.settlementId).toBe(first.settlementId);
    expect(replay.settledMinor).toBe(80);
    expect(replay.providerRef).toBe('provider-ref-1');

    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.spentMinor).toBe(80);
    expect(portfolio.reservedMinor).toBe(0);
    expect(projectDay.spentMinor).toBe(80);
    expect(projectDay.reservedMinor).toBe(0);

    const settlementRows = await db.select().from(settlements);
    expect(settlementRows).toHaveLength(1);
    const reservationRows = await db
      .select()
      .from(reservations)
      .where(eq(reservations.reservationId, r.reservationId));
    expect(reservationRows[0]?.settledAt).not.toBeNull();
  });

  it('books the full actual above the reservation, writes an Overage row and pauses new reserves', async () => {
    const r = await reserve(db, PROJECT_A, 100, 'op-overage', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    const result = await settle(db, r.reservationId, 150, 'provider-ref-over', { now: () => at(MINUTE_MS) });

    expect(result.settledMinor).toBe(150);
    expect(result.overageMinor).toBe(50);
    expect(result.hardLimitBreached).toBe(false);

    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.spentMinor).toBe(150);
    expect(projectDay.spentMinor).toBe(150);
    expect(portfolio.reservedMinor).toBe(0);
    expect(projectDay.reservedMinor).toBe(0);

    const overageRows = await db.select().from(overages);
    expect(overageRows).toHaveLength(1);
    expect(overageRows[0]?.deltaMinor).toBe(50);
    expect(overageRows[0]?.hardLimitBreached).toBe(false);
    expect(overageRows[0]?.acknowledgedAt).toBeNull();

    const auditActions = await actions();
    expect(auditActions).toContain('OVERAGE');
    expect(auditActions).not.toContain('HARD_LIMIT_BREACH');

    await expect(
      reserve(db, PROJECT_A, 50, 'op-after-overage', expiry(10 * MINUTE_MS), {
        now: () => at(2 * MINUTE_MS),
      }),
    ).rejects.toMatchObject({ code: 'OVERAGE_UNACKNOWLEDGED' });
  });

  it('marks a hard limit breach above 1.5x and audits HARD_LIMIT_BREACH as well as OVERAGE', async () => {
    const r = await reserve(db, PROJECT_A, 100, 'op-hard', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    const result = await settle(db, r.reservationId, 151, 'provider-ref-hard', { now: () => at(MINUTE_MS) });

    expect(result.settledMinor).toBe(151);
    expect(result.overageMinor).toBe(51);
    expect(result.hardLimitBreached).toBe(true);

    const overageRows = await db.select().from(overages);
    expect(overageRows[0]?.hardLimitBreached).toBe(true);
    const auditActions = await actions();
    expect(auditActions).toContain('OVERAGE');
    expect(auditActions).toContain('HARD_LIMIT_BREACH');
  });

  it('lateSettlement is false strictly before expiresAt and true at the exact boundary', async () => {
    const expires = expiry(10 * MINUTE_MS);
    const before = await reserve(db, PROJECT_A, 50, 'op-before', expires, { now: () => NOW });
    const early = await settle(db, before.reservationId, 40, 'ref-before', {
      now: () => new Date(expires.getTime() - 1),
    });
    expect(early.lateSettlement).toBe(false);

    const boundary = await reserve(db, PROJECT_A, 50, 'op-boundary', expires, { now: () => NOW });
    const exact = await settle(db, boundary.reservationId, 40, 'ref-boundary', {
      now: () => expires,
    });
    expect(exact.lateSettlement).toBe(true);
  });

  it('lateSettlement is true after expiry whether the sweep has run or not, and bookings still land on the original day', async () => {
    const expires = expiry(10 * MINUTE_MS);
    const notSwept = await reserve(db, PROJECT_A, 50, 'op-late-unswept', expires, { now: () => NOW });
    const lateUnswept = await settle(db, notSwept.reservationId, 30, 'ref-unswept', {
      now: () => at(15 * MINUTE_MS),
    });
    expect(lateUnswept.lateSettlement).toBe(true);

    const nextDay = at(24 * 60 * MINUTE_MS);
    const swept = await reserve(db, PROJECT_A, 60, 'op-late-swept', expires, { now: () => NOW });
    await expire(db, nextDay);
    const lateSwept = await settle(db, swept.reservationId, 45, 'ref-swept', {
      now: () => new Date(nextDay.getTime() + MINUTE_MS),
    });
    expect(lateSwept.lateSettlement).toBe(true);

    const todayCaps = await caps(PROJECT_A, NOW);
    expect(todayCaps.portfolio.spentMinor).toBe(75);
    expect(todayCaps.projectDay.spentMinor).toBe(75);
    // Nothing leaks to today's (next-day) project row.
    const rows = await db.select().from(capStates);
    expect(
      rows.some(
        (row) =>
          row.scope === 'project' && row.projectId === PROJECT_A && row.day === istDayKey(nextDay),
      ),
    ).toBe(false);
  });

  it('refuses a new reserve while an Overage row is unacknowledged and acknowledgeOverage clears it', async () => {
    const r = await reserve(db, PROJECT_A, 100, 'op-ack', expiry(10 * MINUTE_MS), { now: () => NOW });
    await settle(db, r.reservationId, 150, 'ref-ack', { now: () => at(MINUTE_MS) });

    let refusal: unknown;
    try {
      await reserve(db, PROJECT_A, 50, 'op-blocked', expiry(10 * MINUTE_MS), { now: () => at(2 * MINUTE_MS) });
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(MoneyError);
    expect((refusal as MoneyError).code).toBe('OVERAGE_UNACKNOWLEDGED');

    const { acknowledgeOverage } = await import('../../src/foundation/ledger/ledger');
    await acknowledgeOverage(db, PROJECT_A, r.reservationId, 'owner accepted the overage', {
      now: () => at(3 * MINUTE_MS),
    });

    const after = await reserve(db, PROJECT_A, 50, 'op-unblocked', expiry(10 * MINUTE_MS), {
      now: () => at(4 * MINUTE_MS),
    });
    expect(after.reservedMinor).toBe(50);

    const auditActions = await actions();
    expect(auditActions).toContain('OVERAGE_ACKNOWLEDGED');
  });
});
