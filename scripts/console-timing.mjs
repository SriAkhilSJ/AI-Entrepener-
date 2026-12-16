#!/usr/bin/env node
/**
 * U8 Console production timing gate: p95 navigation to console-shell-ready
 * (and portfolio-ready on /console) across 20 measured samples after 3 warm-ups.
 * Shell p95 must be <= 2000ms; portfolio p95 must be < 2000ms.
 *
 * Local default (no --base-url / CONSOLE_PERF_BASE_URL): starts the production
 * build on port 3200 with an isolated test-results PGlite directory seeded at
 * boot through the test-only CONSOLE_TIMING_FIXTURE/SEED_CONSOLE_FIXTURE path,
 * signs in as the seeded owner, derives the seeded project UUIDs from
 * /api/projects, and measures the six /console routes. An explicit base URL
 * targets an existing deployment (for example the Render free service).
 */
import { spawn, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SHELL_P95_LIMIT_MS = 2000;
export const PORTFOLIO_P95_LIMIT_MS = 2000;
export const WARMUPS = 3;
export const SAMPLES = 20;
const TIMING_PORT = 3200;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CONSOLE_ROUTES = [
  '/console',
  '/console/approvals',
  '/console/settings',
  '/console/projects/:projectId/brain',
  '/console/projects/:projectId/studio',
  '/console/projects/:projectId',
];
export const EXAMPLE_ROUTES = CONSOLE_ROUTES;

export function resolveConsoleRoutes(projectId) {
  if (typeof projectId !== 'string' || !UUID_RE.test(projectId)) {
    throw new TypeError('resolveConsoleRoutes needs a seeded project UUID.');
  }
  return CONSOLE_ROUTES.map((route) => route.replace(':projectId', projectId));
}

export function percentile(samples, p) {
  if (!Array.isArray(samples) || samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(sorted.length - 1, rank))];
}

export function p95(samples) {
  return percentile(samples, 95);
}

export function evaluateTiming(samples, options) {
  const thresholdMs = options?.thresholdMs ?? SHELL_P95_LIMIT_MS;
  const strict = options?.strict ?? false;
  const value = p95(samples);
  const pass = strict ? value < thresholdMs : value <= thresholdMs;
  return { p95: value, thresholdMs, strict, pass };
}

export function evaluateRouteTimings(routes) {
  const failures = [];
  for (const [route, samples] of Object.entries(routes)) {
    const isPortfolio = route === '/console';
    const thresholdMs = isPortfolio ? PORTFOLIO_P95_LIMIT_MS : SHELL_P95_LIMIT_MS;
    const result = evaluateTiming(samples, { thresholdMs, strict: isPortfolio });
    if (!result.pass) failures.push({ route, ...result });
  }
  return { pass: failures.length === 0, failures };
}

export function parseArgs(argv) {
  const args = { help: false, baseUrl: process.env.CONSOLE_PERF_BASE_URL || '', routes: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i];
    if (value === '--help' || value === '-h') args.help = true;
    else if (value === '--base-url') args.baseUrl = argv[++i] ?? '';
    else if (value === '--routes') args.routes = (argv[++i] ?? '').split(',').filter(Boolean);
    else if (value === '--cold-start') args.coldStart = true;
  }
  return args;
}

const HELP = `Usage: node scripts/console-timing.mjs [--base-url http://127.0.0.1:3200] [--routes /console,...] [--help]
Requires a built app (npm run build) and serves it with npm run start on port 3200
unless CONSOLE_PERF_BASE_URL / --base-url points at an existing deployment.
Local default seeds an isolated test-results PGlite console fixture at boot
(SEED_ON_BOOT=1, SEED_CONSOLE_FIXTURE=1, CONSOLE_TIMING_FIXTURE=1) and derives the
seeded project UUIDs from the owner's /api/projects response. Routes may contain
:projectId, replaced by the first seeded project UUID.`;

function spawnNpm(args, env) {
  if (process.platform === 'win32') {
    return spawn('cmd.exe', ['/d', '/s', '/c', `npm ${args.join(' ')}`], {
      stdio: 'ignore',
      env,
      windowsHide: true,
    });
  }
  return spawn('npm', args, { stdio: 'ignore', env });
}

function stopChild(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  if (process.platform === 'win32' && child.pid) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  } else {
    child.kill('SIGTERM');
  }
}

async function waitForHealth(baseUrl, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
      lastError = new Error(`health status ${res.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(
    `Production timing server did not become healthy at ${baseUrl}: ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`,
  );
}

async function runGate(args) {
  if (args.help) {
    console.log(HELP);
    return 0;
  }
  const port = TIMING_PORT;
  const baseUrl = (args.baseUrl || `http://127.0.0.1:${port}`).replace(/\/$/, '');
  let server = null;
  if (!args.baseUrl) {
    const tag = `${process.pid}-${Date.now()}`;
    const pgliteDir = `test-results/console-timing-pglite-${tag}`;
    const nextDistDir = `.next`;
    rmSync(resolve(pgliteDir), { recursive: true, force: true });
    const fixtureEnv = {
      ...process.env,
      DATABASE_DRIVER: 'pglite',
      NODE_ENV: 'production',
      PGLITE_DATA_DIR: pgliteDir,
      NEXT_DIST_DIR: nextDistDir,
      SEED_ON_BOOT: '1',
      SEED_CONSOLE_FIXTURE: '1',
      CONSOLE_TIMING_FIXTURE: '1',
      APP_ORIGIN: baseUrl,
      SESSION_SECRET: 'console-timing-session-secret-0123456789abcdef',
      TICK_SECRET: 'console-timing-tick-secret-0123456789abcdef',
      DATA_KEY_V1: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      TOKEN_ENCRYPTION_KEY: 'console-timing-token-encryption-key-0123456789',
      PRODUCT_STORE_DIR: `test-results/console-timing-product-store-${tag}`,
    };
    server = spawnNpm(['run', 'start', '--', '-p', String(port)], fixtureEnv);
  }
  try {
    if (!args.baseUrl) await waitForHealth(baseUrl, 180_000);
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${baseUrl}/signin?next=%2Fconsole`);
    await page.getByLabel('Email').fill('owner@example.com');
    await page.getByLabel('Password').fill('correct-horse-battery');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/console');

    const projectsBody = await page.evaluate(async () => {
      const res = await fetch('/api/projects');
      return res.ok ? res.json() : { projects: [] };
    });
    const projectId = Array.isArray(projectsBody?.projects)
      ? projectsBody.projects.map((p) => p?.projectId).find((id) => typeof id === 'string' && UUID_RE.test(id))
      : undefined;
    if (!projectId) throw new Error('No seeded project UUID returned by /api/projects.');
    const routes =
      args.routes.length > 0
        ? args.routes.map((r) => r.replace(':projectId', projectId))
        : resolveConsoleRoutes(projectId);
    const results = {};
    let coldStartMs = null;
    for (const route of routes) {
      const samples = [];
      for (let i = 0; i < WARMUPS + SAMPLES; i += 1) {
        const started = Date.now();
        await page.goto(`${baseUrl}${route}`);
        await page.getByTestId('console-shell-ready').waitFor({ state: 'visible', timeout: 10_000 });
        if (route === '/console') {
          await page.getByTestId('portfolio-ready').waitFor({ state: 'visible', timeout: 10_000 });
        }
        const elapsed = Date.now() - started;
        if (i === 0 && coldStartMs === null) coldStartMs = elapsed;
        if (i >= WARMUPS) samples.push(elapsed);
      }
      results[route] = samples;
    }
    await browser.close();
    const evaluation = evaluateRouteTimings(results);
    console.log(`Cold start (excluded from p95): ${coldStartMs ?? 'n/a'} ms`);
    for (const [route, samples] of Object.entries(results)) {
      console.log(`${route}: p95 ${p95(samples)} ms (limit ${route === '/console' ? PORTFOLIO_P95_LIMIT_MS : SHELL_P95_LIMIT_MS} ms)`);
    }
    if (!evaluation.pass) {
      console.error(`Timing gate failed: ${JSON.stringify(evaluation.failures)}`);
      return 1;
    }
    return 0;
  } finally {
    stopChild(server);
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  runGate(parseArgs(process.argv.slice(2)))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
