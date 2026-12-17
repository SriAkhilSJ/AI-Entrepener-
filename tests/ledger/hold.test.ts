import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import {
  MoneyError,
  expire,
  istDayKey,
  openException,
  reserve,
  resolveException,
  setCap,
} from '../../src/foundation/ledger/ledger';
import {
  capStates,
  moneyExceptions,
  opsHolds,
  reservations,
} from '../../src/foundation/db/u2-schema';
import { DAY_MS, MINUTE_MS, NOW, PROJECT_A, PROJECT_B, seedU2 } from '../fixtures/u2';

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

async function caps(projectId: string, day: string) {
  const rows = await db.select().from(capStates);
  return {
    portfolio: rows.find((row) => row.scope === 'portfolio')!,
    projectDay: rows.find(
      (row) => row.scope === 'project' && row.projectId === projectId && row.day === day,
    ),
  };
}

describe('money exception OpsHold', () => {
  it('an open exception holds the portfolio room; resolving settles and releases it', async () => {
    await setCap(db, { scope: 'portfolio', limitMinor: 200, note: 'test' }, { now: () => NOW });
    const day = istDayKey(NOW);

    await reserve(db, PROJECT_A, 100, 'op-hold-a', expiry(10 * MINUTE_MS), { now: () => NOW });
    await expire(db, at(11 * MINUTE_MS));
    let current = await caps(PROJECT_A, day);
    expect(current.portfolio.reservedMinor).toBe(0);

    const exception = await openException(db, PROJECT_A, 'op-hold-a', { now: () => at(11 * MINUTE_MS) });
    expect(exception.heldMinor).toBe(100);
    current = await caps(PROJECT_A, day);
    expect(current.portfolio.reservedMinor).toBe(100);
    expect(current.projectDay?.reservedMinor).toBe(100);

    let refused: unknown;
    try {
      await reserve(db, PROJECT_B, 150, 'op-hold-b', expiry(10 * MINUTE_MS), {
        now: () => at(12 * MINUTE_MS),
      });
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(MoneyError);
    expect((refused as MoneyError).code).toBe('CAP_REACHED');
    expect((refused as MoneyError).cap).toBe('portfolio_lifetime');
    expect((refused as MoneyError).remainingMinor).toBe(100);

    const resolved = await resolveException(db, exception.exceptionId, 80, 'invoice shows 80', {
      now: () => at(13 * MINUTE_MS),
    });
    expect(resolved.settledMinor).toBe(80);

    current = await caps(PROJECT_A, day);
    expect(current.portfolio.spentMinor).toBe(80);
    expect(current.portfolio.reservedMinor).toBe(0);
    expect(current.projectDay?.spentMinor).toBe(80);
    expect(current.projectDay?.reservedMinor).toBe(0);

    const [exRow] = await db
      .select()
      .from(moneyExceptions)
      .where(eq(moneyExceptions.exceptionId, exception.exceptionId));
    expect(exRow?.resolvedAt).not.toBeNull();
    const [holdRow] = await db
      .select()
      .from(opsHolds)
      .where(eq(opsHolds.exceptionId, exception.exceptionId));
    expect(holdRow?.releasedAt).not.toBeNull();

    const b = await reserve(db, PROJECT_B, 100, 'op-hold-b2', expiry(10 * MINUTE_MS), {
      now: () => at(14 * MINUTE_MS),
    });
    expect(b.reservedMinor).toBe(100);
  });

  it('opens on an expired-but-not-yet-swept reservation and resolves the next day on the original rows', async () => {
    const dayKey = istDayKey(NOW);
    const reservation = await reserve(db, PROJECT_A, 100, 'op-hold-d', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    const portfolioRowId = reservation.drawnPortfolioRow!;
    const dayDRowId = reservation.drawnProjectDay!;

    // Window has passed, but no sweep has run yet.
    const expiredButNotSweptAt = at(11 * MINUTE_MS);
    const exception = await openException(db, PROJECT_A, 'op-hold-d', {
      now: () => expiredButNotSweptAt,
    });
    expect(exception.heldMinor).toBe(100);

    // Still holding its own reservation hold: OpsHold added nothing.
    const current = await caps(PROJECT_A, dayKey);
    expect(current.portfolio.reservedMinor).toBe(100);
    expect(current.projectDay?.reservedMinor).toBe(100);

    const nextDay = at(DAY_MS);
    await resolveException(db, exception.exceptionId, 80, 'owner confirmed the charge next day', {
      now: () => nextDay,
    });

    const rows = await db.select().from(capStates);
    const portfolio = rows.find((row) => row.capRowId === portfolioRowId)!;
    const dayDRow = rows.find((row) => row.capRowId === dayDRowId)!;
    expect(portfolio.spentMinor).toBe(80);
    expect(portfolio.reservedMinor).toBe(0);
    expect(dayDRow.spentMinor).toBe(80);
    expect(dayDRow.reservedMinor).toBe(0);
    expect(dayDRow.day).toBe(dayKey);

    // No row was created for today (D+1) — the money stayed on the rows it drew.
    expect(
      rows.some(
        (row) => row.scope === 'project' && row.projectId === PROJECT_A && row.day === istDayKey(nextDay),
      ),
    ).toBe(false);

    const [reservationRow] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.reservationId, reservation.reservationId));
    expect(reservationRow?.settledAt).not.toBeNull();
    expect(reservationRow?.expiredAt).toBeNull();
  });
});
