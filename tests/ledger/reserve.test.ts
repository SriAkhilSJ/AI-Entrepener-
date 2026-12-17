import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import {
  DEFAULT_DAILY_LIMIT_MINOR,
  DEFAULT_PORTFOLIO_LIMIT_MINOR,
  MoneyError,
  expire,
  istDayKey,
  openException,
  release,
  reserve,
  setCap,
  settle,
} from '../../src/foundation/ledger/ledger';
import {
  capStates,
  costEstimates,
  reservations,
} from '../../src/foundation/db/u2-schema';
import {
  DAY_MS,
  MINUTE_MS,
  NOW,
  PROJECT_A,
  seedU2,
} from '../fixtures/u2';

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

describe('reserve', () => {
  it('moves both cap rows, records the estimate, and anchors the reservation', async () => {
    const r = await reserve(db, PROJECT_A, 250, 'op-reserve-1', expiry(10 * MINUTE_MS), {
      now: () => NOW,
      capability: 'reasoning',
      ceilingMinor: 300,
    });

    expect(r.reservedMinor).toBe(250);
    expect(r.expiresAt).toBe(expiry(10 * MINUTE_MS).toISOString());
    expect(r.drawnPortfolioRow).not.toBeNull();
    expect(r.drawnProjectDay).not.toBeNull();
    expect(r.estimateId).not.toBeNull();

    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.limitMinor).toBe(DEFAULT_PORTFOLIO_LIMIT_MINOR);
    expect(portfolio.reservedMinor).toBe(250);
    expect(portfolio.spentMinor).toBe(0);
    expect(projectDay.limitMinor).toBe(DEFAULT_DAILY_LIMIT_MINOR);
    expect(projectDay.reservedMinor).toBe(250);
    expect(projectDay.day).toBe(istDayKey(NOW));

    expect(r.drawnPortfolioRow).toBe(portfolio.capRowId);
    expect(r.drawnProjectDay).toBe(projectDay.capRowId);

    const [estimate] = await db
      .select()
      .from(costEstimates)
      .where(eq(costEstimates.estimateId, r.estimateId!));
    expect(estimate?.estimateMinor).toBe(250);
    expect(estimate?.ceilingMinor).toBe(300);
    expect(estimate?.capability).toBe('reasoning');
  });

  it('moves neither cap row when the portfolio is full while the day still has room', async () => {
    await setCap(db, { scope: 'project', projectId: PROJECT_A, limitMinor: 100_000, note: 'test' }, { now: () => NOW });
    await reserve(db, PROJECT_A, 50_000, 'op-fill-portfolio', expiry(10 * MINUTE_MS), { now: () => NOW });

    const nextDay = at(DAY_MS);
    let refusal: unknown;
    try {
      await reserve(db, PROJECT_A, 100, 'op-over-portfolio', new Date(nextDay.getTime() + 10 * MINUTE_MS), {
        now: () => nextDay,
      });
    } catch (error) {
      refusal = error;
    }

    expect(refusal).toBeInstanceOf(MoneyError);
    expect((refusal as MoneyError).code).toBe('CAP_REACHED');
    expect((refusal as MoneyError).cap).toBe('portfolio_lifetime');
    expect((refusal as MoneyError).remainingMinor).toBe(0);

    const rows = await db.select().from(capStates);
    const portfolio = rows.find((row) => row.scope === 'portfolio')!;
    expect(portfolio.reservedMinor).toBe(50_000);
    // The failed reserve's new-day row must have been rolled back with the claim.
    expect(
      rows.some(
        (row) =>
          row.scope === 'project' && row.projectId === PROJECT_A && row.day === istDayKey(nextDay),
      ),
    ).toBe(false);
    const reservationRows = await db
      .select()
      .from(reservations)
      .where(eq(reservations.operationRef, 'op-over-portfolio'));
    expect(reservationRows).toHaveLength(0);
  });

  it('moves neither cap row when one cap has room and the other does not', async () => {
    await setCap(db, { scope: 'portfolio', limitMinor: 100, note: 'test' }, { now: () => NOW });
    await reserve(db, PROJECT_A, 50, 'op-partial-1', expiry(10 * MINUTE_MS), { now: () => NOW });

    await expect(
      reserve(db, PROJECT_A, 60, 'op-partial-2', expiry(10 * MINUTE_MS), { now: () => NOW }),
    ).rejects.toMatchObject({ code: 'CAP_REACHED', cap: 'portfolio_lifetime' });

    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.reservedMinor).toBe(50);
    expect(projectDay.reservedMinor).toBe(50);
    const reservationRows = await db
      .select()
      .from(reservations)
      .where(eq(reservations.operationRef, 'op-partial-2'));
    expect(reservationRows).toHaveLength(0);
    const estimates = await db.select().from(costEstimates);
    expect(estimates).toHaveLength(1);
  });

  it('creates the first reserve of a new project-day while leaving the old day untouched', async () => {
    await reserve(db, PROJECT_A, 800, 'op-day-one', expiry(10 * MINUTE_MS), { now: () => NOW });

    const nextDay = at(DAY_MS);
    const r = await reserve(db, PROJECT_A, 900, 'op-day-two', new Date(nextDay.getTime() + 10 * MINUTE_MS), {
      now: () => nextDay,
    });
    expect(r.reservedMinor).toBe(900);

    const rows = await db.select().from(capStates);
    const projectRows = rows
      .filter((row) => row.scope === 'project' && row.projectId === PROJECT_A)
      .sort((a, b) => (a.day ?? '').localeCompare(b.day ?? ''));
    expect(projectRows).toHaveLength(2);
    expect(projectRows[0]?.day).toBe(istDayKey(NOW));
    expect(projectRows[0]?.reservedMinor).toBe(800);
    expect(projectRows[1]?.day).toBe(istDayKey(nextDay));
    expect(projectRows[1]?.reservedMinor).toBe(900);

    const portfolio = rows.find((row) => row.scope === 'portfolio')!;
    expect(portfolio.reservedMinor).toBe(1700);
  });

  it('is idempotent on operationRef: same reservation, reserved moves once, new estimate ignored', async () => {
    const first = await reserve(db, PROJECT_A, 200, 'op-idem', expiry(10 * MINUTE_MS), { now: () => NOW });
    const second = await reserve(db, PROJECT_A, 500, 'op-idem', expiry(30 * MINUTE_MS), {
      now: () => at(2 * MINUTE_MS),
    });

    expect(second.reservationId).toBe(first.reservationId);
    expect(second.reservedMinor).toBe(200);
    expect(second.expiresAt).toBe(first.expiresAt);

    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.reservedMinor).toBe(200);
    expect(projectDay.reservedMinor).toBe(200);

    const reservationRows = await db
      .select()
      .from(reservations)
      .where(eq(reservations.operationRef, 'op-idem'));
    expect(reservationRows).toHaveLength(1);
    const estimates = await db.select().from(costEstimates);
    expect(estimates).toHaveLength(1);
  });

  it('returns a settled or released operationRef closed and never re-reserves it', async () => {
    const settledReservation = await reserve(db, PROJECT_A, 200, 'op-settled', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    await settle(db, settledReservation.reservationId, 150, 'provider-ref-1', { now: () => NOW });

    const replay = await reserve(db, PROJECT_A, 300, 'op-settled', expiry(10 * MINUTE_MS), {
      now: () => at(2 * MINUTE_MS),
    });
    expect(replay.reservationId).toBe(settledReservation.reservationId);
    expect(replay.settledAt).not.toBeNull();
    expect(replay.reservedMinor).toBe(200);

    const releasedReservation = await reserve(db, PROJECT_A, 120, 'op-released', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    await release(
      db,
      releasedReservation.reservationId,
      'connection never opened',
      { kind: 'pre_send_failure', detail: 'connect ECONNREFUSED before any request bytes were sent' },
      { now: () => NOW },
    );
    const closedReplay = await reserve(db, PROJECT_A, 400, 'op-released', expiry(10 * MINUTE_MS), {
      now: () => at(2 * MINUTE_MS),
    });
    expect(closedReplay.reservationId).toBe(releasedReservation.reservationId);
    expect(closedReplay.releasedAt).not.toBeNull();
    expect(closedReplay.reservedMinor).toBe(120);

    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.spentMinor).toBe(150);
    expect(portfolio.reservedMinor).toBe(0);
    expect(projectDay.spentMinor).toBe(150);
    expect(projectDay.reservedMinor).toBe(0);
  });

  it('returns an existing open or closed reservation unchanged while an exception is open, and refuses renewal', async () => {
    await reserve(db, PROJECT_A, 50, 'op-open', expiry(30 * MINUTE_MS), { now: () => NOW });
    const closed = await reserve(db, PROJECT_A, 50, 'op-closed', expiry(30 * MINUTE_MS), { now: () => NOW });
    await settle(db, closed.reservationId, 40, 'ref-closed', { now: () => NOW });
    await reserve(db, PROJECT_A, 50, 'op-expired', expiry(1 * MINUTE_MS), { now: () => NOW });
    await reserve(db, PROJECT_A, 100, 'op-exc', expiry(1 * MINUTE_MS), { now: () => NOW });

    const later = at(2 * MINUTE_MS);
    await expire(db, later);
    await openException(db, PROJECT_A, 'op-exc', { now: () => later });

    const openAgain = await reserve(db, PROJECT_A, 999, 'op-open', expiry(60 * MINUTE_MS), {
      now: () => later,
    });
    expect(openAgain.reservedMinor).toBe(50);
    expect(openAgain.expiresAt).toBe(expiry(30 * MINUTE_MS).toISOString());

    const closedAgain = await reserve(db, PROJECT_A, 999, 'op-closed', expiry(60 * MINUTE_MS), {
      now: () => later,
    });
    expect(closedAgain.reservationId).toBe(closed.reservationId);
    expect(closedAgain.settledAt).not.toBeNull();

    await expect(
      reserve(db, PROJECT_A, 100, 'op-expired', expiry(60 * MINUTE_MS), { now: () => later }),
    ).rejects.toMatchObject({ code: 'MONEY_EXCEPTION_OPEN' });
  });

  it('returns an existing open or closed reservation unchanged while an overage is unacknowledged, and refuses renewal', async () => {
    await reserve(db, PROJECT_A, 50, 'op-open-o', expiry(30 * MINUTE_MS), { now: () => NOW });
    const closed = await reserve(db, PROJECT_A, 50, 'op-closed-o', expiry(30 * MINUTE_MS), { now: () => NOW });
    await settle(db, closed.reservationId, 40, 'ref-closed-o', { now: () => NOW });
    await reserve(db, PROJECT_A, 50, 'op-expired-o', expiry(1 * MINUTE_MS), { now: () => NOW });
    const over = await reserve(db, PROJECT_A, 100, 'op-over', expiry(30 * MINUTE_MS), { now: () => NOW });
    await settle(db, over.reservationId, 150, 'ref-over', { now: () => at(2 * MINUTE_MS) });

    const later = at(2 * MINUTE_MS);
    const openAgain = await reserve(db, PROJECT_A, 999, 'op-open-o', expiry(60 * MINUTE_MS), {
      now: () => later,
    });
    expect(openAgain.reservedMinor).toBe(50);
    expect(openAgain.expiresAt).toBe(expiry(30 * MINUTE_MS).toISOString());

    const closedAgain = await reserve(db, PROJECT_A, 999, 'op-closed-o', expiry(60 * MINUTE_MS), {
      now: () => later,
    });
    expect(closedAgain.reservationId).toBe(closed.reservationId);
    expect(closedAgain.settledAt).not.toBeNull();

    await expect(
      reserve(db, PROJECT_A, 100, 'op-expired-o', expiry(60 * MINUTE_MS), { now: () => later }),
    ).rejects.toMatchObject({ code: 'OVERAGE_UNACKNOWLEDGED' });
  });
});
