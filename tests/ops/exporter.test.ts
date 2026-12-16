import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import {
  canonicalRow,
  checksumRows,
  createPgExporter,
  createPgliteExporter,
  normalizeRow,
} from '../../src/foundation/operations/exporter';

let db: Db;

async function rows(text: string): Promise<Record<string, unknown>[]> {
  const result = await db.execute(sql.raw(text));
  return ((result as { rows?: Record<string, unknown>[] }).rows ?? []) as Record<string, unknown>[];
}

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
});

describe('logical database exporter', () => {
  it('exports every public table with deterministic row counts and checksums', async () => {
    const accountRows = await rows('SELECT account_id FROM account LIMIT 1');
    const ownerId = String(accountRows[0]?.account_id ?? '');
    await db.execute(sql.raw(`INSERT INTO owner_session (session_id, owner_id, issued_at, expires_at) VALUES ('sess-u9', '${ownerId}', now(), now() + interval '1 day')`));
    const exporter = createPgliteExporter(db, () => new Date('2026-12-16T00:00:00.000Z'));
    const first = await exporter.exportLogical();
    const second = await exporter.exportLogical();
    expect(first.format).toBe('u9-logical-v1');
    expect(first.tables.length).toBeGreaterThan(8);
    const names = first.tables.map((t) => t.name);
    expect(names).toContain('project');
    expect(names).toContain('audit_entry');
    expect(names).toContain('owner_session');
    expect(first.tables.find((t) => t.name === 'owner_session')?.rowCount).toBe(1);
    expect(first.tables).toEqual(second.tables);
    expect(first.sql).toBe(second.sql);
  });

  it('canonical row checksum is row-order-independent and changes with content', () => {
    const a = normalizeRow({ b: 2, a: 1 });
    const b = normalizeRow({ a: 1, b: 2 });
    expect(canonicalRow(a)).toBe(canonicalRow(b));
    const base = checksumRows([a, { a: 3, b: 4 }]);
    const shuffled = checksumRows([{ b: 4, a: 3 }, b]);
    expect(shuffled).toEqual(base);
    const changed = checksumRows([a, { a: 3, b: 5 }]);
    expect(changed.checksum).not.toBe(base.checksum);
  });

  it('imports all tables with FK-safe data and clears owner_session before commit', async () => {
    const accountRows = await rows('SELECT account_id FROM account LIMIT 1');
    const ownerId = String(accountRows[0]?.account_id ?? '');
    await db.execute(sql.raw(`INSERT INTO owner_session (session_id, owner_id, issued_at, expires_at) VALUES ('sess-u9-restore', '${ownerId}', now(), now() + interval '1 day')`));
    const exporter = createPgliteExporter(db, () => new Date('2026-12-16T00:00:00.000Z'));
    const exported = await exporter.exportLogical();
    const beforeProjects = Number((await rows('SELECT count(*)::int AS n FROM project'))[0]?.n ?? 0);

    // Mutate the store after the backup: remove a project and add a session.
    await db.execute(sql.raw('DELETE FROM project'));
    await db.execute(sql.raw(`INSERT INTO owner_session (session_id, owner_id, issued_at, expires_at) VALUES ('sess-new', '${ownerId}', now(), now() + interval '1 day')`));

    let duringTransactionCalled = false;
    await exporter.importLogical(undefined, exported.sql, {
      duringTransaction: async () => { duringTransactionCalled = true; },
    });
    expect(duringTransactionCalled).toBe(true);
    expect(Number((await rows('SELECT count(*)::int AS n FROM project'))[0]?.n ?? 0)).toBe(beforeProjects);
    expect(Number((await rows('SELECT count(*)::int AS n FROM owner_session'))[0]?.n ?? 0)).toBe(0);
    const verified = await exporter.verifyRestored?.(undefined, exported);
    expect(verified?.passed).toBe(true);
  });

  it('fails schema mismatch for unknown format/table and detects row count/checksum mismatch', async () => {
    const exporter = createPgliteExporter(db);
    const exported = await exporter.exportLogical();
    await expect(exporter.importLogical(undefined, JSON.stringify({ format: 'unknown', tables: [] }))).rejects.toMatchObject({ code: 'SCHEMA_MISMATCH' });
    const doc = JSON.parse(exported.sql) as { tables: Array<{ name: string }> };
    doc.tables.push({ name: 'missing_table' });
    await expect(exporter.importLogical(undefined, JSON.stringify(doc))).rejects.toMatchObject({ code: 'SCHEMA_MISMATCH' });

    const mutated = {
      ...exported,
      tables: exported.tables.map((table) => table.name === 'project' ? { ...table, rowCount: table.rowCount + 1 } : table),
    };
    const badCount = await exporter.verifyRestored?.(undefined, mutated);
    expect(badCount?.passed).toBe(false);
    const badChecksum = await exporter.verifyRestored?.(undefined, {
      ...exported,
      tables: exported.tables.map((table) => table.name === 'project' ? { ...table, checksum: 'f'.repeat(64) } : table),
    });
    expect(badChecksum?.passed).toBe(false);
  });

  it('wires the pd adapter through injected query and refuses missing connection config', async () => {
    expect(() => createPgExporter({})).toThrow();
    const query = async (text: string) => {
      if (text.includes('information_schema.tables')) return { rows: [{ table_name: 'project' }] };
      if (text.includes('information_schema.columns')) return { rows: [{ column_name: 'project_id' }] };
      if (text.includes('pg_constraint')) return { rows: [] };
      if (text.includes('SELECT * FROM "project"')) return { rows: [{ project_id: 'p1' }] };
      return { rows: [] };
    };
    const exporter = createPgExporter({ query, now: () => new Date('2026-12-16T00:00:00.000Z') });
    const exported = await exporter.exportLogical();
    expect(exported.tables).toEqual([{ name: 'project', rowCount: 1, checksum: checksumRows([{ project_id: 'p1' }]).checksum }]);
    expect(JSON.stringify(exported)).not.toContain('sk_test_U9_PLANT');
  });
});
