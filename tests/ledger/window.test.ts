import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { computeWindowSeconds, expire, istDayKey, reserve } from '../../src/foundation/ledger/ledger';
import {
  MAX_ATTEMPTS,
  reservationExpiresAt,
  reservationWindowMs,
  reservationWindowSeconds,
} from '../../src/foundation/provider/capability';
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

async function caps(projectId: string, day: string = istDayKey(NOW)) {
  const rows = await db.select().from(capStates);
  return {
    portfolio: rows.find((row) => row.scope === 'portfolio')!,
    projectDay: rows.find(
      (row) => row.scope === 'project' && row.projectId === projectId && row.day === day,
    ),
  };
}

describe('reservation window (BR2.10)', () => {
  it('video T=600s, N=2 gives exactly 2100 seconds', () => {
    expect(MAX_ATTEMPTS).toBe(2);
    expect(computeWindowSeconds('video', 2)).toBe(2100);
    expect(computeWindowSeconds('reasoning', 2)).toBe(660);
    expect(computeWindowSeconds('search', 2)).toBe(360);
    expect(reservationWindowSeconds('video')).toBe(2100);
    expect(reservationWindowMs('video')).toBe(2_100_000);
    expect(reservationExpiresAt('video', NOW).getTime()).toBe(NOW.getTime() + 2_100_000);
  });

  it('treats a reservation as inside the window at expiresAt - 1s and outside at expiresAt + 1s', async () => {
    const expires = reservationExpiresAt('video', NOW);
    const first = await reserve(db, PROJECT_A, 100, 'op-window-bounds', expires, { now: () => NOW });
    const nextExpiry = new Date(expires.getTime() + 10 * MINUTE_MS);

    const inside = await reserve(db, PROJECT_A, 100, 'op-window-bounds', nextExpiry, {
      now: () => new Date(expires.getTime() - 1_000),
    });
    expect(inside.expiresAt).toBe(first.expiresAt);
    expect(inside.reservedMinor).toBe(100);

    const outside = await reserve(db, PROJECT_A, 100, 'op-window-bounds', nextExpiry, {
      now: () => new Date(expires.getTime() + 1_000),
    });
    expect(outside.expiresAt).toBe(nextExpiry.toISOString());
    expect(outside.reservedMinor).toBe(100);

    const current = await caps(PROJECT_A);
    expect(current.portfolio.reservedMinor).toBe(100);
    expect(current.projectDay?.reservedMinor).toBe(100);
  });

  it('treats the reservation as open one millisecond before expiresAt and expired at the exact boundary', async () => {
    const expires = reservationExpiresAt('video', NOW);
    const first = await reserve(db, PROJECT_A, 100, 'op-window', expires, { now: () => NOW });

    const oneMsBefore = new Date(expires.getTime() - 1);
    const before = await reserve(db, PROJECT_A, 100, 'op-window', new Date(expires.getTime() + 10 * MINUTE_MS), {
      now: () => oneMsBefore,
    });
    expect(before.expiresAt).toBe(first.expiresAt);
    expect(before.reservedMinor).toBe(100);
    let current = await caps(PROJECT_A);
    expect(current.portfolio.reservedMinor).toBe(100);

    const renewedExpiry = new Date(expires.getTime() + 10 * MINUTE_MS);
    const atBoundary = await reserve(db, PROJECT_A, 100, 'op-window', renewedExpiry, {
      now: () => expires,
    });
    expect(atBoundary.expiresAt).toBe(renewedExpiry.toISOString());
    expect(atBoundary.reservedMinor).toBe(100);
    current = await caps(PROJECT_A);
    expect(current.portfolio.reservedMinor).toBe(100);
    expect(current.projectDay?.reservedMinor).toBe(100);
  });

  it('an expired-and-swept renewal re-applies the RECORDED reservedMinor, not a new estimate', async () => {
    const r = await reserve(db, PROJECT_A, 300, 'op-renew-recorded', at(10 * MINUTE_MS), {
      now: () => NOW,
    });
    await expire(db, at(11 * MINUTE_MS));
    let current = await caps(PROJECT_A);
    expect(current.portfolio.reservedMinor).toBe(0);

    const renewed = await reserve(db, PROJECT_A, 50, 'op-renew-recorded', at(40 * MINUTE_MS), {
      now: () => at(12 * MINUTE_MS),
    });
    expect(renewed.reservationId).toBe(r.reservationId);
    expect(renewed.reservedMinor).toBe(300);
    expect(renewed.expiredAt).toBeNull();
    expect(renewed.expiresAt).toBe(at(40 * MINUTE_MS).toISOString());

    current = await caps(PROJECT_A);
    expect(current.portfolio.reservedMinor).toBe(300);
    expect(current.projectDay?.reservedMinor).toBe(300);

    const [row] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.reservationId, r.reservationId));
    expect(row?.reservedMinor).toBe(300);
    expect(row?.expiredAt).toBeNull();
  });

  it('an expired-and-swept renewal re-checks both caps and refuses when the recorded hold no longer fits', async () => {
    const r = await reserve(db, PROJECT_A, 600, 'op-renew-caps', at(10 * MINUTE_MS), {
      now: () => NOW,
    });
    await expire(db, at(11 * MINUTE_MS));
    // Fill 500 of the ₹10/day cap, leaving only 500: the recorded 600 no longer fits.
    await reserve(db, PROJECT_A, 500, 'op-renew-fill', at(30 * MINUTE_MS), {
      now: () => at(12 * MINUTE_MS),
    });

    await expect(
      reserve(db, PROJECT_A, 600, 'op-renew-caps', at(40 * MINUTE_MS), {
        now: () => at(13 * MINUTE_MS),
      }),
    ).rejects.toMatchObject({ code: 'CAP_REACHED', cap: 'project_daily' });

    const current = await caps(PROJECT_A);
    expect(current.portfolio.reservedMinor).toBe(500);
    expect(current.projectDay?.reservedMinor).toBe(500);
    const [row] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.reservationId, r.reservationId));
    expect(row?.expiredAt).not.toBeNull();
  });
});
