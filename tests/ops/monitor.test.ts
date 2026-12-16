import { describe, expect, it } from 'vitest';

type Monitor = {
  check(): Promise<Record<string, unknown>>;
  state(): Record<string, unknown>;
};
type MonitorModule = {
  createMonitor(options: Record<string, unknown>): Monitor;
  runMonitor(options: Record<string, unknown>): Promise<Record<string, unknown> | null>;
};

async function loadMonitor(): Promise<MonitorModule> {
  return (await import(new URL('../../scripts/ops-monitor.mjs', import.meta.url).href)) as MonitorModule;
}

function fetchResponses() {
  const state = { failHealth: false, failReady: false, hang: false, healthStatus: 200, readyStatus: 200 };
  const calls: string[] = [];
  const fetchImpl = (async (url: string | URL | Request) => {
    const u = String(url);
    calls.push(u);
    if (state.hang) return await new Promise<Response>(() => undefined);
    if (u.endsWith('/api/health')) {
      if (state.failHealth) throw new Error('PLANTED_SECRET_FETCH_ERROR');
      const status = state.healthStatus;
      return { ok: status === 200, status, json: async () => ({}) } as Response;
    }
    if (state.failReady) throw new Error('READY_PLANTED_ERROR');
    const status = state.readyStatus;
    return { ok: status === 200, status, json: async () => ({}) } as Response;
  }) as typeof fetch;
  return { state, calls, fetchImpl };
}

const BASE = 'https://example.invalid';
const CLOCK = () => new Date('2026-12-16T10:00:00Z');

function captureLogs() {
  const records: Array<{ event: string; fields: Record<string, unknown> }> = [];
  return {
    records,
    logger: (record: Record<string, unknown>) => {
      const { event, ...fields } = record;
      records.push({ event: String(event), fields });
    },
  };
}

describe('local health/readiness monitor', () => {
  it('opens one alert after three post-warmup failures and resolves on the next pass', async () => {
    const monitorMod = await loadMonitor();
    const { state, fetchImpl } = fetchResponses();
    const audits: unknown[] = [];
    const logs = captureLogs();
    const monitor = monitorMod.createMonitor({
      baseUrl: BASE,
      fetchImpl,
      clock: CLOCK,
      timeoutMs: 50,
      sleep: async () => undefined,
      logger: logs.logger,
      audit: { async append(entry: unknown) { audits.push(entry); } },
      externalOnly: false,
    });
    expect(await monitor.check()).toMatchObject({ ok: true, state: 'ok' });
    state.failReady = true;
    expect(await monitor.check()).toMatchObject({ ok: false, failureCount: 1, alertOpened: false });
    expect(await monitor.check()).toMatchObject({ ok: false, failureCount: 2, alertOpened: false });
    expect(await monitor.check()).toMatchObject({ ok: false, failureCount: 3, alertOpened: true });
    expect(await monitor.check()).toMatchObject({ ok: false, alertOpened: false });
    expect(audits.filter((entry) => (entry as { action?: string }).action === 'ops.alert_opened')).toHaveLength(1);
    state.failReady = false;
    expect(await monitor.check()).toMatchObject({ ok: true, alertResolved: true });
    expect(audits.filter((entry) => (entry as { action?: string }).action === 'ops.alert_resolved')).toHaveLength(1);
  });

  it('classifies pre-health timeouts/502-504 as cold start, reports it and retries with grace', async () => {
    const monitorMod = await loadMonitor();
    const { state, fetchImpl } = fetchResponses();
    const logs = captureLogs();
    const sleeps: number[] = [];
    state.failHealth = true;
    const monitor = monitorMod.createMonitor({
      baseUrl: BASE,
      fetchImpl,
      clock: CLOCK,
      timeoutMs: 100,
      sleep: async (ms: number) => { sleeps.push(ms); },
      logger: logs.logger,
      coldStartRetries: 3,
      retryDelayMs: 15_000,
    });
    const result = await monitor.check();
    expect(result).toMatchObject({ state: 'failed', coldStart: true, coldStartReported: true, alertOpened: true, errorCode: 'COLD_START_TIMEOUT' });
    expect(result.elapsedMs).toBeTypeOf('number');
    expect(sleeps).toEqual([15_000, 15_000]);
    expect(logs.records.some((r) => r.event === 'ops.monitor_check' && r.fields.state === 'cold_start')).toBe(true);
    expect(logs.records.some((r) => r.event === 'ops.monitor_check' && r.fields.state === 'retry')).toBe(true);
    const repeat = await monitor.check();
    expect(repeat.alertOpened).toBe(false);
    expect(monitor.state().alertOpen).toBe(true);
  });

  it('recovers from cold start when a retry returns health/ready 200 and counts no failure', async () => {
    const monitorMod = await loadMonitor();
    let healthCalls = 0;
    const sleeps: number[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      if (String(url).endsWith('/api/health')) {
        healthCalls += 1;
        if (healthCalls === 1) throw new Error('cold start connect');
      }
      return { ok: true, status: 200, json: async () => ({}) } as Response;
    }) as typeof fetch;
    const monitor = monitorMod.createMonitor({
      baseUrl: BASE,
      fetchImpl,
      clock: CLOCK,
      timeoutMs: 100,
      sleep: async (ms: number) => { sleeps.push(ms); },
    });
    const result = await monitor.check();
    expect(result).toMatchObject({ ok: true, state: 'ok', failureCount: 0 });
    expect(sleeps).toEqual([15_000]);
    expect(monitor.state().everHealthy).toBe(true);
  });

  it('treats a request timeout as failure after warmup', async () => {
    const monitorMod = await loadMonitor();
    const { state, fetchImpl } = fetchResponses();
    const monitor = monitorMod.createMonitor({ baseUrl: BASE, fetchImpl, clock: CLOCK, timeoutMs: 15, sleep: async () => undefined });
    expect((await monitor.check()).ok).toBe(true);
    state.hang = true;
    const result = await monitor.check();
    expect(result).toMatchObject({ ok: false, failureCount: 1 });
    expect(result.errorCode).toBe('HEALTH_UNREACHABLE');
  });

  it('external-only mode writes no C2 audit rows; logger stays closed and excludes error text', async () => {
    const monitorMod = await loadMonitor();
    const { state, fetchImpl } = fetchResponses();
    const audits: unknown[] = [];
    const logs = captureLogs();
    const monitor = monitorMod.createMonitor({
      baseUrl: BASE,
      fetchImpl,
      clock: CLOCK,
      timeoutMs: 50,
      sleep: async () => undefined,
      logger: logs.logger,
      audit: { async append(entry: unknown) { audits.push(entry); } },
      externalOnly: true,
    });
    await monitor.check();
    state.failReady = true;
    await monitor.check();
    await monitor.check();
    await monitor.check();
    expect(audits).toHaveLength(0);
    const serialized = JSON.stringify(logs.records);
    expect(serialized).not.toContain('PLANTED');
    expect(serialized).not.toContain('READY_PLANTED');
    const allowed = new Set(['event', 'operation', 'snapshotId', 'state', 'errorCode', 'attempt', 'durationMs']);
    for (const record of logs.records) {
      expect(Object.keys(record.fields).every((key) => allowed.has(key))).toBe(true);
    }
  });
});
