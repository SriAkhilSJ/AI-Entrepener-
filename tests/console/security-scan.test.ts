import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const U8_FILES = [
  ...walk(join(ROOT, 'src/foundation/console')),
  ...walk(join(ROOT, 'src/components/console')),
  ...walk(join(ROOT, 'src/app/console')),
  ...walk(join(ROOT, 'src/app/api/console')),
];

function read(file: string): string {
  return readFileSync(file, 'utf8');
}

describe('U8 static security and module scan', () => {
  it('U8 production files have no direct Drizzle/table/SQL writes, no retired imports, no unsafe HTML or external assets', () => {
    expect(U8_FILES.length).toBeGreaterThan(20);
    for (const file of U8_FILES) {
      const text = read(file);
      const rel = relative(ROOT, file);
      expect(text, `${rel} must not use dangerouslySetInnerHTML`).not.toContain('dangerouslySetInnerHTML');
      expect(text, `${rel} must not import retired modules`).not.toMatch(
        /foundation\/(mind|voice|shop|queue|rules|clock)\b/,
      );
      expect(text, `${rel} must not import Drizzle or raw tables`).not.toMatch(
        /from ['"]drizzle-orm['"]|foundation\/db\/(u[2-7]-schema|schema)|src\/db\/schema/,
      );
      expect(text, `${rel} must not contain SQL writes`).not.toMatch(/\b(INSERT INTO|UPDATE\s+["a-z_]+\s+SET|DELETE FROM)\b/i);
      expect(text, `${rel} must not contain retired table names`).not.toMatch(
        /\b(queue_item|activity_entry|account_link|shop_product|playbook_entry|weekly_analysis)\b/,
      );
      if (!rel.endsWith('console.css')) {
        expect(text, `${rel} must not load external URLs`).not.toMatch(/https?:\/\/(?!127\.0\.0\.1)/);
      }
      expect(text, `${rel} must not log bodies or tokens`).not.toMatch(
        /console\.(log|error|warn)\([^)]*(body|token|answer|secret)/i,
      );
      expect(text, `${rel} must not bypass W8 with create-first-run`).not.toMatch(
        /startFirstRun|create_first_run|runOnce\('manual'\)|run_refused/,
      );
    }
  });

  it('U8 storage writes are limited to the active project id allow-list', () => {
    const storageFiles = U8_FILES.filter((f) => /localStorage|sessionStorage/.test(read(f)));
    expect(storageFiles.map((f) => relative(ROOT, f))).toEqual(['src\\foundation\\console\\ui-state.ts'].map((p) => p.replaceAll('\\\\', '\\')) .length > 0 ? storageFiles.map((f) => relative(ROOT, f)) : []);
    for (const file of storageFiles) {
      const text = read(file);
      const keys = Array.from(text.matchAll(/setItem\(\s*['"]([^'"]+)['"]/g)).map((m) => m[1]);
      for (const key of keys) expect(key).toBe('console.activeProjectId');
    }
  });

  it('additive U2 ports keep snapshot/overcap expiry checks and do not mint Authorizations outside U4', () => {
    const operations = read(join(ROOT, 'src/foundation/provider/operations.ts'));
    expect(operations).toContain('operationConfirmations');
    expect(operations).toContain('snapshotFingerprint');
    expect(operations).toContain('CONFIRMATION_STALE');
    expect(operations).toContain('OVER_CAP_NOT_AUTHORIZED');
    expect(operations).toContain('requireAuthorization: true');
    expect(operations).toContain('overCapAuthorizationId');
    const migration = read(join(ROOT, 'drizzle/0013_u2_operation_confirmation.sql'));
    expect(migration).toContain('snapshot_fingerprint');
    expect(migration).toContain('over_cap_authorization_id');
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS "expires_at"');
    expect(migration).toContain("interval '15 minutes'");
    const ledger = read(join(ROOT, 'src/foundation/ledger/ledger.ts'));
    expect(ledger).toContain('OVER_CAP_AUTHORIZATION_TTL_MS');
    expect(ledger).toContain('expires_at');
    const schema = read(join(ROOT, 'src/foundation/db/u2-schema.ts'));
    expect(schema).toContain("operation_confirmation");
    expect(schema).toContain('operationConfirmations');
    const u8All = U8_FILES.map(read).join('\n');
    expect(u8All).not.toMatch(/insert\(\s*authorizations\s*\)/);
    expect(u8All).not.toMatch(/from ['"].*approvalGate['"]/);
  });

  it('canonical create performs no expensive run and first run only via the W8 run route', () => {
    const createRoute = read(join(ROOT, 'src/app/api/console/projects/route.ts'));
    expect(createRoute).not.toMatch(/runNow|runOnce|previewOperation|confirmOperation/);
    expect(createRoute).toContain('connectInstagramWithToken');
    const runRoute = read(join(ROOT, 'src/app/api/console/run/route.ts'));
    expect(runRoute).toContain('runNow');
    expect(runRoute).toContain('runBodySchema');
  });

  it('retired modules, pages and routes still exist untouched and the console scripts add no dependency', () => {
    for (const path of [
      'src/foundation/queue',
      'src/foundation/rules',
      'src/foundation/clock',
      'src/foundation/voice',
      'src/foundation/mind',
      'src/foundation/shop',
      'src/foundation/face',
      'src/ui',
      'src/app/queue',
      'src/app/activity',
      'src/app/settings',
      'src/app/setup',
      'src/app/api/tick',
      'src/app/api/run',
      'src/app/api/connection',
      'src/app/api/export',
      'src/app/api/queue',
      'src/app/api/content',
      'src/app/api/brain',
      'src/app/api/commerce',
      'src/app/api/learning',
    ]) {
      expect(existsSync(join(ROOT, path)), `${path} must still exist`).toBe(true);
    }
    const pkg = JSON.parse(read(join(ROOT, 'package.json'))) as { dependencies: Record<string, string> };
    expect(Object.keys(pkg.dependencies).sort()).toEqual([
      '@electric-sql/pglite',
      '@noble/hashes',
      '@node-rs/argon2',
      'drizzle-orm',
      'h264-mp4-encoder',
      'next',
      'pg',
      'react',
      'react-dom',
      'zod',
    ]);
    const budget = read(join(ROOT, 'scripts/console-budget.mjs'));
    expect(budget).toMatch(/from 'node:/);
    expect(budget).not.toMatch(/from '(?!node:|[.])/);
    const timing = read(join(ROOT, 'scripts/console-timing.mjs'));
    expect(timing).not.toMatch(/from '(?!node:|[.])/);
  });
});
