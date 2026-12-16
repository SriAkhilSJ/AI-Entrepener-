import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { planRetention } from '../../src/foundation/operations/storage';

const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

describe('CI and workflow contract', () => {
  it('keeps ci.yml and the single npm run ci chain with evidence uploads and no new dependency', () => {
    const ci = read('.github/workflows/ci.yml');
    expect(ci).toContain('run: npm run ci');
    expect(ci).toContain('timeout-minutes: 30');
    expect(ci).toContain('RAZORPAY_LIVE');
    expect(ci).toContain('INSTAGRAM_LIVE');
    expect(ci).toContain('MODEL_LIVE');
    expect(ci).toContain('workflow_dispatch:');
    expect(ci).toContain('pull_request:');
    expect(ci).toContain('npm run test:shop:no-live');
    expect(ci).toContain('actions/upload-artifact@v4');
    expect(ci).toContain('coverage/coverage-summary.json');
    expect(ci).toContain('test-results/');
    const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string>; dependencies: Record<string, string>; devDependencies: Record<string, string> };
    expect(pkg.scripts.ci).toBe(
      'npm run typecheck && npm run lint && npm run test:shop:no-live && npm run test:coverage && npm run build && node scripts/console-budget.mjs && npm run test:e2e && npm run test:perf:console',
    );
    const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const forbidden of ['aws-sdk', '@aws-sdk/client-s3', '@octokit/rest', 'octokit', 'node-cron', 'pino', 'winston']) {
      expect(allDeps[forbidden]).toBeUndefined();
    }
    expect(allDeps['@electric-sql/pglite']).toBeDefined();
    expect(readdirSync(join(ROOT, '.github/workflows')).sort()).toEqual(['ci.yml', 'ops-backup.yml', 'ops-drill.yml']);
  });

  it('ops-backup.yml has two guarded cron jobs, least-privilege per-job permissions and no monitor/restore', () => {
    const yml = read('.github/workflows/ops-backup.yml');
    expect(yml).toContain("'30 20 * * *'");
    expect(yml).toContain("'30 22 * * *'");
    expect(yml).toContain("github.event.schedule == '30 20 * * *'");
    expect(yml).toContain("github.event.schedule == '30 22 * * *'");
    expect(yml).toContain('timeout-minutes: 30');
    expect(yml).toContain('concurrency:');
    expect(yml).not.toContain('monitor');
    expect(yml).not.toContain('workflow_dispatch');
    expect(yml).not.toContain('restore');
    expect(yml).not.toContain('RESTORE_OWNER_TOKEN');
    const [backupPart, watchPart] = yml.split('ops-backup-watch:');
    expect(backupPart).toContain('actions: write');
    expect(backupPart).toContain('issues: write');
    expect(backupPart).toContain('contents: read');
    expect(watchPart).toBeDefined();
    expect(watchPart).toContain('actions: read');
    expect(watchPart).toContain('issues: write');
    expect(watchPart).toContain('contents: read');
    expect(watchPart).not.toContain('actions: write');
    // Exactly two cron lines, no 10-minute monitor schedule.
    const cronLines = yml.split('\n').filter((line) => line.trim().startsWith('- cron:'));
    expect(cronLines).toHaveLength(2);
    expect(yml).not.toContain('*/10');
    expect(yml).not.toContain('*/5');
  });

  it('ops-drill.yml pins UTC first-Monday cron, workflow_dispatch, IST guard and permissions', () => {
    const yml = read('.github/workflows/ops-drill.yml');
    expect(yml).toContain("cron: '30 21 * * 0'");
    expect(yml).toContain('workflow_dispatch: {}');
    expect(yml).not.toContain('restore_snapshot');
    expect(yml).toContain('timeout-minutes: 30');
    expect(yml).toContain('concurrency:');
    expect(yml).toContain('actions: read');
    expect(yml).toContain('issues: write');
    expect(yml).toContain('contents: read');
    expect(yml).toContain('GITHUB_EVENT_NAME');
    expect(yml).toContain('download-artifact');
    expect(yml).toContain('OPS_ARTIFACT_DIR');
    const script = read('scripts/ops-drill.mjs');
    expect(script).toContain('isFirstMondayIst');
    expect(script).toContain('dayOfMonth >= 1');
    expect(script).toContain('dayOfMonth <= 7');
    expect(script).not.toContain('env.RESTORE_ALLOW_PRODUCTION');
    expect(script).not.toContain('RESTORE_ALLOW_PRODUCTION ===');
    expect(script).toContain('GITHUB_EVENT_NAME');
  });

  it('keeps frozen health shape, PUBLIC_API ready entry, runbook quota math and no new migrations', () => {
    const healthRoute = read('src/app/api/health/route.ts');
    expect(healthRoute).toContain("app: 'ok'");
    expect(healthRoute).not.toMatch(/\bstatus:/);
    const healthTest = read('tests/api/health.test.ts');
    expect(healthTest).toContain("['app', 'db', 'lastTickAt', 'version']");
    const middleware = read('src/middleware.ts');
    expect(middleware).toContain("'/api/ready'");
    const runbook = read('docs/ops-runbook.md');
    expect(runbook).toContain('7 daily + 4 weekly');
    expect(runbook).toContain('480 MB < 500 MB');
    expect(runbook).toContain('<=~100 minutes/month');
    expect(runbook).toContain('RESTORE_OWNER_TOKEN');
    const migrations = readdirSync(join(ROOT, 'drizzle')).filter((name) => name.endsWith('.sql')).sort();
    expect(migrations.at(-1)).toBe('0013_u2_operation_confirmation.sql');
    expect(migrations).toHaveLength(15);
    for (const retired of ['src/ui', 'src/foundation/mind', 'src/foundation/voice', 'src/app/settings']) {
      expect(existsSync(join(ROOT, retired))).toBe(true);
    }
  });

  it('retains <=6 daily and <=3 weekly before Sunday dual upload (peak <=12 snapshots = 480 MB)', () => {
    const now = new Date('2026-12-13T02:00:00Z');
    const existing = [];
    for (let i = 0; i < 7; i += 1) existing.push({ snapshotId: `d${i}`, kind: 'daily' as const, createdAt: new Date(now.getTime() - i * 86_400_000).toISOString() });
    for (let i = 0; i < 4; i += 1) existing.push({ snapshotId: `w${i}`, kind: 'weekly' as const, createdAt: new Date(now.getTime() - i * 7 * 86_400_000).toISOString() });
    const plan = planRetention({ existing, now, upcomingKind: 'weekly' });
    expect(plan.retainedBeforeUpload.filter((e) => e.kind === 'daily').length).toBeLessThanOrEqual(6);
    expect(plan.retainedBeforeUpload.filter((e) => e.kind === 'weekly').length).toBeLessThanOrEqual(3);
    expect(plan.retainedBeforeUpload.length).toBe(9);
    expect(plan.retainedBeforeUpload.length + 2).toBe(11);
    expect((plan.retainedBeforeUpload.length + 2) * 40).toBeLessThanOrEqual(12 * 40);
    expect(12 * 40).toBeLessThan(500);
  });

  it('contains no real secret literals and never places RESTORE_OWNER_TOKEN in GitHub workflows', () => {
    const files = [
      '.github/workflows/ci.yml',
      '.github/workflows/ops-backup.yml',
      '.github/workflows/ops-drill.yml',
      'scripts/ops-backup.mjs',
      'scripts/ops-backup-watch.mjs',
      'scripts/ops-drill.mjs',
      'scripts/ops-restore.mjs',
      'scripts/ops-monitor.mjs',
      'docs/ops-runbook.md',
    ];
    for (const file of files) {
      const text = read(file);
      expect(text).not.toMatch(/sk_live_[A-Za-z0-9]+/);
      expect(text).not.toMatch(/ghp_[A-Za-z0-9]{20,}/);
      expect(text).not.toMatch(/-----BEGIN [A-Z ]*PRIVATE KEY-----/);
      if (file.startsWith('.github/workflows/')) expect(text).not.toContain('RESTORE_OWNER_TOKEN');
    }
    expect(read('.github/workflows/ops-backup.yml')).not.toContain('sk_test_U9_PLANT');
  });
});

describe('static ops module boundaries', () => {
  it('operations module does not import retired modules, U8 UI or create tables/migrations', () => {
    const files = readdirSync(join(ROOT, 'src/foundation/operations')).filter((name) => name.endsWith('.ts'));
    for (const file of files) {
      const text = read(`src/foundation/operations/${file}`);
      expect(text).not.toMatch(/from ['"](\.\.\/)+(queue|rules|clock|voice|mind|shop|face)\b/);
      expect(text).not.toContain('src/app/console');
      expect(text).not.toMatch(/pgTable\(/);
      expect(text).not.toMatch(/CREATE TABLE/);
    }
  });
});
