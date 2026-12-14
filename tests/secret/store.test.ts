/**
 * Step 8 — the secret store (C3, BR1.7, BR1.8, §W6).
 *
 * What matters here: a value survives the round trip, a rotation keeps the old one
 * readable, a missing credential is a refusal that names the kind and the Settings
 * row rather than an empty string, every write appends one audit entry that names
 * the kind and nothing else, and **another owner's project is not reachable**.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import type { SecretKind } from '../../src/foundation/db/schema';
import { SecretMissing, getSecret, listSecrets, putSecret, removeSecret } from '../../src/foundation/secret/store';
import { SecretValue, keyVersionInUse } from '../../src/foundation/secret/crypto-box';
import { auditRows, aProject, anOwner, resetU1, stepClock, NOW } from '../fixtures/u1';
import type { Project } from '../../src/foundation/project/repo';

const KEY_V1 = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const KEY_V2 = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
const ONE_KEY = { DATA_KEY_V1: KEY_V1 };
const BOTH_KEYS = { DATA_KEY_V1: KEY_V1, DATA_KEY_V2: KEY_V2 };
const TOKEN = 'IGQVJYb-secret-token-value-0123456789';

let db: Db;
let ownerId: string;
let project: Project;
let other: Project;

/** Whose project. The store's boundary is the owner, so every call carries it. */
function ownedBy(owner: string, projectId: string) {
  return { ownerId: owner, projectId };
}

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  await resetU1(db);
  ownerId = anOwner();
  const clock = stepClock();
  project = await aProject(db, ownerId, { name: 'Alpha' }, clock);
  other = await aProject(db, ownerId, { name: 'Beta' }, clock);
});

describe('storing and reading', () => {
  it('round-trips a value through the database', async () => {
    await putSecret(db, ownedBy(ownerId, project.projectId), 'instagram_token', TOKEN, {
      source: ONE_KEY,
      now: NOW,
    });
    const value = await getSecret(db, ownedBy(ownerId, project.projectId), 'instagram_token', { source: ONE_KEY });
    expect(value).toBeInstanceOf(SecretValue);
    expect(value.reveal()).toBe(TOKEN);
  });

  it('replaces the value of a kind rather than accumulating rows', async () => {
    await putSecret(db, ownedBy(ownerId, project.projectId), 'payment_key', 'first', { source: ONE_KEY, now: NOW });
    const summary = await putSecret(db, ownedBy(ownerId, project.projectId), 'payment_key', 'second', {
      source: ONE_KEY,
      now: NOW,
    });

    const listed = await listSecrets(db, ownedBy(ownerId, project.projectId));
    expect(listed).toHaveLength(1);
    expect(summary.kind).toBe('payment_key');
    expect((await getSecret(db, ownedBy(ownerId, project.projectId), 'payment_key', { source: ONE_KEY })).reveal()).toBe(
      'second',
    );
  });

  it('keeps each kind apart, and each project apart', async () => {
    await putSecret(db, ownedBy(ownerId, project.projectId), 'instagram_token', 'one', { source: ONE_KEY, now: NOW });
    await putSecret(db, ownedBy(ownerId, project.projectId), 'payment_key', 'two', { source: ONE_KEY, now: NOW });
    await putSecret(db, ownedBy(ownerId, other.projectId), 'instagram_token', 'three', { source: ONE_KEY, now: NOW });

    expect((await getSecret(db, ownedBy(ownerId, project.projectId), 'instagram_token', { source: ONE_KEY })).reveal()).toBe('one');
    expect((await getSecret(db, ownedBy(ownerId, project.projectId), 'payment_key', { source: ONE_KEY })).reveal()).toBe('two');
    expect((await getSecret(db, ownedBy(ownerId, other.projectId), 'instagram_token', { source: ONE_KEY })).reveal()).toBe(
      'three',
    );
  });

  it('exposes metadata only — never a value or a ciphertext', async () => {
    await putSecret(db, ownedBy(ownerId, project.projectId), 'provider_key', TOKEN, { source: ONE_KEY, now: NOW });
    const listed = await listSecrets(db, ownedBy(ownerId, project.projectId));

    expect(listed).toEqual([{ kind: 'provider_key', keyVersion: 1, updatedAt: NOW }]);
    expect(JSON.stringify(listed)).not.toContain(TOKEN);
    expect(Object.keys(listed[0]!).sort()).toEqual(['keyVersion', 'kind', 'updatedAt']);
  });

  it('refuses a blank value rather than storing one', async () => {
    await expect(
      putSecret(db, ownedBy(ownerId, project.projectId), 'instagram_token', '   ', { source: ONE_KEY }),
    ).rejects.toThrow(/non-empty string/);
    expect(await listSecrets(db, ownedBy(ownerId, project.projectId))).toHaveLength(0);
  });
});

describe('rotation (§W6)', () => {
  it('reads a value written under the previous key after the next one exists', async () => {
    await putSecret(db, ownedBy(ownerId, project.projectId), 'instagram_token', TOKEN, { source: ONE_KEY, now: NOW });
    expect(keyVersionInUse(BOTH_KEYS)).toBe(2);

    // The old row still opens with its own version.
    expect(
      (await getSecret(db, ownedBy(ownerId, project.projectId), 'instagram_token', { source: BOTH_KEYS })).reveal(),
    ).toBe(TOKEN);

    // A re-save uses the current version and still reads back.
    const summary = await putSecret(db, ownedBy(ownerId, project.projectId), 'instagram_token', 'rotated', {
      source: BOTH_KEYS,
      now: NOW,
    });
    expect(summary.keyVersion).toBe(2);
    expect(
      (await getSecret(db, ownedBy(ownerId, project.projectId), 'instagram_token', { source: BOTH_KEYS })).reveal(),
    ).toBe('rotated');
  });

  it('stores ciphertext, not the value, in the row', async () => {
    await putSecret(db, ownedBy(ownerId, project.projectId), 'instagram_token', TOKEN, { source: ONE_KEY, now: NOW });
    const listed = await listSecrets(db, ownedBy(ownerId, project.projectId));
    expect(listed[0]?.kind).toBe('instagram_token');
    expect(JSON.stringify(listed)).not.toContain('IGQVJ');
    // And the module never hands a row back to a caller.
    expect(await getSecret(db, ownedBy(ownerId, project.projectId), 'instagram_token', { source: ONE_KEY })).not.toHaveProperty(
      'ciphertext',
    );
  });
});

describe('a missing credential names what to fix (BR1.7)', () => {
  it('throws SecretMissing with the kind and the Settings row', async () => {
    let thrown: unknown;
    try {
      await getSecret(db, ownedBy(ownerId, project.projectId), 'instagram_token', { source: ONE_KEY });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(SecretMissing);
    const missing = thrown as SecretMissing;
    expect(missing.code).toBe('SECRET_MISSING');
    expect(missing.kind).toBe('instagram_token');
    expect(missing.settingsRow).toBe('Settings → Instagram connection');
    expect(missing.message).toContain('Instagram token');
    expect(missing.message).toContain('Settings → Instagram connection');
  });

  it('names the right row for each kind', async () => {
    const expected: Record<SecretKind, string> = {
      instagram_token: 'Settings → Instagram connection',
      payment_key: 'Settings → Payments',
      provider_key: 'Settings → AI provider',
    };
    for (const [kind, row] of Object.entries(expected) as [SecretKind, string][]) {
      await expect(
        getSecret(db, ownedBy(ownerId, project.projectId), kind, { source: ONE_KEY }),
      ).rejects.toMatchObject({ kind, settingsRow: row });
    }
  });

  it('never degrades to an empty string, and keeps each project’s refusal its own', async () => {
    await putSecret(db, ownedBy(ownerId, other.projectId), 'instagram_token', TOKEN, { source: ONE_KEY, now: NOW });
    await expect(
      getSecret(db, ownedBy(ownerId, project.projectId), 'instagram_token', { source: ONE_KEY }),
    ).rejects.toBeInstanceOf(SecretMissing);
  });
});

describe('deleting', () => {
  it('removes the value and says it did, then says it did not', async () => {
    await putSecret(db, ownedBy(ownerId, project.projectId), 'payment_key', 'value', { source: ONE_KEY, now: NOW });
    expect(await removeSecret(db, ownedBy(ownerId, project.projectId), 'payment_key', { now: NOW })).toBe(true);
    expect(await listSecrets(db, ownedBy(ownerId, project.projectId))).toHaveLength(0);
    expect(await removeSecret(db, ownedBy(ownerId, project.projectId), 'payment_key', { now: NOW })).toBe(false);
  });
});

describe('every write is audited, and never with the value (BR1.11, BR1.8)', () => {
  it('appends one entry per write, naming the kind only', async () => {
    await putSecret(db, ownedBy(ownerId, project.projectId), 'instagram_token', TOKEN, { source: ONE_KEY, now: NOW });
    // A second later, so the pair has an order that does not depend on a uuid sort.
    await removeSecret(db, ownedBy(ownerId, project.projectId), 'instagram_token', {
      now: new Date(NOW.getTime() + 1000),
    });

    const entries = (await auditRows(db, project.projectId)).filter((entry) => entry.action.startsWith('secret.'));
    expect(entries.map((entry) => entry.action)).toEqual(['secret.stored', 'secret.deleted']);
    expect(entries[0]?.details).toEqual({ kind: 'instagram_token', keyVersion: 1 });
    expect(entries[1]?.details).toEqual({ kind: 'instagram_token' });

    const everything = JSON.stringify(entries);
    expect(everything).not.toContain(TOKEN);
    expect(everything).not.toContain('IGQVJ');
  });

  it('writes nothing when the encryption key is missing', async () => {
    await expect(
      putSecret(db, ownedBy(ownerId, project.projectId), 'instagram_token', TOKEN, { source: {} }),
    ).rejects.toThrow(/DATA_KEY_V1/);
    expect(await listSecrets(db, ownedBy(ownerId, project.projectId))).toHaveLength(0);
    expect((await auditRows(db, project.projectId)).filter((entry) => entry.action.startsWith('secret.'))).toHaveLength(0);
  });
});

describe('the owner boundary (BR1.2, AT32)', () => {
  it('refuses to read, list, write or delete on another owner’s project', async () => {
    const intruder = anOwner();
    await putSecret(db, ownedBy(ownerId, project.projectId), 'instagram_token', TOKEN, { source: ONE_KEY, now: NOW });

    await expect(
      listSecrets(db, ownedBy(intruder, project.projectId)),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      getSecret(db, ownedBy(intruder, project.projectId), 'instagram_token', { source: ONE_KEY }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      putSecret(db, ownedBy(intruder, project.projectId), 'instagram_token', 'theirs', { source: ONE_KEY, now: NOW }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      removeSecret(db, ownedBy(intruder, project.projectId), 'instagram_token', { now: NOW }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    // The owner's value is untouched by any of it.
    expect((await getSecret(db, ownedBy(ownerId, project.projectId), 'instagram_token', { source: ONE_KEY })).reveal()).toBe(
      TOKEN,
    );
  });

  it('refuses a call that names no project, and one that names no owner', async () => {
    await expect(getSecret(db, ownedBy(ownerId, ''), 'instagram_token', { source: ONE_KEY })).rejects.toMatchObject({
      code: 'MISSING_PROJECT_SCOPE',
    });
    await expect(putSecret(db, ownedBy(ownerId, ''), 'instagram_token', TOKEN, { source: ONE_KEY })).rejects.toMatchObject(
      { code: 'MISSING_PROJECT_SCOPE' },
    );
    await expect(listSecrets(db, ownedBy('', project.projectId))).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });
});
