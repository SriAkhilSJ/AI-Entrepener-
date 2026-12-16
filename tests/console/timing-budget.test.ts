import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import {
  CONSOLE_BUDGET_LIMIT_BYTES,
  consoleRouteFiles,
  measureConsoleBudget,
  sumGzippedBytes,
} from '../../scripts/console-budget.mjs';
import {
  CONSOLE_ROUTES,
  WARMUPS,
  SAMPLES,
  evaluateRouteTimings,
  evaluateTiming,
  p95,
  parseArgs,
  percentile,
  resolveConsoleRoutes,
} from '../../scripts/console-timing.mjs';

function fixtureDist(manifest: unknown, files: Record<string, string>): string {
  const dir = mkdtempSync(join(process.cwd(), 'test-results', 'budget-fixture-'));
  writeFileSync(join(dir, 'app-build-manifest.json'), JSON.stringify(manifest));
  for (const [rel, content] of Object.entries(files)) {
    const clean = rel.replace(/^\.\//, '');
    mkdirSync(join(dir, clean, '..'), { recursive: true });
    writeFileSync(join(dir, clean), content);
  }
  return dir;
}

describe('console budget script helpers', () => {
  it('sums gzipped unique chunks only (dedupe) and reports raw/gzip sizes', () => {
    const read = (p: string) => Buffer.from(p === 'a' ? 'a'.repeat(1000) : 'b'.repeat(500));
    const result = sumGzippedBytes(['a', 'b', 'a'], read, (b: Buffer) => gzipSync(b));
    expect(result.count).toBe(2);
    expect(result.rawBytes).toBe(1500);
    expect(result.gzipBytes).toBeGreaterThan(0);
    expect(result.gzipBytes).toBeLessThan(1500);
  });

  it('measures only /console routes from the manifest and enforces the 180 KB threshold', () => {
    const big = 'x'.repeat(5000);
    const dist = fixtureDist(
      {
        pages: {
          '/console': ['./static/chunks/console-a.js'],
          '/console/settings': ['./static/chunks/console-a.js', './static/chunks/console-b.js'],
          '/queue': ['./static/chunks/legacy.js'],
        },
      },
      {
        'static/chunks/console-a.js': big,
        'static/chunks/console-b.js': big,
        'static/chunks/legacy.js': 'z'.repeat(500000),
      },
    );
    const { routes, files } = consoleRouteFiles(dist);
    expect(Object.keys(routes)).toEqual(['/console', '/console/settings']);
    expect(files).toHaveLength(3);
    expect(files.join('|')).not.toContain('legacy');
    const measured = measureConsoleBudget(dist);
    expect(measured.routes).toEqual(['/console', '/console/settings']);
    expect(measured.limitBytes).toBe(CONSOLE_BUDGET_LIMIT_BYTES);
    expect(measured.withinBudget).toBe(true);
    const over = measureConsoleBudget(dist, 1);
    expect(over.withinBudget).toBe(false);
  });
});

describe('console timing script helpers', () => {
  it('computes percentile/p95 of 20 samples and excludes warm-up count metadata', () => {
    const samples = Array.from({ length: SAMPLES }, (_, i) => i + 1);
    expect(WARMUPS).toBe(3);
    expect(SAMPLES).toBe(20);
    expect(percentile([], 95)).toBe(0);
    expect(percentile([1, 2, 3, 4, 5], 50)).toBe(3);
    expect(p95(samples)).toBe(19);
    expect(CONSOLE_ROUTES).toContain('/console');
    expect(CONSOLE_ROUTES.join(' ')).not.toContain('demo');
    const projectId = '11111111-1111-4111-8111-111111111111';
    const resolved = resolveConsoleRoutes(projectId);
    expect(resolved).toHaveLength(6);
    expect(resolved).toContain(`/console/projects/${projectId}/brain`);
    expect(resolved).toContain(`/console/projects/${projectId}/studio`);
    expect(resolved).toContain(`/console/projects/${projectId}`);
    expect(resolved.every((r: string) => !r.includes(':projectId'))).toBe(true);
    expect(() => resolveConsoleRoutes('demo')).toThrow(/UUID/);
  });

  it('fails a route above threshold and passes under threshold; portfolio uses strict < 2000', () => {
    expect(evaluateTiming(Array(20).fill(1999), { thresholdMs: 2000 }).pass).toBe(true);
    expect(evaluateTiming(Array(20).fill(2001), { thresholdMs: 2000 }).pass).toBe(false);
    expect(evaluateTiming(Array(20).fill(2000), { thresholdMs: 2000, strict: true }).pass).toBe(false);
    expect(evaluateTiming(Array(20).fill(1999), { thresholdMs: 2000, strict: true }).pass).toBe(true);
    const routes = {
      '/console/approvals': Array(20).fill(500),
      '/console': Array(20).fill(2100),
    };
    const evaluation = evaluateRouteTimings(routes);
    expect(evaluation.pass).toBe(false);
    expect(evaluation.failures.map((f: { route: string }) => f.route)).toEqual(['/console']);
  });

  it('parses CLI help/base-url/routes flags without launching a browser', () => {
    expect(parseArgs(['--help']).help).toBe(true);
    const parsed = parseArgs(['--base-url', 'https://example.invalid', '--routes', '/console,/console/settings']);
    expect(parsed.baseUrl).toBe('https://example.invalid');
    expect(parsed.routes).toEqual(['/console', '/console/settings']);
  });
});
