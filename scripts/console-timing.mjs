#!/usr/bin/env node
/**
 * U8 Console production timing gate: p95 navigation to console-shell-ready
 * (and portfolio-ready on /console) across 20 measured samples after 3 warm-ups.
 * Shell p95 must be <= 2000ms; portfolio p95 must be < 2000ms.
 */
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SHELL_P95_LIMIT_MS = 2000;
export const PORTFOLIO_P95_LIMIT_MS = 2000;
export const WARMUPS = 3;
export const SAMPLES = 20;
export const CONSOLE_ROUTES = [
  '/console',
  '/console/approvals',
  '/console/settings',
  '/console/projects/demo/brain',
  '/console/projects/demo/studio',
  '/console/projects/demo',
];
export const EXAMPLE_ROUTES = CONSOLE_ROUTES;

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
Seeds the console fixture in a temporary test-results directory first.`;

async function runGate(args) {
  if (args.help) {
    console.log(HELP);
    return 0;
  }
  const port = 3200;
  const baseUrl = (args.baseUrl || `http://127.0.0.1:${port}`).replace(/\/$/, '');
  let server = null;
  if (!args.baseUrl) {
    server = spawn('npm', ['run', 'start', '--', '-p', String(port)], {
      stdio: 'ignore',
      shell: true,
      env: { ...process.env, NODE_ENV: 'production', DATABASE_DRIVER: 'pglite', SEED_ON_BOOT: '0' },
    });
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${baseUrl}/api/health`);
        if (res.ok) break;
      } catch {
        // wait for server
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  try {
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${baseUrl}/signin`);
    await page.getByLabel('Email').fill('owner@example.com');
    await page.getByLabel('Password').fill('correct-horse-battery');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/queue**');

    const routes = args.routes.length > 0 ? args.routes : CONSOLE_ROUTES;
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
    server?.kill();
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
