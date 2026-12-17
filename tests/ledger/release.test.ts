import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import {
  MoneyError,
  istDayKey,
  openException,
  release,
  reserve,
  resolveException,
  settle,
} from '../../src/foundation/ledger/ledger';
import { capStates, moneyExceptions, reservations, settlements } from '../../src/foundation/db/u2-schema';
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

describe('release', () => {
  it('refuses a release without proof of pre-send failure or provider confirmation', async () => {
    const r = await reserve(db, PROJECT_A, 100, 'op-release-noproof', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    const badProofs = [
      undefined,
      null,
      { kind: 'pre_send_failure', detail: '   ' },
      { kind: 'provider_confirmation', reference: '' },
      { kind: 'assumption', detail: 'probably did not charge' },
      {},
    ] as never[];

    for (const proof of badProofs) {
      await expect(release(db, r.reservationId, 'failed', proof, { now: () => at(MINUTE_MS) })).rejects.toMatchObject({
        code: 'RELEASE_PROOF_REQUIRED',
      });
    }

    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.reservedMinor).toBe(100);
    expect(projectDay.reservedMinor).toBe(100);
    const [row] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.reservationId, r.reservationId));
    expect(row?.releasedAt).toBeNull();
  });

  it('is idempotent on a second release and changes nothing', async () => {
    const r = await reserve(db, PROJECT_A, 100, 'op-release-idem', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    await release(
      db,
      r.reservationId,
      'connection refused before send',
      { kind: 'pre_send_failure', detail: 'ECONNREFUSED before request bytes' },
      { now: () => at(MINUTE_MS) },
    );
    const afterFirst = await caps(PROJECT_A);
    const [firstRow] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.reservationId, r.reservationId));

    await release(
      db,
      r.reservationId,
      'second tap',
      { kind: 'provider_confirmation', reference: 'confirmed-once-more' },
      { now: () => at(5 * MINUTE_MS) },
    );

    const afterSecond = await caps(PROJECT_A);
    const [secondRow] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.reservationId, r.reservationId));
    expect(afterSecond.portfolio.reservedMinor).toBe(afterFirst.portfolio.reservedMinor);
    expect(afterSecond.portfolio.reservedMinor).toBe(0);
    expect(afterSecond.projectDay.reservedMinor).toBe(0);
    expect(secondRow?.releasedAt?.getTime()).toBe(firstRow?.releasedAt?.getTime());
  });

  it('turns a later unreadable usage into a money exception with an OpsHold, never a zero', async () => {
    const r = await reserve(db, PROJECT_A, 100, 'op-release-unreadable', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    await release(
      db,
      r.reservationId,
      'provider confirmed no charge',
      { kind: 'provider_confirmation', reference: 'usage-none-003' },
      { now: () => at(MINUTE_MS) },
    );

    const exception = await openException(db, PROJECT_A, 'op-release-unreadable', {
      now: () => at(2 * MINUTE_MS),
    });
    expect(exception.exceptionId).toBeTruthy();
    expect(exception.heldMinor).toBe(100);

    let current = await caps(PROJECT_A);
    expect(current.portfolio.spentMinor).toBe(0);
    expect(current.portfolio.reservedMinor).toBe(100);
    expect(current.projectDay.reservedMinor).toBe(100);
    expect(await db.select().from(settlements)).toHaveLength(0);
    expect(await db.select().from(moneyExceptions)).toHaveLength(1);

    // Resolving books the actual with correctsRelease, not a zero.
    const resolved = await resolveException(db, exception.exceptionId, 60, 'provider invoice says 60', {
      now: () => at(3 * MINUTE_MS),
    });
    expect(resolved.settledMinor).toBe(60);
    expect(resolved.correctsRelease).toBe(true);

    current = await caps(PROJECT_A);
    expect(current.portfolio.spentMinor).toBe(60);
    expect(current.portfolio.reservedMinor).toBe(0);
    expect(current.projectDay.spentMinor).toBe(60);
    expect(current.projectDay.reservedMinor).toBe(0);
  });

  it('turns a later confirmed charge into a correction Settlement, not a zero', async () => {
    const r = await reserve(db, PROJECT_A, 100, 'op-release-charged', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    await release(
      db,
      r.reservationId,
      'provider confirmed no charge',
      { kind: 'provider_confirmation', reference: 'usage-none-004' },
      { now: () => at(MINUTE_MS) },
    );

    const result = await settle(db, r.reservationId, 90, 'provider-ref-charged', {
      now: () => at(2 * MINUTE_MS),
    });
    expect(result.settledMinor).toBe(90);
    expect(result.correctsRelease).toBe(true);
    const { portfolio } = await caps(PROJECT_A);
    expect(portfolio.spentMinor).toBe(90);
    expect(portfolio.reservedMinor).toBe(0);
    expect(await db.select().from(settlements)).toHaveLength(1);
  });

  it('reports a MoneyError with code RELEASE_PROOF_REQUIRED as a class instance', async () => {
    const r = await reserve(db, PROJECT_A, 50, 'op-release-class', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    let thrown: unknown;
    try {
      await release(db, r.reservationId, 'no proof', { kind: 'assumption' } as never, { now: () => NOW });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(MoneyError);
    expect((thrown as MoneyError).code).toBe('RELEASE_PROOF_REQUIRED');
    expect((thrown as MoneyError).retryable).toBe(false);
  });
});
