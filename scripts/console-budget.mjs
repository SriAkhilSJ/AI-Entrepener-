#!/usr/bin/env node
/**
 * U8 Console JS budget gate: sums gzipped unique First Load JS chunks for
 * /console routes from the Next build manifest and fails above 180 KB.
 */
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const CONSOLE_BUDGET_LIMIT_BYTES = 180 * 1024;

export function sumGzippedBytes(files, readFile = (p) => readFileSync(p), gzip = (b) => gzipSync(b)) {
  const unique = Array.from(new Set(files));
  let rawBytes = 0;
  let gzipBytes = 0;
  for (const file of unique) {
    const bytes = readFile(file);
    rawBytes += bytes.length;
    gzipBytes += gzip(bytes).length;
  }
  return { count: unique.length, rawBytes, gzipBytes };
}

export function consoleRouteFiles(distDir) {
  const appManifest = join(distDir, 'app-build-manifest.json');
  const files = [];
  let routes = {};
  if (existsSync(appManifest)) {
    const manifest = JSON.parse(readFileSync(appManifest, 'utf8'));
    const pages = manifest.pages ?? {};
    for (const [route, routeFiles] of Object.entries(pages)) {
      if (route === '/console' || route.startsWith('/console/')) {
        routes[route] = routeFiles;
        for (const f of routeFiles) files.push(join(distDir, f));
      }
    }
    if (Array.isArray(manifest.rootMainFiles)) {
      for (const f of manifest.rootMainFiles) files.push(join(distDir, f));
    }
  }
  if (files.length === 0) {
    const buildManifest = join(distDir, 'build-manifest.json');
    if (existsSync(buildManifest)) {
      const manifest = JSON.parse(readFileSync(buildManifest, 'utf8'));
      for (const f of manifest.pages?.['/console'] ?? []) files.push(join(distDir, f));
    }
  }
  return { routes, files };
}

export function measureConsoleBudget(distDir = '.next', limitBytes = CONSOLE_BUDGET_LIMIT_BYTES, deps = {}) {
  const { routes, files } = consoleRouteFiles(distDir);
  const present = files.filter((f) => existsSync(f) && statSync(f).isFile());
  const readFile = deps.readFile ?? ((p) => readFileSync(p));
  const gzip = deps.gzip ?? ((b) => gzipSync(b));
  const { count, rawBytes, gzipBytes } = sumGzippedBytes(present, readFile, gzip);
  return {
    routes: Object.keys(routes),
    fileCount: count,
    rawBytes,
    gzipBytes,
    limitBytes,
    withinBudget: gzipBytes <= limitBytes,
  };
}

function main(argv) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('Usage: node scripts/console-budget.mjs [--dist .next] [--limit-bytes 184320] [--help]');
    return 0;
  }
  let distDir = '.next';
  let limitBytes = CONSOLE_BUDGET_LIMIT_BYTES;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dist') distDir = argv[++i] ?? distDir;
    if (argv[i] === '--limit-bytes') limitBytes = Number(argv[++i] ?? limitBytes);
  }
  const result = measureConsoleBudget(distDir, limitBytes);
  console.log(
    `Console First Load JS: ${(result.gzipBytes / 1024).toFixed(1)} KB gzipped (${result.fileCount} chunks, limit ${(result.limitBytes / 1024).toFixed(0)} KB)`,
  );
  if (result.routes.length === 0) {
    console.error('No /console routes found in the build manifest.');
    return 1;
  }
  if (!result.withinBudget) {
    console.error(`Console budget exceeded by ${(result.gzipBytes - result.limitBytes) / 1024 > 0 ? ((result.gzipBytes - result.limitBytes) / 1024).toFixed(1) : '0'} KB.`);
    return 1;
  }
  return 0;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) process.exitCode = main(process.argv.slice(2));
