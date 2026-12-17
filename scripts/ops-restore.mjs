#!/usr/bin/env node
/** Owner-only local restore CLI (U9 Operations, NFR45.3/NFR46.4). */

import { createHash, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  appendOpsAudit,
  checksumRows,
  createDirectoryBundleStore,
  createQuery,
  decrypt,
  importLogical,
  keyMap,
  readMetadata,
  sha256Hex,
} from './ops-runtime.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function assertManifestExact(manifest, artifactBytes) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw Object.assign(new Error('manifest'), { code: 'INTEGRITY_FAILED' });
  const keys = Object.keys(manifest).sort();
  if (keys.join(',') !== 'bytes,checksum,createdAt,keyVersion,kind,snapshotId') throw Object.assign(new Error('manifest'), { code: 'INTEGRITY_FAILED' });
  if (!UUID_RE.test(String(manifest.snapshotId))) throw Object.assign(new Error('manifest'), { code: 'INTEGRITY_FAILED' });
  if (typeof manifest.createdAt !== 'string' || Number.isNaN(Date.parse(manifest.createdAt))) throw Object.assign(new Error('manifest'), { code: 'INTEGRITY_FAILED' });
  if (!Number.isInteger(manifest.bytes) || manifest.bytes <= 0 || manifest.bytes !== artifactBytes.byteLength) throw Object.assign(new Error('manifest bytes'), { code: 'INTEGRITY_FAILED' });
  if (typeof manifest.checksum !== 'string' || !/^[0-9a-f]{64}$/.test(manifest.checksum) || manifest.checksum !== sha256Hex(artifactBytes)) throw Object.assign(new Error('manifest checksum'), { code: 'INTEGRITY_FAILED' });
  if (!Number.isInteger(manifest.keyVersion) || manifest.keyVersion < 1) throw Object.assign(new Error('manifest keyVersion'), { code: 'INTEGRITY_FAILED' });
  if (manifest.kind !== 'daily' && manifest.kind !== 'weekly') throw Object.assign(new Error('manifest kind'), { code: 'INTEGRITY_FAILED' });
}

function compareRestored(expectedTables, actualTables) {
  const expected = [...expectedTables].sort((a, b) => a.name.localeCompare(b.name));
  const actual = [...actualTables].sort((a, b) => a.name.localeCompare(b.name));
  if (expected.length !== actual.length || expected.map((t) => t.name).join(',') !== actual.map((t) => t.name).join(',')) {
    throw Object.assign(new Error('schema mismatch'), { code: 'SCHEMA_MISMATCH' });
  }
  const map = new Map(actual.map((t) => [t.name, t]));
  for (const table of expected) {
    const got = map.get(table.name);
    if (!got) throw Object.assign(new Error('schema mismatch'), { code: 'SCHEMA_MISMATCH' });
    if (table.name === 'owner_session') {
      if (got.rowCount !== 0) throw Object.assign(new Error('session rows remain'), { code: 'ROW_COUNT_MISMATCH' });
      continue;
    }
    if (table.name === 'audit_entry' && got.rowCount >= table.rowCount) continue;
    if (got.rowCount !== table.rowCount) throw Object.assign(new Error('row count mismatch'), { code: 'ROW_COUNT_MISMATCH' });
    if (got.checksum !== table.checksum) throw Object.assign(new Error('checksum mismatch'), { code: 'CHECKSUM_MISMATCH' });
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function hashOwnerToken(token) {
  return createHash('sha256').update(String(token), 'utf8').digest('hex');
}

/** Constant-time comparison against either a sha256 hex digest or a raw token. */
export function verifyOwnerToken(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || provided.trim() === '' || expected.trim() === '') return false;
  try {
    const actual = createHash('sha256').update(provided, 'utf8').digest();
    const expectedDigest = /^[0-9a-fA-F]{64}$/.test(expected.trim())
      ? Buffer.from(expected.trim(), 'hex')
      : createHash('sha256').update(expected, 'utf8').digest();
    return actual.length === expectedDigest.length && timingSafeEqual(actual, expectedDigest);
  } catch {
    return false;
  }
}

/**
 * Concrete restore target guard. Runs before any decryption/database access.
 * Production conditions are refused unless the explicit owner override pair is
 * present and matches the snapshot; postgres targets need an allowlisted prefix.
 */
export function guardRestoreTarget(env, requestedSnapshotId, confirmSnapshotId) {
  if (!UUID.test(String(requestedSnapshotId ?? ''))) return { ok: false, errorCode: 'INVALID_SNAPSHOT' };
  if (!UUID.test(String(confirmSnapshotId ?? '')) || confirmSnapshotId !== requestedSnapshotId) {
    return { ok: false, errorCode: 'INVALID_SNAPSHOT' };
  }
  const target = env.TARGET_DATABASE_URL ?? env.DATABASE_URL ?? '';
  const pglite = env.TARGET_PGLITE_DATA_DIR ?? env.PGLITE_DATA_DIR ?? '';
  const productionConditions = [];
  if (env.NODE_ENV === 'production') productionConditions.push('NODE_ENV');
  if (env.APP_ENV === 'production') productionConditions.push('APP_ENV');
  if (env.RENDER === 'true' || env.RENDER === '1') productionConditions.push('RENDER');
  if (env.PRODUCTION_DATABASE_URL && target === env.PRODUCTION_DATABASE_URL) productionConditions.push('PRODUCTION_DATABASE_URL');
  const override = env.RESTORE_ALLOW_PRODUCTION === '1' && env.RESTORE_PRODUCTION_CONFIRM === requestedSnapshotId;
  if (productionConditions.length > 0 && !override) return { ok: false, errorCode: 'TARGET_REFUSED' };

  if (pglite.trim() !== '') {
    if (pglite.includes('..')) return { ok: false, errorCode: 'TARGET_REFUSED' };
    return { ok: true, targetKind: 'pglite', target: pglite };
  }
  if (!/^postgres(ql)?:\/\//i.test(target)) return { ok: false, errorCode: 'TARGET_REFUSED' };
  const prefix = env.RESTORE_ALLOWED_TARGET_PREFIX ?? '';
  if (prefix.trim() === '' || !target.startsWith(prefix)) return { ok: false, errorCode: 'TARGET_REFUSED' };
  return { ok: true, targetKind: 'postgres', target };
}

function refusalAudit(snapshotId, errorCode, durationMs) {
  const subjectId = UUID.test(String(snapshotId ?? '')) ? snapshotId : 'unauthorized';
  const details = { operation: 'restore', outcome: 'failed', errorCode, durationMs };
  if (UUID.test(String(snapshotId ?? ''))) details.snapshotId = snapshotId;
  return {
    projectId: null,
    actor: 'system',
    action: 'ops.restore_failed',
    subjectKind: 'ops',
    subjectId,
    details,
  };
}

function logClosed(logger, event, fields) {
  if (!logger) return;
  const clean = { event, operation: 'restore', ...(fields.snapshotId ? { snapshotId: fields.snapshotId } : {}), ...(fields.state ? { state: fields.state } : {}), ...(fields.errorCode ? { errorCode: fields.errorCode } : {}), ...(fields.durationMs !== undefined ? { durationMs: fields.durationMs } : {}) };
  (event === 'ops.restore_failed' ? (logger.error ?? logger.warn) : (logger.info ?? logger.warn))?.call(logger, event, clean);
}

/** Runs the owner restore gate. Refusals change no business data and append one audit row. */
export async function runOwnerRestore(options = {}) {
  const started = Date.now();
  const env = options.env ?? process.env;
  const snapshotId = options.snapshotId;
  const confirm = options.confirm;
  const token = options.token ?? env.RESTORE_OWNER_TOKEN;
  const expected = options.expectedTokenHash ?? env.RESTORE_OWNER_TOKEN_HASH ?? env.RESTORE_OWNER_TOKEN_EXPECTED;
  const audit = options.audit;
  const logger = options.logger;

  const refuse = async (errorCode, subjectId) => {
    const durationMs = Date.now() - started;
    try {
      if (audit?.append) await audit.append(refusalAudit(UUID.test(String(subjectId ?? '')) ? subjectId : 'unauthorized', errorCode, durationMs));
    } catch {
      logClosed(logger, 'ops.restore_failed', { snapshotId: UUID.test(String(subjectId ?? '')) ? subjectId : undefined, errorCode: 'AUDIT_FAILED', durationMs });
      return { ok: false, exitCode: 1, errorCode: 'AUDIT_FAILED' };
    }
    logClosed(logger, 'ops.restore_failed', { snapshotId: UUID.test(String(subjectId ?? '')) ? subjectId : undefined, errorCode, durationMs });
    return { ok: false, exitCode: 1, errorCode };
  };

  if (typeof token !== 'string' || typeof expected !== 'string' || !verifyOwnerToken(token, expected)) {
    return refuse('UNAUTHORIZED', 'unauthorized');
  }
  if (!UUID.test(String(snapshotId ?? '')) || confirm !== snapshotId) {
    return refuse('INVALID_SNAPSHOT', UUID.test(String(snapshotId ?? '')) ? snapshotId : 'unauthorized');
  }
  const guard = guardRestoreTarget(env, snapshotId, confirm);
  if (!guard.ok) return refuse(guard.errorCode, snapshotId);

  if (typeof options.restore !== 'function') {
    return refuse('RESTORE_FAILED', snapshotId);
  }
  try {
    const result = await options.restore(snapshotId, guard);
    return { ok: true, exitCode: 0, snapshotId, result };
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'RESTORE_FAILED';
    return { ok: false, exitCode: 1, snapshotId, errorCode: code };
  }
}

async function main() {
  const env = process.env;
  const snapshotId = process.argv[2] ?? env.RESTORE_SNAPSHOT_ID;
  const dir = env.RESTORE_ARTIFACT_DIR ?? env.OPS_ARTIFACT_DIR ?? join(env.RUNNER_TEMP ?? '.', 'ops-artifacts');
  const store = createDirectoryBundleStore(dir);
  let auditClient;
  const getAuditClient = async () => {
    if (!auditClient) {
      auditClient = await createQuery({
        ...env,
        DATABASE_URL: env.AUDIT_DATABASE_URL ?? env.DATABASE_URL ?? env.TARGET_DATABASE_URL,
        PGLITE_DATA_DIR: env.AUDIT_PGLITE_DATA_DIR ?? env.PGLITE_DATA_DIR ?? env.TARGET_PGLITE_DATA_DIR,
      });
    }
    return auditClient;
  };
  const audit = {
    async append(entry) {
      const client = await getAuditClient();
      await appendOpsAudit(client, entry);
    },
  };
  const restore = async (id, guard) => {
    const started = Date.now();
    let targetClient;
    try {
      const found = store.get(id);
      if (!found) throw Object.assign(new Error('missing snapshot'), { code: 'INTEGRITY_FAILED' });
      assertManifestExact(found.manifest, found.artifactBytes);
      let payload;
      try {
        payload = Buffer.from(decrypt(found.artifactBytes, keyMap(env))).toString('utf8');
      } catch {
        throw Object.assign(new Error('decrypt'), { code: 'DECRYPT_FAILED' });
      }
      let doc;
      try {
        doc = JSON.parse(payload);
      } catch {
        throw Object.assign(new Error('payload'), { code: 'INTEGRITY_FAILED' });
      }
      if (!doc || doc.format !== 'u9-logical-v1' || !Array.isArray(doc.tables)) throw Object.assign(new Error('schema'), { code: 'INTEGRITY_FAILED' });
      const expectedTables = doc.tables.map((t) => ({ name: t.name, ...checksumRows(t.rows ?? []) })).sort((a, b) => a.name.localeCompare(b.name));
      targetClient = await createQuery(guard.targetKind === 'pglite' ? { ...env, PGLITE_DATA_DIR: guard.target, TARGET_PGLITE_DATA_DIR: guard.target, OPS_SKIP_MIGRATE: '1' } : { ...env, TARGET_DATABASE_URL: guard.target }, true);
      await importLogical(targetClient, payload, async () => {
        const entry = {
          projectId: null,
          actor: 'owner',
          action: 'ops.restore_completed',
          subjectKind: 'ops',
          subjectId: id,
          details: { operation: 'restore', snapshotId: id, outcome: 'completed', tables: expectedTables.length, durationMs: Date.now() - started },
        };
        await appendOpsAudit(targetClient, entry);
      });
      const actual = await readMetadata(targetClient);
      compareRestored(expectedTables, actual);
      const readyUrl = env.RESTORE_READY_URL ?? (env.APP_ORIGIN ? `${env.APP_ORIGIN.replace(/\/$/, '')}/api/ready` : null);
      if (readyUrl) {
        let response;
        try {
          response = await fetch(readyUrl, { signal: AbortSignal.timeout(10_000) });
        } catch {
          throw Object.assign(new Error('readiness unreachable'), { code: 'RESTORE_FAILED' });
        }
        if (!response.ok) throw Object.assign(new Error('readiness degraded'), { code: 'RESTORE_FAILED' });
      } else {
        await targetClient.query('SELECT 1');
      }
      return { restoredAt: new Date().toISOString(), tables: actual.length };
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'RESTORE_FAILED';
      try {
        await audit.append({ projectId: null, actor: 'owner', action: 'ops.restore_failed', subjectKind: 'ops', subjectId: id, details: { operation: 'restore', snapshotId: id, outcome: 'failed', errorCode: code, durationMs: Date.now() - started } });
      } catch { /* audit failure still fails closed */ }
      throw error;
    } finally {
      await targetClient?.close?.().catch(() => undefined);
    }
  };
  const result = await runOwnerRestore({
    env,
    token: env.RESTORE_OWNER_TOKEN,
    expectedTokenHash: env.RESTORE_OWNER_TOKEN_HASH,
    snapshotId,
    confirm: env.RESTORE_CONFIRM,
    logger: console,
    audit,
    restore,
  });
  await auditClient?.close?.().catch(() => undefined);
  process.exitCode = result.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    process.exitCode = 1;
  });
}
