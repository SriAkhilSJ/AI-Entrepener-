import { describe, expect, it } from 'vitest';
import { createOpsLogger, emitOpsLog, validateOpsLogRecord } from '../../src/foundation/operations/log';
import {
  opsAlertAudit,
  opsBackupAudit,
  opsRestoreAudit,
} from '../../src/foundation/operations/audit';
import { opsAlertBody, issueTitle, alertKey } from '../../src/foundation/operations/alerts';
import { OPS_EVENT_NAMES, type OpsLogRecord } from '../../src/foundation/operations/types';

const SNAPSHOT = '15151515-1515-4515-8515-151515151515';
const PLANTED = 'sk_test_U9_PLANT_secret buyer-fixture-u9@example.invalid postgres://user:pass@db.invalid';

describe('closed ops log vocabulary', () => {
  it('accepts a closed record for every required event and emits only its allowed keys', () => {
    const records: OpsLogRecord[] = [];
    const logger = createOpsLogger((record) => records.push(record));
    const operationFor: Record<string, string> = {
      'ops.backup_started': 'backup',
      'ops.backup_completed': 'backup',
      'ops.backup_failed': 'backup',
      'ops.restore_started': 'restore',
      'ops.restore_completed': 'restore',
      'ops.restore_failed': 'restore',
      'ops.drill_started': 'restore_drill',
      'ops.drill_completed': 'restore_drill',
      'ops.drill_failed': 'restore_drill',
      'ops.monitor_check': 'monitor',
      'ops.alert_opened': 'alert',
      'ops.alert_resolved': 'alert',
      'ops.ready_failed': 'ready',
    };
    const stateFor: Record<string, string> = {
      'ops.alert_opened': 'opened',
      'ops.alert_resolved': 'resolved',
      'ops.ready_failed': 'degraded',
      'ops.monitor_check': 'ok',
    };
    for (const event of OPS_EVENT_NAMES) {
      emitOpsLog(logger, {
        event,
        operation: operationFor[event] as never,
        snapshotId: SNAPSHOT,
        durationMs: 1,
        ...(stateFor[event] ? { state: stateFor[event] as never } : {}),
      });
    }
    expect(records).toHaveLength(OPS_EVENT_NAMES.length);
    const allowed = new Set(['event', 'operation', 'snapshotId', 'state', 'errorCode', 'attempt', 'durationMs']);
    for (const record of records) {
      expect(Object.keys(record).every((key) => allowed.has(key))).toBe(true);
    }
  });

  it('rejects unknown fields, unknown events, bad states and bad error codes', () => {
    expect(() => validateOpsLogRecord({ event: 'ops.backup_started', operation: 'backup', secret: PLANTED } as unknown as OpsLogRecord)).toThrow();
    expect(() => validateOpsLogRecord({ event: 'ops.unknown', operation: 'backup' } as unknown as OpsLogRecord)).toThrow();
    expect(() => validateOpsLogRecord({ event: 'ops.backup_started', operation: 'backup', state: 'bogus' } as unknown as OpsLogRecord)).toThrow();
    expect(() => validateOpsLogRecord({ event: 'ops.backup_failed', operation: 'backup', errorCode: 'NOT_A_CODE' } as unknown as OpsLogRecord)).toThrow();
  });

  it('never carries planted secrets/PII/rows in logs emitted by audit and alert helpers', () => {
    const records: OpsLogRecord[] = [];
    const logger = createOpsLogger((record) => records.push(record));
    emitOpsLog(logger, {
      event: 'ops.backup_failed',
      operation: 'backup',
      snapshotId: SNAPSHOT,
      errorCode: 'EXPORT_FAILED',
    });
    const serialized = JSON.stringify(records);
    expect(serialized).not.toContain('PLANTED');
    expect(serialized).not.toContain('postgres://');
    expect(Object.keys(records[0] ?? {}).sort()).toEqual(['errorCode', 'event', 'operation', 'snapshotId']);
  });

  it('builds audit entries with closed keys and no secret/PII leak', () => {
    const key = alertKey('backup-failed', 'production', SNAPSHOT);
    const entries = [
      opsBackupAudit('failed', { snapshotId: SNAPSHOT, errorCode: 'AUDIT_FAILED' }),
      opsRestoreAudit('system', 'failed', { snapshotId: SNAPSHOT, errorCode: 'TARGET_REFUSED' }),
      opsAlertAudit('opened', { key, category: 'backup-failed', environment: 'production', snapshotId: SNAPSHOT, errorCode: 'AUDIT_FAILED' }),
    ];
    for (const entry of entries) {
      expect(entry.projectId).toBeNull();
      expect(entry.subjectKind).toBe('ops');
      const text = JSON.stringify(entry);
      expect(text).not.toContain('PLANTED');
      expect(text).not.toContain('sk_test');
      expect(text).not.toContain('postgres://');
    }
  });

  it('closed alert body/title contain only closed fields and no secrets', () => {
    const key = alertKey('backup-missed', 'production', '2026-12-16');
    expect(issueTitle(key)).toBe('[ops-alert] backup-missed production 2026-12-16');
    const body = opsAlertBody({ key, category: 'backup-missed', environment: 'production', day: '2026-12-16', errorCode: 'BACKUP_MISSED' });
    expect(body).not.toContain('PLANTED');
    expect(body).not.toContain('buyer-fixture');
    expect(body.split('\n').every((line) => /^(category|environment|snapshotId|day|time|errorCode): /.test(line))).toBe(true);
  });
});
