import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { MoneyError, reserve, setCap } from '../../src/foundation/ledger/ledger';
import {
  capStates,
  costEstimates,
  reservations,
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

const expiry = (ms: number) => new Date(NOW.getTime() + ms);

describe('concurrent reserve', () => {
  it('50 parallel reserves never exceed the ₹10/day cap', async () => {
    const calls = Array.from({ length: 50 }, (_, index) =>
      reserve(db, PROJECT_A, 100, `op-par-day-${index}`, expiry(10 * MINUTE_MS), {
        now: () => NOW,
      }),
    );
    const results = await Promise.allSettled(calls);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');

    expect(fulfilled).toHaveLength(10);
    expect(rejected).toHaveLength(40);
    for (const result of rejected) {
      if (result.status === 'rejected') {
        expect(result.reason).toBeInstanceOf(MoneyError);
        expect((result.reason as MoneyError).code).toBe('CAP_REACHED');
      }
    }

    const rows = await db.select().from(capStates);
    const portfolio = rows.find((row) => row.scope === 'portfolio')!;
    const projectDay = rows.find((row) => row.scope === 'project')!;
    expect(portfolio.reservedMinor).toBe(1_000);
    expect(portfolio.reservedMinor).toBeLessThanOrEqual(portfolio.limitMinor);
    expect(projectDay.reservedMinor).toBe(1_000);
    expect(projectDay.reservedMinor).toBeLessThanOrEqual(projectDay.limitMinor);
    expect(await db.select().from(reservations)).toHaveLength(10);
  });

  it('50 parallel reserves never exceed the ₹500 lifetime cap', async () => {
    await setCap(db, { scope: 'project', projectId: PROJECT_A, limitMinor: 100_000, note: 'test' }, { now: () => NOW });

    const calls = Array.from({ length: 50 }, (_, index) =>
      reserve(db, PROJECT_A, 2_000, `op-par-life-${index}`, expiry(10 * MINUTE_MS), {
        now: () => NOW,
      }),
    );
    const results = await Promise.allSettled(calls);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    expect(fulfilled).toHaveLength(25);

    const rows = await db.select().from(capStates);
    const portfolio = rows.find((row) => row.scope === 'portfolio')!;
    expect(portfolio.limitMinor).toBe(50_000);
    expect(portfolio.reservedMinor).toBe(50_000);
    expect(portfolio.reservedMinor).toBeLessThanOrEqual(portfolio.limitMinor);

    for (const result of results) {
      if (result.status === 'rejected') {
        expect((result.reason as MoneyError).code).toBe('CAP_REACHED');
        expect((result.reason as MoneyError).cap).toBe('portfolio_lifetime');
      }
    }
  });

  it('two reserves on one operationRef create one row and move reserved once', async () => {
    const [a, b] = await Promise.all([
      reserve(db, PROJECT_A, 200, 'op-par-same', expiry(10 * MINUTE_MS), { now: () => NOW }),
      reserve(db, PROJECT_A, 200, 'op-par-same', expiry(10 * MINUTE_MS), { now: () => NOW }),
    ]);

    expect(a.reservationId).toBe(b.reservationId);
    expect(a.reservedMinor).toBe(200);
    expect(b.reservedMinor).toBe(200);

    const rows = await db.select().from(capStates);
    const portfolio = rows.find((row) => row.scope === 'portfolio')!;
    const projectDay = rows.find((row) => row.scope === 'project')!;
    expect(portfolio.reservedMinor).toBe(200);
    expect(projectDay.reservedMinor).toBe(200);
    expect(await db.select().from(reservations)).toHaveLength(1);
    expect(await db.select().from(costEstimates)).toHaveLength(1);
  });
});
