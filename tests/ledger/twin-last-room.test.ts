import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { reserve } from '../../src/foundation/ledger/ledger';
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

const expiry = (ms: number) => new Date(NOW.getTime() + ms);

describe('twin reserve on the last room', () => {
  it('returns the same reservation to both callers, never CAP_REACHED, and reserved moves once', async () => {
    await reserve(db, PROJECT_A, 900, 'op-base', expiry(10 * MINUTE_MS), { now: () => NOW });

    const [first, second] = await Promise.all([
      reserve(db, PROJECT_A, 100, 'op-twin', expiry(10 * MINUTE_MS), { now: () => NOW }),
      reserve(db, PROJECT_A, 100, 'op-twin', expiry(10 * MINUTE_MS), { now: () => NOW }),
    ]);

    expect(first.reservationId).toBe(second.reservationId);
    expect(first.reservedMinor).toBe(100);
    expect(second.reservedMinor).toBe(100);

    const twinRows = await db
      .select()
      .from(reservations)
      .where(eq(reservations.operationRef, 'op-twin'));
    expect(twinRows).toHaveLength(1);

    const rows = await db.select().from(capStates);
    const portfolio = rows.find((row) => row.scope === 'portfolio')!;
    const projectDay = rows.find((row) => row.scope === 'project')!;
    expect(portfolio.reservedMinor).toBe(1_000);
    expect(projectDay.reservedMinor).toBe(1_000);
  });
});
