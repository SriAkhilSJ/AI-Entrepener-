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
  type ArtifactStore,
  type AuditSink,
  type DatabaseExporter,
  type ExportedDatabase,
  type OpsAuditEntry,
} from '../../src/foundation/operations/types';

const SNAPSHOT = '99999999-9999-4999-8999-999999999999';
const KEY = 'ef'.repeat(32);

let db: Db;

async function rows(text: string): Promise<Record<string, unknown>[]> {
  const result = (await db.execute(sql.raw(text))) as unknown;
  if (Array.isArray(result)) {
    const first = result[0] as { rows?: Record<string, unknown>[] } | undefined;
    return first && Array.isArray(first.rows) ? first.rows : (result as Record<string, unknown>[]);
  }
  return ((result as { rows?: Record<string, unknown>[] }).rows ?? []);
}

async function seedSession(id: string, ownerId: string): Promise<void> {
  await db.execute(sql.raw(`INSERT INTO owner_session (session_id, owner_id, issued_at, expires_at) VALUES ('${id}', '${ownerId}', now(), now() + interval '1 day') ON CONFLICT (session_id) DO NOTHING`));
}

const OWNER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROJECT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

async function seedProjectFixture(): Promise<void> {
  await db.execute(sql.raw(`INSERT INTO account (account_id, email, password_hash) VALUES ('${OWNER_ID}', 'u9-owner@example.invalid', 'fixture-hash') ON CONFLICT (account_id) DO NOTHING`));
  await db.execute(sql.raw(`INSERT INTO project (project_id, owner_id, name, niche, business_model, autonomy_mode, created_at, updated_at) VALUES ('${PROJECT_ID}', '${OWNER_ID}', 'Restore Fixture', 'Fixture Niche', 'content', 'Assisted', now(), now()) ON CONFLICT (project_id) DO NOTHING`));
}

async function setup() {
  await seedProjectFixture();
  await seedSession('sess-before-backup', OWNER_ID);
  const audits: OpsAuditEntry[] = [];
  const store = createMemoryArtifactStore();
  const exporter = createPgliteExporter(db, () => new Date('2026-12-16T02:00:00.000Z'));
  const realSink = createAuditSink(db);
  const audit: AuditSink = {
    async append(entry) {
      audits.push(entry);
      await realSink.append(entry);
    },
    async appendTo(handle, entry) {
      audits.push(entry);
      if (realSink.appendTo) await realSink.appendTo(handle, entry);
      else await realSink.append(entry);
    },
  };
  const ops = createOperations({
    exporter,
    store,
    audit,
    env: { BACKUP_ENCRYPTION_KEY: KEY },
    clock: () => new Date('2026-12-16T02:00:00.000Z'),
  });
  const record = await ops.backup(SNAPSHOT);
  return { ops, store, exporter, audit, audits, record };
}

beforeAll(async () => { db = await openTestDb(); });
afterAll(async () => { await closeTestDb(); });
beforeEach(async () => { await freshDb(db); });

describe('owner restore safety', () => {
  it('restores all tables, clears owner_session, verifies and audits completion', async () => {
    const { ops, audits } = await setup();
    const projectCountBefore = Number((await rows('SELECT count(*)::int AS n FROM project'))[0]?.n ?? 0);
    expect(projectCountBefore).toBeGreaterThan(0);

    // Mutate store after the backup and ensure a fresh session exists.
    await db.execute(sql.raw('DELETE FROM project'));
    await db.execute(sql.raw('DELETE FROM owner_session'));
    await seedSession('sess-after-backup', OWNER_ID);
    const result = await ops.restore(SNAPSHOT);
    expect(Object.keys(result).sort()).toEqual(['restoredAt', 'tables']);
    expect(result.tables).toBeGreaterThan(5);
    expect(Number((await rows('SELECT count(*)::int AS n FROM project'))[0]?.n ?? 0)).toBe(projectCountBefore);
    expect(Number((await rows('SELECT count(*)::int AS n FROM owner_session'))[0]?.n ?? 0)).toBe(0);
    const completed = audits.find((entry) => entry.action === 'ops.restore_completed');
    expect(completed).toMatchObject({ projectId: null, actor: 'owner', subjectKind: 'ops', subjectId: SNAPSHOT });
    expect(await rows("SELECT action FROM audit_entry WHERE action = 'ops.restore_completed'")).toHaveLength(1);
  });

  it('refuses corrupt/tampered snapshots and wrong keys before any target write', async () => {
    const { store } = await setup();
    const projectsBefore = Number((await rows('SELECT count(*)::int AS n FROM project'))[0]?.n ?? 0);

    // Wrong key: checksum matches but authenticated decryption fails.
    const wrongKeyOps = createOperations({
      exporter: createPgliteExporter(db),
      store,
      audit: { async append() {} },
      env: { BACKUP_ENCRYPTION_KEY: '11'.repeat(32) },
    });
    expect((await wrongKeyOps.verify(SNAPSHOT)).restorable).toBe(false);
    await expect(wrongKeyOps.restore(SNAPSHOT)).rejects.toMatchObject({ code: 'DECRYPT_FAILED' });
    expect(Number((await rows('SELECT count(*)::int AS n FROM project'))[0]?.n ?? 0)).toBe(projectsBefore);

    // Tampered artifact bytes: checksum mismatch before decryption.
    const tamperedStore: ArtifactStore = {
      ...store,
      async get(snapshotId) {
        const found = await store.get(snapshotId);
        if (!found) return null;
        const bytes = new Uint8Array(found.artifactBytes);
        bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 0xff;
        return { ...found, artifactBytes: bytes };
      },
    };
    const audits: OpsAuditEntry[] = [];
    const tamperedOps = createOperations({
      exporter: createPgliteExporter(db),
      store: tamperedStore,
      audit: { async append(entry) { audits.push(entry); } },
      env: { BACKUP_ENCRYPTION_KEY: KEY },
    });
    expect((await tamperedOps.verify(SNAPSHOT)).restorable).toBe(false);
    await expect(tamperedOps.restore(SNAPSHOT)).rejects.toMatchObject({ code: 'INTEGRITY_FAILED' });
    expect(audits.at(-1)).toMatchObject({ action: 'ops.restore_failed' });
    expect(Number((await rows('SELECT count(*)::int AS n FROM project'))[0]?.n ?? 0)).toBe(projectsBefore);
  });

  it('rolls back the restore and never reports success when the audit append fails', async () => {
    const { store } = await setup();
    const projectsBefore = Number((await rows('SELECT count(*)::int AS n FROM project'))[0]?.n ?? 0);
    await db.execute(sql.raw('DELETE FROM project'));
    expect(Number((await rows('SELECT count(*)::int AS n FROM project'))[0]?.n ?? 0)).toBe(0);
    const failingAudit: AuditSink = {
      async append() { throw new Error('audit down'); },
      async appendTo() { throw new Error('audit down'); },
    };
    const ops = createOperations({
      exporter: createPgliteExporter(db),
      store,
      audit: failingAudit,
      env: { BACKUP_ENCRYPTION_KEY: KEY },
    });
    await expect(ops.restore(SNAPSHOT)).rejects.toMatchObject({ code: 'AUDIT_FAILED' });
    expect(Number((await rows('SELECT count(*)::int AS n FROM project'))[0]?.n ?? 0)).toBe(0);
    expect(projectsBefore).toBeGreaterThan(0);
  });

  it('enforces the 30-minute timeout wrapper and leaves no success result on timeout', async () => {
    const exported: ExportedDatabase = {
      format: LOGICAL_EXPORT_FORMAT,
      createdAt: '2026-12-16T00:00:00.000Z',
      tables: [{ name: 'project', rowCount: 1, checksum: '1'.repeat(64) }],
      sql: JSON.stringify({ format: LOGICAL_EXPORT_FORMAT, createdAt: '2026-12-16T00:00:00.000Z', tables: [{ name: 'project', columns: ['project_id'], rows: [{ project_id: 'p1' }] }] }),
    };
    const store = createMemoryArtifactStore();
    const fastExporter: DatabaseExporter = { async exportLogical() { return exported; }, async importLogical() {} };
    const audits: OpsAuditEntry[] = [];
    const ops = createOperations({
      exporter: fastExporter,
      store,
      audit: { async append(entry) { audits.push(entry); } },
      env: { BACKUP_ENCRYPTION_KEY: KEY },
    });
    await ops.backup(SNAPSHOT);
    const slowExporter: DatabaseExporter = {
      ...fastExporter,
      async importLogical() { await new Promise((resolve) => setTimeout(resolve, 80)); },
    };
    const timedOps = createOperations({
      exporter: slowExporter,
      store,
      audit: { async append(entry) { audits.push(entry); } },
      env: { BACKUP_ENCRYPTION_KEY: KEY },
      timeoutMs: { restore: 10 },
    });
    await expect(timedOps.restore(SNAPSHOT)).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(audits.filter((entry) => entry.action === 'ops.restore_completed')).toHaveLength(0);
  });
});
