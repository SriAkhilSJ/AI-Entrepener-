import {
  buildManifest,
  encryptExport,
  manifestChecksum,
  parseEncryptionKeyRing,
  type EncryptionKeyRing,
} from './crypto';
import { opsAlertAudit, opsBackupAudit, opsRestoreAudit } from './audit';
import { alertKey } from './alerts';
import { verifyEnvelopeDetailed } from './checks';
import { assertUuid, isRetryableTransient, opsError, toOpsError } from './errors';
import { emitOpsLog } from './log';
import {
  dailyArtifactName,
  defaultRetentionDays,
  planRetention,
  quotaStatus,
  shouldUploadWeeklyCopy,
  weeklyArtifactName,
} from './storage';
import {
  BACKUP_HARD_TIMEOUT_MS,
  MAX_SNAPSHOT_BYTES,
  MAX_V1_ROWS,
  MAX_V1_UNCOMPRESSED_BYTES,
  OpsError,
  RESTORE_TIMEOUT_MS,
  type ArtifactStore,
  type AuditSink,
  type BackupContract,
  type BackupKind,
  type BackupManifest,
  type BackupRecord,
  type DatabaseExporter,
  type OpsAuditEntry,
  type OpsErrorCode,
  type OpsLogger,
  type RetainedEntry,
  type VerifyResult,
  type RestoreResult,
} from './types';

export type OperationsLock = { acquire(): boolean; release(): void };

export function createInMemoryLock(): OperationsLock {
  let held = false;
  return {
    acquire() {
      if (held) return false;
      held = true;
      return true;
    },
    release() {
      held = false;
    },
  };
}

export type OperationsDeps = {
  exporter: DatabaseExporter;
  store: ArtifactStore;
  audit: AuditSink;
  keyRing?: EncryptionKeyRing;
  env?: Record<string, string | undefined>;
  clock?: () => Date;
  logger?: OpsLogger;
  readyCheck?: () => Promise<boolean>;
  lock?: OperationsLock;
  timeoutMs?: { backup?: number; restore?: number };
  quotaAlertDays?: Set<string>;
  alert?: (incident: { key: string; category: 'storage-quota'; environment: string; day: string; errorCode: string }) => Promise<void>;
};

function withTimeout<T>(operation: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(opsError('TIMEOUT')), ms);
    timer.unref?.();
    operation.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        if (error && typeof error === 'object' && 'code' in error) reject(error);
        else reject(toOpsError(error, 'TIMEOUT'));
      },
    );
  });
}

function keyRingFor(deps: OperationsDeps): EncryptionKeyRing {
  return deps.keyRing ?? parseEncryptionKeyRing(deps.env ?? process.env);
}

function elapsed(started: number, now: Date): number {
  return Math.max(0, now.getTime() - started);
}

async function appendFailureAudit(
  deps: OperationsDeps,
  entry: OpsAuditEntry,
): Promise<void> {
  try {
    await deps.audit.append(entry);
  } catch {
    throw opsError('AUDIT_FAILED');
  }
}

export async function performBackup(
  deps: OperationsDeps,
  rawSnapshotId: string,
  kind: BackupKind = 'daily',
): Promise<BackupRecord> {
  const snapshotId = assertUuid(rawSnapshotId, 'INVALID_SNAPSHOT');
  const clock = deps.clock ?? (() => new Date());
  const startedMs = Date.now();
  const lock = deps.lock ?? createInMemoryLock();
  if (!lock.acquire()) {
    emitOpsLog(deps.logger, {
      event: 'ops.backup_failed',
      operation: 'backup',
      snapshotId,
      errorCode: 'LOCKED',
    });
    throw opsError('LOCKED');
  }
  emitOpsLog(deps.logger, { event: 'ops.backup_started', operation: 'backup', snapshotId });
  const timeoutMs = deps.timeoutMs?.backup ?? BACKUP_HARD_TIMEOUT_MS;

  const executeOnce = async (): Promise<BackupRecord> => {
    const ring = keyRingFor(deps);
    const exported = await deps.exporter.exportLogical();
    if (!exported || !Array.isArray(exported.tables) || exported.tables.length === 0) {
      throw opsError('EXPORT_FAILED');
    }
    const totalRows = exported.tables.reduce((sum, table) => sum + table.rowCount, 0);
    const uncompressedBytes = Buffer.byteLength(exported.sql, 'utf8');
    if (
      totalRows > MAX_V1_ROWS ||
      uncompressedBytes > MAX_V1_UNCOMPRESSED_BYTES ||
      uncompressedBytes > MAX_V1_UNCOMPRESSED_BYTES
    ) {
      throw opsError('OVERSIZE');
    }
    const plaintext = new Uint8Array(Buffer.from(exported.sql, 'utf8'));
    const artifactBytes = await encryptExport(
      plaintext,
      ring.active.key,
      ring.active.keyVersion,
    );
    if (artifactBytes.byteLength > MAX_SNAPSHOT_BYTES) throw opsError('OVERSIZE');
    const checksum = manifestChecksum(artifactBytes);
    const now = clock();
    const createdAt = now.toISOString();
    const manifest: BackupManifest = buildManifest({
      snapshotId,
      createdAt,
      bytes: artifactBytes.byteLength,
      checksum,
      keyVersion: ring.active.keyVersion,
      kind,
    });
    const descriptors = await deps.store.list();
    const retention = planRetention({
      existing: descriptors.map((entry) => ({
        snapshotId: entry.snapshotId,
        kind: entry.kind,
        createdAt: entry.createdAt,
        artifactName: entry.artifactName,
        bytes: entry.bytes,
        retentionDays: entry.retentionDays,
      })),
      now,
      upcomingKind: kind === 'weekly' || shouldUploadWeeklyCopy(now) ? 'weekly' : 'daily',
      protectSnapshotIds: [snapshotId],
    });
    for (const victim of retention.toDelete) {
      await deps.store.delete(victim.snapshotId);
    }
    const usageBytes = await deps.store.usageBytes();
    const quota = quotaStatus({ usageBytes, plannedBytes: artifactBytes.byteLength });
    const artifactName = kind === 'weekly' ? weeklyArtifactName(now) : dailyArtifactName(now);
    await deps.store.putIfAbsent({
      artifactName,
      manifest,
      artifactBytes,
      retentionDays: defaultRetentionDays(kind),
    });
    if (quota.alert) {
      const day = createdAt.slice(0, 10);
      const rawEnv = deps.env?.OPS_ENVIRONMENT?.trim() ?? '';
      const environment = /^[A-Za-z0-9_-]{1,40}$/.test(rawEnv) ? rawEnv : 'production';
      const key = alertKey('storage-quota', environment, day);
      const quotaAlertDays = deps.quotaAlertDays ?? new Set<string>();
      if (!quotaAlertDays.has(key)) {
        quotaAlertDays.add(key);
        try {
          if (deps.alert) {
            await deps.alert({ key, category: 'storage-quota', environment, day, errorCode: 'STORAGE_QUOTA_EXCEEDED' });
          } else {
            await deps.audit.append(
              opsAlertAudit('opened', {
                key,
                category: 'storage-quota',
                environment,
                errorCode: 'STORAGE_QUOTA_EXCEEDED',
              }),
            );
          }
        } catch (error) {
          if (error instanceof OpsError && error.code === 'AUDIT_FAILED') throw error;
          throw opsError('AUDIT_FAILED');
        }
        emitOpsLog(deps.logger, {
          event: 'ops.alert_opened',
          operation: 'alert',
          state: 'opened',
          errorCode: 'STORAGE_QUOTA_EXCEEDED',
        });
      }
    }
    const durationMs = elapsed(startedMs, clock());
    try {
      await deps.audit.append(
        opsBackupAudit('completed', {
          snapshotId,
          bytes: artifactBytes.byteLength,
          checksum,
          durationMs,
        }),
      );
    } catch {
      throw opsError('AUDIT_FAILED');
    }
    emitOpsLog(deps.logger, {
      event: 'ops.backup_completed',
      operation: 'backup',
      snapshotId,
      durationMs,
    });
    return {
      snapshotId,
      createdAt: manifest.createdAt,
      bytes: manifest.bytes,
      checksum: manifest.checksum,
    };
  };

  try {
    return await withTimeout(
      (async () => {
        let attempt = 1;
        let lastError: unknown;
        while (attempt <= 2) {
          try {
            return await executeOnce();
          } catch (error) {
            lastError = error;
            const isAudit = error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'AUDIT_FAILED';
            if (attempt < 2 && !isAudit && isRetryableTransient(error)) {
              attempt += 1;
              continue;
            }
            throw error;
          }
        }
        throw lastError ?? opsError('EXPORT_FAILED');
      })(),
      timeoutMs,
    );
  } catch (error) {
    const mapped = error && typeof error === 'object' && 'code' in error
      ? (error as ReturnType<typeof toOpsError>)
      : toOpsError(error, 'EXPORT_FAILED');
    const durationMs = elapsed(startedMs, clock());
    await appendFailureAudit(
      deps,
      opsBackupAudit('failed', { snapshotId, errorCode: mapped.code, durationMs }),
    ).catch(() => {
      emitOpsLog(deps.logger, {
        event: 'ops.backup_failed',
        operation: 'backup',
        snapshotId,
        errorCode: 'AUDIT_FAILED',
        durationMs,
      });
      throw opsError('AUDIT_FAILED');
    });
    emitOpsLog(deps.logger, {
      event: 'ops.backup_failed',
      operation: 'backup',
      snapshotId,
      errorCode: mapped.code,
      durationMs,
    });
    throw mapped;
  } finally {
    lock.release();
  }
}

export function createOperations(deps: OperationsDeps): BackupContract {
  const clock = deps.clock ?? (() => new Date());
  const lock = deps.lock ?? createInMemoryLock();
  const quotaAlertDays = deps.quotaAlertDays ?? new Set<string>();

  return {
    async backup(snapshotId: string): Promise<BackupRecord> {
      return performBackup({ ...deps, lock, clock, quotaAlertDays }, snapshotId, 'daily');
    },

    async verify(snapshotId: string): Promise<VerifyResult> {
      const validId = assertUuid(snapshotId, 'INVALID_SNAPSHOT');
      const checkedAt = clock().toISOString();
      try {
        const found = await deps.store.get(validId);
        if (!found) return { restorable: false, checkedAt };
        const ring = keyRingFor(deps);
        const result = await verifyEnvelopeDetailed({
          manifest: found.manifest,
          artifactBytes: found.artifactBytes,
          keys: (version) => ring.resolve(version),
          checkedAt: clock(),
        });
        return { restorable: result.restorable, checkedAt: result.checkedAt };
      } catch {
        return { restorable: false, checkedAt };
      }
    },

    async restore(snapshotId: string): Promise<RestoreResult> {
      const validId = assertUuid(snapshotId, 'INVALID_SNAPSHOT');
      const startedMs = Date.now();
      const timeoutMs = deps.timeoutMs?.restore ?? RESTORE_TIMEOUT_MS;
      emitOpsLog(deps.logger, { event: 'ops.restore_started', operation: 'restore', snapshotId: validId });
      let target: unknown;
      try {
        const result = await withTimeout(
          (async (): Promise<RestoreResult> => {
            const found = await deps.store.get(validId);
            if (!found) throw opsError('INTEGRITY_FAILED');
            const ring = keyRingFor(deps);
            const checked = await verifyEnvelopeDetailed({
              manifest: found.manifest,
              artifactBytes: found.artifactBytes,
              keys: (version) => ring.resolve(version),
              checkedAt: clock(),
            });
            if (!checked.restorable || !checked.exported) {
              throw opsError((checked.errorCode as OpsErrorCode | undefined) ?? 'INTEGRITY_FAILED');
            }
            const exported = checked.exported;
            target = (await deps.exporter.prepareTarget?.()) ?? undefined;
            await deps.exporter.importLogical(target, exported.sql, {
              duringTransaction: async (handle) => {
                const entry = opsRestoreAudit('owner', 'completed', {
                  snapshotId: validId,
                  tables: exported.tables.length,
                  durationMs: elapsed(startedMs, clock()),
                });
                if (deps.audit.appendTo) await deps.audit.appendTo(handle, entry);
                else await deps.audit.append(entry);
              },
            });
            const verified = await deps.exporter.verifyRestored?.(target, exported);
            if (verified && !verified.passed) throw opsError('RESTORE_FAILED');
            const readyOk = deps.readyCheck ? await deps.readyCheck() : true;
            if (!readyOk) throw opsError('RESTORE_FAILED');
            const restoredAt = clock().toISOString();
            const durationMs = elapsed(startedMs, clock());
            emitOpsLog(deps.logger, {
              event: 'ops.restore_completed',
              operation: 'restore',
              snapshotId: validId,
              durationMs,
            });
            return { restoredAt, tables: verified?.tables ?? exported.tables.length };
          })(),
          timeoutMs,
        );
        return result;
      } catch (error) {
        const mapped = error && typeof error === 'object' && 'code' in error
          ? (error as ReturnType<typeof toOpsError>)
          : toOpsError(error, 'RESTORE_FAILED');
        const durationMs = elapsed(startedMs, clock());
        await appendFailureAudit(
          deps,
          opsRestoreAudit('owner', 'failed', {
            snapshotId: validId,
            errorCode: mapped.code,
            durationMs,
          }),
        ).catch(() => {
          emitOpsLog(deps.logger, {
            event: 'ops.restore_failed',
            operation: 'restore',
            snapshotId: validId,
            errorCode: 'AUDIT_FAILED',
            durationMs,
          });
          throw opsError('AUDIT_FAILED');
        });
        emitOpsLog(deps.logger, {
          event: 'ops.restore_failed',
          operation: 'restore',
          snapshotId: validId,
          errorCode: mapped.code,
          durationMs,
        });
        throw mapped;
      } finally {
        if (target !== undefined && deps.exporter.cleanupTarget) {
          try { await deps.exporter.cleanupTarget(target); } catch { /* best effort */ }
        }
      }
    },

    async listRetained(): Promise<RetainedEntry[]> {
      try {
        const listed = await deps.store.list();
        return listed
          .map((entry) => ({ snapshotId: entry.snapshotId, createdAt: entry.createdAt }))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      } catch {
        return [];
      }
    },
  };
}
