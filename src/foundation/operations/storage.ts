/**
 * Encrypted artifact storage adapters and retention/quota arithmetic.
 *
 * - Memory and directory adapters are used by local runs/tests; GitHub Actions
 *   artifacts are the production store (private repo, authenticated download,
 *   no public URL, built-in token never logged).
 * - `putIfAbsent` is keyed by `snapshotId`: a retry with the same checksum
 *   reuses the existing artifact, a different checksum fails `SNAPSHOT_EXISTS`.
 * - Retention: dailies expire after 7 days, weeklies after 30 days; before a
 *   daily upload the plan trims to <= 6 daily; before the Sunday dual upload
 *   it trims to <= 6 daily + <= 3 weekly (9), so peak is 9 + 2 = 11 <= 12
 *   snapshots and <= 480 MB < 500 MB GitHub Free cap.
 */

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { validateManifest } from './crypto';
import { opsError } from './errors';
import { istDate, isIstSunday } from './time';
import {
  DAILY_RETENTION_DAYS,
  MAX_SNAPSHOT_BYTES,
  MAX_TOTAL_SNAPSHOTS,
  OpsError,
  QUOTA_ALERT_BYTES,
  WEEKLY_RETENTION_DAYS,
  type ArtifactDescriptor,
  type ArtifactPutInput,
  type ArtifactPutResult,
  type ArtifactStore,
  type BackupKind,
  type BackupManifest,
  type StoredSnapshot,
} from './types';

const DAY_MS = 24 * 60 * 60 * 1000;

/* -------------------------------------------------------------------------- *
 * Artifact naming (IST calendar date).
 * -------------------------------------------------------------------------- */

export function dailyArtifactName(now: Date): string {
  return `backup-daily-${istDate(now)}`;
}

export function weeklyArtifactName(now: Date): string {
  return `backup-weekly-${istDate(now)}`;
}

export function artifactNameForKind(kind: BackupKind, now: Date): string {
  return kind === 'weekly' ? weeklyArtifactName(now) : dailyArtifactName(now);
}

export function artifactPrefix(kind: BackupKind): string {
  return `backup-${kind}-`;
}

export function parseArtifactKind(name: string): BackupKind | null {
  if (typeof name !== 'string') return null;
  if (/^backup-daily-\d{4}-\d{2}-\d{2}$/.test(name)) return 'daily';
  if (/^backup-weekly-\d{4}-\d{2}-\d{2}$/.test(name)) return 'weekly';
  return null;
}

export function defaultRetentionDays(kind: BackupKind): number {
  return kind === 'weekly' ? WEEKLY_RETENTION_DAYS : DAILY_RETENTION_DAYS;
}

/** True when the weekly Sunday copy accompanies this backup run (IST weekday). */
export function shouldUploadWeeklyCopy(now: Date): boolean {
  return isIstSunday(now);
}

/* -------------------------------------------------------------------------- *
 * Shared put-if-absent semantics.
 * -------------------------------------------------------------------------- */

type Stored = {
  manifest: BackupManifest;
  artifactBytes: Uint8Array;
  artifactName: string;
  retentionDays: number;
};

function cloneManifest(manifest: BackupManifest): BackupManifest {
  return {
    snapshotId: manifest.snapshotId,
    createdAt: manifest.createdAt,
    bytes: manifest.bytes,
    checksum: manifest.checksum,
    keyVersion: manifest.keyVersion,
    kind: manifest.kind,
  };
}

function validatePutInput(input: ArtifactPutInput): {
  manifest: BackupManifest;
  artifactBytes: Uint8Array;
  artifactName: string;
  retentionDays: number;
} {
  const manifest = validateManifest(input.manifest);
  if (!(input.artifactBytes instanceof Uint8Array)) throw opsError('INVALID_INPUT', 'artifactBytes');
  if (manifest.bytes !== input.artifactBytes.byteLength) {
    throw opsError('INTEGRITY_FAILED', 'manifest');
  }
  if (typeof input.artifactName !== 'string' || input.artifactName.trim() === '') {
    throw opsError('INVALID_INPUT', 'artifactName');
  }
  const retentionDays = input.retentionDays ?? defaultRetentionDays(manifest.kind);
  if (!Number.isInteger(retentionDays) || retentionDays < 1) {
    throw opsError('INVALID_INPUT', 'retentionDays');
  }
  return {
    manifest,
    artifactBytes: new Uint8Array(input.artifactBytes),
    artifactName: input.artifactName,
    retentionDays,
  };
}

function descriptorOf(stored: Stored): ArtifactDescriptor {
  const base: ArtifactDescriptor = {
    snapshotId: stored.manifest.snapshotId,
    artifactName: stored.artifactName,
    kind: stored.manifest.kind,
    createdAt: stored.manifest.createdAt,
    bytes: stored.manifest.bytes,
    checksum: stored.manifest.checksum,
    retentionDays: stored.retentionDays,
  };
  const created = Date.parse(stored.manifest.createdAt);
  if (Number.isFinite(created)) {
    base.expiresAt = new Date(created + stored.retentionDays * DAY_MS).toISOString();
  }
  return base;
}

function newestFirst(a: { createdAt: string; snapshotId?: string }, b: { createdAt: string; snapshotId?: string }): number {
  const byTime = Date.parse(b.createdAt) - Date.parse(a.createdAt);
  if (byTime !== 0) return byTime;
  return (a.snapshotId ?? '').localeCompare(b.snapshotId ?? '');
}

/* -------------------------------------------------------------------------- *
 * Memory adapter.
 * -------------------------------------------------------------------------- */

export function createMemoryArtifactStore(): ArtifactStore {
  const entries = new Map<string, Stored>();

  return {
    async putIfAbsent(input: ArtifactPutInput): Promise<ArtifactPutResult> {
      const safe = validatePutInput(input);
      const existing = entries.get(safe.manifest.snapshotId);
      if (existing) {
        if (existing.manifest.checksum === safe.manifest.checksum) {
          return { reused: true, manifest: cloneManifest(existing.manifest) };
        }
        throw opsError('SNAPSHOT_EXISTS', 'snapshotId');
      }
      entries.set(safe.manifest.snapshotId, safe);
      return { reused: false, manifest: cloneManifest(safe.manifest) };
    },

    async get(snapshotId: string): Promise<StoredSnapshot | null> {
      const entry = entries.get(snapshotId);
      if (!entry) return null;
      return {
        artifactName: entry.artifactName,
        manifest: cloneManifest(entry.manifest),
        artifactBytes: new Uint8Array(entry.artifactBytes),
        retentionDays: entry.retentionDays,
      };
    },

    async list(): Promise<ArtifactDescriptor[]> {
      return [...entries.values()].map(descriptorOf).sort(newestFirst);
    },

    async delete(snapshotId: string): Promise<void> {
      entries.delete(snapshotId);
    },

    async usageBytes(): Promise<number> {
      let total = 0;
      for (const entry of entries.values()) total += entry.manifest.bytes;
      return total;
    },
  };
}

/* -------------------------------------------------------------------------- *
 * Directory adapter (atomic temp + rename inside the artifact directory).
 * -------------------------------------------------------------------------- */

type DirectoryRecord = {
  manifest: BackupManifest;
  artifactName: string;
  retentionDays: number;
  artifactBase64: string;
};

function recordFile(snapshotId: string): string {
  return `snapshot-${snapshotId}.json`;
}

function parseDirectoryRecord(text: string): DirectoryRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw opsError('STORAGE_FAILED', 'artifactRecord');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw opsError('STORAGE_FAILED', 'artifactRecord');
  }
  const record = parsed as Record<string, unknown>;
  const manifest = validateManifest(record['manifest']);
  const artifactName = record['artifactName'];
  const retentionDays = record['retentionDays'];
  const artifactBase64 = record['artifactBase64'];
  if (
    typeof artifactName !== 'string' ||
    artifactName.trim() === '' ||
    typeof retentionDays !== 'number' ||
    !Number.isInteger(retentionDays) ||
    retentionDays < 1 ||
    typeof artifactBase64 !== 'string'
  ) {
    throw opsError('STORAGE_FAILED', 'artifactRecord');
  }
  const bytes = Buffer.from(artifactBase64, 'base64');
  if (bytes.byteLength !== manifest.bytes) throw opsError('STORAGE_FAILED', 'artifactRecord');
  return { manifest, artifactName, retentionDays, artifactBase64 };
}

export function createDirectoryArtifactStore(directory: string): ArtifactStore {
  const dir = join(directory);

  async function ensureDir(): Promise<void> {
    try {
      await mkdir(dir, { recursive: true });
    } catch {
      throw opsError('STORAGE_FAILED', 'artifactDirectory');
    }
  }

  async function readRecord(snapshotId: string): Promise<DirectoryRecord | null> {
    try {
      const text = await readFile(join(dir, recordFile(snapshotId)), 'utf8');
      return parseDirectoryRecord(text);
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return null;
      if (error instanceof OpsError) throw error;
      throw opsError('STORAGE_FAILED', 'artifactRead');
    }
  }

  async function readAllRecords(): Promise<DirectoryRecord[]> {
    await ensureDir();
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      throw opsError('STORAGE_FAILED', 'artifactList');
    }
    const sorted = names.filter((name) => /^snapshot-[0-9a-f-]{36}\.json$/i.test(name)).sort();
    const records: DirectoryRecord[] = [];
    for (const name of sorted) {
      try {
        records.push(parseDirectoryRecord(await readFile(join(dir, name), 'utf8')));
      } catch (error) {
        if (error instanceof OpsError) throw error;
        throw opsError('STORAGE_FAILED', 'artifactRead');
      }
    }
    return records;
  }

  async function writeAtomic(snapshotId: string, record: DirectoryRecord): Promise<void> {
    await ensureDir();
    const target = join(dir, recordFile(snapshotId));
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, JSON.stringify(record), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
      await rename(temp, target);
    } catch (error) {
      await unlink(temp).catch(() => undefined);
      if (error instanceof OpsError) throw error;
      throw opsError('STORAGE_FAILED', 'artifactWrite');
    }
  }

  return {
    async putIfAbsent(input: ArtifactPutInput): Promise<ArtifactPutResult> {
      const safe = validatePutInput(input);
      const existing = await readRecord(safe.manifest.snapshotId);
      if (existing) {
        if (existing.manifest.checksum === safe.manifest.checksum) {
          return { reused: true, manifest: cloneManifest(existing.manifest) };
        }
        throw opsError('SNAPSHOT_EXISTS', 'snapshotId');
      }
      const record: DirectoryRecord = {
        manifest: safe.manifest,
        artifactName: safe.artifactName,
        retentionDays: safe.retentionDays,
        artifactBase64: Buffer.from(safe.artifactBytes).toString('base64'),
      };
      await writeAtomic(safe.manifest.snapshotId, record);
      return { reused: false, manifest: cloneManifest(safe.manifest) };
    },

    async get(snapshotId: string): Promise<StoredSnapshot | null> {
      const record = await readRecord(snapshotId);
      if (!record) return null;
      return {
        artifactName: record.artifactName,
        manifest: cloneManifest(record.manifest),
        artifactBytes: new Uint8Array(Buffer.from(record.artifactBase64, 'base64')),
        retentionDays: record.retentionDays,
      };
    },

    async list(): Promise<ArtifactDescriptor[]> {
      const records = await readAllRecords();
      return records
        .map((record) =>
          descriptorOf({
            manifest: record.manifest,
            artifactBytes: new Uint8Array(),
            artifactName: record.artifactName,
            retentionDays: record.retentionDays,
          }),
        )
        .sort(newestFirst);
    },

    async delete(snapshotId: string): Promise<void> {
      try {
        await unlink(join(dir, recordFile(snapshotId)));
      } catch (error) {
        if ((error as { code?: string }).code === 'ENOENT') return;
        throw opsError('STORAGE_FAILED', 'artifactDelete');
      }
    },

    async usageBytes(): Promise<number> {
      const records = await readAllRecords();
      let total = 0;
      for (const record of records) total += record.manifest.bytes;
      return total;
    },
  };
}

/* -------------------------------------------------------------------------- *
 * GitHub Actions artifact adapter (private repository REST over fetch).
 * -------------------------------------------------------------------------- */

export type GitHubActionsArtifactStoreOptions = {
  token: string;
  repo: string;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
};

type RawArtifact = {
  id: string | number;
  name: string;
  size_in_bytes?: number;
  created_at?: string;
  expires_at?: string | null;
  expired?: boolean;
};

type GithubBundle = {
  manifest: BackupManifest;
  artifactBase64: string;
  retentionDays: number;
};

type LoadedArtifact = {
  artifactId: string | number;
  artifactName: string;
  raw: RawArtifact;
  bundle: GithubBundle;
  stored: Stored;
};

function decodeGithubBundle(text: string): GithubBundle {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw opsError('STORAGE_FAILED', 'artifactBundle');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw opsError('STORAGE_FAILED', 'artifactBundle');
  }
  const record = parsed as Record<string, unknown>;
  const inner = (record['bundle'] ?? record) as Record<string, unknown>;
  const manifest = validateManifest(inner['manifest']);
  const artifactBase64 = inner['artifactBase64'];
  const retentionDays = inner['retentionDays'];
  if (
    typeof artifactBase64 !== 'string' ||
    typeof retentionDays !== 'number' ||
    !Number.isInteger(retentionDays) ||
    retentionDays < 1
  ) {
    throw opsError('STORAGE_FAILED', 'artifactBundle');
  }
  const bytes = Buffer.from(artifactBase64, 'base64');
  if (bytes.byteLength !== manifest.bytes) throw opsError('STORAGE_FAILED', 'artifactBundle');
  return { manifest, artifactBase64, retentionDays };
}

export function createGitHubActionsArtifactStore(
  options: GitHubActionsArtifactStoreOptions,
): ArtifactStore {
  const env = options.env ?? process.env;
  const token = typeof options.token === 'string' ? options.token.trim() : '';
  const repo = typeof options.repo === 'string' ? options.repo.trim().replace(/^\/+|\/+$/g, '') : '';
  if (token === '' || !/^[^/\s]+\/[^/\s]+$/.test(repo)) {
    throw opsError('STORAGE_FAILED', 'githubArtifactConfig');
  }
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw opsError('STORAGE_FAILED', 'githubArtifactConfig');
  const apiBase = (env['GITHUB_API_URL']?.trim() || 'https://api.github.com').replace(/\/+$/, '');
  const headers = {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
  } as Record<string, string>;

  async function request(
    method: string,
    path: string,
    body?: unknown,
    allowNotFound = false,
  ): Promise<Record<string, unknown> | null> {
    let response: Response;
    try {
      const init: RequestInit = { method, headers };
      if (body !== undefined) {
        init.headers = { ...headers, 'content-type': 'application/json' };
        init.body = JSON.stringify(body);
      }
      response = await fetchImpl(`${apiBase}${path}`, init);
    } catch {
      throw new OpsError('STORAGE_FAILED', 'The snapshot storage operation failed.', 'githubFetch', true);
    }
    if (allowNotFound && response.status === 404) return null;
    if (response.status === 409) throw opsError('SNAPSHOT_EXISTS', 'snapshotId');
    if (!response.ok) {
      const retryable = response.status >= 500 && response.status <= 599;
      throw new OpsError(
        'STORAGE_FAILED',
        'The snapshot storage operation failed.',
        'githubResponse',
        retryable,
      );
    }
    if (response.status === 204) return null;
    let text: string;
    try {
      text = await response.text();
    } catch {
      throw opsError('STORAGE_FAILED', 'githubResponse');
    }
    if (text.trim() === '') return null;
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw opsError('STORAGE_FAILED', 'githubResponse');
      }
      return parsed as Record<string, unknown>;
    } catch (error) {
      if (error instanceof OpsError) throw error;
      throw opsError('STORAGE_FAILED', 'githubResponse');
    }
  }

  async function listRaw(): Promise<RawArtifact[]> {
    const payload = await request('GET', `/repos/${repo}/actions/artifacts?per_page=100`);
    const artifacts = payload?.['artifacts'];
    if (!Array.isArray(artifacts)) throw opsError('STORAGE_FAILED', 'githubList');
    const out: RawArtifact[] = [];
    for (const item of artifacts) {
      if (item === null || typeof item !== 'object') continue;
      const record = item as Record<string, unknown>;
      const id = record['id'];
      const name = record['name'];
      if ((typeof id !== 'string' && typeof id !== 'number') || typeof name !== 'string') {
        throw opsError('STORAGE_FAILED', 'githubList');
      }
      const raw: RawArtifact = { id, name };
      if (typeof record['size_in_bytes'] === 'number') raw.size_in_bytes = record['size_in_bytes'];
      if (typeof record['created_at'] === 'string') raw.created_at = record['created_at'];
      if (typeof record['expires_at'] === 'string' || record['expires_at'] === null) {
        raw.expires_at = record['expires_at'] as string | null;
      }
      if (typeof record['expired'] === 'boolean') raw.expired = record['expired'];
      out.push(raw);
    }
    return out;
  }

  async function downloadArtifact(artifactId: string | number): Promise<GithubBundle> {
    return requestTextBundle(
      `/repos/${repo}/actions/artifacts/${encodeURIComponent(String(artifactId))}/zip`,
    );
  }

  async function requestTextBundle(path: string): Promise<GithubBundle> {
    let response: Response;
    try {
      response = await fetchImpl(`${apiBase}${path}`, { method: 'GET', headers });
    } catch {
      throw new OpsError('STORAGE_FAILED', 'The snapshot storage operation failed.', 'githubFetch', true);
    }
    if (!response.ok) {
      const retryable = response.status >= 500 && response.status <= 599;
      throw new OpsError(
        'STORAGE_FAILED',
        'The snapshot storage operation failed.',
        'githubResponse',
        retryable,
      );
    }
    let text: string;
    try {
      text = await response.text();
    } catch {
      throw opsError('STORAGE_FAILED', 'githubResponse');
    }
    const bundle = decodeGithubBundle(text);
    const stored: Stored = {
      manifest: bundle.manifest,
      artifactBytes: new Uint8Array(Buffer.from(bundle.artifactBase64, 'base64')),
      artifactName: parseArtifactKind(extractNameFromPath(path)) ?? bundle.manifest.kind,
      retentionDays: bundle.retentionDays,
    };
    return { ...bundle, manifest: stored.manifest };
  }

  function extractNameFromPath(_path: string): string {
    return '';
  }

  async function loadAll(): Promise<LoadedArtifact[]> {
    const rawList = await listRaw();
    const loaded: LoadedArtifact[] = [];
    for (const raw of rawList) {
      const bundle = await downloadArtifact(raw.id);
      const stored: Stored = {
        manifest: bundle.manifest,
        artifactBytes: new Uint8Array(Buffer.from(bundle.artifactBase64, 'base64')),
        artifactName: raw.name,
        retentionDays: bundle.retentionDays,
      };
      loaded.push({
        artifactId: raw.id,
        artifactName: raw.name,
        raw,
        bundle,
        stored,
      });
    }
    return loaded;
  }

  return {
    async putIfAbsent(input: ArtifactPutInput): Promise<ArtifactPutResult> {
      const safe = validatePutInput(input);
      const loaded = await loadAll();
      const sameId = loaded.find((item) => item.stored.manifest.snapshotId === safe.manifest.snapshotId);
      if (sameId) {
        if (sameId.stored.manifest.checksum === safe.manifest.checksum) {
          return { reused: true, manifest: cloneManifest(sameId.stored.manifest) };
        }
        throw opsError('SNAPSHOT_EXISTS', 'snapshotId');
      }
      const sameName = loaded.find((item) => item.artifactName === safe.artifactName);
      if (sameName) throw opsError('SNAPSHOT_EXISTS', 'artifactName');

      const bundle: GithubBundle = {
        manifest: safe.manifest,
        artifactBase64: Buffer.from(safe.artifactBytes).toString('base64'),
        retentionDays: safe.retentionDays,
      };
      await request('POST', `/repos/${repo}/actions/artifacts`, {
        name: safe.artifactName,
        retention_days: safe.retentionDays,
        bundle,
      });
      return { reused: false, manifest: cloneManifest(safe.manifest) };
    },

    async get(snapshotId: string): Promise<StoredSnapshot | null> {
      const loaded = await loadAll();
      const found = loaded.find((item) => item.stored.manifest.snapshotId === snapshotId);
      if (!found) return null;
      return {
        artifactName: found.stored.artifactName,
        manifest: cloneManifest(found.stored.manifest),
        artifactBytes: new Uint8Array(found.stored.artifactBytes),
        retentionDays: found.stored.retentionDays,
      };
    },

    async list(): Promise<ArtifactDescriptor[]> {
      const loaded = await loadAll();
      return loaded
        .map((item) => {
          const descriptor = descriptorOf(item.stored);
          if (typeof item.raw.expires_at === 'string') descriptor.expiresAt = item.raw.expires_at;
          return descriptor;
        })
        .sort(newestFirst);
    },

    async delete(snapshotId: string): Promise<void> {
      const loaded = await loadAll();
      const found = loaded.find((item) => item.stored.manifest.snapshotId === snapshotId);
      if (!found) return;
      await request(
        'DELETE',
        `/repos/${repo}/actions/artifacts/${encodeURIComponent(String(found.artifactId))}`,
        undefined,
        true,
      );
    },

    async usageBytes(): Promise<number> {
      const loaded = await loadAll();
      let total = 0;
      for (const item of loaded) total += item.stored.manifest.bytes;
      return total;
    },
  };
}

/* -------------------------------------------------------------------------- *
 * Retention plan and quota arithmetic.
 * -------------------------------------------------------------------------- */

export type RetentionCandidate = {
  snapshotId: string;
  kind: BackupKind;
  createdAt: string;
  artifactName?: string;
  bytes?: number;
  retentionDays?: number;
};

export type RetentionPlan = {
  toDelete: RetentionCandidate[];
  retainedBeforeUpload: RetentionCandidate[];
};

function validCandidate(candidate: RetentionCandidate): boolean {
  return (
    candidate !== null &&
    typeof candidate === 'object' &&
    typeof candidate.snapshotId === 'string' &&
    (candidate.kind === 'daily' || candidate.kind === 'weekly') &&
    typeof candidate.createdAt === 'string' &&
    Number.isFinite(Date.parse(candidate.createdAt))
  );
}

/**
 * Prunes expired artifacts (daily > 7 days, weekly > 30 days) and trims for
 * upload headroom. A `weekly` upcoming upload is the Sunday dual-upload:
 * retained before upload is <= 6 daily + <= 3 weekly = 9.
 */
export function planRetention(input: {
  existing: RetentionCandidate[];
  now: Date;
  upcomingKind: BackupKind;
  protectSnapshotIds?: string[];
}): RetentionPlan {
  const nowMs = input.now.getTime();
  const protect = new Set(input.protectSnapshotIds ?? []);
  const toDelete: RetentionCandidate[] = [];
  const active: RetentionCandidate[] = [];

  for (const candidate of input.existing ?? []) {
    if (!validCandidate(candidate)) continue;
    const age = nowMs - Date.parse(candidate.createdAt);
    const retentionMs =
      (candidate.kind === 'daily' ? DAILY_RETENTION_DAYS : WEEKLY_RETENTION_DAYS) * DAY_MS;
    if (age > retentionMs) toDelete.push(candidate);
    else active.push(candidate);
  }

  const oldestFirst = (a: RetentionCandidate, b: RetentionCandidate): number => {
    const byTime = Date.parse(a.createdAt) - Date.parse(b.createdAt);
    return byTime !== 0 ? byTime : a.snapshotId.localeCompare(b.snapshotId);
  };

  const trim = (kind: BackupKind, max: number): void => {
    const ofKind = active.filter((item) => item.kind === kind).sort(oldestFirst);
    let count = ofKind.length;
    for (const item of ofKind) {
      if (count <= max) break;
      if (protect.has(item.snapshotId)) continue;
      const index = active.findIndex((entry) => entry.snapshotId === item.snapshotId);
      if (index >= 0) active.splice(index, 1);
      toDelete.push(item);
      count -= 1;
    }
  };

  trim('daily', 6);
  if (input.upcomingKind === 'weekly') trim('weekly', 3);

  toDelete.sort(oldestFirst);
  const retainedBeforeUpload = [...active].sort(newestFirst);
  return { toDelete, retainedBeforeUpload };
}

export type QuotaStatus = {
  alert: boolean;
  usageBytes: number;
  plannedBytes: number;
  peakBytes: number;
};

/**
 * Alerts at >= 80% (400 MB). Fails closed when one snapshot exceeds 40 MB
 * (`OVERSIZE`) or the planned peak exceeds 480 MB (`STORAGE_QUOTA_EXCEEDED`).
 */
export function quotaStatus(input: { usageBytes: number; plannedBytes: number }): QuotaStatus {
  const { usageBytes, plannedBytes } = input;
  if (
    !Number.isFinite(usageBytes) ||
    !Number.isFinite(plannedBytes) ||
    usageBytes < 0 ||
    plannedBytes < 0
  ) {
    throw opsError('INVALID_INPUT', 'quota');
  }
  if (plannedBytes > MAX_SNAPSHOT_BYTES) throw opsError('OVERSIZE', 'snapshot');
  const peakBytes = usageBytes + plannedBytes;
  if (peakBytes > MAX_TOTAL_SNAPSHOTS * MAX_SNAPSHOT_BYTES) {
    throw opsError('STORAGE_QUOTA_EXCEEDED', 'quota');
  }
  return {
    alert: peakBytes >= QUOTA_ALERT_BYTES,
    usageBytes,
    plannedBytes,
    peakBytes,
  };
}

export async function putSnapshotIfAbsent(
  store: ArtifactStore,
  input: ArtifactPutInput,
): Promise<ArtifactPutResult> {
  return store.putIfAbsent(input);
}
