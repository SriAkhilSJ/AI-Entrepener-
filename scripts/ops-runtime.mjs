/**
 * Plain Node runtime context for U9 ops scripts (no new dependencies).
 * Matches the typed modules' envelope/manifest/logical format.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function sha256Hex(input) {
  return createHash('sha256').update(input).digest('hex');
}

export function normalizeRow(row) {
  const out = {};
  for (const key of Object.keys(row).sort()) {
    const v = row[key];
    out[key] = v instanceof Date ? v.toISOString() : Buffer.isBuffer(v) ? { __bytea: v.toString('base64') } : v && typeof v === 'object' ? normalizeRow(v) : v;
  }
  return out;
}

export function checksumRows(rows) {
  const lines = rows.map((row) => JSON.stringify(normalizeRow(row))).sort();
  return { rowCount: rows.length, checksum: sha256Hex(lines.join('\n')) };
}

export function parseKey(env) {
  const version = env.BACKUP_ENCRYPTION_KEY_VERSION ? Number(env.BACKUP_ENCRYPTION_KEY_VERSION) : 1;
  const raw = (version > 1 ? env[`BACKUP_ENCRYPTION_KEY_V${version}`] : undefined) ?? env.BACKUP_ENCRYPTION_KEY;
  if (!raw) throw new Error('BACKUP_ENCRYPTION_KEY missing');
  const trimmed = String(raw).trim();
  const key = /^[0-9a-fA-F]{64}$/.test(trimmed) ? Buffer.from(trimmed, 'hex') : Buffer.from(trimmed, 'base64');
  if (key.length !== 32) throw new Error('BACKUP_ENCRYPTION_KEY invalid');
  return { key, keyVersion: version };
}

export function keyMap(env) {
  const map = new Map();
  if (env.BACKUP_ENCRYPTION_KEY) {
    const { key } = parseKey({ ...env, BACKUP_ENCRYPTION_KEY_VERSION: '1' });
    map.set(1, key);
  }
  for (const [name, value] of Object.entries(env)) {
    const m = /^BACKUP_ENCRYPTION_KEY_V(\d+)$/.exec(name);
    if (!m || !value) continue;
    const { key } = parseKey({ ...env, BACKUP_ENCRYPTION_KEY_VERSION: m[1] });
    map.set(Number(m[1]), key);
  }
  return map;
}

export function encrypt(plaintext, key, keyVersion) {
  const compressed = gzipSync(Buffer.from(plaintext));
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const envelope = { keyVersion, nonce: nonce.toString('base64'), authTag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') };
  return new Uint8Array(Buffer.from(JSON.stringify(envelope), 'utf8'));
}

export function decrypt(artifactBytes, keys) {
  const env = JSON.parse(Buffer.from(artifactBytes).toString('utf8'));
  const key = typeof keys === 'function' ? keys(env.keyVersion) : keys.get(env.keyVersion);
  if (!key) throw new Error('DECRYPT_FAILED');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(env.nonce, 'base64'));
  decipher.setAuthTag(Buffer.from(env.authTag, 'base64'));
  const compressed = Buffer.concat([decipher.update(Buffer.from(env.ciphertext, 'base64')), decipher.final()]);
  return new Uint8Array(gunzipSync(compressed));
}

function quote(name) {
  return `"${String(name).replaceAll('"', '""')}"`;
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'object') return `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
  return `'${String(value).replaceAll("'", "''")}'`;
}

export async function createQuery(env, target = false) {
  const pgliteDir = target ? (env.TARGET_PGLITE_DATA_DIR ?? env.PGLITE_DATA_DIR) : env.PGLITE_DATA_DIR;
  const url = target ? (env.TARGET_DATABASE_URL ?? env.DATABASE_URL) : env.DATABASE_URL;
  if (pgliteDir) {
    const mod = await import('@electric-sql/pglite');
    const client = new mod.PGlite(pgliteDir);
    await client.waitReady;
    if (env.OPS_SKIP_MIGRATE !== '1' && target) {
      const dir = join(process.cwd(), 'drizzle');
      if (existsSync(dir)) {
        const sql = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(join(dir, f), 'utf8')).join('\n').replaceAll('--> statement-breakpoint', '\n');
        if (sql.trim()) await client.exec(sql);
      }
    }
    return { query: async (text) => client.query(text), close: async () => client.close?.() };
  }
  if (!url) throw new Error('DB_UNAVAILABLE');
  const mod = await import('pg');
  const Pool = mod.Pool ?? mod.default?.Pool;
  const pool = new Pool({ connectionString: url, max: 2, statement_timeout: 30 * 60 * 1000 });
  return { query: async (text, params) => pool.query(text, params), close: async () => pool.end() };
}

export async function exportLogical(client) {
  const tablesRes = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name");
  const tables = tablesRes.rows.map((r) => r.table_name).filter((n) => !n.startsWith('_') && !n.startsWith('drizzle')).sort();
  const constraints = await client.query("SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent FROM pg_constraint c WHERE c.contype='f'");
  const edges = constraints.rows.map((r) => ({ child: String(r.child).replaceAll('"', '').split('.').pop(), parent: String(r.parent).replaceAll('"', '').split('.').pop() })).filter((e) => e.child !== e.parent);
  const remaining = new Set(tables);
  const ordered = [];
  while (remaining.size) {
    const ready = [...remaining].filter((t) => !edges.some((e) => e.child === t && remaining.has(e.parent))).sort();
    const next = ready[0] ?? [...remaining].sort()[0];
    ordered.push(next);
    remaining.delete(next);
  }
  const doc = { format: 'u9-logical-v1', createdAt: new Date().toISOString(), tables: [] };
  const metadata = [];
  for (const table of ordered) {
    const colsRes = await client.query(`SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='${table.replaceAll("'", "''")}' ORDER BY ordinal_position`);
    const columns = colsRes.rows.map((r) => r.column_name);
    const res = await client.query(`SELECT * FROM ${quote(table)}`);
    const rows = res.rows.map(normalizeRow);
    doc.tables.push({ name: table, columns, rows });
    metadata.push({ name: table, ...checksumRows(rows) });
  }
  return { format: 'u9-logical-v1', createdAt: doc.createdAt, tables: metadata.sort((a, b) => a.name.localeCompare(b.name)), sql: JSON.stringify(doc) };
}

export async function importLogical(client, payload, duringTransaction) {
  const doc = JSON.parse(payload);
  if (!doc || doc.format !== 'u9-logical-v1' || !Array.isArray(doc.tables)) throw new Error('SCHEMA_MISMATCH');
  const tablesRes = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'");
  const current = tablesRes.rows.map((r) => r.table_name).filter((n) => !n.startsWith('_') && !n.startsWith('drizzle'));
  for (const t of doc.tables) if (!current.includes(t.name)) throw new Error('SCHEMA_MISMATCH');
  const constraints = await client.query("SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent FROM pg_constraint c WHERE c.contype='f'");
  const edges = constraints.rows.map((r) => ({ child: String(r.child).replaceAll('"', '').split('.').pop(), parent: String(r.parent).replaceAll('"', '').split('.').pop() })).filter((e) => e.child !== e.parent);
  const remaining = new Set(doc.tables.map((t) => t.name));
  const ordered = [];
  while (remaining.size) {
    const ready = [...remaining].filter((t) => !edges.some((e) => e.child === t && remaining.has(e.parent))).sort();
    const next = ready[0] ?? [...remaining].sort()[0];
    ordered.push(next);
    remaining.delete(next);
  }
  const byName = new Map(doc.tables.map((t) => [t.name, t]));
  await client.query('BEGIN');
  try {
    for (const t of [...ordered].reverse()) {
      if (t === 'audit_entry') continue;
      await client.query(`DELETE FROM ${quote(t)}`);
    }
    for (const t of current) if (t !== 'audit_entry' && !ordered.includes(t)) await client.query(`DELETE FROM ${quote(t)}`);
    for (const t of ordered) {
      const table = byName.get(t);
      if (!table || !Array.isArray(table.rows) || table.rows.length === 0) continue;
      const cols = table.columns?.length ? table.columns : Object.keys(table.rows[0]).sort();
      const conflict = t === 'audit_entry' ? ' ON CONFLICT DO NOTHING' : '';
      for (const row of table.rows) {
        const vals = cols.map((c) => sqlLiteral(row[c])).join(', ');
        await client.query(`INSERT INTO ${quote(t)} (${cols.map(quote).join(', ')}) VALUES (${vals})${conflict}`);
      }
    }
    if (current.includes('owner_session')) await client.query('DELETE FROM "owner_session"');
    if (duringTransaction) await duringTransaction();
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

export async function readMetadata(client) {
  const tablesRes = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name");
  const tables = tablesRes.rows.map((r) => r.table_name).filter((n) => !n.startsWith('_') && !n.startsWith('drizzle')).sort();
  const out = [];
  for (const table of tables) {
    const res = await client.query(`SELECT * FROM ${quote(table)}`);
    out.push({ name: table, ...checksumRows(res.rows) });
  }
  return out;
}

export function createDirectoryBundleStore(dir) {
  const ensure = () => mkdirSync(dir, { recursive: true });
  const records = () => {
    if (!existsSync(dir)) return [];
    const out = [];
    for (const file of readdirSync(dir)) {
      if (!file.endsWith('.bundle.json')) continue;
      try {
        const parsed = JSON.parse(readFileSync(join(dir, file), 'utf8'));
        out.push(parsed);
      } catch { /* skip unreadable */ }
    }
    return out;
  };
  return {
    async putBundle({ artifactName, manifest, artifactBytes, retentionDays }) {
      ensure();
      const file = join(dir, `${artifactName}__${manifest.snapshotId}.bundle.json`);
      if (existsSync(file)) {
        const existing = JSON.parse(readFileSync(file, 'utf8'));
        if (existing.manifest?.checksum !== manifest.checksum) throw Object.assign(new Error('SNAPSHOT_EXISTS'), { code: 'SNAPSHOT_EXISTS' });
        return { artifactName, manifest: existing.manifest, retentionDays: existing.retentionDays, reused: true };
      }
      const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
      const bundle = { manifest, artifactName, retentionDays, artifactBase64: Buffer.from(artifactBytes).toString('base64') };
      writeFileSync(tmp, JSON.stringify(bundle), { mode: 0o600 });
      renameSync(tmp, file);
      return { artifactName, manifest, retentionDays, reused: false };
    },
    list() {
      return records().map((r) => ({
        snapshotId: r.manifest.snapshotId,
        artifactName: r.artifactName,
        kind: r.manifest.kind,
        createdAt: r.manifest.createdAt,
        bytes: r.manifest.bytes,
        checksum: r.manifest.checksum,
        retentionDays: r.retentionDays,
        artifacts: r,
      })).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    get(snapshotId) {
      const found = records().find((r) => r.manifest.snapshotId === snapshotId) ?? null;
      if (!found) return null;
      return { manifest: found.manifest, artifactBytes: new Uint8Array(Buffer.from(found.artifactBase64, 'base64')), artifactName: found.artifactName, retentionDays: found.retentionDays };
    },
    removeArtifactName(name) {
      if (!existsSync(dir)) return;
      for (const file of readdirSync(dir)) if (file.startsWith(`${name}__`)) rmSync(join(dir, file), { force: true });
    },
  };
}

export async function appendOpsAudit(client, entry) {
  const res = await client.query(
    'INSERT INTO audit_entry (project_id, actor, action, subject_kind, subject_id, details, occurred_at) VALUES (NULL, $1, $2, $3, $4, $5::jsonb, $6) RETURNING entry_id',
    [entry.actor, entry.action, entry.subjectKind, entry.subjectId, JSON.stringify(entry.details ?? {}), entry.occurredAt ?? new Date().toISOString()],
  );
  return res.rows[0]?.entry_id ?? null;
}
