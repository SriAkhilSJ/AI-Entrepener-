import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import {
  istDayKey,
  reserve,
  settle,
  settleForOperation,
} from '../../src/foundation/ledger/ledger';
import { capStates, reservations, settlements } from '../../src/foundation/db/u2-schema';
import { MINUTE_MS, NOW, PROJECT_A, PROJECT_B, seedU2 } from '../fixtures/u2';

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

describe('project-scoped operation identity', () => {
  it('the same operationRef in two projects is two operations', async () => {
    const a = await reserve(db, PROJECT_A, 100, 'same-ref', expiry(10 * MINUTE_MS), { now: () => NOW });
    const b = await reserve(db, PROJECT_B, 200, 'same-ref', expiry(10 * MINUTE_MS), { now: () => NOW });

    expect(a.reservationId).not.toBe(b.reservationId);
    expect(a.projectId).toBe(PROJECT_A);
    expect(b.projectId).toBe(PROJECT_B);
    expect(a.reservedMinor).toBe(100);
    expect(b.reservedMinor).toBe(200);

    const portfolio = (await caps(PROJECT_A)).portfolio;
    expect(portfolio.reservedMinor).toBe(300);
    expect((await caps(PROJECT_A)).projectDay.reservedMinor).toBe(100);
    expect((await caps(PROJECT_B)).projectDay.reservedMinor).toBe(200);
    expect(await db.select().from(reservations)).toHaveLength(2);

    await settleForOperation(db, PROJECT_A, 'same-ref', 90, 'ref-a', { now: () => at(MINUTE_MS) });

    expect((await caps(PROJECT_A)).projectDay.spentMinor).toBe(90);
    expect((await caps(PROJECT_A)).projectDay.reservedMinor).toBe(0);
    expect((await caps(PROJECT_B)).projectDay.spentMinor).toBe(0);
    expect((await caps(PROJECT_B)).projectDay.reservedMinor).toBe(200);
    expect((await caps(PROJECT_A)).portfolio.spentMinor).toBe(90);
    expect((await caps(PROJECT_A)).portfolio.reservedMinor).toBe(200);
  });

  it('refuses a settle that names the wrong project', async () => {
    const r = await reserve(db, PROJECT_A, 100, 'op-wrong-project', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });

    await expect(
      settleForOperation(db, PROJECT_B, 'op-wrong-project', 50, 'ref-wrong', { now: () => at(MINUTE_MS) }),
    ).rejects.toMatchObject({ code: 'UNKNOWN_OPERATION' });

    await expect(
      settle(db, r.reservationId, 50, 'ref-wrong', { projectId: PROJECT_B, now: () => at(MINUTE_MS) }),
    ).rejects.toMatchObject({ code: 'PROJECT_MISMATCH' });

    expect(await db.select().from(settlements)).toHaveLength(0);
    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.spentMinor).toBe(0);
    expect(portfolio.reservedMinor).toBe(100);
    expect(projectDay.spentMinor).toBe(0);
    expect(projectDay.reservedMinor).toBe(100);
  });
});
