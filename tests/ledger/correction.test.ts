import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { istDayKey, release, reserve, settle } from '../../src/foundation/ledger/ledger';
import { capStates, reservations, settlements } from '../../src/foundation/db/u2-schema';
import { DAY_MS, HOUR_MS, MINUTE_MS, NOW, PROJECT_A, seedU2 } from '../fixtures/u2';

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

describe('correction after release', () => {
  it('books a later confirmed charge once with correctsRelease and no double booking', async () => {
    const r = await reserve(db, PROJECT_A, 100, 'op-correct', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    await release(
      db,
      r.reservationId,
      'provider confirmed no charge',
      { kind: 'provider_confirmation', reference: 'usage-none-001' },
      { now: () => at(MINUTE_MS) },
    );

    let current = await caps(PROJECT_A);
    expect(current.portfolio.reservedMinor).toBe(0);
    expect(current.portfolio.spentMinor).toBe(0);

    const corrected = await settle(db, r.reservationId, 80, 'provider-ref-late', {
      now: () => at(2 * MINUTE_MS),
    });
    expect(corrected.settledMinor).toBe(80);
    expect(corrected.correctsRelease).toBe(true);
    expect(corrected.lateSettlement).toBe(false);

    current = await caps(PROJECT_A);
    expect(current.portfolio.spentMinor).toBe(80);
    expect(current.portfolio.reservedMinor).toBe(0);
    expect(current.projectDay.spentMinor).toBe(80);
    expect(current.projectDay.reservedMinor).toBe(0);

    const replay = await settle(db, r.reservationId, 80, 'provider-ref-again', {
      now: () => at(3 * MINUTE_MS),
    });
    expect(replay.settlementId).toBe(corrected.settlementId);

    const [row] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.reservationId, r.reservationId));
    expect(row?.releasedAt).not.toBeNull();
    expect(row?.settledAt).not.toBeNull();

    const settlementRows = await db.select().from(settlements);
    expect(settlementRows).toHaveLength(1);
    expect(settlementRows[0]?.correctsRelease).toBe(true);

    current = await caps(PROJECT_A);
    expect(current.portfolio.spentMinor).toBe(80);
  });

  it('books a charge confirmed more than 24 hours after release, outside sweep eligibility', async () => {
    const r = await reserve(db, PROJECT_A, 100, 'op-correct-25h', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    await release(
      db,
      r.reservationId,
      'provider confirmed no charge at the time',
      { kind: 'provider_confirmation', reference: 'usage-none-002' },
      { now: () => at(MINUTE_MS) },
    );

    const muchLater = new Date(NOW.getTime() + DAY_MS + HOUR_MS);
    const result = await settle(db, r.reservationId, 75, 'provider-ref-25h', {
      now: () => muchLater,
    });

    expect(result.settledMinor).toBe(75);
    expect(result.correctsRelease).toBe(true);
    expect(result.lateSettlement).toBe(true);

    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.spentMinor).toBe(75);
    expect(portfolio.reservedMinor).toBe(0);
    expect(projectDay.spentMinor).toBe(75);
    expect(projectDay.reservedMinor).toBe(0);

    const replay = await settle(db, r.reservationId, 75, 'provider-ref-25h-replay', {
      now: () => new Date(muchLater.getTime() + MINUTE_MS),
    });
    expect(replay.settlementId).toBe(result.settlementId);
    expect((await caps(PROJECT_A)).portfolio.spentMinor).toBe(75);
    expect(await db.select().from(settlements)).toHaveLength(1);
  });
});
