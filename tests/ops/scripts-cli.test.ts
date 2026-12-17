import { describe, expect, it } from 'vitest';

type RestoreModule = {
  hashOwnerToken(token: string): string;
  verifyOwnerToken(provided: string, expected: string): boolean;
  guardRestoreTarget(env: Record<string, string | undefined>, snapshotId: string, confirm: string): { ok: boolean; errorCode?: string; targetKind?: string };
  runOwnerRestore(options: Record<string, unknown>): Promise<{ ok: boolean; exitCode: number; errorCode?: string }>;
};
type BackupModule = {
  runBackupJob(options: Record<string, unknown>): Promise<{ ok: boolean; exitCode: number; errorCode?: string }>;
};

async function loadRestore(): Promise<RestoreModule> {
  return (await import(new URL('../../scripts/ops-restore.mjs', import.meta.url).href)) as RestoreModule;
}
async function loadBackup(): Promise<BackupModule> {
  return (await import(new URL('../../scripts/ops-backup.mjs', import.meta.url).href)) as BackupModule;
}

const SNAPSHOT = '13131313-1313-4313-8313-131313131313';
const TOKEN = 'RESTORE_OWNER_TOKEN_PLANT_fixture';

describe('owner restore CLI gates', () => {
  it('verifies owner token in constant-time-style digest comparison and hashes tokens', async () => {
    const restore = await loadRestore();
    const hash = restore.hashOwnerToken(TOKEN);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(restore.verifyOwnerToken(TOKEN, hash)).toBe(true);
    expect(restore.verifyOwnerToken(TOKEN, TOKEN)).toBe(true);
    expect(restore.verifyOwnerToken('wrong', hash)).toBe(false);
    expect(restore.verifyOwnerToken('', hash)).toBe(false);
  });

  it('applies the concrete restore target guard', async () => {
    const restore = await loadRestore();
    const base = { RESTORE_ALLOWED_TARGET_PREFIX: 'postgres://approved/', TARGET_DATABASE_URL: 'postgres://approved/restore' };
    expect(restore.guardRestoreTarget(base, SNAPSHOT, SNAPSHOT)).toMatchObject({ ok: true, targetKind: 'postgres' });
    expect(restore.guardRestoreTarget({ ...base, TARGET_DATABASE_URL: 'postgres://evil/db' }, SNAPSHOT, SNAPSHOT)).toMatchObject({ ok: false, errorCode: 'TARGET_REFUSED' });
    expect(restore.guardRestoreTarget({ ...base, NODE_ENV: 'production' }, SNAPSHOT, SNAPSHOT)).toMatchObject({ ok: false, errorCode: 'TARGET_REFUSED' });
    expect(restore.guardRestoreTarget({ ...base, APP_ENV: 'production' }, SNAPSHOT, SNAPSHOT)).toMatchObject({ ok: false, errorCode: 'TARGET_REFUSED' });
    expect(restore.guardRestoreTarget({ ...base, RENDER: 'true' }, SNAPSHOT, SNAPSHOT)).toMatchObject({ ok: false, errorCode: 'TARGET_REFUSED' });
    expect(restore.guardRestoreTarget({ ...base, PRODUCTION_DATABASE_URL: base.TARGET_DATABASE_URL }, SNAPSHOT, SNAPSHOT)).toMatchObject({ ok: false, errorCode: 'TARGET_REFUSED' });
    expect(restore.guardRestoreTarget({ TARGET_PGLITE_DATA_DIR: '/tmp/u9-pglite', NODE_ENV: 'production' }, SNAPSHOT, SNAPSHOT)).toMatchObject({ ok: false, errorCode: 'TARGET_REFUSED' });
    expect(restore.guardRestoreTarget({ TARGET_PGLITE_DATA_DIR: '/tmp/u9-pglite' }, SNAPSHOT, SNAPSHOT)).toMatchObject({ ok: true, targetKind: 'pglite' });
    expect(restore.guardRestoreTarget({ ...base, RESTORE_ALLOW_PRODUCTION: '1', RESTORE_PRODUCTION_CONFIRM: SNAPSHOT, NODE_ENV: 'production' }, SNAPSHOT, SNAPSHOT)).toMatchObject({ ok: true });
    expect(restore.guardRestoreTarget(base, SNAPSHOT, '14141414-1414-4414-8414-141414141414')).toMatchObject({ ok: false, errorCode: 'INVALID_SNAPSHOT' });
    expect(restore.guardRestoreTarget(base, 'not-uuid', 'not-uuid')).toMatchObject({ ok: false, errorCode: 'INVALID_SNAPSHOT' });
  });

  it('refuses unauthorized/refused restores with zero restore calls and exactly one audit row', async () => {
    const restore = await loadRestore();
    const validEnv = { RESTORE_ALLOWED_TARGET_PREFIX: 'postgres://approved/', TARGET_DATABASE_URL: 'postgres://approved/restore' };
    const cases: Array<{ options: Record<string, unknown>; code: string }> = [
      { options: { token: 'wrong', expectedTokenHash: restore.hashOwnerToken(TOKEN), snapshotId: SNAPSHOT, confirm: SNAPSHOT, env: validEnv }, code: 'UNAUTHORIZED' },
      { options: { token: TOKEN, expectedTokenHash: restore.hashOwnerToken(TOKEN), snapshotId: SNAPSHOT, confirm: 'other', env: validEnv }, code: 'INVALID_SNAPSHOT' },
      { options: { token: TOKEN, expectedTokenHash: restore.hashOwnerToken(TOKEN), snapshotId: SNAPSHOT, confirm: SNAPSHOT, env: { ...validEnv, NODE_ENV: 'production' } }, code: 'TARGET_REFUSED' },
    ];
    for (const item of cases) {
      const audits: unknown[] = [];
      let restoreCalls = 0;
      const result = await restore.runOwnerRestore({
        ...item.options,
        audit: { async append(entry: unknown) { audits.push(entry); } },
        restore: async () => { restoreCalls += 1; },
      });
      expect(result).toMatchObject({ ok: false, exitCode: 1, errorCode: item.code });
      expect(restoreCalls).toBe(0);
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({ projectId: null, actor: 'system', action: 'ops.restore_failed', subjectKind: 'ops' });
    }
  });

  it('runs the injected restore only after token/confirm/target gates pass', async () => {
    const restore = await loadRestore();
    let calls = 0;
    const result = await restore.runOwnerRestore({
      token: TOKEN,
      expectedTokenHash: restore.hashOwnerToken(TOKEN),
      snapshotId: SNAPSHOT,
      confirm: SNAPSHOT,
      env: { RESTORE_ALLOWED_TARGET_PREFIX: 'postgres://approved/', TARGET_DATABASE_URL: 'postgres://approved/restore' },
      restore: async () => { calls += 1; return { restoredAt: '2026-12-16T00:00:00.000Z', tables: 7 }; },
    });
    expect(result).toMatchObject({ ok: true, exitCode: 0 });
    expect(calls).toBe(1);
  });
});

describe('backup job wrapper', () => {
  it('runs daily and Sunday weekly copies, writes closed summary, and reports alert on failure', async () => {
    const backup = await loadBackup();
    const record = { snapshotId: SNAPSHOT, createdAt: '2026-12-13T02:00:00.000Z', bytes: 123, checksum: 'a'.repeat(64), keyVersion: 1, kind: 'daily' as const };
    const calls: string[] = [];
    const summaries: string[] = [];
    const result = await backup.runBackupJob({
      now: new Date('2026-12-12T20:30:00Z'), // Sunday IST
      snapshotId: SNAPSHOT,
      backup: async (_id: string, kind: string) => { calls.push(kind); return { ...record, kind }; },
      backupWeekly: async (_id: string, kind: string) => { calls.push(kind); return { ...record, kind: 'weekly' }; },
      writeSummary: async (text: string) => { summaries.push(text); },
    });
    expect(result).toMatchObject({ ok: true, exitCode: 0 });
    expect(calls).toEqual(['daily', 'weekly']);
    expect(summaries[0]).toContain('"snapshotId":"13131313-1313-4313-8313-131313131313"');
    expect(summaries[0]).not.toContain('RESTORE_OWNER_TOKEN');
    expect(summaries[0]).not.toContain('sk_test_U9_PLANT');

    const alerts: unknown[] = [];
    const failed = await backup.runBackupJob({
      now: new Date('2026-12-14T20:30:00Z'),
      backup: async () => { const err = new Error('audit') as Error & { code?: string }; err.code = 'AUDIT_FAILED'; throw err; },
      openAlert: async (alert: unknown) => { alerts.push(alert); },
    });
    expect(failed).toMatchObject({ ok: false, exitCode: 1, errorCode: 'AUDIT_FAILED' });
    expect(alerts.at(-1)).toMatchObject({ category: 'backup-audit-failed', errorCode: 'AUDIT_FAILED' });
  });
});
