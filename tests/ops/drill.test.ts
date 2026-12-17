import { describe, expect, it } from 'vitest';

type DrillModule = {
  shouldRunScheduledDrill(now: Date): boolean;
  isDrillTargetAllowed(env: Record<string, string | undefined>): boolean;
  runDrill(options: Record<string, unknown>): Promise<{ ok: boolean; exitCode: number; errorCode?: string; skipped?: boolean; tables?: number }>;
};

async function loadDrill(): Promise<DrillModule> {
  return (await import(new URL('../../scripts/ops-drill.mjs', import.meta.url).href)) as DrillModule;
}

const EXPECTED = [
  { name: 'project', rowCount: 2, checksum: 'a'.repeat(64) },
  { name: 'owner_session', rowCount: 1, checksum: 'b'.repeat(64) },
];
const ACTUAL = [
  { name: 'project', rowCount: 2, checksum: 'a'.repeat(64) },
  { name: 'owner_session', rowCount: 0, checksum: 'c'.repeat(64) },
];

function baseOptions(overrides: Record<string, unknown> = {}) {
  const audits: unknown[] = [];
  const alerts: unknown[] = [];
  const resolved: unknown[] = [];
  let imports = 0;
  const options: Record<string, unknown> = {
    now: new Date('2026-12-07T03:00:00+05:30'), // first Monday IST 2026-12-07
    snapshotId: '12121212-1212-4212-8212-121212121212',
    targetEnv: { NODE_ENV: 'test' },
    verifySnapshot: async () => ({ restorable: true, tables: EXPECTED }),
    importSnapshot: async () => { imports += 1; },
    readRestored: async () => ACTUAL,
    readyCheck: async () => true,
    audit: { async append(entry: unknown) { audits.push(entry); } },
    openAlert: async (alert: unknown) => { alerts.push(alert); },
    resolveAlert: async (alert: unknown) => { resolved.push(alert); },
    ...overrides,
  };
  return { options, audits, alerts, resolved, imports: () => imports };
}

describe('monthly restore drill', () => {
  it('runs only on the first Monday IST unless workflow_dispatch is used', async () => {
    const drill = await loadDrill();
    expect(drill.shouldRunScheduledDrill(new Date('2026-12-07T03:00:00+05:30'))).toBe(true);
    expect(drill.shouldRunScheduledDrill(new Date('2026-12-14T03:00:00+05:30'))).toBe(false);
    const { options } = baseOptions({ now: new Date('2026-12-14T03:00:00+05:30') });
    const skipped = await drill.runDrill(options);
    expect(skipped).toMatchObject({ ok: true, skipped: true, exitCode: 0 });
    const dispatched = await drill.runDrill({ ...options, dispatch: true });
    expect(dispatched.ok).toBe(true);
  });

  it('always refuses production targets and never consults RESTORE_ALLOW_PRODUCTION', async () => {
    const drill = await loadDrill();
    expect(drill.isDrillTargetAllowed({ NODE_ENV: 'production' })).toBe(false);
    expect(drill.isDrillTargetAllowed({ APP_ENV: 'production' })).toBe(false);
    expect(drill.isDrillTargetAllowed({ RENDER: 'true' })).toBe(false);
    expect(drill.isDrillTargetAllowed({ DATABASE_URL: 'postgres://prod', PRODUCTION_DATABASE_URL: 'postgres://prod' })).toBe(false);
    expect(drill.isDrillTargetAllowed({ DATABASE_URL: 'postgres://isolated', PRODUCTION_DATABASE_URL: 'postgres://prod', RESTORE_ALLOW_PRODUCTION: '1' })).toBe(true);
    const { options, audits, alerts, imports } = baseOptions({ targetEnv: { NODE_ENV: 'production', RESTORE_ALLOW_PRODUCTION: '1', RESTORE_PRODUCTION_CONFIRM: '12121212-1212-4212-8212-121212121212' } });
    const result = await drill.runDrill(options);
    expect(result).toMatchObject({ ok: false, exitCode: 1, errorCode: 'TARGET_REFUSED' });
    expect(imports()).toBe(0);
    expect(audits.at(-1)).toMatchObject({ action: 'ops.drill_failed' });
    expect(alerts.at(-1)).toMatchObject({ category: 'drill-failed', errorCode: 'TARGET_REFUSED' });
  });

  it('passes an intact snapshot: verifies, imports, checks row counts/checksums, audits and resolves alerts', async () => {
    const drill = await loadDrill();
    const { options, audits, resolved, imports } = baseOptions();
    const result = await drill.runDrill(options);
    expect(result).toMatchObject({ ok: true, exitCode: 0, tables: 2 });
    expect(imports()).toBe(1);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ projectId: null, actor: 'system', action: 'ops.drill_passed', subjectKind: 'ops' });
    expect(resolved).toHaveLength(1);
  });

  it('fails closed on corrupt snapshot before import', async () => {
    const drill = await loadDrill();
    const { options, audits, alerts, imports } = baseOptions({
      verifySnapshot: async () => ({ restorable: false, errorCode: 'INTEGRITY_FAILED' }),
    });
    const result = await drill.runDrill(options);
    expect(result).toMatchObject({ ok: false, exitCode: 1, errorCode: 'INTEGRITY_FAILED' });
    expect(imports()).toBe(0);
    expect(audits.at(-1)).toMatchObject({ action: 'ops.drill_failed' });
    expect(alerts.at(-1)).toMatchObject({ errorCode: 'INTEGRITY_FAILED' });
  });

  it('fails closed on schema, row-count, checksum and readiness mismatches', async () => {
    const drill = await loadDrill();
    const cases: Array<{ actual: unknown; ready?: boolean; expected: string }> = [
      { actual: [{ name: 'project', rowCount: 2, checksum: 'a'.repeat(64) }], expected: 'SCHEMA_MISMATCH' },
      { actual: [{ name: 'project', rowCount: 3, checksum: 'a'.repeat(64) }, ACTUAL[1]], expected: 'ROW_COUNT_MISMATCH' },
      { actual: [{ name: 'project', rowCount: 2, checksum: 'd'.repeat(64) }, ACTUAL[1]], expected: 'CHECKSUM_MISMATCH' },
      { actual: ACTUAL, ready: false, expected: 'RESTORE_FAILED' },
    ];
    for (const item of cases) {
      const { options, audits, alerts } = baseOptions({
        readRestored: async () => item.actual,
        readyCheck: async () => item.ready ?? true,
      });
      const result = await drill.runDrill(options);
      expect(result).toMatchObject({ ok: false, exitCode: 1, errorCode: item.expected });
      expect(audits.at(-1)).toMatchObject({ action: 'ops.drill_failed' });
      expect(alerts.at(-1)).toMatchObject({ errorCode: item.expected });
    }
  });

  it('chooses the newest snapshot via listRetained and fails with AUDIT_FAILED when audit append fails', async () => {
    const drill = await loadDrill();
    const { options, imports, alerts } = baseOptions({
      snapshotId: undefined,
      listRetained: async () => [{ snapshotId: 'newest-snapshot', createdAt: '2026-12-07T00:00:00.000Z' }],
      verifySnapshot: async (id: string) => ({ restorable: id === 'newest-snapshot', tables: EXPECTED }),
    });
    const ok = await drill.runDrill(options);
    expect(ok.ok).toBe(true);
    expect(imports()).toBe(1);

    const failing = baseOptions({ audit: { async append() { throw new Error('audit down'); } } });
    const result = await drill.runDrill(failing.options);
    expect(result).toMatchObject({ ok: false, exitCode: 1, errorCode: 'AUDIT_FAILED' });
    expect(failing.alerts.at(-1)).toMatchObject({ category: 'drill-audit-failed', errorCode: 'AUDIT_FAILED' });
  });
});
