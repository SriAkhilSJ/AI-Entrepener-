import { describe, expect, it } from 'vitest';
import { createOperations, performBackup, createInMemoryLock } from '../../src/foundation/operations/service';
import { createMemoryArtifactStore, dailyArtifactName, weeklyArtifactName } from '../../src/foundation/operations/storage';
import { decryptEnvelope, parseEnvelope } from '../../src/foundation/operations/crypto';
import {
  LOGICAL_EXPORT_FORMAT,
  OpsError,
  type ArtifactStore,
  type AuditSink,
  type DatabaseExporter,
  type ExportedDatabase,
  type OpsAuditEntry,
  type OpsLogger,
} from '../../src/foundation/operations/types';

const SNAPSHOT = '77777777-7777-4777-8777-777777777777';
const KEY = 'cd'.repeat(32);

function doc(rows = [{ project_id: 'p1', name: 'Fixture' }]): ExportedDatabase {
  return {
    format: LOGICAL_EXPORT_FORMAT,
    createdAt: '2026-12-16T00:00:00.000Z',
    tables: [{ name: 'project', rowCount: rows.length, checksum: 'e'.repeat(64) }],
    sql: JSON.stringify({ format: LOGICAL_EXPORT_FORMAT, createdAt: '2026-12-16T00:00:00.000Z', tables: [{ name: 'project', columns: ['project_id', 'name'], rows }] }),
  };
}

function deps(overrides: Partial<Parameters<typeof createOperations>[0]> & { exporter?: DatabaseExporter } = {}) {
  const audits: OpsAuditEntry[] = [];
  const logs: Record<string, unknown>[] = [];
  const store = createMemoryArtifactStore();
  const exporter: DatabaseExporter = overrides.exporter ?? {
    async exportLogical() { return doc(); },
    async importLogical() {},
  };
  const audit: AuditSink = overrides.audit ?? { async append(entry) { audits.push(entry); } };
  const logger: OpsLogger = (record) => { logs.push(record as unknown as Record<string, unknown>); };
  return {
    deps: {
      exporter,
      store,
      audit,
      env: { BACKUP_ENCRYPTION_KEY: KEY },
      clock: () => new Date('2026-12-16T02:00:00.000Z'),
      logger,
      ...overrides,
    },
    audits,
    logs,
    store,
    exporter,
  };
}

describe('backup pipeline', () => {
  it('exports, encrypts, stores exact manifest/name and appends completion audit', async () => {
    const { deps: d, audits, store } = deps();
    const ops = createOperations(d);
    const record = await ops.backup(SNAPSHOT);
    expect(record).toEqual({
      snapshotId: SNAPSHOT,
      createdAt: '2026-12-16T02:00:00.000Z',
      bytes: expect.any(Number),
      checksum: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    const stored = await store.get(SNAPSHOT);
    expect(stored?.artifactName).toBe('backup-daily-2026-12-16');
    expect(stored?.manifest).toMatchObject({ snapshotId: SNAPSHOT, kind: 'daily', keyVersion: 1 });
    const envelope = parseEnvelope(stored!.artifactBytes);
    expect(envelope.nonce).toBeTruthy();
    expect(JSON.stringify(envelope)).not.toContain(KEY);
    const decrypted = await decryptEnvelope(stored!.artifactBytes, new Map([[1, Buffer.from(KEY, 'hex')]]));
    expect(JSON.parse(Buffer.from(decrypted).toString('utf8')).format).toBe(LOGICAL_EXPORT_FORMAT);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ projectId: null, actor: 'system', action: 'ops.backup_completed', subjectKind: 'ops', subjectId: SNAPSHOT });
  });

  it('uses the IST calendar date and Sunday weekly kind across the 20:30 UTC boundary', async () => {
    const { deps: d } = deps({
      clock: () => new Date('2026-12-12T20:30:00Z'), // Sunday 2026-12-13 02:00 IST
    });
    const record = await performBackup(d, SNAPSHOT, 'weekly');
    expect(record.snapshotId).toBe(SNAPSHOT);
    expect(dailyArtifactName(new Date('2026-12-12T20:30:00Z'))).toBe('backup-daily-2026-12-13');
    expect(weeklyArtifactName(new Date('2026-12-12T20:30:00Z'))).toBe('backup-weekly-2026-12-13');
    const stored = await d.store.get(SNAPSHOT);
    expect(stored?.artifactName).toBe('backup-weekly-2026-12-13');
    expect(stored?.manifest.kind).toBe('weekly');
    expect(stored?.retentionDays).toBe(30);
  });

  it('fails closed on oversize row count/sql without storing or truncating', async () => {
    let putCalls = 0;
    const store = createMemoryArtifactStore();
    const wrapped: ArtifactStore = { ...store, async putIfAbsent(input) { putCalls += 1; return store.putIfAbsent(input); } };
    const big = doc(Array.from({ length: 100_001 }, (_, i) => ({ project_id: `p-${i}`, name: 'x' })));
    const { deps: d, audits } = deps({
      store: wrapped,
      exporter: { async exportLogical() { return big; }, async importLogical() {} },
    });
    const ops = createOperations(d);
    await expect(ops.backup(SNAPSHOT)).rejects.toMatchObject({ code: 'OVERSIZE' });
    expect(putCalls).toBe(0);
    expect(await store.get(SNAPSHOT)).toBeNull();
    expect(audits.some((entry) => entry.action === 'ops.backup_failed' && entry.details.errorCode === 'OVERSIZE')).toBe(true);
  });

  it('retries at most once on transient failure and never on non-transient failure', async () => {
    let attempts = 0;
    const exporter: DatabaseExporter = {
      async exportLogical() {
        attempts += 1;
        if (attempts === 1) throw new OpsError('DB_UNAVAILABLE', 'The database could not be reached for the operations job.', undefined, true);
        return doc();
      },
      async importLogical() {},
    };
    const { deps: d, audits } = deps({ exporter });
    await createOperations(d).backup(SNAPSHOT);
    expect(attempts).toBe(2);
    expect(audits.filter((entry) => entry.action === 'ops.backup_completed')).toHaveLength(1);

    let nonTransientAttempts = 0;
    const failing: DatabaseExporter = {
      async exportLogical() {
        nonTransientAttempts += 1;
        throw new OpsError('EXPORT_FAILED');
      },
      async importLogical() {},
    };
    const second = deps({ exporter: failing });
    await expect(createOperations(second.deps).backup(SNAPSHOT)).rejects.toMatchObject({ code: 'EXPORT_FAILED' });
    expect(nonTransientAttempts).toBe(1);
  });

  it('audit append failure fails with AUDIT_FAILED and never reports success', async () => {
    const { deps: d } = deps({
      audit: { async append() { throw new Error('audit down'); } },
      logger: undefined,
    });
    await expect(createOperations(d).backup(SNAPSHOT)).rejects.toMatchObject({ code: 'AUDIT_FAILED' });
  });

  it('emits one closed storage-quota alert per UTC day at >=400 MB usage', async () => {
    const { deps: d, store, audits } = deps();
    const highUsageStore: ArtifactStore = {
      ...store,
      async usageBytes() { return 400 * 1024 * 1024; },
    };
    const ops = createOperations({ ...d, store: highUsageStore });
    await ops.backup(SNAPSHOT);
    const alerts = audits.filter((entry) => entry.action === 'ops.alert_opened');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      projectId: null,
      actor: 'system',
      subjectKind: 'ops',
      subjectId: 'ops:storage-quota:production:2026-12-16',
    });
    expect(alerts[0]?.details).toMatchObject({ operation: 'alert', category: 'storage-quota', environment: 'production', state: 'opened', errorCode: 'STORAGE_QUOTA_EXCEEDED' });
    await ops.backup('88888888-8888-4888-8888-888888888888');
    expect(audits.filter((entry) => entry.action === 'ops.alert_opened')).toHaveLength(1);
  });

  it('concurrent backup is refused LOCKED and failed later backup preserves previous good snapshot', async () => {
    const { deps: d, store } = deps();
    const ops = createOperations({ ...d, lock: { acquire: () => false, release: () => undefined } });
    await expect(ops.backup(SNAPSHOT)).rejects.toMatchObject({ code: 'LOCKED' });

    const first = deps();
    await createOperations(first.deps).backup(SNAPSHOT);
    const otherStore: ArtifactStore = {
      ...first.store,
      async putIfAbsent() { throw new OpsError('STORAGE_FAILED', undefined, undefined, false); },
    };
    const second = deps({ store: otherStore });
    await expect(createOperations(second.deps).backup('88888888-8888-4888-8888-888888888888')).rejects.toMatchObject({ code: 'STORAGE_FAILED' });
    expect(await first.store.get(SNAPSHOT)).not.toBeNull();
  });
});
