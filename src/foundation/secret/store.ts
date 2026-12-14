/**
 * The secret store (C3, BR1.7, BR1.8).
 *
 * Four operations and no read-back of a row: `get` decrypts in memory for one
 * call, `put` seals and upserts one credential per kind per project, `remove`
 * deletes it, `list` answers metadata only. Nothing here returns a `SecretRow` to a
 * caller, which is what makes "a secret never appears in a response" a property of
 * the module rather than a habit of the routes.
 *
 * **Every entry point is owner-scoped.** Each takes `{ ownerId, projectId }` and its
 * first act is `requireOwnedProject` — the same check `ProjectRepo.get` makes. A
 * caller cannot reach another owner's credential by knowing its project id, and the
 * boundary is enforced here rather than trusted to a route, so there is one place to
 * get it wrong instead of five.
 *
 * A missing credential is `SecretMissing`, naming the kind and the Settings row
 * that fixes it — never an empty string. An empty string would be accepted by
 * every caller that expected a token, and the failure would arrive at the provider
 * instead of at the owner.
 *
 * Both writes go through `withAudit`, so the change and its one entry commit
 * together (BR1.11), and the entry names the kind only — never the value.
 */

import { and, eq } from 'drizzle-orm';

import type { Db } from '../db/client';
import { secrets, type SecretKind } from '../db/schema';
import { scope } from '../db/tenancy';
import { withAudit } from '../audit/unit-of-work';
import { requireOwnedProject } from '../project/repo';
import { keyVersionInUse, open, seal, type EnvSource, type SecretValue } from './crypto-box';

/** Whose project this is. Both parts are required: the owner is the boundary. */
export type SecretScope = { ownerId: string; projectId: string };

/** Where the owner types each kind in, in the words the console uses (BR1.7). */
export const SETTINGS_ROW: Record<SecretKind, string> = {
  instagram_token: 'Settings → Instagram connection',
  payment_key: 'Settings → Payments',
  provider_key: 'Settings → AI provider',
};

const KIND_LABEL: Record<SecretKind, string> = {
  instagram_token: 'Instagram token',
  payment_key: 'payment key',
  provider_key: 'provider key',
};

/** A credential this project does not have. */
export class SecretMissing extends Error {
  readonly code = 'SECRET_MISSING' as const;
  readonly retryable = false;
  readonly kind: SecretKind;
  readonly settingsRow: string;

  constructor(kind: SecretKind) {
    super(`This project has no ${KIND_LABEL[kind]} saved. Add it on ${SETTINGS_ROW[kind]}.`);
    this.name = 'SecretMissing';
    this.kind = kind;
    this.settingsRow = SETTINGS_ROW[kind];
  }
}

/** What a screen may see about a stored credential: never the value (BR1.8). */
export type SecretSummary = { kind: SecretKind; keyVersion: number; updatedAt: Date };

function summarise(row: { kind: SecretKind; keyVersion: number; updatedAt: Date }): SecretSummary {
  return { kind: row.kind, keyVersion: row.keyVersion, updatedAt: row.updatedAt };
}

/**
 * The one gate: the project must be this owner's, or nothing below runs. Throws
 * `ProjectNotFound` for another owner's project and `MissingProjectScope` for an
 * id that names no project at all.
 */
async function ownedScope(db: Db, owner: SecretScope) {
  const projectId = await requireOwnedProject(db, owner.ownerId, owner.projectId);
  return scope(projectId);
}

/** Every credential this project holds, as metadata only. */
export async function listSecrets(db: Db, owner: SecretScope): Promise<SecretSummary[]> {
  const guard = await ownedScope(db, owner);
  const rows = await db
    .select({ kind: secrets.kind, keyVersion: secrets.keyVersion, updatedAt: secrets.updatedAt })
    .from(secrets)
    .where(guard.where(secrets));
  return rows.map(summarise);
}

/**
 * The decrypted value, for this call only.
 *
 * `reveal()` on the result is the only way to read it, and the value is never
 * returned from a route that has one.
 */
export async function getSecret(
  db: Db,
  owner: SecretScope,
  kind: SecretKind,
  options: { source?: EnvSource } = {},
): Promise<SecretValue> {
  const guard = await ownedScope(db, owner);
  const [row] = await db
    .select()
    .from(secrets)
    .where(and(guard.where(secrets), eq(secrets.kind, kind)))
    .limit(1);
  if (!row) throw new SecretMissing(kind);
  return open({ ciphertext: row.ciphertext, keyVersion: row.keyVersion }, options);
}

/**
 * Seals and stores one credential, replacing any previous value of the same kind.
 *
 * A failed seal throws before anything is written, so the previous ciphertext
 * stays exactly as it was (functional-spec §W6 edge cases).
 */
export async function putSecret(
  db: Db,
  owner: SecretScope,
  kind: SecretKind,
  value: string,
  options: { now?: Date; source?: EnvSource } = {},
): Promise<SecretSummary> {
  const guard = await ownedScope(db, owner);
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError('A secret is a non-empty string.');
  }
  const source = options.source ?? process.env;
  const sealed = seal(value, { source, keyVersion: keyVersionInUse(source) });
  const at = options.now ?? new Date();

  return withAudit(db, async (tx, audit) => {
    const [row] = await tx
      .insert(secrets)
      .values({
        projectId: guard.projectId,
        kind,
        ciphertext: sealed.ciphertext,
        keyVersion: sealed.keyVersion,
        updatedAt: at,
      })
      .onConflictDoUpdate({
        target: [secrets.projectId, secrets.kind],
        set: { ciphertext: sealed.ciphertext, keyVersion: sealed.keyVersion, updatedAt: at },
      })
      .returning();

    if (!row) throw new Error('the secret upsert wrote no row');

    await audit({
      projectId: guard.projectId,
      actor: 'owner',
      action: 'secret.stored',
      subjectKind: 'secret',
      subjectId: kind,
      // The kind and the key version only. The value never reaches an entry.
      details: { kind, keyVersion: sealed.keyVersion },
      occurredAt: at,
    });

    return summarise(row);
  });
}

/** Deletes one credential. `false` when there was nothing to delete (no entry, no change). */
export async function removeSecret(
  db: Db,
  owner: SecretScope,
  kind: SecretKind,
  options: { now?: Date } = {},
): Promise<boolean> {
  const guard = await ownedScope(db, owner);
  const [existing] = await db
    .select({ secretId: secrets.secretId })
    .from(secrets)
    .where(and(guard.where(secrets), eq(secrets.kind, kind)))
    .limit(1);
  if (!existing) return false;

  const at = options.now ?? new Date();
  return withAudit(db, async (tx, audit) => {
    const removed = await tx
      .delete(secrets)
      .where(and(guard.where(secrets), eq(secrets.kind, kind)))
      .returning({ secretId: secrets.secretId });
    if (removed.length === 0) return false;

    await audit({
      projectId: guard.projectId,
      actor: 'owner',
      action: 'secret.deleted',
      subjectKind: 'secret',
      subjectId: kind,
      details: { kind },
      occurredAt: at,
    });
    return true;
  });
}
