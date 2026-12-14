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
  settleForOperation,
} from '../../src/foundation/ledger/ledger';
import {
  capStates,
  moneyExceptions,
  opsHolds,
  settlements,
} from '../../src/foundation/db/u2-schema';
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
    ),
  };
}

describe('exception settlement races', () => {
  it('two concurrent settlements of one operation with an open exception return the same Settlement, close once and release once', async () => {
    await reserve(db, PROJECT_A, 100, 'op-exc-race', expiry(10 * MINUTE_MS), { now: () => NOW });
    await expire(db, at(11 * MINUTE_MS));
    const exception = await openException(db, PROJECT_A, 'op-exc-race', { now: () => at(11 * MINUTE_MS) });
    expect(exception.heldMinor).toBe(100);

    const [first, second] = await Promise.all([
      settleForOperation(db, PROJECT_A, 'op-exc-race', 80, 'ref-race-1', { now: () => at(12 * MINUTE_MS) }),
      settleForOperation(db, PROJECT_A, 'op-exc-race', 80, 'ref-race-2', { now: () => at(12 * MINUTE_MS) }),
    ]);

    expect(first.settlementId).toBe(second.settlementId);
    expect(first.settledMinor).toBe(80);
    expect(second.settledMinor).toBe(80);
    expect(await db.select().from(settlements)).toHaveLength(1);

    const exceptionRows = await db.select().from(moneyExceptions);
    expect(exceptionRows).toHaveLength(1);
    expect(exceptionRows[0]?.resolvedAt).not.toBeNull();
    const holdRows = await db.select().from(opsHolds);
    expect(holdRows).toHaveLength(1);
    expect(holdRows[0]?.releasedAt).not.toBeNull();

    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.spentMinor).toBe(80);
    expect(portfolio.reservedMinor).toBe(0);
    expect(projectDay.spentMinor).toBe(80);
    expect(projectDay.reservedMinor).toBe(0);
  });

  it('blocks its own project while an exception is open, but another project succeeds when room remains', async () => {
    await reserve(db, PROJECT_A, 100, 'op-exc-block', expiry(10 * MINUTE_MS), { now: () => NOW });
    await expire(db, at(11 * MINUTE_MS));
    const exception = await openException(db, PROJECT_A, 'op-exc-block', { now: () => at(11 * MINUTE_MS) });

    await expect(
      reserve(db, PROJECT_A, 50, 'op-exc-block-next', expiry(10 * MINUTE_MS), { now: () => at(12 * MINUTE_MS) }),
    ).rejects.toMatchObject({ code: 'MONEY_EXCEPTION_OPEN' });

    // Room remains in the portfolio: the other project is not frozen.
    const b = await reserve(db, PROJECT_B, 100, 'op-other-room', expiry(10 * MINUTE_MS), {
      now: () => at(12 * MINUTE_MS),
    });
    expect(b.reservedMinor).toBe(100);

    await resolveException(db, exception.exceptionId, 50, 'invoice', { now: () => at(13 * MINUTE_MS) });
    const a = await reserve(db, PROJECT_A, 100, 'op-after-resolve', expiry(10 * MINUTE_MS), {
      now: () => at(14 * MINUTE_MS),
    });
    expect(a.reservedMinor).toBe(100);
  });

  it('refuses another project only when the OpsHold leaves insufficient portfolio room, then allows it after resolution', async () => {
    await setCap(db, { scope: 'portfolio', limitMinor: 200, note: 'test' }, { now: () => NOW });
    await reserve(db, PROJECT_A, 100, 'op-exc-room', expiry(10 * MINUTE_MS), { now: () => NOW });
    await expire(db, at(11 * MINUTE_MS));
    const exception = await openException(db, PROJECT_A, 'op-exc-room', { now: () => at(11 * MINUTE_MS) });

    let refusal: unknown;
    try {
      await reserve(db, PROJECT_B, 150, 'op-other-no-room', expiry(10 * MINUTE_MS), {
        now: () => at(12 * MINUTE_MS),
      });
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(MoneyError);
    expect((refusal as MoneyError).code).toBe('CAP_REACHED');
    expect((refusal as MoneyError).cap).toBe('portfolio_lifetime');
    expect((refusal as MoneyError).remainingMinor).toBe(100);

    await resolveException(db, exception.exceptionId, 80, 'owner resolved', { now: () => at(13 * MINUTE_MS) });
    const b = await reserve(db, PROJECT_B, 100, 'op-other-now-fits', expiry(10 * MINUTE_MS), {
      now: () => at(14 * MINUTE_MS),
    });
    expect(b.reservedMinor).toBe(100);

    const { portfolio } = await caps(PROJECT_B);
    expect(portfolio.spentMinor).toBe(80);
    expect(portfolio.reservedMinor).toBe(100);
  });
});
