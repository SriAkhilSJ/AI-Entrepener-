/**
 * Step 8 — the recovery mechanism (BR1.12, BR1.13, §W8).
 *
 * The two claims: a round trip restores every record **with its identity**, and a
 * file whose checksum does not match applies nothing at all. The second is checked
 * by comparing the store before and after — "nothing applied" is a fact about the
 * rows, not about the error message.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import {
  auditEntries,
  instagramConnections,
  lifecycleStates,
  projectSettings,
  projects,
  secrets,
} from '../../src/foundation/db/schema';
import { connect } from '../../src/foundation/connection/store';
import { projectRepo } from '../../src/foundation/project/repo';
import { putSecret } from '../../src/foundation/secret/store';
import {
  SNAPSHOT_FORMAT,
  SnapshotCorrupt,
  exportSnapshot,
  importSnapshot,
} from '../../src/foundation/recovery/snapshot';
import { auditRows, anOwner, resetU1, stepClock, NOW } from '../fixtures/u1';

const KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const SOURCE = { DATA_KEY_V1: KEY };

let db: Db;
let ownerId: string;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  await resetU1(db);
  ownerId = anOwner();
});

/** A store with every kind of u1 record in it. */
async function aFullStore(): Promise<{ projectId: string }> {
  const clock = stepClock();
  const repo = projectRepo(ownerId, { db, now: clock });
  const created = await repo.create({ name: 'Niche Notes', niche: 'Personal finance', businessModel: 'content' });
  await repo.updateSettings(created.projectId, { postingCadence: 'twice_weekly', approvalSlaHours: 12 });
  await repo.setLifecycle(created.projectId, 'Active', 'the first run finished');
  await putSecret(db, { ownerId, projectId: created.projectId }, 'instagram_token', 'IGQVJYb-token', {
    source: SOURCE,
    now: clock(),
  });
  await connect(db, created.projectId, {
    providerAccountId: '17841400000000000',
    username: '@niche.notes',
    now: clock(),
  });
  return { projectId: created.projectId };
}

async function counts() {
  const [projectRows, settingsRows, stateRows, connectionRows, secretRows, entryRows] = [
    await db.select().from(projects),
    await db.select().from(projectSettings),
    await db.select().from(lifecycleStates),
    await db.select().from(instagramConnections),
    await db.select().from(secrets),
    await db.select().from(auditEntries),
  ];
  return {
    project: projectRows.length,
    settings: settingsRows.length,
    state: stateRows.length,
    connection: connectionRows.length,
    secret: secretRows.length,
    audit: entryRows.length,
  };
}

describe('export', () => {
  it('writes every project record with a checksum over exactly those bytes', async () => {
    await aFullStore();
    const snapshot = await exportSnapshot(db, NOW);

    expect(snapshot.checksum).toMatch(/^[0-9a-f]{64}$/);
    const document = JSON.parse(snapshot.payload) as { format: string; version: number; tables: Record<string, unknown[]> };
    expect(document.format).toBe(SNAPSHOT_FORMAT);
    expect(document.version).toBe(1);
    expect(document.tables['project']).toHaveLength(1);
    expect(document.tables['project_settings']).toHaveLength(1);
    expect(document.tables['lifecycle_state']).toHaveLength(1);
    expect(document.tables['instagram_connection']).toHaveLength(1);
    expect(document.tables['secret']).toHaveLength(1);
    expect((document.tables['audit_entry'] ?? []).length).toBeGreaterThan(0);
  });

  it('is deterministic: the same store produces the same checksum', async () => {
    await aFullStore();
    const first = await exportSnapshot(db, NOW);
    const second = await exportSnapshot(db, NOW);
    expect(second.checksum).toBe(first.checksum);
    expect(second.payload).toBe(first.payload);
  });

  it('carries a secret as ciphertext and never as a value (BR1.8)', async () => {
    const { projectId } = await aFullStore();
    await putSecret(db, { ownerId, projectId }, 'payment_key', 'rzp-secret-value', { source: SOURCE, now: NOW });

    const snapshot = await exportSnapshot(db, NOW);
    expect(snapshot.payload).not.toContain('IGQVJYb-token');
    expect(snapshot.payload).not.toContain('rzp-secret-value');
    expect(snapshot.payload).toContain('ciphertext');

    const document = JSON.parse(snapshot.payload) as { tables: Record<string, { keyVersion: number }[]> };
    expect(document.tables['secret']?.every((row) => row.keyVersion >= 1)).toBe(true);
  });
});

describe('import restores identity (BR1.12)', () => {
  it('restores every record after the store is emptied', async () => {
    const { projectId } = await aFullStore();
    const before = await counts();
    const snapshot = await exportSnapshot(db, NOW);

    await resetU1(db);
    expect(await counts()).toEqual({ project: 0, settings: 0, state: 0, connection: 0, secret: 0, audit: 0 });

    const result = await importSnapshot(db, snapshot, { now: NOW });
    expect(result.checksum).toBe(snapshot.checksum);

    const after = await counts();
    // +1 audit entry: the restore's own receipt (§W8 §3).
    expect(after).toEqual({ ...before, audit: before.audit + 1 });

    const [project] = await db.select().from(projects);
    expect(project?.projectId).toBe(projectId);
    expect(project?.name).toBe('Niche Notes');

    const [settings] = await db.select().from(projectSettings);
    expect(settings).toEqual(expect.objectContaining({ postingCadence: 'twice_weekly', approvalSlaHours: 12 }));

    const [state] = await db.select().from(lifecycleStates);
    expect(state?.state).toBe('Active');
    expect(state?.reason).toBe('the first run finished');

    const [connection] = await db.select().from(instagramConnections);
    expect(connection?.providerAccountId).toBe('17841400000000000');
    expect(connection?.state).toBe('Connected');

    const [secret] = await db.select().from(secrets);
    expect(secret?.kind).toBe('instagram_token');
    expect(secret?.keyVersion).toBe(1);
  });

  it('keeps the original audit entries and adds exactly one receipt', async () => {
    const { projectId } = await aFullStore();
    const before = await auditRows(db);
    const snapshot = await exportSnapshot(db, NOW);

    await resetU1(db);
    await importSnapshot(db, snapshot, { now: NOW });

    const originals = before.filter((entry) => entry.projectId === projectId);
    const restored = await auditRows(db, projectId);

    // Same entries, same identities — the receipt is portfolio-level, so it is not
    // among them.
    expect(restored.map((entry) => entry.entryId).sort()).toEqual(originals.map((entry) => entry.entryId).sort());

    const receipt = (await auditRows(db)).find((entry) => entry.action === 'snapshot.restored');
    expect(receipt).toBeDefined();
    expect(receipt?.projectId).toBeNull();
    expect((receipt?.details as { checksum: string }).checksum).toBe(snapshot.checksum);
  });

  it('is idempotent: importing the same file twice changes no identity and adds one receipt', async () => {
    const { projectId } = await aFullStore();
    const snapshot = await exportSnapshot(db, NOW);
    const before = await counts();
    const projectEntries = (await auditRows(db, projectId)).length;

    await importSnapshot(db, snapshot, { now: NOW });
    const once = await counts();
    await importSnapshot(db, snapshot, { now: NOW });
    const twice = await counts();

    expect(once).toEqual({ ...before, audit: before.audit + 1 });
    expect(twice).toEqual({ ...once, audit: once.audit + 1 });
    // The project's own history is untouched: the two receipts are portfolio-level.
    expect(await auditRows(db, projectId)).toHaveLength(projectEntries);
  });
});

describe('a corrupt file applies nothing (BR1.12)', () => {
  it('refuses a checksum that does not match, and leaves the store untouched', async () => {
    await aFullStore();
    const snapshot = await exportSnapshot(db, NOW);
    const before = await counts();

    const tampered = { ...snapshot, payload: snapshot.payload.replace('Niche Notes', 'Something Else') };
    await expect(importSnapshot(db, tampered, { now: NOW })).rejects.toBeInstanceOf(SnapshotCorrupt);

    expect(await counts()).toEqual(before);
    const [project] = await db.select().from(projects);
    expect(project?.name).toBe('Niche Notes');
  });

  it('refuses a matching-checksum file that is not a snapshot', async () => {
    const { createHash } = await import('node:crypto');
    const payload = JSON.stringify({ format: 'something.else', version: 1, tables: {} });
    const checksum = createHash('sha256').update(payload, 'utf8').digest('hex');

    await expect(importSnapshot(db, { checksum, payload }, { now: NOW })).rejects.toMatchObject({
      code: 'SNAPSHOT_CORRUPT',
    });
    expect(await counts()).toEqual({ project: 0, settings: 0, state: 0, connection: 0, secret: 0, audit: 0 });
  });

  it('refuses a file with no payload and one that is not JSON', async () => {
    await expect(importSnapshot(db, { checksum: 'x', payload: undefined as never }, { now: NOW })).rejects.toBeInstanceOf(
      SnapshotCorrupt,
    );

    const { createHash } = await import('node:crypto');
    const payload = '{not json';
    const checksum = createHash('sha256').update(payload, 'utf8').digest('hex');
    await expect(importSnapshot(db, { checksum, payload }, { now: NOW })).rejects.toBeInstanceOf(SnapshotCorrupt);
  });

  it('refuses a snapshot whose tables are missing, before writing anything', async () => {
    const { createHash } = await import('node:crypto');
    const payload = JSON.stringify({ format: SNAPSHOT_FORMAT, version: 1, tables: { project: [] } });
    const checksum = createHash('sha256').update(payload, 'utf8').digest('hex');

    await expect(importSnapshot(db, { checksum, payload }, { now: NOW })).rejects.toBeInstanceOf(SnapshotCorrupt);
    expect((await counts()).project).toBe(0);
  });

  it('rolls the whole restore back when a later list cannot be applied', async () => {
    const { projectId } = await aFullStore();
    const snapshot = await exportSnapshot(db, NOW);
    await resetU1(db);

    // A row whose enum value is not in the vocabulary fails mid-transaction, after
    // the projects have been written: the transaction must take them back out.
    const document = JSON.parse(snapshot.payload) as { tables: Record<string, unknown[]> };
    const state = (document.tables['lifecycle_state'] ?? [])[0] as Record<string, unknown>;
    state['state'] = 'Running';
    const payload = JSON.stringify(document);
    const { createHash } = await import('node:crypto');
    const checksum = createHash('sha256').update(payload, 'utf8').digest('hex');

    await expect(importSnapshot(db, { checksum, payload }, { now: NOW })).rejects.toThrow();
    expect(await counts()).toEqual({ project: 0, settings: 0, state: 0, connection: 0, secret: 0, audit: 0 });
    expect(projectId).toBeTruthy();
  });
});
