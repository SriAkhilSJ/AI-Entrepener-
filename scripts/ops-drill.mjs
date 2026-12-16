#!/usr/bin/env node
/** Monthly isolated restore drill (U9 Operations, NFR46.3). */

import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  checksumRows,
  createAuditSinkFromClient,
  createDirectoryBundleStore,
  createGitHubAlertPort,
  createQuery,
  decrypt,
  importLogical,
  keyMap,
  readMetadata,
  sha256Hex,
} from './ops-runtime.mjs';

export function istParts(now) {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const year = ist.getUTCFullYear();
  const month = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const day = String(ist.getUTCDate()).padStart(2, '0');
  return { date: `${year}-${month}-${day}`, weekday: ist.getUTCDay(), dayOfMonth: ist.getUTCDate() };
}

export function isFirstMondayIst(now) {
  const parts = istParts(now);
  return parts.weekday === 1 && parts.dayOfMonth >= 1 && parts.dayOfMonth <= 7;
}

export function shouldRunScheduledDrill(now) {
  return isFirstMondayIst(now);
}

/** Drill always refuses production conditions and never consults RESTORE_ALLOW_PRODUCTION. */
export function isDrillTargetAllowed(env = process.env) {
  if (env.NODE_ENV === 'production') return false;
  if (env.APP_ENV === 'production') return false;
  if (env.RENDER === 'true' || env.RENDER === '1') return false;
  const target = env.TARGET_DATABASE_URL ?? env.DATABASE_URL ?? '';
  if (env.PRODUCTION_DATABASE_URL && target === env.PRODUCTION_DATABASE_URL) return false;
  return true;
}

function verifyChecks(expectedTables, actualTables, readyOk) {
  if (readyOk === false) return { passed: false, errorCode: 'RESTORE_FAILED' };
  const expected = [...expectedTables].sort((a, b) => a.name.localeCompare(b.name));
  const actual = [...actualTables].sort((a, b) => a.name.localeCompare(b.name));
  if (expected.length !== actual.length) return { passed: false, errorCode: 'SCHEMA_MISMATCH' };
  if (expected.map((t) => t.name).join(',') !== actual.map((t) => t.name).join(',')) {
    return { passed: false, errorCode: 'SCHEMA_MISMATCH' };
  }
  const map = new Map(actual.map((t) => [t.name, t]));
  for (const table of expected) {
    const got = map.get(table.name);
    if (!got) return { passed: false, errorCode: 'SCHEMA_MISMATCH' };
    if (table.name === 'owner_session') {
      if (got.rowCount !== 0) return { passed: false, errorCode: 'ROW_COUNT_MISMATCH' };
      continue;
    }
    if (got.rowCount !== table.rowCount) return { passed: false, errorCode: 'ROW_COUNT_MISMATCH' };
    if (got.checksum !== table.checksum) return { passed: false, errorCode: 'CHECKSUM_MISMATCH' };
  }
  return { passed: true };
}

function emit(logger, event, fields) {
  if (!logger) return;
  const clean = { event, operation: 'restore_drill', ...(fields.snapshotId ? { snapshotId: fields.snapshotId } : {}), ...(fields.errorCode ? { errorCode: fields.errorCode } : {}), ...(fields.durationMs !== undefined ? { durationMs: fields.durationMs } : {}) };
  (event === 'ops.drill_failed' || event === 'ops.alert_opened' ? (logger.error ?? logger.warn) : (logger.info ?? logger.warn))?.call(logger, event, clean);
}

function auditEntry(outcome, snapshotId, tables, errorCode, durationMs) {
  const details = {
    operation: 'restore_drill',
    snapshotId,
    outcome,
    ...(tables !== undefined ? { tables } : {}),
    ...(errorCode ? { errorCode } : {}),
    durationMs,
  };
  return {
    projectId: null,
    actor: 'system',
    action: outcome === 'passed' ? 'ops.drill_passed' : 'ops.drill_failed',
    subjectKind: 'ops',
    subjectId: snapshotId,
    details,
  };
}

/**
 * Runs the drill with injected seams: list/verify/import/read target/ready/audit/alert.
 * Any failed check appends ops.drill_failed, opens a deduped alert and exits 1.
 */
export async function runDrill(options = {}) {
  const started = Date.now();
  const now = options.now instanceof Date ? options.now : new Date(options.now ?? Date.now());
  const dispatch = options.dispatch === true;
  const logger = options.logger;
  if (!dispatch && !shouldRunScheduledDrill(now)) {
    return { ok: true, skipped: true, exitCode: 0 };
  }
  const env = options.targetEnv ?? process.env;
  let snapshotId = options.snapshotId;
  const audit = options.audit;
  const environment = options.environment ?? env.OPS_ENVIRONMENT ?? 'production';

  async function fail(errorCode, id) {
    const durationMs = Date.now() - started;
    const subject = id ?? snapshotId ?? 'unknown';
    let finalCode = errorCode;
    try {
      if (audit?.append) await audit.append(auditEntry('failed', String(subject), undefined, finalCode, durationMs));
    } catch {
      finalCode = 'AUDIT_FAILED';
    }
    try {
      if (options.openAlert) await options.openAlert({ category: finalCode === 'AUDIT_FAILED' ? 'drill-audit-failed' : 'drill-failed', environment, snapshotId: String(subject), errorCode: finalCode });
    } catch {
      // alert failure does not report success
    }
    emit(logger, 'ops.drill_failed', { snapshotId: typeof subject === 'string' && subject !== 'unknown' ? subject : undefined, errorCode: finalCode, durationMs });
    return { ok: false, exitCode: 1, errorCode: finalCode };
  }

  if (!isDrillTargetAllowed(env)) {
    return fail('TARGET_REFUSED', options.snapshotId ?? 'unknown');
  }

  try {
    if (!snapshotId && typeof options.listRetained === 'function') {
      const retained = await options.listRetained();
      snapshotId = Array.isArray(retained) && retained.length > 0 ? retained[0].snapshotId : undefined;
    }
  } catch {
    return fail('STORAGE_FAILED', snapshotId ?? 'unknown');
  }
  if (!snapshotId) return fail('INVALID_SNAPSHOT', 'unknown');
  emit(logger, 'ops.drill_started', { snapshotId });

  let verified;
  try {
    verified = await options.verifySnapshot(snapshotId);
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'INTEGRITY_FAILED';
    return fail(code, snapshotId);
  }
  if (!verified || verified.restorable !== true || !Array.isArray(verified.tables)) {
    return fail(verified?.errorCode ?? 'INTEGRITY_FAILED', snapshotId);
  }

  try {
    await options.importSnapshot(snapshotId, verified);
    const actual = await options.readRestored();
    const readyOk = typeof options.readyCheck === 'function' ? await options.readyCheck() : true;
    const result = verifyChecks(verified.tables, actual, readyOk);
    if (!result.passed) return fail(result.errorCode, snapshotId);
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'RESTORE_FAILED';
    return fail(code, snapshotId);
  }

  const durationMs = Date.now() - started;
  try {
    if (audit?.append) await audit.append(auditEntry('passed', snapshotId, verified.tables.length, undefined, durationMs));
  } catch {
    return fail('AUDIT_FAILED', snapshotId);
  }
  try {
    if (options.resolveAlert) await options.resolveAlert({ category: 'drill-failed', environment, snapshotId });
  } catch {
    // resolution failure leaves alert open; drill itself passed and is audited
  }
  emit(logger, 'ops.drill_completed', { snapshotId, durationMs });
  return { ok: true, exitCode: 0, snapshotId, tables: verified.tables.length };
}

async function main() {
  const env = process.env;
  const now = new Date();
  if (env.GITHUB_EVENT_NAME === 'schedule' && !shouldRunScheduledDrill(now)) return;
  const dir = env.OPS_ARTIFACT_DIR ?? join(env.RUNNER_TEMP ?? '.', 'ops-artifacts');
  const store = createDirectoryBundleStore(dir);
  const descriptors = store.list();
  let auditClient;
  let targetClient;
  const targetDir = join(env.RUNNER_TEMP ?? env.TEMP ?? '.', `ops-drill-${randomUUID()}`);
  try {
    auditClient = env.DATABASE_URL ? await createQuery(env) : undefined;
    const audit = auditClient
      ? createAuditSinkFromClient(auditClient)
      : { async append() { throw Object.assign(new Error('audit database unavailable'), { code: 'AUDIT_FAILED' }); } };
    const alerts = createGitHubAlertPort(env, audit);
    const result = await runDrill({
      now,
      dispatch: env.GITHUB_EVENT_NAME === 'workflow_dispatch',
      targetEnv: env,
      snapshotId: descriptors[0]?.snapshotId,
      listRetained: async () => descriptors.map((d) => ({ snapshotId: d.snapshotId, createdAt: d.createdAt })),
      verifySnapshot: async (id) => {
        const found = store.get(id);
        if (!found) return { restorable: false, errorCode: 'INTEGRITY_FAILED' };
        if (sha256Hex(found.artifactBytes) !== found.manifest.checksum) return { restorable: false, errorCode: 'INTEGRITY_FAILED' };
        const payload = Buffer.from(decrypt(found.artifactBytes, keyMap(env))).toString('utf8');
        const doc = JSON.parse(payload);
        if (!doc || doc.format !== 'u9-logical-v1' || !Array.isArray(doc.tables)) return { restorable: false, errorCode: 'INTEGRITY_FAILED' };
        const tables = doc.tables.map((t) => ({ name: t.name, ...checksumRows(t.rows ?? []) })).sort((a, b) => a.name.localeCompare(b.name));
        return { restorable: true, payload, tables };
      },
      importSnapshot: async (_id, verified) => {
        targetClient = await createQuery({ ...env, PGLITE_DATA_DIR: targetDir, TARGET_PGLITE_DATA_DIR: targetDir, DATABASE_URL: undefined, OPS_ENVIRONMENT: 'drill' }, true);
        await importLogical(targetClient, verified.payload);
      },
      readRestored: async () => (targetClient ? readMetadata(targetClient) : []),
      readyCheck: async () => true,
      audit,
      openAlert: async (alert) => {
        const environment = alert.environment ?? env.OPS_ENVIRONMENT ?? 'production';
        const key = `ops:${alert.category}:${environment}:${alert.snapshotId}`;
        await alerts.claimIssue({ key, category: alert.category, environment, snapshotId: alert.snapshotId, errorCode: alert.errorCode });
      },
      resolveAlert: async (alert) => {
        await alerts.resolveIncidents({ environment: alert.environment ?? env.OPS_ENVIRONMENT ?? 'production', categories: ['drill-failed', 'drill-audit-failed'] });
      },
    });
    process.exitCode = result.exitCode;
  } catch {
    process.exitCode = 1;
  } finally {
    await targetClient?.close?.().catch(() => undefined);
    await auditClient?.close?.().catch(() => undefined);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    process.exitCode = 1;
  });
}
