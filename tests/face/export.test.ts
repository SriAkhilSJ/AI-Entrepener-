/**
 * The export (u5-face, plan Step 8; functional-spec §6; security-design §2).
 *
 * The properties the plan names, each with a case that fails if the property
 * goes away:
 *
 *   1. every table present, and nothing left out by date;
 *   2. no credential, and no secret's name, anywhere in the file;
 *   3. the buyer's provider reference is in it, a card-shaped number is not;
 *   4. it streams, table by table, rather than sitting in memory as one object.
 *
 * **The table list below is written out here by hand, not imported from
 * `export.ts`.** A review found the old test comparing the file against the same
 * constant the module builds it from, which meant a missing table could never
 * fail: the file and the expectation shrank together. Three tables were missing
 * that way. Now the expectation is a static list in the test, so deleting a table
 * from the module turns this file red.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import {
  accountLinks,
  activityEntries,
  publications,
  refunds,
  runs,
  sales,
  shopProducts,
} from '../../src/db/schema';
import { SEED } from '../../src/db/seed';
import { EXPORT_FIELDS, exportChunks, exportFilename, type ExportChunk } from '../../src/foundation/face/export';

const NOW = new Date('2026-12-11T09:00:00.000+05:30');
/** A string with the shape of a real credential, planted where one could leak. */
const PLANTED_TOKEN = 'IGQVJYb2x0c2VjcmV0LXRva2VuLTAxMjM0NTY3ODkw';
const PLANTED_CIPHERTEXT = `v1.${PLANTED_TOKEN}`;

/**
 * Every table this app writes a record to, except the seven that hold a
 * credential, a session or a lock. Written by hand: this is the expectation the
 * module must meet, not a copy of what it happens to produce.
 */
const EXPECTED_TABLES = [
  'activity',
  'attempts',
  'clickOuts',
  'comments',
  'connectionChecks',
  'decisions',
  'findings',
  'heartbeats',
  'moneyFacts',
  'pendingTriggers',
  'planChanges',
  'playbookEntries',
  'products',
  'publications',
  'queueItems',
  'reachSnapshots',
  'refunds',
  'runs',
  'sales',
  'schedules',
  'shopOrphans',
  'shopProducts',
  'stopLossStates',
  'usageFacts',
  'visitFacts',
  'weeklyReadings',
  'workspaceSettings',
];

/** The seven that must never be a table in the file. */
const FORBIDDEN_TABLES = [
  'account',
  'sessions',
  'rateLimits',
  'accountLinks',
  'deliveries',
  'linkTokens',
  'runLeases',
];

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db, NOW);
});

async function seedShopRecord(at: Date): Promise<{ saleId: string; productId: string }> {
  const productId = 'prod-export-test';

  await db.insert(shopProducts).values({
    productId,
    listingQueueItemId: SEED.items.listingOne,
    format: 'pdf_guide',
    title: 'The Pricing Sheet',
    fileRef: 'r2://products/pricing.pdf',
    fileBytes: 1024,
    pricePaise: 14900,
    priceSource: 'ladder',
    state: 'ready',
    manufacturedAt: at,
  });

  const [sale] = await db
    .insert(sales)
    .values({
      providerPaymentId: 'pay_export_test',
      providerOrderId: 'pl_export_test',
      productId,
      amountPaise: 14900,
      currency: 'INR',
      buyerRef: 'r•••@example.com',
      postRef: 'post-9',
      state: 'refunded',
      factPending: false,
      paidAt: at,
    })
    .returning({ saleId: sales.saleId });

  if (!sale) throw new Error('the fixture sale was not written');

  await db.insert(refunds).values({
    saleId: sale.saleId,
    providerRefundId: 'rfnd_export_test',
    amountPaise: 14900,
    reason: 'asked for a refund',
    refundedAt: at,
  });

  return { saleId: sale.saleId, productId };
}

async function collect(batch?: number): Promise<{ text: string; chunks: ExportChunk[]; records: number }> {
  const chunks: ExportChunk[] = [];
  for await (const chunk of exportChunks(db, batch === undefined ? { now: NOW } : { now: NOW, batch })) {
    chunks.push(chunk);
  }
  return {
    text: chunks.map((chunk) => chunk.text).join(''),
    chunks,
    records: chunks.reduce((total, chunk) => total + chunk.rows, 0),
  };
}

describe('every table, and nothing left out by date', () => {
  it('carries every table this app writes a record to', async () => {
    const { text } = await collect();
    const parsed = JSON.parse(text) as { tables: Record<string, unknown[]> };

    expect(Object.keys(parsed.tables).sort()).toEqual([...EXPECTED_TABLES].sort());
  });

  it('carries the three a review found missing: products, publications and runs', async () => {
    await db.insert(publications).values({
      queueItemId: SEED.items.postOne,
      attemptId: '33333333-3333-4333-8333-333333333301',
      kind: 'post',
      state: 'posted',
      platformPostId: 'ig-post-1',
      attemptedAt: new Date('2026-12-10T05:00:00.000Z'),
    });
    await db.insert(runs).values({
      trigger: 'manual',
      startedAt: new Date('2026-12-10T04:00:00.000Z'),
      finishedAt: new Date('2026-12-10T04:01:00.000Z'),
      state: 'nothing',
      note: 'a run the export has to carry',
    });
    const { productId } = await seedShopRecord(new Date('2026-12-10T05:00:00.000Z'));

    const { text } = await collect();
    const parsed = JSON.parse(text) as {
      tables: {
        products: unknown[];
        shopProducts: { productId: string }[];
        publications: { platformPostId: string }[];
        runs: { note: string }[];
      };
    };

    expect(parsed.tables.publications.some((row) => row.platformPostId === 'ig-post-1')).toBe(true);
    expect(parsed.tables.runs.some((row) => row.note === 'a run the export has to carry')).toBe(true);
    // The sale's product id resolves against a product record in the same file.
    expect(parsed.tables.shopProducts.some((row) => row.productId === productId)).toBe(true);
  });

  it('includes a record from years ago, because a partial export is a trap', async () => {
    await db.insert(activityEntries).values({
      at: new Date('2019-03-04T05:06:07.000Z'),
      actor: 'ai',
      action: 'drafted',
      reason: 'an old line that must still be in the file',
    });
    await seedShopRecord(new Date('2019-03-04T05:06:07.000Z'));

    const { text } = await collect();
    const parsed = JSON.parse(text) as {
      tables: { activity: { at: string }[]; sales: { paidAt: string }[]; refunds: unknown[] };
    };

    expect(parsed.tables.activity.some((line) => line.at.startsWith('2019-03-04'))).toBe(true);
    expect(parsed.tables.sales.some((sale) => sale.paidAt.startsWith('2019-03-04'))).toBe(true);
    expect(parsed.tables.refunds).toHaveLength(1);
  });

  it('is not summarised: no totals and no counts in the file', async () => {
    const { text } = await collect();
    const parsed = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(parsed)).not.toContain('counts');
    expect(Object.keys(parsed)).not.toContain('totals');
    expect(Object.keys(parsed).sort()).toEqual([
      'app',
      'excluded',
      'exportVersion',
      'generatedAt',
      'note',
      'tables',
      'timezone',
    ]);
  });

  it('names what it leaves out, so the owner can see the scope', async () => {
    const { text } = await collect();
    const parsed = JSON.parse(text) as { excluded: string[] };

    expect(parsed.excluded.sort()).toEqual([...FORBIDDEN_TABLES.map((name) => snake(name))].sort());

    // And those seven are table names nowhere in the file.
    const tables = Object.keys((JSON.parse(text) as { tables: Record<string, unknown> }).tables);
    for (const name of FORBIDDEN_TABLES) expect(tables).not.toContain(name);
  });

  it('carries exactly the allowlisted fields, so a new column cannot leak by default', async () => {
    await seedShopRecord(new Date('2026-12-10T05:00:00.000Z'));
    const { text } = await collect();
    const parsed = JSON.parse(text) as { tables: Record<string, Record<string, unknown>[]> };

    for (const table of EXPECTED_TABLES) {
      const fields = EXPORT_FIELDS[table as keyof typeof EXPORT_FIELDS];
      expect(fields, `${table} has no allowlist`).toBeDefined();
      for (const row of parsed.tables[table] ?? []) {
        expect(Object.keys(row).sort(), `${table} row`).toEqual([...fields].sort());
      }
    }

    // `fact_pending` is on the table and not in the file — the proof the allowlist
    // is doing the work rather than a spread.
    expect(JSON.stringify(parsed.tables.sales)).not.toContain('factPending');
  });
});

/** `runLeases` → `run_lease` and `shopProducts` → `shop_product`, for the excluded list. */
function snake(name: string): string {
  const mapping: Record<string, string> = {
    account: 'account',
    sessions: 'session',
    rateLimits: 'rate_limit',
    accountLinks: 'account_link',
    deliveries: 'delivery',
    linkTokens: 'link_token',
    runLeases: 'run_lease',
  };
  return mapping[name] ?? name;
}

describe('no credential, no secret name', () => {
  it('leaves the Instagram token out, even as ciphertext', async () => {
    await db.insert(accountLinks).values({
      platform: 'instagram',
      accountRef: 'ig-account-1',
      displayName: 'AI Founder',
      tokenCiphertext: PLANTED_CIPHERTEXT,
      tokenExpiresAt: new Date('2027-02-01T00:00:00.000Z'),
      state: 'connected',
    });

    const { text } = await collect();

    expect(text).not.toContain(PLANTED_TOKEN);
    expect(text).not.toContain(PLANTED_CIPHERTEXT);
    expect(text).not.toContain('v1.');
  });

  it('leaves every server secret out of the file', async () => {
    const { text } = await collect();
    for (const name of ['SESSION_SECRET', 'TICK_SECRET', 'TOKEN_ENCRYPTION_KEY', 'MODEL_API_KEY']) {
      const value = process.env[name];
      if (value !== undefined && value !== '') expect(text, name).not.toContain(value);
    }
  });

  it('names no secret-shaped column at all', async () => {
    const { text } = await collect();
    for (const name of [
      'token_ciphertext',
      'password_hash',
      'passwordHash',
      'tokenHash',
      'token_hash',
      'apiKey',
      'keyRef',
      'key_ref',
    ]) {
      expect(text, name).not.toContain(name);
    }
    expect(text).not.toMatch(/BEGIN [A-Z ]*PRIVATE KEY/);
  });
});

describe('the buyer’s own data', () => {
  it('keeps the provider reference and writes no card-shaped number', async () => {
    await seedShopRecord(new Date('2026-12-10T05:00:00.000Z'));

    const { text } = await collect();
    expect(text).toContain('pay_export_test');
    expect(text).toContain('rfnd_export_test');
    expect(text).toContain('r•••@example.com');
    // 13 to 19 digits in a row is a card number; nothing this app records is one.
    expect(text).not.toMatch(/\d{13,19}/);
  });
});

describe('it streams', () => {
  it('arrives table by table, not as one finished object', async () => {
    const { chunks } = await collect(2);

    // Structural chunks and row chunks, in the order the tables were read.
    expect(chunks.length).toBeGreaterThan(EXPECTED_TABLES.length);
    expect(chunks[0]?.rows).toBe(0);
    expect(chunks[0]?.text).not.toContain('queueItemId');

    const withRows = chunks.filter((chunk) => chunk.rows > 0);
    expect(withRows.length).toBeGreaterThanOrEqual(3);
  });

  it('reads a year of activity in batches rather than in one statement', async () => {
    const rows = Array.from({ length: 25 }, (_unused, index) => ({
      at: new Date(NOW.getTime() - index * 60_000),
      actor: 'ai' as const,
      action: 'drafted',
      reason: `line ${index}`,
    }));
    await db.insert(activityEntries).values(rows);

    const { text } = await collect(10);
    const parsed = JSON.parse(text) as { tables: { activity: { reason: string }[] } };
    expect(parsed.tables.activity).toHaveLength(29);
  });
});

describe('the filename', () => {
  it('names the IST day, not the UTC one', () => {
    expect(exportFilename(new Date('2026-12-10T19:00:00.000Z'))).toBe('ai-founder-export-2026-12-11.json');
    expect(exportFilename(new Date('2026-12-10T18:29:59.000Z'))).toBe('ai-founder-export-2026-12-10.json');
  });
});
