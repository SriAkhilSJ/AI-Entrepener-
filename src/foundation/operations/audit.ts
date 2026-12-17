/**
 * C2 operations audit mapping (U1 typed `appendAudit` only — no direct writes).
 *
 * All operations entries have `projectId: null`, `subjectKind: 'ops'`, and
 * closed details. An append failure always surfaces `AUDIT_FAILED`; it is
 * never swallowed and never reported as success.
 */

import { appendAudit } from '../audit/writer';
import type { Db } from '../../db/client';
import { OPS_ERROR_MESSAGES, OpsError, type OpsErrorCode, type OpsLogger } from './types';
import type { AuditActor, AuditSink, OpsAlertCategory, OpsAuditEntry } from './types';

function compact(record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function closedError(errorCode: OpsErrorCode | string | undefined): OpsErrorCode | undefined {
  if (errorCode === undefined) return undefined;
  if (errorCode in OPS_ERROR_MESSAGES) return errorCode as OpsErrorCode;
  return undefined;
}

/* -------------------------------------------------------------------------- *
 * Backup audit.
 * -------------------------------------------------------------------------- */

export type OpsBackupAuditOptions = {
  snapshotId: string;
  bytes?: number;
  checksum?: string;
  errorCode?: OpsErrorCode;
  durationMs?: number;
};

export function opsBackupAudit(
  outcome: 'completed' | 'failed',
  options: OpsBackupAuditOptions,
): OpsAuditEntry {
  const action = outcome === 'completed' ? 'ops.backup_completed' : 'ops.backup_failed';
  return {
    projectId: null,
    actor: 'system',
    action,
    subjectKind: 'ops',
    subjectId: options.snapshotId,
    details: compact({
      operation: 'backup',
      snapshotId: options.snapshotId,
      outcome,
      bytes: options.bytes,
      checksum: options.checksum,
      errorCode: options.errorCode,
      durationMs: options.durationMs,
    }),
  };
}

/* -------------------------------------------------------------------------- *
 * Restore audit.
 * -------------------------------------------------------------------------- */

export type OpsRestoreAuditOptions = {
  snapshotId?: string;
  tables?: number;
  errorCode?: OpsErrorCode;
  durationMs?: number;
};

export function opsRestoreAudit(
  actor: 'owner' | 'system',
  outcome: 'completed' | 'failed',
  options: OpsRestoreAuditOptions = {},
): OpsAuditEntry {
  const action = outcome === 'completed' ? 'ops.restore_completed' : 'ops.restore_failed';
  return {
    projectId: null,
    actor,
    action,
    subjectKind: 'ops',
    subjectId: options.snapshotId ?? 'unauthorized',
    details: compact({
      operation: 'restore',
      snapshotId: options.snapshotId,
      outcome,
      tables: options.tables,
      errorCode: options.errorCode,
      durationMs: options.durationMs,
    }),
  };
}

/* -------------------------------------------------------------------------- *
 * Restore drill audit.
 * -------------------------------------------------------------------------- */

export type OpsDrillAuditOptions = {
  snapshotId: string;
  tables?: number;
  errorCode?: OpsErrorCode;
  durationMs?: number;
};

export function opsDrillAudit(
  outcome: 'passed' | 'failed',
  options: OpsDrillAuditOptions,
): OpsAuditEntry {
  const action = outcome === 'passed' ? 'ops.drill_passed' : 'ops.drill_failed';
  return {
    projectId: null,
    actor: 'system',
    action,
    subjectKind: 'ops',
    subjectId: options.snapshotId,
    details: compact({
      operation: 'restore_drill',
      snapshotId: options.snapshotId,
      outcome,
      tables: options.tables,
      errorCode: options.errorCode,
      durationMs: options.durationMs,
    }),
  };
}

/* -------------------------------------------------------------------------- *
 * Alert audit.
 * -------------------------------------------------------------------------- */

export type OpsAlertAuditOptions = {
  key: string;
  category: OpsAlertCategory;
  environment: string;
  snapshotId?: string;
  errorCode?: OpsErrorCode | string;
};

export function opsAlertAudit(
  state: 'opened' | 'resolved',
  options: OpsAlertAuditOptions,
): OpsAuditEntry {
  return {
    projectId: null,
    actor: 'system',
    action: state === 'opened' ? 'ops.alert_opened' : 'ops.alert_resolved',
    subjectKind: 'ops',
    subjectId: options.key,
    details: compact({
      operation: 'alert',
      category: options.category,
      environment: options.environment,
      snapshotId: options.snapshotId,
      state,
      errorCode: closedError(options.errorCode),
    }),
  };
}

/** Kept for callers that need the closed actor vocabulary. */
export type { AuditActor };

/* -------------------------------------------------------------------------- *
 * Audit sink over U1 appendAudit.
 * -------------------------------------------------------------------------- */

function asAuditFailure(error: unknown): OpsError {
  if (error instanceof OpsError && error.code === 'AUDIT_FAILED') return error;
  return new OpsError('AUDIT_FAILED', OPS_ERROR_MESSAGES.AUDIT_FAILED, undefined, false);
}

export function createAuditSink(db: Db, _logger?: OpsLogger): AuditSink {
  const appendWith = async (handle: Db, entry: OpsAuditEntry): Promise<void> => {
    try {
      await appendAudit(handle, {
        projectId: null,
        actor: entry.actor,
        action: entry.action,
        subjectKind: entry.subjectKind,
        subjectId: entry.subjectId,
        details: entry.details,
      });
    } catch (error) {
      throw asAuditFailure(error);
    }
  };

  return {
    async append(entry: OpsAuditEntry): Promise<void> {
      await appendWith(db, entry);
    },
    async appendTo(handle: unknown, entry: OpsAuditEntry): Promise<void> {
      await appendWith(handle as Db, entry);
    },
  };
}
