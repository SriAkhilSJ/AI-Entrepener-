import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { expire, istDayKey, release, reserve, settle } from '../../src/foundation/ledger/ledger';
import { capStates, reservations } from '../../src/foundation/db/u2-schema';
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

describe('expiry', () => {
  it('returns the reserved hold exactly once', async () => {
    await reserve(db, PROJECT_A, 100, 'op-exp-1', expiry(10 * MINUTE_MS), { now: () => NOW });

    const firstSweep = await expire(db, at(11 * MINUTE_MS));
    expect(firstSweep).toBe(1);
    let current = await caps(PROJECT_A);
    expect(current.portfolio.reservedMinor).toBe(0);
    expect(current.projectDay.reservedMinor).toBe(0);

    const [row] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.operationRef, 'op-exp-1'));
    expect(row?.expiredAt).not.toBeNull();

    const secondSweep = await expire(db, at(12 * MINUTE_MS));
    expect(secondSweep).toBe(0);
    current = await caps(PROJECT_A);
    expect(current.portfolio.reservedMinor).toBe(0);
    expect(current.projectDay.reservedMinor).toBe(0);
  });

  it('a late settle adds only spend and never returns the hold twice', async () => {
    const r = await reserve(db, PROJECT_A, 100, 'op-exp-settle', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    await expire(db, at(11 * MINUTE_MS));

    const result = await settle(db, r.reservationId, 80, 'ref-late', {
      now: () => at(12 * MINUTE_MS),
    });
    expect(result.lateSettlement).toBe(true);
    expect(result.settledMinor).toBe(80);

    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.reservedMinor).toBe(0);
    expect(portfolio.spentMinor).toBe(80);
    expect(projectDay.reservedMinor).toBe(0);
    expect(projectDay.spentMinor).toBe(80);
    expect(portfolio.reservedMinor).toBeGreaterThanOrEqual(0);
    expect(projectDay.reservedMinor).toBeGreaterThanOrEqual(0);
  });

  it('skips a released reservation in the sweep and never returns its hold twice', async () => {
    const r = await reserve(db, PROJECT_A, 100, 'op-exp-released', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    await release(
      db,
      r.reservationId,
      'connection never opened',
      { kind: 'pre_send_failure', detail: 'connect ECONNREFUSED before any request bytes were sent' },
      { now: () => at(5 * MINUTE_MS) },
    );

    let current = await caps(PROJECT_A);
    expect(current.portfolio.reservedMinor).toBe(0);
    expect(current.projectDay.reservedMinor).toBe(0);

    const swept = await expire(db, at(11 * MINUTE_MS));
    expect(swept).toBe(0);
    current = await caps(PROJECT_A);
    expect(current.portfolio.reservedMinor).toBe(0);
    expect(current.projectDay.reservedMinor).toBe(0);

    const [row] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.operationRef, 'op-exp-released'));
    expect(row?.releasedAt).not.toBeNull();
    expect(row?.expiredAt).toBeNull();
  });

  it('keeps reserved non-negative when an expired reservation is released after the sweep', async () => {
    const r = await reserve(db, PROJECT_A, 100, 'op-exp-release', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    await expire(db, at(11 * MINUTE_MS));
    await release(
      db,
      r.reservationId,
      'provider confirmed no charge after the window',
      { kind: 'provider_confirmation', reference: 'usage-not-found-window-exceeded' },
      { now: () => at(12 * MINUTE_MS) },
    );

    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.reservedMinor).toBe(0);
    expect(projectDay.reservedMinor).toBe(0);
  });
});
