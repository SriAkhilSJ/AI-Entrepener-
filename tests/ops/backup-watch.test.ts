import { describe, expect, it } from 'vitest';

type WatchModule = {
  runBackupWatch(options: Record<string, unknown>): Promise<{ ok: boolean; exitCode: number; openedNow?: boolean; resolved?: boolean; errorCode?: string; artifactName?: string; key?: string; title?: string }>;
  istDateString(now: Date): string;
};

async function loadWatch(): Promise<WatchModule> {
  return (await import(new URL('../../scripts/ops-backup-watch.mjs', import.meta.url).href)) as WatchModule;
}

function issuePort(initial: Array<{ id: number; title: string; state: 'open' | 'closed'; labels?: string[]; body?: string }> = []) {
  const issues = [...initial];
  let nextId = 1;
  const calls = { create: 0, update: 0, close: 0 };
  return {
    issues,
    calls,
    port: {
      async listIssues() { return issues.map((issue) => ({ ...issue })); },
      async createIssue(input: { title: string; body: string; labels: string[] }) {
        calls.create += 1;
        const issue = { id: nextId++, title: input.title, state: 'open' as const, labels: input.labels, body: input.body };
        issues.push(issue);
        return { ...issue };
      },
      async updateIssue(input: { id: number; body?: string }) {
        calls.update += 1;
        const target = issues.find((issue) => issue.id === input.id);
        if (target && input.body) target.body = input.body;
        return target ? { ...target } : undefined;
      },
      async closeIssue(input: { id: number }) {
        calls.close += 1;
        const target = issues.find((issue) => issue.id === input.id);
        if (target) target.state = 'closed';
      },
    },
  };
}

describe('missed-backup watch', () => {
  it('exits 0 and closes a resolved missed-backup issue when the daily artifact is present', async () => {
    const watch = await loadWatch();
    const { port, issues, calls } = issuePort([
      { id: 7, title: '[ops-alert] backup-missed production 2026-12-14', state: 'open', labels: ['ops-alert', 'backup-missed'] },
    ]);
    const audits: unknown[] = [];
    const result = await watch.runBackupWatch({
      now: new Date('2026-12-13T22:30:00Z'), // 2026-12-14 04:00 IST
      listArtifacts: async () => [{ name: 'backup-daily-2026-12-14', expired: false }],
      issues: port,
      audit: { async append(entry: unknown) { audits.push(entry); } },
    });
    expect(result).toMatchObject({ ok: true, exitCode: 0, resolved: true });
    expect(calls.close).toBeGreaterThanOrEqual(0);
    expect(issues[0]?.state).toBe('closed');
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: 'ops.alert_resolved', subjectId: 'ops:backup-missed:production:2026-12-14' });
  });

  it('opens one deduped ops-alert issue and exits non-zero when the artifact is missing or expired', async () => {
    const watch = await loadWatch();
    const missing = issuePort();
    const audits: unknown[] = [];
    const first = await watch.runBackupWatch({
      now: new Date('2026-12-12T20:30:00Z'), // 2026-12-13 02:00 IST
      listArtifacts: async () => [{ name: 'backup-daily-2026-12-12', expired: false }],
      issues: missing.port,
      audit: { async append(entry: unknown) { audits.push(entry); } },
    });
    expect(first).toMatchObject({ ok: false, exitCode: 1, openedNow: true });
    expect(missing.issues).toHaveLength(1);
    expect(missing.issues[0]?.title).toBe('[ops-alert] backup-missed production 2026-12-13');
    expect(missing.issues[0]?.labels).toEqual(['ops-alert', 'backup-missed']);
    expect(missing.issues[0]?.body).toContain('category: backup-missed');
    expect(missing.issues[0]?.body).not.toContain('sk_test_U9_PLANT');
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: 'ops.alert_opened', projectId: null, subjectKind: 'ops' });

    const second = await watch.runBackupWatch({
      now: new Date('2026-12-12T20:30:00Z'),
      listArtifacts: async () => [{ name: 'backup-daily-2026-12-13', expired: true }],
      issues: missing.port,
      audit: { async append(entry: unknown) { audits.push(entry); } },
    });
    expect(second).toMatchObject({ ok: false, exitCode: 1, openedNow: false });
    expect(missing.issues).toHaveLength(1);
    expect(missing.calls.create).toBe(1);
    expect(missing.calls.update).toBe(1);
    expect(audits).toHaveLength(1);
  });

  it('uses the same IST date rule across the 20:30 UTC boundary', async () => {
    const watch = await loadWatch();
    expect(watch.istDateString(new Date('2026-12-12T20:30:00Z'))).toBe('2026-12-13');
    expect(watch.istDateString(new Date('2026-12-13T20:30:00Z'))).toBe('2026-12-14');
    const { port } = issuePort();
    const result = await watch.runBackupWatch({
      now: new Date('2026-12-12T20:30:00Z'),
      artifacts: [{ name: 'backup-daily-2026-12-13', expired: false }],
      issues: port,
    });
    expect(result.artifactName).toBe('backup-daily-2026-12-13');
    expect(result.ok).toBe(true);
  });

  it('fails non-zero with closed STORAGE_FAILED when artifact listing fails', async () => {
    const watch = await loadWatch();
    const result = await watch.runBackupWatch({
      now: new Date('2026-12-13T22:30:00Z'),
      listArtifacts: async () => { throw new Error('PLANTED_SECRET_LIST_ERROR'); },
      logger: { info: () => undefined, warn: () => undefined },
    });
    expect(result).toMatchObject({ ok: false, exitCode: 1, errorCode: 'STORAGE_FAILED' });
  });
});
