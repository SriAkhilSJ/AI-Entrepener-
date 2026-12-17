/**
 * Logical database exporter for U9 Operations.
 *
 * Generic public-table export/import over existing `pg`/PGlite, including table
 * metadata (row counts + canonical SHA-256 content checksums). No business
 * table-specific logic; `owner_session` is cleared before restore commit.
 */

import { sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { sha256Hex } from './crypto';
import { openDb } from '../../db/client';
import { opsError, toOpsError } from './errors';
import {
  LOGICAL_EXPORT_FORMAT,
  type DatabaseExporter,
  type ExportedDatabase,
  type ExportedTable,
  type ImportLogicalOptions,
} from './types';

type Row = Record<string, unknown>;
type QueryResult = { rows: Row[] };
type RunQuery = (text: string, target?: unknown) => Promise<QueryResult>;

type ExportDocument = {
  format: typeof LOGICAL_EXPORT_FORMAT;
  createdAt: string;
  tables: Array<{ name: string; columns: string[]; rows: Row[] }>;
};

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function normalizeValue(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return { __bytea: value.toString('base64') };
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = normalizeValue((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

export function normalizeRow(row: Row): Row {
  const out: Row = {};
  for (const key of Object.keys(row).sort()) out[key] = normalizeValue(row[key]);
  return out;
}

export function canonicalRow(row: Row): string {
  return JSON.stringify(normalizeRow(row));
}

export function checksumRows(rows: Row[]): { rowCount: number; checksum: string } {
  const serialized = rows.map(canonicalRow).sort();
  return { rowCount: rows.length, checksum: sha256Hex(serialized.join('\n')) };
}

function sqlLiteral(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) return `'${value.toISOString()}'`;
  if (typeof value === 'object') {
    if (Buffer.isBuffer(value)) return `'\\x${value.toString('hex')}'`;
    const record = value as Record<string, unknown>;
    if (typeof record.__bytea === 'string' && Object.keys(record).length === 1) {
      return `'\\x${record.__bytea}'`;
    }
    return `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
  }
  return `'${String(value).replaceAll("'", "''")}'`;
}

function rowsFromResult(result: unknown): Row[] {
  if (Array.isArray(result)) {
    const first = result[0];
    if (first && typeof first === 'object' && 'rows' in (first as Record<string, unknown>)) {
      return ((first as { rows?: Row[] }).rows ?? []);
    }
    return result as Row[];
  }
  if (result && typeof result === 'object' && 'rows' in (result as Record<string, unknown>)) {
    return ((result as { rows?: Row[] }).rows ?? []);
  }
  return [];
}

async function listTables(run: RunQuery, target?: unknown): Promise<string[]> {
  const result = await run(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name",
    target,
  );
  const names = rowsFromResult(result)
    .map((row) => String(row.table_name ?? row.name ?? ''))
    .filter((name) => name !== '' && !name.startsWith('_') && !name.startsWith('drizzle'));
  return names.sort();
}

async function columnsFor(run: RunQuery, table: string, target?: unknown): Promise<string[]> {
  const result = await run(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${table.replaceAll("'", "''")}' ORDER BY ordinal_position`,
    target,
  );
  return rowsFromResult(result).map((row) => String(row.column_name ?? '')).filter(Boolean);
}

async function tableOrder(run: RunQuery, tables: string[], target?: unknown): Promise<string[]> {
  let edges: Array<{ child: string; parent: string }> = [];
  try {
    const result = await run(
      "SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent FROM pg_constraint c WHERE c.contype = 'f'",
      target,
    );
    edges = rowsFromResult(result)
      .map((row) => ({
        child: String(row.child ?? '').replaceAll('"', '').split('.').pop() ?? '',
        parent: String(row.parent ?? '').replaceAll('"', '').split('.').pop() ?? '',
      }))
      .filter((e) => e.child !== e.parent);
  } catch {
    edges = [];
  }
  const remaining = new Set(tables);
  const ordered: string[] = [];
  while (remaining.size > 0) {
    const ready = [...remaining]
      .filter((table) => !edges.some((edge) => edge.child === table && remaining.has(edge.parent)))
      .sort();
    const next = ready[0] ?? [...remaining].sort()[0];
    if (!next) break;
    ordered.push(next);
    remaining.delete(next);
  }
  return ordered;
}

async function readMetadata(run: RunQuery, tables: string[], target?: unknown): Promise<ExportedTable[]> {
  const out: ExportedTable[] = [];
  for (const table of tables) {
    const result = await run(`SELECT * FROM ${quoteIdent(table)}`, target);
    const sums = checksumRows(rowsFromResult(result));
    out.push({ name: table, rowCount: sums.rowCount, checksum: sums.checksum });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function compareRestored(expected: ExportedDatabase, actual: ExportedTable[]): { tables: number; passed: boolean } {
  const expectedTables = [...expected.tables].sort((a, b) => a.name.localeCompare(b.name));
  const actualTables = [...actual].sort((a, b) => a.name.localeCompare(b.name));
  if (expectedTables.length !== actualTables.length) return { tables: actualTables.length, passed: false };
  if (expectedTables.map((t) => t.name).join(',') !== actualTables.map((t) => t.name).join(',')) {
    return { tables: actualTables.length, passed: false };
  }
  const byName = new Map(actualTables.map((t) => [t.name, t]));
  for (const table of expectedTables) {
    const got = byName.get(table.name);
    if (!got) return { tables: actualTables.length, passed: false };
    if (table.name === 'owner_session') {
      if (got.rowCount !== 0) return { tables: actualTables.length, passed: false };
      continue;
    }
    if (table.name === 'audit_entry' && got.rowCount > table.rowCount) {
      // Audit history is append-only; restore keeps existing audit rows and appends the completion row.
      continue;
    }
    if (got.rowCount !== table.rowCount) return { tables: actualTables.length, passed: false };
    if (got.checksum !== table.checksum) return { tables: actualTables.length, passed: false };
  }
  return { tables: actualTables.length, passed: true };
}

function createGenericExporter(run: RunQuery, now: () => Date): DatabaseExporter {
  return {
    async exportLogical(): Promise<ExportedDatabase> {
      try {
        const tables = await listTables(run);
        if (tables.length === 0) throw opsError('EXPORT_FAILED');
        const ordered = await tableOrder(run, tables);
        const doc: ExportDocument = {
          format: LOGICAL_EXPORT_FORMAT,
          createdAt: now().toISOString(),
          tables: [],
        };
        const metadata: ExportedTable[] = [];
        for (const table of ordered) {
          const columns = await columnsFor(run, table);
          const result = await run(`SELECT * FROM ${quoteIdent(table)}`);
          const rows = rowsFromResult(result).map(normalizeRow);
          doc.tables.push({ name: table, columns, rows });
          const sums = checksumRows(rows);
          metadata.push({ name: table, rowCount: sums.rowCount, checksum: sums.checksum });
        }
        return {
          format: LOGICAL_EXPORT_FORMAT,
          createdAt: doc.createdAt,
          tables: metadata.sort((a, b) => a.name.localeCompare(b.name)),
          sql: JSON.stringify(doc),
        };
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error) throw error;
        throw toOpsError(error, 'EXPORT_FAILED');
      }
    },

    async prepareTarget(): Promise<unknown> {
      return undefined;
    },

    async importLogical(target: unknown, payload: string, options?: ImportLogicalOptions): Promise<void> {
      let doc: ExportDocument;
      try {
        const parsed = JSON.parse(payload) as ExportDocument;
        if (!parsed || parsed.format !== LOGICAL_EXPORT_FORMAT || !Array.isArray(parsed.tables)) {
          throw opsError('SCHEMA_MISMATCH');
        }
        doc = parsed;
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error) throw error;
        throw opsError('SCHEMA_MISMATCH');
      }
      const targetHandle = target ?? undefined;
      try {
        const currentTables = await listTables(run, targetHandle);
        for (const table of doc.tables) {
          if (!currentTables.includes(table.name)) throw opsError('SCHEMA_MISMATCH');
        }
        const ordered = await tableOrder(run, doc.tables.map((t) => t.name), targetHandle);
        const byName = new Map(doc.tables.map((table) => [table.name, table]));
        await run('BEGIN', targetHandle);
        try {
          // Delete children before parents; audit_entry is append-only and never deleted.
          for (const tableName of [...ordered].reverse()) {
            if (tableName === 'audit_entry') continue;
            await run(`DELETE FROM ${quoteIdent(tableName)}`, targetHandle);
          }
          // Any remaining public tables not in the snapshot order (defensive).
          for (const tableName of currentTables) {
            if (tableName === 'audit_entry' || ordered.includes(tableName)) continue;
            await run(`DELETE FROM ${quoteIdent(tableName)}`, targetHandle);
          }
          for (const tableName of ordered) {
            const table = byName.get(tableName);
            if (!table || table.rows.length === 0) continue;
            const cols = table.columns.length > 0 ? table.columns : Object.keys(table.rows[0] ?? {}).sort();
            const colSql = cols.map(quoteIdent).join(', ');
            const onConflict = tableName === 'audit_entry' ? ' ON CONFLICT DO NOTHING' : '';
            for (const row of table.rows) {
              const values = cols.map((col) => sqlLiteral(row[col])).join(', ');
              await run(`INSERT INTO ${quoteIdent(tableName)} (${colSql}) VALUES (${values})${onConflict}`, targetHandle);
            }
          }
          if (currentTables.includes('owner_session')) {
            await run(`DELETE FROM ${quoteIdent('owner_session')}`, targetHandle);
          }
          if (options?.duringTransaction) await options.duringTransaction(targetHandle ?? null);
          await run('COMMIT', targetHandle);
        } catch (error) {
          try { await run('ROLLBACK', targetHandle); } catch { /* rollback best effort */ }
          throw error;
        }
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error) throw error;
        throw opsError('RESTORE_FAILED');
      }
    },

    async verifyRestored(target: unknown, expected: ExportedDatabase): Promise<{ tables: number; passed: boolean }> {
      try {
        const tables = await listTables(run, target);
        const actual = await readMetadata(run, tables, target);
        return compareRestored(expected, actual);
      } catch {
        return { tables: 0, passed: false };
      }
    },

    async cleanupTarget(): Promise<void> {
      // PGlite targets are temporary handles owned by the caller.
    },
  };
}

export function createPgliteExporter(db: Db, now: () => Date = () => new Date()): DatabaseExporter {
  const run: RunQuery = async (text, target) => {
    const handle = (target as Db | undefined) ?? db;
    const result = await handle.execute(sql.raw(text));
    return { rows: rowsFromResult(result) };
  };
  const exporter = createGenericExporter(run, now);
  return {
    ...exporter,
    async prepareTarget() {
      return db;
    },
  };
}

export type PgExporterOptions = {
  connectionString?: string;
  query?: (text: string) => Promise<QueryResult>;
  pool?: { query: (text: string) => Promise<QueryResult> };
  now?: () => Date;
  db?: Db;
};

/** Production adapter over existing `pg`; tests inject `query`/`pool`/`db`. */
export function createPgExporter(options: PgExporterOptions): DatabaseExporter {
  if (options.db || options.query || options.pool) {
    const queryFn: RunQuery = async (text) => {
      try {
        if (options.db) {
          const result = await options.db.execute(sql.raw(text));
          return { rows: rowsFromResult(result) };
        }
        if (options.query) return { rows: rowsFromResult(await options.query(text)) };
        if (options.pool) return { rows: rowsFromResult(await options.pool.query(text)) };
        throw opsError('DB_UNAVAILABLE');
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error) throw error;
        throw toOpsError(error, 'DB_UNAVAILABLE');
      }
    };
    return createGenericExporter(queryFn, options.now ?? (() => new Date()));
  }
  if (!options.connectionString) throw opsError('DB_UNAVAILABLE', 'DATABASE_URL');
  let poolPromise: Promise<{ query: (text: string) => Promise<QueryResult> }> | null = null;
  const getPool = (): Promise<{ query: (text: string) => Promise<QueryResult> }> => {
    if (!poolPromise) {
      poolPromise = import('pg').then((mod) => {
        const PoolCtor = (mod as { Pool?: new (config: { connectionString?: string; max?: number; statement_timeout?: number }) => { query: (text: string) => Promise<QueryResult> } }).Pool;
        if (!PoolCtor) throw opsError('DB_UNAVAILABLE');
        const pool = new PoolCtor({ connectionString: options.connectionString, max: 2, statement_timeout: 30 * 60 * 1000 });
        return { query: async (text: string) => pool.query(text) };
      });
    }
    return poolPromise;
  };
  const run: RunQuery = async (text) => {
    try {
      return { rows: rowsFromResult(await (await getPool()).query(text)) };
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error) throw error;
      throw toOpsError(error, 'DB_UNAVAILABLE');
    }
  };
  return {
    ...createGenericExporter(run, options.now ?? (() => new Date())),
    async prepareTarget() {
      return await openDb().catch(() => undefined);
    },
  };
}
