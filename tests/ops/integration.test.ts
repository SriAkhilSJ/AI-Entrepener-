import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { createAuditSink } from '../../src/foundation/operations/audit';
import { createOperations } from '../../src/foundation/operations/service';
import { createMemoryArtifactStore } from '../../src/foundation/operations/storage';
import { createPgliteExporter } from '../../src/foundation/operations/exporter';
import {
  LOGICAL_EXPORT_FORMAT,
  OpsError,
  type ArtifactStore,
  type DatabaseExporter,
  type ExportedDatabase,
  type OpsAuditEntry,
} from '../../src/foundation/operations/types';

type RestoreScript = {
  runOwnerRestore(options: Record<string, unknown>): Promise<{ ok: boolean; exitCode: number; errorCode?: string }>;
};
async function loadRestoreScript(): Promise<RestoreScript> {
  return (await import(new URL('../../scripts/ops-restore.mjs', import.meta.url).href)) as RestoreScript;
}

const SNAPSHOT = '16161616-1616-4616-8616-161616161616';
const KEY = '23'.repeat(32);
const OWNER_ID = '17171717-1717-4717-8717-171717171717';
const PROJECT_ID = '18181818-1818-4818-8818-181818181818';

let db: Db;

async function rows(text: string): Promise<Record<string, unknown>[]> {
  const result = (await db.execute(sql.raw(text))) as unknown;
  if (Array.isArray(result)) {
    const first = result[0] as { rows?: Record<string, unknown>[] } | undefined;
    return first && Array.isArray(first.rows) ? first.rows : (result as Record<string, unknown>[]);
  }
  return ((result as { rows?: Record<string, unknown>[] }).rows ?? []);
}

async function seedFixture(): Promise<void> {
  await db.execute(sql.raw(`INSERT INTO account (account_id, email, password_hash) VALUES ('${OWNER_ID}', 'u9-int@example.invalid', 'hash') ON CONFLICT (account_id) DO NOTHING`));
  await db.execute(sql.raw(`INSERT INTO project (project_id, owner_id, name, niche, business_model, autonomy_mode, created_at, updated_at) VALUES ('${PROJECT_ID}', '${OWNER_ID}', 'Integration Fixture', 'Niche', 'content', 'Assisted', now(), now()) ON CONFLICT (project_id) DO NOTHING`));
  await db.execute(sql.raw(`INSERT INTO owner_session (session_id, owner_id, issued_at, expires_at) VALUES ('sess-int', '${OWNER_ID}', now(), now() + interval '1 day') ON CONFLICT (session_id) DO NOTHING`));
}

beforeAll(async () => { db = await openTestDb(); });
afterAll(async () => { await closeTestDb(); });
beforeEach(async () => { await freshDb(db); await seedFixture(); });

describe('U9 operations end-to-end on PGlite', () => {
  it('backup -> verify -> list -> tamper detect -> restore clears sessions and writes audit', async () => {
    const store = createMemoryArtifactStore();
    const exporter = createPgliteExporter(db, () => new Date('2026-12-16T02:00:00.000Z'));
    const auditSink = createAuditSink(db);
    const ops = createOperations({
      exporter,
      store,
      audit: auditSink,
      env: { BACKUP_ENCRYPTION_KEY: KEY },
      clock: () => new Date('2026-12-16T02:00:00.000Z'),
    });
    const record = await ops.backup(SNAPSHOT);
    expect(record.snapshotId).toBe(SNAPSHOT);
    expect((await ops.verify(SNAPSHOT)).restorable).toBe(true);
    const listed = await ops.listRetained();
    expect(listed).toEqual([{ snapshotId: SNAPSHOT, createdAt: '2026-12-16T02:00:00.000Z' }]);

    // Tamper check is read-only and returns false.
    const tamperedStore: ArtifactStore = {
      ...store,
      async get(id) {
        const found = await store.get(id);
        if (!found) return null;
        const bytes = new Uint8Array(found.artifactBytes);
        bytes[0] = (bytes[0] ?? 0) ^ 0xff;
        return { ...found, artifactBytes: bytes };
      },
    };
    const tampered = createOperations({ exporter, store: tamperedStore, audit: auditSink, env: { BACKUP_ENCRYPTION_KEY: KEY } });
    expect((await tampered.verify(SNAPSHOT)).restorable).toBe(false);

    // Mutate after backup; restore must bring the project back and clear sessions.
    await db.execute(sql.raw('DELETE FROM project'));
    await db.execute(sql.raw('DELETE FROM owner_session'));
    await db.execute(sql.raw(`INSERT INTO owner_session (session_id, owner_id, issued_at, expires_at) VALUES ('sess-after', '${OWNER_ID}', now(), now() + interval '1 day')`));
    const restored = await ops.restore(SNAPSHOT);
    expect(restored.tables).toBeGreaterThan(5);
    expect(Number((await rows('SELECT count(*)::int AS n FROM project'))[0]?.n ?? 0)).toBe(1);
    expect(Number((await rows('SELECT count(*)::int AS n FROM owner_session'))[0]?.n ?? 0)).toBe(0);
    expect(await rows("SELECT action FROM audit_entry WHERE action = 'ops.backup_completed'")).toHaveLength(1);
    expect(await rows("SELECT action FROM audit_entry WHERE action = 'ops.restore_completed'")).toHaveLength(1);
  });

  it('unauthorized restore refusal changes no business data and appends exactly one ops.restore_failed row', async () => {
    const script = await loadRestoreScript();
    const audit = createAuditSink(db);
    const beforeProjects = Number((await rows('SELECT count(*)::int AS n FROM project'))[0]?.n ?? 0);
    const beforeAudit = Number((await rows('SELECT count(*)::int AS n FROM audit_entry'))[0]?.n ?? 0);
    const result = await script.runOwnerRestore({
      token: 'wrong',
      expectedTokenHash: '0'.repeat(64),
      snapshotId: SNAPSHOT,
      confirm: SNAPSHOT,
      env: { RESTORE_ALLOWED_TARGET_PREFIX: 'postgres://approved/', TARGET_DATABASE_URL: 'postgres://approved/db' },
      audit,
      restore: async () => { throw new Error('must not be called'); },
    });
    expect(result).toMatchObject({ ok: false, exitCode: 1, errorCode: 'UNAUTHORIZED' });
    expect(Number((await rows('SELECT count(*)::int AS n FROM project'))[0]?.n ?? 0)).toBe(beforeProjects);
    const afterAudit = Number((await rows('SELECT count(*)::int AS n FROM audit_entry'))[0]?.n ?? 0);
    expect(afterAudit).toBe(beforeAudit + 1);
    const failed = await rows("SELECT action, subject_id, details FROM audit_entry WHERE action = 'ops.restore_failed'");
    expect(failed).toHaveLength(1);
    expect(failed[0]?.subject_id).toBe('unauthorized');
  });

  it('transient retry reuses the same snapshotId with no duplicate artifact or completion audit', async () => {
    const store = createMemoryArtifactStore();
    const audits: OpsAuditEntry[] = [];
    let exports = 0;
    const exported: ExportedDatabase = {
      format: LOGICAL_EXPORT_FORMAT,
      createdAt: '2026-12-16T00:00:00.000Z',
      tables: [{ name: 'project', rowCount: 1, checksum: 'a'.repeat(64) }],
      sql: JSON.stringify({ format: LOGICAL_EXPORT_FORMAT, createdAt: '2026-12-16T00:00:00.000Z', tables: [{ name: 'project', columns: ['project_id'], rows: [{ project_id: 'p1' }] }] }),
    };
    const exporter: DatabaseExporter = {
      async exportLogical() {
        exports += 1;
        if (exports === 1) throw new OpsError('DB_UNAVAILABLE', undefined, undefined, true);
        return exported;
      },
      async importLogical() {},
    };
    const ops = createOperations({
      exporter,
      store,
      audit: { async append(entry) { audits.push(entry); } },
      env: { BACKUP_ENCRYPTION_KEY: KEY },
    });
    await ops.backup(SNAPSHOT);
    expect(exports).toBe(2);
    expect((await store.list())).toHaveLength(1);
    expect(audits.filter((entry) => entry.action === 'ops.backup_completed')).toHaveLength(1);
  });
});
