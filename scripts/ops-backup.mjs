#!/usr/bin/env node
/** Daily backup job wrapper (U9 Operations, NFR46.1/NFR48.2). */

import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  appendOpsAudit,
  createDirectoryBundleStore,
  createQuery,
  encrypt,
  exportLogical,
  parseKey,
  sha256Hex,
} from './ops-runtime.mjs';

export function istParts(now) {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const year = ist.getUTCFullYear();
  const month = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const day = String(ist.getUTCDate()).padStart(2, '0');
  return { date: `${year}-${month}-${day}`, weekday: ist.getUTCDay(), dayOfMonth: ist.getUTCDate() };
}

export function istDateString(now) {
  return istParts(now).date;
}

export function isIstSunday(now) {
  return istParts(now).weekday === 0;
}

function closedSummaryLine(manifest, kind) {
  return JSON.stringify({
    snapshotId: manifest.snapshotId,
    createdAt: manifest.createdAt,
    bytes: manifest.bytes,
    checksum: manifest.checksum,
    keyVersion: manifest.keyVersion ?? 0,
    kind: kind ?? manifest.kind ?? 'daily',
  });
}

/**
 * Runs the backup job with injected backup functions/seams. On IST Sunday it
 * also creates the weekly copy in the same job. Summary lines only carry the
 * closed manifest fields.
 */
export async function runBackupJob(options = {}) {
  const started = Date.now();
  const now = options.now instanceof Date ? options.now : new Date(options.now ?? Date.now());
  const snapshotId = options.snapshotId ?? randomUUID();
  const logger = options.logger;
  const environment = options.environment ?? options.env?.OPS_ENVIRONMENT ?? 'production';
  const log = (event, fields) => {
    if (!logger) return;
    const clean = { event, operation: 'backup', snapshotId, ...(fields.errorCode ? { errorCode: fields.errorCode } : {}), ...(fields.durationMs !== undefined ? { durationMs: fields.durationMs } : {}) };
    (event === 'ops.backup_failed' ? (logger.error ?? logger.warn) : (logger.info ?? logger.warn))?.call(logger, event, clean);
  };

  log('ops.backup_started', {});
  if (typeof options.backup !== 'function') {
    const errorCode = 'EXPORT_FAILED';
    log('ops.backup_failed', { errorCode, durationMs: Date.now() - started });
    if (options.openAlert) await options.openAlert({ category: 'backup-failed', environment, snapshotId, errorCode });
    return { ok: false, exitCode: 1, errorCode };
  }
  try {
    const daily = await options.backup(snapshotId, 'daily');
    const records = [{ kind: 'daily', record: daily }];
    if (isIstSunday(now) && typeof options.backupWeekly === 'function') {
      const weekly = await options.backupWeekly(snapshotId, 'weekly');
      records.push({ kind: 'weekly', record: weekly });
    }
    if (typeof options.writeSummary === 'function') {
      const lines = records.map(({ kind, record }) => closedSummaryLine(record, kind));
      await options.writeSummary(lines.join('\n'));
    }
    return { ok: true, exitCode: 0, snapshotId, records };
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'EXPORT_FAILED';
    log('ops.backup_failed', { errorCode: code, durationMs: Date.now() - started });
    if (options.openAlert) {
      try {
        await options.openAlert({ category: code === 'AUDIT_FAILED' ? 'backup-audit-failed' : 'backup-failed', environment, snapshotId, errorCode: code });
      } catch {
        // alert opening failure still exits non-zero
      }
    }
    return { ok: false, exitCode: 1, errorCode: code, snapshotId };
  }
}

async function main() {
  const env = process.env;
  const now = new Date();
  const snapshotId = env.OPS_SNAPSHOT_ID ?? randomUUID();
  const started = Date.now();
  const log = (event, fields) => {
    console.error(JSON.stringify({ event, operation: 'backup', ...(fields.errorCode ? { errorCode: fields.errorCode } : {}), ...(fields.durationMs !== undefined ? { durationMs: fields.durationMs } : {}) }));
  };
  let client;
  try {
    client = await createQuery(env);
    const exported = await exportLogical(client);
    const { key, keyVersion } = parseKey(env);
    const bytes = encrypt(exported.sql, key, keyVersion);
    const checksum = sha256Hex(bytes);
    const createdAt = now.toISOString();
    const kinds = isIstSunday(now) ? ['daily', 'weekly'] : ['daily'];
    const dir = env.OPS_ARTIFACT_DIR ?? join(env.RUNNER_TEMP ?? env.TEMP ?? '.', 'ops-artifacts');
    const store = createDirectoryBundleStore(dir);
    const outputLines = [];
    for (const kind of kinds) {
      const manifest = { snapshotId, createdAt, bytes: bytes.byteLength, checksum, keyVersion, kind };
      const artifactName = `backup-${kind}-${istDateString(now)}`;
      const put = await store.putBundle({ artifactName, manifest, artifactBytes: bytes, retentionDays: kind === 'weekly' ? 30 : 7 });
      const file = join(dir, `${artifactName}__${manifest.snapshotId}.bundle.json`);
      outputLines.push(`${kind}_artifact_name=${artifactName}`, `${kind}_artifact_path=${file}`, `${kind}_retention=${put.retentionDays}`);
    }
    await appendOpsAudit(client, {
      projectId: null,
      actor: 'system',
      action: 'ops.backup_completed',
      subjectKind: 'ops',
      subjectId: snapshotId,
      details: { operation: 'backup', snapshotId, outcome: 'completed', bytes: bytes.byteLength, checksum, durationMs: Date.now() - started },
    });
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${outputLines.join('\n')}\n`);
    if (env.GITHUB_STEP_SUMMARY) {
      for (const kind of kinds) {
        appendFileSync(env.GITHUB_STEP_SUMMARY, `${JSON.stringify({ snapshotId, createdAt, bytes: bytes.byteLength, checksum, keyVersion, kind })}\n`);
      }
    }
    log('ops.backup_completed', { durationMs: Date.now() - started });
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'EXPORT_FAILED';
    log('ops.backup_failed', { errorCode: code, durationMs: Date.now() - started });
    try {
      if (client) {
        await appendOpsAudit(client, {
          projectId: null,
          actor: 'system',
          action: 'ops.backup_failed',
          subjectKind: 'ops',
          subjectId: snapshotId,
          details: { operation: 'backup', snapshotId, outcome: 'failed', errorCode: code, durationMs: Date.now() - started },
        });
      }
    } catch { /* audit failure still exits non-zero */ }
    process.exitCode = 1;
  } finally {
    await client?.close?.().catch(() => undefined);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    process.exitCode = 1;
  });
}
