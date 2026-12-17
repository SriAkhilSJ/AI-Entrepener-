import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { acknowledgeOverage, expire, reserve, settle } from '../../src/foundation/ledger/ledger';
import { auditEntries } from '../../src/foundation/db/schema';
import { overages } from '../../src/foundation/db/u2-schema';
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

describe('overage acknowledgement', () => {
  it('refuses new reserves until acknowledged, then clears the refusal and audits OVERAGE_ACKNOWLEDGED', async () => {
    const r = await reserve(db, PROJECT_A, 100, 'op-ack-flow', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    await settle(db, r.reservationId, 160, 'ref-ack-flow', { now: () => at(MINUTE_MS) });

    await expect(
      reserve(db, PROJECT_A, 50, 'op-ack-blocked', expiry(10 * MINUTE_MS), { now: () => at(2 * MINUTE_MS) }),
    ).rejects.toMatchObject({ code: 'OVERAGE_UNACKNOWLEDGED' });

    const [before] = await db.select().from(overages).where(eq(overages.reservationId, r.reservationId));
    expect(before?.acknowledgedAt).toBeNull();

    await acknowledgeOverage(db, PROJECT_A, r.reservationId, 'owner reviewed the invoice', {
      now: () => at(3 * MINUTE_MS),
    });

    const [after] = await db.select().from(overages).where(eq(overages.reservationId, r.reservationId));
    expect(after?.acknowledgedAt).not.toBeNull();
    expect(after?.acknowledgedAt?.getTime()).toBe(at(3 * MINUTE_MS).getTime());

    const audits = (await db.select().from(auditEntries)).filter(
      (row) => row.action === 'OVERAGE_ACKNOWLEDGED',
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]?.projectId).toBe(PROJECT_A);
    expect(audits[0]?.details).toMatchObject({ reservationId: r.reservationId });

    const next = await reserve(db, PROJECT_A, 50, 'op-ack-ok', expiry(10 * MINUTE_MS), {
      now: () => at(4 * MINUTE_MS),
    });
    expect(next.reservedMinor).toBe(50);
  });

  it('a second acknowledgement is idempotent and writes no second audit entry', async () => {
    const r = await reserve(db, PROJECT_A, 100, 'op-ack-idem', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    await settle(db, r.reservationId, 140, 'ref-ack-idem', { now: () => at(MINUTE_MS) });
    await acknowledgeOverage(db, PROJECT_A, r.reservationId, 'first note', {
      now: () => at(2 * MINUTE_MS),
    });
    const [first] = await db.select().from(overages).where(eq(overages.reservationId, r.reservationId));
    await acknowledgeOverage(db, PROJECT_A, r.reservationId, 'second note', {
      now: () => at(5 * MINUTE_MS),
    });
    const [second] = await db.select().from(overages).where(eq(overages.reservationId, r.reservationId));

    expect(second?.acknowledgedAt?.getTime()).toBe(first?.acknowledgedAt?.getTime());
    const audits = (await db.select().from(auditEntries)).filter(
      (row) => row.action === 'OVERAGE_ACKNOWLEDGED',
    );
    expect(audits).toHaveLength(1);
  });

  it('refuses acknowledging an overage that does not exist', async () => {
    await expect(
      acknowledgeOverage(db, PROJECT_A, '00000000-0000-4000-8000-000000000000', 'note', {
        now: () => NOW,
      }),
    ).rejects.toMatchObject({ code: 'UNKNOWN_OVERAGE' });
  });

  it('does not create an overage on an exact-reservation settle', async () => {
    const r = await reserve(db, PROJECT_A, 100, 'op-no-overage', expiry(10 * MINUTE_MS), {
      now: () => NOW,
    });
    await settle(db, r.reservationId, 100, 'ref-exact', { now: () => at(MINUTE_MS) });
    expect(await db.select().from(overages)).toHaveLength(0);
    await expire(db, at(20 * MINUTE_MS)); // settled reservations are not swept
  });
});
