/**
 * The mechanical guard that keeps CI off the real platform.
 *
 * The client already refuses to build a live base URL. This test adds the other
 * half: no test file may name the real host, so a future test cannot quietly
 * point at it and pass locally while posting from CI.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const TESTS_DIR = join(process.cwd(), 'tests');
const LIVE_HOST = 'graph.instagram.com';
const SELF = join('platform', 'live-guard.test.ts');

function testFiles(directory: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(directory)) {
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) {
      out.push(...testFiles(full));
    } else if (entry.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

describe('the live platform guard', () => {
  it('has no test naming the real Instagram host', () => {
    const offenders = testFiles(TESTS_DIR)
      .filter((file) => !file.endsWith(SELF))
      .filter((file) => readFileSync(file, 'utf8').includes(LIVE_HOST));

    expect(offenders, `these tests name ${LIVE_HOST}: ${offenders.join(', ')}`).toEqual([]);
  });

  it('has no test setting INSTAGRAM_LIVE', () => {
    const offenders = testFiles(TESTS_DIR)
      .filter((file) => !file.endsWith(SELF))
      .filter((file) => /INSTAGRAM_LIVE\s*=\s*['"]1['"]/.test(readFileSync(file, 'utf8')));

    expect(offenders, `these tests would allow a live call: ${offenders.join(', ')}`).toEqual([]);
  });
});
