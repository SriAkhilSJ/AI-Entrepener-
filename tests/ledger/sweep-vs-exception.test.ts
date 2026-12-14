import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import {
  expire,
  istDayKey,
  openException,
  reserve,
  resolveException,
} from '../../src/foundation/ledger/ledger';
import {
  capStates,
  moneyExceptions,
  opsHolds,
  reservations,
} from '../../src/foundation/db/u2-schema';
import { eq } from 'drizzle-orm';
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

async function caps(projectId: string) {
  const rows = await db.select().from(capStates);
  return {
    portfolio: rows.find((row) => row.scope === 'portfolio')!,
    projectDay: rows.find(
      (row) => row.scope === 'project' && row.projectId === projectId && row.day === istDayKey(NOW),
    )!,
  };
}

describe('expiry sweep vs exception open', () => {
  it('when the sweep takes the row lock first, the exception re-applies the hold and the room stands', async () => {
    await reserve(db, PROJECT_A, 100, 'op-sweep-first', expiry(10 * MINUTE_MS), { now: () => NOW });
    const later = at(11 * MINUTE_MS);
    await expire(db, later);
    const exception = await openException(db, PROJECT_A, 'op-sweep-first', { now: () => later });

    expect(exception.heldMinor).toBe(100);
    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.reservedMinor).toBe(100);
    expect(projectDay.reservedMinor).toBe(100);
    expect(portfolio.reservedMinor).toBeGreaterThanOrEqual(0);

    const [reservationRow] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.operationRef, 'op-sweep-first'));
    expect(reservationRow?.expiredAt).not.toBeNull();
  });

  it('when exception open takes the row lock first, the sweep skips the reservation', async () => {
    await reserve(db, PROJECT_A, 100, 'op-exception-first', expiry(10 * MINUTE_MS), { now: () => NOW });
    const later = at(11 * MINUTE_MS);
    const exception = await openException(db, PROJECT_A, 'op-exception-first', { now: () => later });
    const swept = await expire(db, later);

    expect(swept).toBe(0);
    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.reservedMinor).toBe(100);
    expect(projectDay.reservedMinor).toBe(100);
    expect(portfolio.reservedMinor).toBeGreaterThanOrEqual(0);

    const [reservationRow] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.operationRef, 'op-exception-first'));
    expect(reservationRow?.expiredAt).toBeNull();

    const resolved = await resolveException(db, exception.exceptionId, 70, 'resolved', {
      now: () => at(12 * MINUTE_MS),
    });
    expect(resolved.settledMinor).toBe(70);
    const after = await caps(PROJECT_A);
    expect(after.portfolio.reservedMinor).toBe(0);
    expect(after.portfolio.spentMinor).toBe(70);
  });

  it('a concurrent sweep and exception open leave reserved non-negative and the portfolio hold standing', async () => {
    await reserve(db, PROJECT_A, 100, 'op-sweep-race', expiry(10 * MINUTE_MS), { now: () => NOW });
    const later = at(11 * MINUTE_MS);
    const [, exception] = await Promise.all([
      expire(db, later),
      openException(db, PROJECT_A, 'op-sweep-race', { now: () => later }),
    ]);

    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.reservedMinor).toBe(100);
    expect(projectDay.reservedMinor).toBe(100);
    expect(portfolio.reservedMinor).toBeGreaterThanOrEqual(0);
    expect(projectDay.reservedMinor).toBeGreaterThanOrEqual(0);

    const [holdRow] = await db
      .select()
      .from(opsHolds)
      .where(eq(opsHolds.exceptionId, exception.exceptionId));
    expect(holdRow?.heldMinor).toBe(100);
    expect(holdRow?.releasedAt).toBeNull();

    await resolveException(db, exception.exceptionId, 60, 'resolved', { now: () => at(12 * MINUTE_MS) });
    const after = await caps(PROJECT_A);
    expect(after.portfolio.reservedMinor).toBe(0);
    expect(after.portfolio.spentMinor).toBe(60);
  });

  it('repeated or concurrent exception opens for one operation create one exception and one OpsHold', async () => {
    await reserve(db, PROJECT_A, 100, 'op-open-once', expiry(10 * MINUTE_MS), { now: () => NOW });
    const later = at(11 * MINUTE_MS);
    await expire(db, later);

    const [first, second] = await Promise.all([
      openException(db, PROJECT_A, 'op-open-once', { now: () => later }),
      openException(db, PROJECT_A, 'op-open-once', { now: () => later }),
    ]);
    const third = await openException(db, PROJECT_A, 'op-open-once', { now: () => later });

    expect(first.exceptionId).toBe(second.exceptionId);
    expect(second.exceptionId).toBe(third.exceptionId);
    expect(await db.select().from(moneyExceptions)).toHaveLength(1);
    expect(await db.select().from(opsHolds)).toHaveLength(1);

    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.reservedMinor).toBe(100);
    expect(projectDay.reservedMinor).toBe(100);
  });
});
