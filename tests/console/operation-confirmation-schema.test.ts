import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { sql } from 'drizzle-orm';

import type { Db } from '../../src/db/client';
import { operationConfirmations, overCapAuthorizations } from '../../src/foundation/db/u2-schema';
import { authorizeOverCap, OVER_CAP_AUTHORIZATION_TTL_MS } from '../../src/foundation/ledger/ledger';
import { closeTestDb, openTestDb, NOW, clearU2Tables } from '../setup';
import { freshConsoleDb, type ConsoleFixture } from './helpers';
import { refusal } from '../fixtures/u1';

let db: Db;
let fx: ConsoleFixture;

function baseSnapshot(overrides: Partial<typeof operationConfirmations.$inferInsert> = {}) {
  const at = new Date(NOW.getTime());
  return {
    authorizationRef: randomUUID(),
    projectId: fx.projectId,
    operationRef: 'console:run:op-1',
    kind: 'run',
    targetId: null,
    capability: 'reasoning',
    provider: 'prov-alpha',
    model: 'model-alpha',
    estimateMinor: 250,
    qualityEvaluation: { score: 0.9, basis: 'owner judged', evaluatedAt: at.toISOString() },
    expectedBenefit: 'Produces one fresh set of drafts for your next posting cycle.',
    snapshotFingerprint: 'a'.repeat(64),
    overCapAuthorizationId: null,
    note: 'owner confirmed',
    issuedAt: at,
    expiresAt: new Date(at.getTime() + 15 * 60 * 1000),
    consumedAt: null,
    ...overrides,
  };
}

beforeAll(async () => {
  db = await openTestDb();
  fx = await freshConsoleDb(db);
});

afterAll(async () => {
  await closeTestDb();
});

describe('operation_confirmation schema (U2 additive)', () => {
  it('has the expected columns, PK, indexes and checks', async () => {
    const cols = await db.execute(sql`
      SELECT column_name FROM information_schema.columns WHERE table_name = 'operation_confirmation'
    `);
    const names = ((cols as unknown as { rows?: Array<{ column_name: string }> }).rows ?? []).map(
      (r) => r.column_name,
    );
    for (const col of [
      'authorization_ref',
      'project_id',
      'operation_ref',
      'kind',
      'target_id',
      'capability',
      'provider',
      'model',
      'estimate_minor',
      'quality_evaluation',
      'expected_benefit',
      'snapshot_fingerprint',
      'over_cap_authorization_id',
      'note',
      'issued_at',
      'expires_at',
      'consumed_at',
    ]) {
      expect(names).toContain(col);
    }
    const indexes = await db.execute(sql`SELECT indexname FROM pg_indexes WHERE tablename = 'operation_confirmation'`);
    const indexNames = ((indexes as unknown as { rows?: Array<{ indexname: string }> }).rows ?? []).map(
      (r) => r.indexname,
    );
    expect(indexNames).toContain('operation_confirmation_project_operation_idx');
    expect(indexNames).toContain('operation_confirmation_project_issued_idx');
  });

  it('accepts a valid immutable snapshot row and stores fingerprint and overcap id', async () => {
    const overcapId = randomUUID();
    const row = baseSnapshot({ overCapAuthorizationId: overcapId, targetId: 'item-1', kind: 'render', capability: 'render' });
    await db.insert(operationConfirmations).values(row);
    const [stored] = await db
      .select()
      .from(operationConfirmations)
      .where(eq(operationConfirmations.authorizationRef, row.authorizationRef));
    expect(stored?.snapshotFingerprint).toBe('a'.repeat(64));
    expect(stored?.overCapAuthorizationId).toBe(overcapId);
    expect(stored?.qualityEvaluation).toMatchObject({ score: 0.9 });
  });

  it('rejects invalid kind, capability, blank strings, negative estimate and bad orders', async () => {
    const cases: Array<Partial<typeof operationConfirmations.$inferInsert>> = [
      { kind: 'publish' },
      { capability: 'video' },
      { operationRef: '   ' },
      { provider: ' ' },
      { model: '' },
      { expectedBenefit: '   ' },
      { snapshotFingerprint: ' ' },
      { note: ' ' },
      { estimateMinor: -1 },
      { expiresAt: new Date(NOW.getTime() - 1000) },
      { consumedAt: new Date(NOW.getTime() - 1000) },
      { qualityEvaluation: [] as unknown as Record<string, unknown> },
      { qualityEvaluation: 'not-an-object' as unknown as Record<string, unknown> },
    ];
    for (const override of cases) {
      const error = await refusal(db.insert(operationConfirmations).values(baseSnapshot(override)));
      expect(error.length).toBeGreaterThan(0);
    }
  });

  it('rejects duplicate authorization_ref primary keys', async () => {
    const row = baseSnapshot();
    await db.insert(operationConfirmations).values(row);
    const error = await refusal(db.insert(operationConfirmations).values({ ...row, authorizationRef: row.authorizationRef }));
    expect(error).toMatch(/duplicate key|unique/i);
  });

  it('clearU2Tables empties operation_confirmation rows', async () => {
    await db.insert(operationConfirmations).values(baseSnapshot());
    await clearU2Tables(db);
    const rows = await db.select().from(operationConfirmations);
    expect(rows).toHaveLength(0);
  });
});

describe('over_cap_authorization.expires_at (U2 additive)', () => {
  it('accepts null or a date and the migration backfill fills nulls', async () => {
    const issuedAt = new Date(NOW.getTime());
    const [row] = await db
      .insert(overCapAuthorizations)
      .values({
        projectId: fx.projectId,
        operationRef: 'backfill-op',
        capKind: 'portfolio_lifetime',
        amountMinor: 500,
        issuedAt,
        expiresAt: null,
      })
      .returning();
    expect(row?.expiresAt).toBeNull();
    await db.execute(sql`
      UPDATE "over_cap_authorization"
      SET "expires_at" = "issued_at" + interval '15 minutes'
      WHERE "expires_at" IS NULL
    `);
    const [updated] = await db
      .select()
      .from(overCapAuthorizations)
      .where(eq(overCapAuthorizations.authorizationId, row!.authorizationId));
    expect(updated?.expiresAt?.getTime()).toBe(issuedAt.getTime() + OVER_CAP_AUTHORIZATION_TTL_MS);
  });

  it('authorizeOverCap writes expires_at = issued_at + 15 minutes', async () => {
    const auth = await authorizeOverCap(db, fx.projectId, 'op-ttl', 300, { now: () => NOW });
    expect(auth.expiresAt).toBe(new Date(NOW.getTime() + OVER_CAP_AUTHORIZATION_TTL_MS).toISOString());
    const [row] = await db
      .select()
      .from(overCapAuthorizations)
      .where(eq(overCapAuthorizations.authorizationId, auth.authorizationId));
    expect(row?.expiresAt?.getTime()).toBe(auth.expiresAt ? new Date(auth.expiresAt).getTime() : -1);
  });
});
