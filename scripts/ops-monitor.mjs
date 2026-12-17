#!/usr/bin/env node
/** Local/manual health and readiness monitor (U9 Operations, NFR44.4/NFR46.5). */

import { pathToFileURL } from 'node:url';

export function alertKey(category, environment, discriminator) {
  return discriminator ? `ops:${category}:${environment}:${discriminator}` : `ops:${category}:${environment}`;
}

export function classifyColdStart({ everHealthy, error, status }) {
  if (everHealthy) return 'failure';
  if (error) return 'cold_start';
  if (typeof status === 'number' && (status === 502 || status === 503 || status === 504)) return 'cold_start';
  return 'failure';
}

function emit(logger, event, fields) {
  if (!logger) return;
  const clean = { event, operation: fields.operation, ...(fields.state ? { state: fields.state } : {}), ...(fields.errorCode ? { errorCode: fields.errorCode } : {}), ...(fields.attempt !== undefined ? { attempt: fields.attempt } : {}), ...(fields.durationMs !== undefined ? { durationMs: fields.durationMs } : {}) };
  if (typeof logger === 'function') {
    logger(clean);
    return;
  }
  const sink = event === 'ops.alert_opened' ? (logger.warn ?? logger.info) : (logger.info ?? logger.warn);
  sink?.call(logger, event, clean);
}

function fetchWithTimeout(fetchImpl, url, timeoutMs, signalFactory) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { controller?.abort(); } catch { /* ignore */ }
      reject(new Error('timeout'));
    }, timeoutMs);
    timer.unref?.();
    Promise.resolve()
      .then(() => fetchImpl(url, controller ? { signal: controller.signal } : undefined))
      .then((response) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(response);
      })
      .catch((error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      });
    void signalFactory;
  });
}

/**
 * Creates a stateful monitor. `check()` performs one health+ready round using
 * injected clock/fetch/sleep; all retries use injected sleep (no real waits in tests).
 */
export function createMonitor(options = {}) {
  const fetchImpl = options.fetchImpl ?? options.fetch ?? globalThis.fetch;
  const clock = options.clock ?? (() => new Date());
  const clockNow = () => (typeof clock === 'function' ? clock() : clock.now());
  const timeoutMs = options.timeoutMs ?? 10_000;
  const threshold = options.failuresThreshold ?? 3;
  const maxColdAttempts = options.coldStartRetries ?? 3;
  const retryDelayMs = options.retryDelayMs ?? 15_000;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const environment = options.environment ?? options.env?.OPS_ENVIRONMENT ?? 'production';
  const logger = options.logger;
  const audit = options.audit;
  const healthUrl = options.healthUrl ?? `${(options.baseUrl ?? '').replace(/\/$/, '')}/api/health`;
  const readyUrl = options.readyUrl ?? `${(options.baseUrl ?? '').replace(/\/$/, '')}/api/ready`;
  const externalOnly = options.externalOnly ?? true;

  let everHealthy = false;
  let failureCount = 0;
  let alertOpen = false;
  let alertKeyCurrent = null;

  async function probe(url, attempt) {
    const started = Date.now();
    try {
      const response = await fetchWithTimeout(fetchImpl, url, timeoutMs);
      const status = response?.status ?? 0;
      return { ok: status === 200, status, error: null, durationMs: Date.now() - started, attempt };
    } catch (error) {
      return { ok: false, status: 0, error: error instanceof Error ? error.message : 'error', durationMs: Date.now() - started, attempt };
    }
  }

  async function openAlert(errorCode) {
    const date = clockNow().toISOString().slice(0, 10);
    const key = alertKey('health-monitor', environment, date);
    alertKeyCurrent = key;
    alertOpen = true;
    if (!externalOnly && audit?.append) {
      await audit.append({
        projectId: null,
        actor: 'system',
        action: 'ops.alert_opened',
        subjectKind: 'ops',
        subjectId: key,
        details: { operation: 'alert', category: 'health-monitor', environment, state: 'opened', ...(errorCode ? { errorCode } : {}) },
      });
    }
    emit(logger, 'ops.alert_opened', { operation: 'alert', state: 'opened', errorCode, durationMs: 0 });
  }

  async function resolveAlert() {
    if (!alertOpen || !alertKeyCurrent) return false;
    const key = alertKeyCurrent;
    alertOpen = false;
    alertKeyCurrent = null;
    if (!externalOnly && audit?.append) {
      await audit.append({
        projectId: null,
        actor: 'system',
        action: 'ops.alert_resolved',
        subjectKind: 'ops',
        subjectId: key,
        details: { operation: 'alert', category: 'health-monitor', environment, state: 'resolved' },
      });
    }
    emit(logger, 'ops.alert_resolved', { operation: 'alert', state: 'resolved', durationMs: 0 });
    return true;
  }

  async function recordFailure(errorCode, attempt) {
    failureCount += 1;
    emit(logger, 'ops.monitor_check', { operation: 'monitor', state: 'failed', errorCode, attempt, durationMs: 0 });
    let alertOpened = false;
    if (failureCount >= threshold && !alertOpen) {
      await openAlert(errorCode);
      alertOpened = true;
    }
    return { state: 'failed', ok: false, failureCount, alertOpened, alertOpen, errorCode };
  }

  async function check() {
    // Health first; before the first ever healthy response, startup failures are cold start.
    let health = await probe(healthUrl, 1);
    if (!health.ok && !everHealthy) {
      const kind = classifyColdStart({ everHealthy, error: health.error, status: health.status });
      if (kind === 'cold_start') {
        const startedCold = Date.now();
        emit(logger, 'ops.monitor_check', { operation: 'monitor', state: 'cold_start', attempt: 1, durationMs: health.durationMs });
        let recovered = false;
        for (let attempt = 2; attempt <= maxColdAttempts; attempt += 1) {
          await sleep(retryDelayMs);
          emit(logger, 'ops.monitor_check', { operation: 'monitor', state: 'retry', attempt, durationMs: Date.now() - startedCold });
          health = await probe(healthUrl, attempt);
          if (health.ok) {
            recovered = true;
            break;
          }
        }
        if (!recovered) {
          failureCount = threshold;
          let opened = false;
          if (!alertOpen) {
            await openAlert('COLD_START_TIMEOUT');
            opened = true;
          } else {
            emit(logger, 'ops.monitor_check', { operation: 'monitor', state: 'failed', errorCode: 'COLD_START_TIMEOUT', attempt: maxColdAttempts, durationMs: Date.now() - startedCold });
          }
          return {
            state: 'failed',
            ok: false,
            failureCount,
            alertOpened: opened,
            alertOpen,
            errorCode: 'COLD_START_TIMEOUT',
            coldStart: true,
            coldStartReported: true,
            elapsedMs: Date.now() - startedCold,
          };
        }
        everHealthy = true;
      }
    }
    if (health.ok) everHealthy = true;
    if (!health.ok) {
      return recordFailure(health.error ? 'HEALTH_UNREACHABLE' : 'HEALTH_DEGRADED', 1);
    }
    const ready = await probe(readyUrl, 1);
    if (!ready.ok) {
      return recordFailure(ready.error ? 'READY_UNREACHABLE' : 'READY_DEGRADED', 1);
    }
    failureCount = 0;
    const resolved = await resolveAlert();
    emit(logger, 'ops.monitor_check', { operation: 'monitor', state: 'ok', attempt: 1, durationMs: health.durationMs + ready.durationMs });
    return { state: 'ok', ok: true, failureCount, alertOpened: false, alertOpen, alertResolved: resolved };
  }

  return { check, state: () => ({ everHealthy, failureCount, alertOpen, alertKey: alertKeyCurrent }) };
}

export async function runMonitor(options = {}) {
  const monitor = createMonitor(options);
  const iterations = options.iterations ?? 1;
  let last = null;
  for (let i = 0; i < iterations; i += 1) last = await monitor.check();
  return last;
}

async function main() {
  const baseUrl = process.env.MONITOR_BASE_URL ?? process.env.APP_ORIGIN;
  if (!baseUrl) {
    console.error('ops-monitor: MONITOR_BASE_URL or APP_ORIGIN is required');
    process.exitCode = 1;
    return;
  }
  const result = await runMonitor({ baseUrl, env: process.env, logger: console, now: new Date() });
  process.exitCode = result?.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    process.exitCode = 1;
  });
}
