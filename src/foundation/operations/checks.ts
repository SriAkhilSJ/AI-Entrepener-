import {
  decryptEnvelope,
  manifestChecksum,
  validateManifest,
  type KeyByVersion,
} from './crypto';
import { opsError } from './errors';
import { canonicalRow, checksumRows, normalizeRow } from './exporter';
import {
  LOGICAL_EXPORT_FORMAT,
  type BackupManifest,
  type ExportedDatabase,
  type ExportedTable,
  type OpsErrorCode,
} from './types';

type DocumentTable = { name: string; columns?: string[]; rows?: unknown[] };

export type VerifiedEnvelope = {
  restorable: boolean;
  checkedAt: string;
  errorCode?: OpsErrorCode;
  exported?: ExportedDatabase;
};

function codeOf(error: unknown, fallback: OpsErrorCode): OpsErrorCode {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = String((error as { code?: unknown }).code);
    if (code) return code as OpsErrorCode;
  }
  return fallback;
}

/**
 * Verification order: manifest exact schema -> checksum of stored encrypted
 * bytes -> key version availability -> authenticated AES-256-GCM decrypt ->
 * gzip -> logical document/table metadata. Never returns partial plaintext.
 */
export async function verifyEnvelopeDetailed(input: {
  manifest: unknown;
  artifactBytes: Uint8Array;
  keys: KeyByVersion;
  checkedAt: Date;
}): Promise<VerifiedEnvelope> {
  const checkedAt = input.checkedAt.toISOString();
  try {
    const manifest: BackupManifest = validateManifest(input.manifest);
    if (manifestChecksum(input.artifactBytes) !== manifest.checksum) {
      return { restorable: false, checkedAt, errorCode: 'INTEGRITY_FAILED' };
    }
    if (manifest.bytes !== input.artifactBytes.byteLength) {
      return { restorable: false, checkedAt, errorCode: 'INTEGRITY_FAILED' };
    }
    const plaintext = await decryptEnvelope(input.artifactBytes, input.keys);
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(plaintext).toString('utf8'));
    } catch {
      return { restorable: false, checkedAt, errorCode: 'INTEGRITY_FAILED' };
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { restorable: false, checkedAt, errorCode: 'INTEGRITY_FAILED' };
    }
    const doc = parsed as { format?: unknown; createdAt?: unknown; tables?: unknown };
    if (doc.format !== LOGICAL_EXPORT_FORMAT || !Array.isArray(doc.tables)) {
      return { restorable: false, checkedAt, errorCode: 'INTEGRITY_FAILED' };
    }
    const tables: ExportedTable[] = [];
    for (const raw of doc.tables as DocumentTable[]) {
      if (!raw || typeof raw !== 'object' || typeof raw.name !== 'string' || !Array.isArray(raw.rows)) {
        return { restorable: false, checkedAt, errorCode: 'INTEGRITY_FAILED' };
      }
      const rows = (raw.rows as Record<string, unknown>[]).map(normalizeRow);
      const sums = checksumRows(rows);
      tables.push({ name: raw.name, rowCount: sums.rowCount, checksum: sums.checksum });
    }
    tables.sort((a, b) => a.name.localeCompare(b.name));
    const exported: ExportedDatabase = {
      format: LOGICAL_EXPORT_FORMAT,
      createdAt: typeof doc.createdAt === 'string' ? doc.createdAt : new Date(0).toISOString(),
      tables,
      sql: Buffer.from(plaintext).toString('utf8'),
    };
    return { restorable: true, checkedAt, exported };
  } catch (error) {
    return { restorable: false, checkedAt, errorCode: codeOf(error, 'INTEGRITY_FAILED') };
  }
}

/** Explicit post-restore/drill verification (strict; audit_entry also exact). */
export function verifyRestoredAgainstExport(input: {
  expected: ExportedDatabase;
  actualTables: ExportedTable[];
  readyOk?: boolean;
}): { passed: boolean; tables: number; errorCode?: OpsErrorCode } {
  if (input.readyOk === false) {
    return { passed: false, tables: input.actualTables.length, errorCode: 'RESTORE_FAILED' };
  }
  const expectedTables = [...input.expected.tables].sort((a, b) => a.name.localeCompare(b.name));
  const actualTables = [...input.actualTables].sort((a, b) => a.name.localeCompare(b.name));
  if (expectedTables.length !== actualTables.length) {
    return { passed: false, tables: actualTables.length, errorCode: 'SCHEMA_MISMATCH' };
  }
  if (expectedTables.map((t) => t.name).join(',') !== actualTables.map((t) => t.name).join(',')) {
    return { passed: false, tables: actualTables.length, errorCode: 'SCHEMA_MISMATCH' };
  }
  const map = new Map(actualTables.map((t) => [t.name, t]));
  for (const expected of expectedTables) {
    const actual = map.get(expected.name);
    if (!actual) return { passed: false, tables: actualTables.length, errorCode: 'SCHEMA_MISMATCH' };
    if (expected.name === 'owner_session') {
      if (actual.rowCount !== 0) return { passed: false, tables: actualTables.length, errorCode: 'ROW_COUNT_MISMATCH' };
      continue;
    }
    if (actual.rowCount !== expected.rowCount) {
      return { passed: false, tables: actualTables.length, errorCode: 'ROW_COUNT_MISMATCH' };
    }
    if (actual.checksum !== expected.checksum) {
      return { passed: false, tables: actualTables.length, errorCode: 'CHECKSUM_MISMATCH' };
    }
  }
  return { passed: true, tables: actualTables.length };
}

export function parseVerifiedExport(payload: string): ExportedDatabase {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    throw opsError('INTEGRITY_FAILED');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw opsError('INTEGRITY_FAILED');
  }
  const doc = parsed as { format?: unknown; createdAt?: unknown; tables?: unknown };
  if (doc.format !== LOGICAL_EXPORT_FORMAT || !Array.isArray(doc.tables)) {
    throw opsError('SCHEMA_MISMATCH');
  }
  const tables: ExportedTable[] = [];
  for (const raw of doc.tables as DocumentTable[]) {
    if (!raw || typeof raw.name !== 'string' || !Array.isArray(raw.rows)) throw opsError('INTEGRITY_FAILED');
    const sums = checksumRows((raw.rows as Record<string, unknown>[]).map(normalizeRow));
    tables.push({ name: raw.name, rowCount: sums.rowCount, checksum: sums.checksum });
  }
  return {
    format: LOGICAL_EXPORT_FORMAT,
    createdAt: typeof doc.createdAt === 'string' ? doc.createdAt : new Date(0).toISOString(),
    tables: tables.sort((a, b) => a.name.localeCompare(b.name)),
    sql: payload,
  };
}

export { canonicalRow };
