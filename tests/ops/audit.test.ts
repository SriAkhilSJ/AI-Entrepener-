import { describe, expect, it } from 'vitest';
import {
  createAuditSink,
  opsAlertAudit,
  opsBackupAudit,
  opsDrillAudit,
  opsRestoreAudit,
} from '../../src/foundation/operations/audit';
import {
  alertKey,
  claimIssue,
  issueTitle,
  labelsFor,
  opsAlertBody,
  resolveIncident,
  type AlertDeps,
  type OpsIssue,
} from '../../src/foundation/operations/alerts';
import type { Db } from '../../src/db/client';
import type { OpsAuditEntry } from '../../src/foundation/operations/types';

const SNAPSHOT = '11111111-1111-4111-8111-111111111111';

function fakeIssuePort(initial: OpsIssue[] = []) {
  const issues = [...initial];
  const updates: Array<{ id: string | number; input: unknown }> = [];
  let nextId = 1;
  const port: AlertDeps = {
    async listIssues() {
      return issues.map((issue) => ({ ...issue }));
    },
    async createIssue(input) {
      const issue: OpsIssue = { id: nextId++, title: input.title, state: 'open', labels: input.labels, body: input.body };
      issues.push(issue);
      return { ...issue };
    },
    async updateIssue(issue, input) {
      updates.push({ id: issue.id, input });
      const target = issues.find((item) => item.id === issue.id);
      if (target) Object.assign(target, input);
      return target ? { ...target } : undefined;
    },
    async closeIssue(issue) {
      const target = issues.find((item) => item.id === issue.id);
      if (target) target.state = 'closed';
    },
  };
  return { port, issues, updates };
}

describe('ops audit mapping', () => {
  it('maps backup completed/failed with projectId null and closed details', () => {
    const ok = opsBackupAudit('completed', { snapshotId: SNAPSHOT, bytes: 100, checksum: 'a'.repeat(64), durationMs: 5 });
    expect(ok).toMatchObject({
      projectId: null,
      actor: 'system',
      action: 'ops.backup_completed',
      subjectKind: 'ops',
      subjectId: SNAPSHOT,
    });
    expect(ok.details).toEqual({ operation: 'backup', snapshotId: SNAPSHOT, outcome: 'completed', bytes: 100, checksum: 'a'.repeat(64), durationMs: 5 });
    const bad = opsBackupAudit('failed', { snapshotId: SNAPSHOT, errorCode: 'STORAGE_FAILED' });
    expect(bad.action).toBe('ops.backup_failed');
    expect(bad.details).toMatchObject({ operation: 'backup', outcome: 'failed', errorCode: 'STORAGE_FAILED' });
  });

  it('maps restore owner success and system refusal (unauthorized subject)', () => {
    const ok = opsRestoreAudit('owner', 'completed', { snapshotId: SNAPSHOT, tables: 42 });
    expect(ok).toMatchObject({ projectId: null, actor: 'owner', action: 'ops.restore_completed', subjectKind: 'ops', subjectId: SNAPSHOT });
    expect(ok.details).toEqual({ operation: 'restore', snapshotId: SNAPSHOT, outcome: 'completed', tables: 42 });
    const refused = opsRestoreAudit('system', 'failed', { errorCode: 'UNAUTHORIZED' });
    expect(refused).toMatchObject({ actor: 'system', action: 'ops.restore_failed', subjectId: 'unauthorized' });
    expect(refused.details).toEqual({ operation: 'restore', outcome: 'failed', errorCode: 'UNAUTHORIZED' });
  });

  it('maps drill passed/failed and alert opened/resolved', () => {
    const passed = opsDrillAudit('passed', { snapshotId: SNAPSHOT, tables: 7 });
    expect(passed).toMatchObject({ actor: 'system', action: 'ops.drill_passed', subjectKind: 'ops' });
    const failed = opsDrillAudit('failed', { snapshotId: SNAPSHOT, errorCode: 'CHECKSUM_MISMATCH' });
    expect(failed.action).toBe('ops.drill_failed');
    const key = alertKey('backup-missed', 'production', '2026-12-16');
    const opened = opsAlertAudit('opened', { key, category: 'backup-missed', environment: 'production', errorCode: 'BACKUP_MISSED' });
    expect(opened).toMatchObject({ action: 'ops.alert_opened', subjectId: key, actor: 'system' });
    const resolved = opsAlertAudit('resolved', { key, category: 'backup-missed', environment: 'production' });
    expect(resolved.action).toBe('ops.alert_resolved');
  });

  it('never emits extra/secret/PII fields in closed audit details', () => {
    const planted = 'sk_test_U9_PLANT_secret buyer-fixture-u9@example.invalid';
    const entry = opsBackupAudit('failed', { snapshotId: SNAPSHOT, errorCode: 'EXPORT_FAILED' });
    expect(JSON.stringify(entry)).not.toContain(planted);
    expect(Object.keys(entry.details).every((key) => ['operation', 'snapshotId', 'outcome', 'bytes', 'checksum', 'errorCode', 'durationMs'].includes(key))).toBe(true);
  });

  it('surfaces AUDIT_FAILED when the sink append fails and never swallows', async () => {
    const fakeDb = { insert: () => { throw new Error('db down'); } } as unknown as Db;
    const sink = createAuditSink(fakeDb);
    await expect(sink.append(opsBackupAudit('completed', { snapshotId: SNAPSHOT }))).rejects.toMatchObject({ code: 'AUDIT_FAILED' });
  });
});

describe('alert dedupe and resolution', () => {
  it('composes stable keys, closed titles/labels/bodies for every category', () => {
    const key = alertKey('drill-failed', 'production', SNAPSHOT);
    expect(key).toBe(`ops:drill-failed:production:${SNAPSHOT}`);
    expect(issueTitle(key)).toBe(`[ops-alert] drill-failed production ${SNAPSHOT}`);
    expect(labelsFor('drill-failed')).toEqual(['ops-alert', 'drill-failed']);
    const body = opsAlertBody({ key, category: 'backup-missed', environment: 'production', day: '2026-12-16', errorCode: 'BACKUP_MISSED' });
    expect(body).toContain('category: backup-missed');
    expect(body).not.toContain('sk_test_U9_PLANT');
    expect(alertKey('health-monitor', 'production', '2026-12-16')).toBe('ops:health-monitor:production:2026-12-16');
  });

  it('opens once, updates repeats without a second audit, and resolves with one audit', async () => {
    const { port, issues, updates } = fakeIssuePort();
    const audits: OpsAuditEntry[] = [];
    port.audit = { async append(entry) { audits.push(entry); } };
    const incident = { key: alertKey('backup-missed', 'production', '2026-12-16'), category: 'backup-missed' as const, environment: 'production', day: '2026-12-16', errorCode: 'BACKUP_MISSED' };
    const first = await claimIssue(port, incident);
    expect(first.opened).toBe(true);
    expect(issues).toHaveLength(1);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.action).toBe('ops.alert_opened');
    const second = await claimIssue(port, incident);
    expect(second.opened).toBe(false);
    expect(issues).toHaveLength(1);
    expect(updates).toHaveLength(1);
    expect(audits).toHaveLength(1);
    const resolved = await resolveIncident(port, incident);
    expect(resolved.resolved).toBe(true);
    expect(issues[0]?.state).toBe('closed');
    expect(audits).toHaveLength(2);
    expect(audits[1]?.action).toBe('ops.alert_resolved');
  });
});
