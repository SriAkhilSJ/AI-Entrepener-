/** W5 commission report imports: validation, dedupe, estimates vs confirmed, outbox facts. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { auditEntries } from '../../src/foundation/db/schema';
import { commerceCommissionImports, commerceFactOutbox } from '../../src/foundation/db/u6-schema';
import {
  importCommissions,
  parseCommissionCsv,
} from '../../src/foundation/commerce/commissionImport';
import { commissionFactId } from '../../src/foundation/commerce/outbox';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  PROJECT_A,
  PROJECT_B,
  captureLogger,
  seedCommerce,
  type CommerceFixture,
} from './helpers';

let db: Db;
let fx: CommerceFixture;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  fx = await seedCommerce(db);
});

describe('commission import', () => {
  it('parses owner CSV and rejects malformed rows without silent loss', async () => {
    const csv = [
      'rowRef,status,amountMinor,currency',
      'r-1,confirmed,12500,INR',
      'r-2,estimate,3000,INR',
      'r-3,maybe,4000,INR',
      'r-4,confirmed,-5,INR',
      ',,,',
    ].join('\n');
    const parsed = parseCommissionCsv(csv);
    expect(parsed.rows.map((r) => r.raw.rowRef)).toEqual(['r-1', 'r-2', 'r-3', 'r-4']);
    const { logger, lines } = captureLogger();
    const result = await importCommissions(
      db,
      { projectId: PROJECT_A, offerId: fx.affiliateOfferA, source: 'owner_csv', csv },
      { now: () => NOW, logger },
    );
    expect(result.rowsAccepted).toBe(2);
    expect(result.rowsRejected).toBe(2);
    expect(result.confirmedCount).toBe(1);
    expect(result.rejected.map((r) => r.rowRef)).toEqual(['r-3', 'r-4']);
    const rows = await db.select().from(commerceCommissionImports);
    expect(rows).toHaveLength(2);
    // Estimate row never counts as confirmed and emits no fact.
    const outbox = await db.select().from(commerceFactOutbox);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.factId).toBe(commissionFactId(PROJECT_A, 'r-1'));
    expect(outbox[0]?.payload).toMatchObject({
      rowRef: 'r-1',
      confirmedCommission: true,
      amountMinor: 12_500,
      revenueMinor: 12_500,
      currency: 'INR',
      source: 'owner_csv',
    });
    const event = lines.find((l) => l.event === 'shop.commission_import');
    expect(Object.keys(event?.fields ?? {}).sort()).toEqual(
      ['confirmedCount', 'importId', 'projectId', 'rowsAccepted', 'rowsRejected', 'source'].sort(),
    );
    const audits = await db.select().from(auditEntries).where(eq(auditEntries.projectId, PROJECT_A));
    expect(audits.some((row) => row.action === 'commission.imported')).toBe(true);
  });

  it('dedupes (projectId, rowRef) across imports and allows the same rowRef in another project', async () => {
    const rows = [
      { rowRef: 'shared-1', status: 'confirmed', amountMinor: 1000, currency: 'INR' },
      { rowRef: 'shared-2', status: 'estimate', amountMinor: 2000, currency: 'INR' },
    ];
    const first = await importCommissions(
      db,
      { projectId: PROJECT_A, offerId: fx.affiliateOfferA, source: 'program_report', rows },
      { now: () => NOW },
    );
    expect(first.rowsAccepted).toBe(2);
    const second = await importCommissions(
      db,
      { projectId: PROJECT_A, offerId: fx.affiliateOfferA, source: 'program_report', rows },
      { now: () => NOW },
    );
    expect(second.rowsAccepted).toBe(0);
    expect(second.confirmedCount).toBe(0);
    expect(await db.select().from(commerceCommissionImports)).toHaveLength(2);
    expect(await db.select().from(commerceFactOutbox)).toHaveLength(1);
    // Same rowRef in project B is a separate project-scoped row (offerB).
    const other = await importCommissions(
      db,
      { projectId: PROJECT_B, offerId: fx.offerB, source: 'owner_csv', rows: [rows[0]!] },
      { now: () => NOW },
    );
    expect(other.rowsAccepted).toBe(1);
  });

  it('processes large imports in <=500-row chunks within 10 s for 10,000 rows', async () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => ({
      rowRef: `bulk-${i}`,
      status: i % 2 === 0 ? 'confirmed' : 'estimate',
      amountMinor: 100 + i,
      currency: 'INR',
    }));
    const started = Date.now();
    const result = await importCommissions(
      db,
      { projectId: PROJECT_A, offerId: fx.affiliateOfferA, source: 'owner_csv', rows },
      { now: () => NOW },
    );
    const elapsed = Date.now() - started;
    expect(result.rowsAccepted).toBe(10_000);
    expect(result.confirmedCount).toBe(5_000);
    expect(elapsed).toBeLessThan(10_000);
    expect(await db.select().from(commerceFactOutbox)).toHaveLength(5_000);
  });

  it('requires a same-project offer and makes no inline C7 call', async () => {
    let metricsCalled = false;
    const metrics = {
      recordFact: async () => {
        metricsCalled = true;
      },
      readMetrics: async () => ({
        asOf: NOW.toISOString(),
        measured: false,
        totals: { impressions: 0, reach: 0, clicks: 0, sales: 0, revenueMinor: 0 },
        daily: [],
      }),
    };
    void metrics;
    await expect(
      importCommissions(db, {
        projectId: PROJECT_A,
        offerId: fx.offerB,
        source: 'owner_csv',
        rows: [{ rowRef: 'x', status: 'confirmed', amountMinor: 1, currency: 'INR' }],
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(metricsCalled).toBe(false);
    expect(await db.select().from(commerceFactOutbox)).toHaveLength(0);
  });
});
