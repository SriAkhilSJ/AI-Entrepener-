import { describe, expect, it } from 'vitest';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createDirectoryArtifactStore,
  createGitHubActionsArtifactStore,
  createMemoryArtifactStore,
  dailyArtifactName,
  defaultRetentionDays,
  planRetention,
  putSnapshotIfAbsent,
  quotaStatus,
  shouldUploadWeeklyCopy,
  weeklyArtifactName,
} from '../../src/foundation/operations/storage';
import { buildManifest, manifestChecksum } from '../../src/foundation/operations/crypto';
import type { BackupKind, BackupManifest } from '../../src/foundation/operations/types';

const SNAPSHOT_A = '33333333-3333-4333-8333-333333333333';
const SNAPSHOT_B = '44444444-4444-4444-8444-444444444444';

function artifactFixture(snapshotId: string, kind: BackupKind = 'daily', createdAt = '2026-12-16T00:00:00.000Z', fill = 7) {
  const artifactBytes = new Uint8Array(200).fill(fill);
  const manifest: BackupManifest = buildManifest({
    snapshotId,
    createdAt,
    bytes: artifactBytes.byteLength,
    checksum: manifestChecksum(artifactBytes),
    keyVersion: 1,
    kind,
  });
  return { manifest, artifactBytes, artifactName: kind === 'weekly' ? 'backup-weekly-2026-12-16' : 'backup-daily-2026-12-16' };
}

describe('artifact stores', () => {
  it('put-if-absent writes once, reuses same checksum, and refuses conflicting checksum', async () => {
    const store = createMemoryArtifactStore();
    const a = artifactFixture(SNAPSHOT_A);
    const first = await putSnapshotIfAbsent(store, { ...a, retentionDays: 7 });
    expect(first.reused).toBe(false);
    const second = await putSnapshotIfAbsent(store, { ...a, retentionDays: 7 });
    expect(second.reused).toBe(true);
    expect((await store.list())).toHaveLength(1);
    const conflicting = artifactFixture(SNAPSHOT_A, 'daily', '2026-12-16T00:00:00.000Z', 9);
    await expect(putSnapshotIfAbsent(store, { ...conflicting, retentionDays: 7 })).rejects.toMatchObject({ code: 'SNAPSHOT_EXISTS' });
    const found = await store.get(SNAPSHOT_A);
    expect(found?.manifest.checksum).toBe(a.manifest.checksum);
    expect(await store.usageBytes()).toBe(a.artifactBytes.byteLength);
    await store.delete(SNAPSHOT_A);
    expect(await store.get(SNAPSHOT_A)).toBeNull();
  });

  it('uses IST calendar dates for names and weekly selection', () => {
    const sunday0200Ist = new Date('2026-12-12T20:30:00Z'); // Sunday 2026-12-13 02:00 IST
    const monday0200Ist = new Date('2026-12-13T20:30:00Z'); // Monday 2026-12-14 02:00 IST
    expect(dailyArtifactName(sunday0200Ist)).toBe('backup-daily-2026-12-13');
    expect(weeklyArtifactName(sunday0200Ist)).toBe('backup-weekly-2026-12-13');
    expect(shouldUploadWeeklyCopy(sunday0200Ist)).toBe(true);
    expect(dailyArtifactName(monday0200Ist)).toBe('backup-daily-2026-12-14');
    expect(shouldUploadWeeklyCopy(monday0200Ist)).toBe(false);
    expect(defaultRetentionDays('daily')).toBe(7);
    expect(defaultRetentionDays('weekly')).toBe(30);
  });

  it('prunes expired artifacts and trims Sunday dual-upload peak to <=12 snapshots', () => {
    const now = new Date('2026-12-13T02:00:00Z');
    const existing = [];
    for (let i = 0; i < 7; i += 1) {
      existing.push({ snapshotId: `daily-${i}`, kind: 'daily' as const, createdAt: new Date(now.getTime() - i * 86_400_000).toISOString(), bytes: 40 * 1024 * 1024 });
    }
    for (let i = 0; i < 4; i += 1) {
      existing.push({ snapshotId: `weekly-${i}`, kind: 'weekly' as const, createdAt: new Date(now.getTime() - i * 7 * 86_400_000).toISOString(), bytes: 40 * 1024 * 1024 });
    }
    existing.push({ snapshotId: 'expired-daily', kind: 'daily' as const, createdAt: new Date(now.getTime() - 10 * 86_400_000).toISOString(), bytes: 40 * 1024 * 1024 });
    const plan = planRetention({ existing, now, upcomingKind: 'weekly', protectSnapshotIds: ['daily-0'] });
    expect(plan.toDelete.map((e) => e.snapshotId)).toContain('expired-daily');
    expect(plan.retainedBeforeUpload.filter((e) => e.kind === 'daily').length).toBeLessThanOrEqual(6);
    expect(plan.retainedBeforeUpload.filter((e) => e.kind === 'weekly').length).toBeLessThanOrEqual(3);
    expect(plan.retainedBeforeUpload.length + 2).toBeLessThanOrEqual(12);
    expect(plan.toDelete.every((e) => e.snapshotId !== 'daily-0')).toBe(true);
  });

  it('alerts at 400 MB, fails closed above 480 MB peak or oversize snapshot', () => {
    const ease = quotaStatus({ usageBytes: 399 * 1024 * 1024, plannedBytes: 1024 * 1024 });
    expect(ease.alert).toBe(true);
    expect(ease.peakBytes).toBe(400 * 1024 * 1024);
    const under = quotaStatus({ usageBytes: 300 * 1024 * 1024, plannedBytes: 40 * 1024 * 1024 });
    expect(under.alert).toBe(false);
    expect(() => quotaStatus({ usageBytes: 450 * 1024 * 1024, plannedBytes: 40 * 1024 * 1024 })).toThrow();
    expect(() => quotaStatus({ usageBytes: 0, plannedBytes: 41 * 1024 * 1024 })).toThrow();
  });

  it('directory adapter writes atomically with no leftover temp files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'u9-ops-store-'));
    try {
      const store = createDirectoryArtifactStore(dir);
      const a = artifactFixture(SNAPSHOT_A);
      const b = artifactFixture(SNAPSHOT_B, 'weekly', '2026-12-13T00:00:00.000Z', 3);
      await store.putIfAbsent({ ...a, retentionDays: 7 });
      await store.putIfAbsent({ ...b, retentionDays: 30 });
      const files = await readdir(dir);
      expect(files.filter((name) => name.endsWith('.tmp'))).toHaveLength(0);
      expect(files.some((name) => name.includes('sk_test_U9_PLANT'))).toBe(false);
      const listed = await store.list();
      expect(listed.map((entry) => entry.snapshotId).sort()).toEqual([SNAPSHOT_A, SNAPSHOT_B].sort());
      expect(await store.usageBytes()).toBe(a.artifactBytes.byteLength + b.artifactBytes.byteLength);
      const got = await store.get(SNAPSHOT_A);
      expect(got?.artifactBytes.byteLength).toBe(a.artifactBytes.byteLength);
      await store.delete(SNAPSHOT_A);
      expect(await store.get(SNAPSHOT_A)).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('GitHub Actions artifact adapter', () => {
  it('lists/downloads/uploads with auth headers and maps 5xx to retryable STORAGE_FAILED', async () => {
    const a = artifactFixture(SNAPSHOT_A);
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const bundle = { bundle: { manifest: a.manifest, artifactBase64: Buffer.from(a.artifactBytes).toString('base64'), retentionDays: 7 } };
    let listEmpty = true;
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      calls.push({ url: u, init });
      if (u.includes('/actions/artifacts?per_page=100')) {
        const artifacts = listEmpty ? [] : [{ id: 9, name: a.artifactName, size_in_bytes: a.artifactBytes.byteLength }];
        return { ok: true, status: 200, text: async () => JSON.stringify({ artifacts }) } as Response;
      }
      if (u.includes('/actions/artifacts/9/zip')) {
        return { ok: true, status: 200, text: async () => JSON.stringify(bundle) } as Response;
      }
      if (u.includes('/actions/artifacts')) {
        listEmpty = false;
        return { ok: true, status: 201, text: async () => '{}' } as Response;
      }
      return { ok: false, status: 503, text: async () => '' } as Response;
    }) as typeof fetch;

    const store = createGitHubActionsArtifactStore({ token: 'PLANTED_TOKEN_VALUE', repo: 'owner/repo', fetchImpl, env: {} });
    await store.putIfAbsent({ ...a, retentionDays: 7 });
    expect(calls.some((call) => call.url.includes('/repos/owner/repo/actions/artifacts'))).toBe(true);
    expect(calls.some((call) => (call.init?.headers as Record<string, string> | undefined)?.authorization === 'Bearer PLANTED_TOKEN_VALUE')).toBe(true);
    expect(calls.some((call) => call.url.includes('PLANTED_TOKEN_VALUE'))).toBe(false);
    const reused = await store.putIfAbsent({ ...a, retentionDays: 7 });
    expect(reused.reused).toBe(true);
    const listed = await store.list();
    expect(listed[0]?.snapshotId).toBe(SNAPSHOT_A);

    const failing = createGitHubActionsArtifactStore({
      token: 't',
      repo: 'owner/repo',
      env: {},
      fetchImpl: (async () => ({ ok: false, status: 503, text: async () => '' })) as unknown as typeof fetch,
    });
    await expect(failing.list()).rejects.toMatchObject({ code: 'STORAGE_FAILED' });
  });
});
