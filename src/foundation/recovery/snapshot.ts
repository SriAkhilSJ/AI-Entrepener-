/**
 * The recovery mechanism (BR1.12, BR1.13, functional-spec §W8, NFR1.5).
 *
 * Export writes every project-scoped record of this unit to one JSON document and
 * returns it with the SHA-256 of exactly those bytes. Import verifies that digest
 * **before it opens a transaction**, then restores in dependency order — project,
 * settings, state, connection, secrets, audit — so a restore either lands whole or
 * changes nothing at all.
 *
 * Three deliberate choices:
 *
 * - A snapshot carries secrets as **ciphertext plus key version**, never a
 *   decrypted value. A backup is not a place a credential becomes readable, and a
 *   restore into a server holding the same `DATA_KEY_V<n>` yields a working token.
 * - Audit entries are restored with `onConflictDoNothing`, never updated: the table
 *   refuses UPDATE, and history that is already there is never rewritten by a
 *   restore.
 * - `owner_session` is **not** in the snapshot. Sessions are live credentials, not
 *   records of the business; restoring them would resurrect a revoked login. The
 *   owner signs in again after a restore.
 *
 * This is the mechanism only. Scheduling, retention (7 daily / 4 weekly), the
 * monthly drill and the restore API are U9's C15.
 */

import { createHash } from 'node:crypto';
import { asc } from 'drizzle-orm';

import { transaction, type Db, type Tx } from '../db/client';
import {
  auditEntries,
  instagramConnections,
  lifecycleStates,
  projectSettings,
  projects,
  secrets,
  type AutonomyMode,
  type BusinessModel,
  type ConnectionState,
  type LifecycleStateValue,
  type SecretKind,
} from '../db/schema';
import { appendAudit } from '../audit/writer';
import { PLAIN_MESSAGES } from '../../shared/errors';

export const SNAPSHOT_FORMAT = 'u1-foundation.snapshot';
export const SNAPSHOT_VERSION = 1;

/** A file that does not match its own checksum, or is not a snapshot at all. */
export class SnapshotCorrupt extends Error {
  readonly code = 'SNAPSHOT_CORRUPT' as const;
  readonly retryable = false;
  readonly detail: string;

  constructor(detail: string) {
    super(`${PLAIN_MESSAGES.SNAPSHOT_CORRUPT} (${detail})`);
    this.name = 'SnapshotCorrupt';
    this.detail = detail;
  }
}

/** The payload is the file; the checksum travels beside it. */
export type U1Snapshot = { checksum: string; payload: string };

export type ImportResult = { checksum: string; restored: number };

type JsonRow = Record<string, unknown>;

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function toDate(value: unknown): Date {
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) throw new SnapshotCorrupt('a timestamp in the file is not a date');
  return date;
}

function toDateOrNull(value: unknown): Date | null {
  return value === null || value === undefined ? null : toDate(value);
}

function rows(payload: string, table: string): JsonRow[] {
  const tables = (JSON.parse(payload) as { tables?: Record<string, unknown> }).tables;
  const value = tables?.[table];
  if (!Array.isArray(value)) throw new SnapshotCorrupt(`the file has no "${table}" list`);
  return value.map((row) => {
    if (row === null || typeof row !== 'object') throw new SnapshotCorrupt(`a "${table}" row is not an object`);
    return row as JsonRow;
  });
}

/**
 * Every project-scoped record, ordered by its own key so the same store always
 * produces the same bytes (and therefore the same checksum).
 */
export async function exportSnapshot(db: Db, now: Date = new Date()): Promise<U1Snapshot> {
  const [projectRows, settingsRows, stateRows, connectionRows, secretRows, auditRows] = [
    await db.select().from(projects).orderBy(asc(projects.projectId)),
    await db.select().from(projectSettings).orderBy(asc(projectSettings.projectId)),
    await db.select().from(lifecycleStates).orderBy(asc(lifecycleStates.projectId)),
    await db.select().from(instagramConnections).orderBy(asc(instagramConnections.projectId)),
    await db.select().from(secrets).orderBy(asc(secrets.secretId)),
    await db.select().from(auditEntries).orderBy(asc(auditEntries.occurredAt), asc(auditEntries.entryId)),
  ];

  const document = {
    format: SNAPSHOT_FORMAT,
    version: SNAPSHOT_VERSION,
    exportedAt: now.toISOString(),
    tables: {
      project: projectRows,
      project_settings: settingsRows,
      lifecycle_state: stateRows,
      instagram_connection: connectionRows,
      secret: secretRows,
      audit_entry: auditRows,
    },
  };

  const payload = JSON.stringify(document);
  return { checksum: sha256(payload), payload };
}

/**
 * Verifies the file and restores it, or throws having written nothing.
 *
 * The checksum is checked first and the JSON is parsed before the transaction
 * opens, so a corrupt file never reaches the database. Inside the transaction any
 * failure rolls the whole restore back (BR1.12: "the import fails and the store is
 * left untouched").
 */
export async function importSnapshot(
  db: Db,
  snapshot: U1Snapshot,
  options: { now?: Date } = {},
): Promise<ImportResult> {
  if (snapshot === null || typeof snapshot !== 'object' || typeof snapshot.payload !== 'string') {
    throw new SnapshotCorrupt('the snapshot has no payload');
  }
  if (typeof snapshot.checksum !== 'string' || snapshot.checksum !== sha256(snapshot.payload)) {
    throw new SnapshotCorrupt('the checksum does not match the file');
  }

  let head: { format?: unknown; version?: unknown };
  try {
    head = JSON.parse(snapshot.payload) as { format?: unknown; version?: unknown };
  } catch {
    throw new SnapshotCorrupt('the file is not JSON');
  }
  if (head.format !== SNAPSHOT_FORMAT) throw new SnapshotCorrupt('this is not a u1 snapshot');
  if (head.version !== SNAPSHOT_VERSION) throw new SnapshotCorrupt(`version ${String(head.version)} is not supported`);

  // Read every list up front, so a missing table is refused before any write.
  const projectRowsIn = rows(snapshot.payload, 'project');
  const settingsRowsIn = rows(snapshot.payload, 'project_settings');
  const stateRowsIn = rows(snapshot.payload, 'lifecycle_state');
  const connectionRowsIn = rows(snapshot.payload, 'instagram_connection');
  const secretRowsIn = rows(snapshot.payload, 'secret');
  const auditRowsIn = rows(snapshot.payload, 'audit_entry');
  const at = options.now ?? new Date();

  return transaction(async (tx: Tx) => {
    let restored = 0;

    for (const row of projectRowsIn) {
      await tx
        .insert(projects)
        .values({
          projectId: String(row['projectId']),
          ownerId: String(row['ownerId']),
          name: String(row['name']),
          niche: String(row['niche']),
          businessModel: String(row['businessModel']) as BusinessModel,
          autonomyMode: String(row['autonomyMode']) as AutonomyMode,
          createdAt: toDate(row['createdAt']),
          updatedAt: toDate(row['updatedAt']),
        })
        .onConflictDoUpdate({
          target: projects.projectId,
          set: {
            ownerId: String(row['ownerId']),
            name: String(row['name']),
            niche: String(row['niche']),
            businessModel: String(row['businessModel']) as BusinessModel,
            autonomyMode: String(row['autonomyMode']) as AutonomyMode,
            updatedAt: toDate(row['updatedAt']),
          },
        });
      restored += 1;
    }

    for (const row of settingsRowsIn) {
      await tx
        .insert(projectSettings)
        .values({
          projectId: String(row['projectId']),
          postingCadence: String(row['postingCadence']),
          approvalSlaHours: Number(row['approvalSlaHours']),
          updatedAt: toDate(row['updatedAt']),
        })
        .onConflictDoUpdate({
          target: projectSettings.projectId,
          set: {
            postingCadence: String(row['postingCadence']),
            approvalSlaHours: Number(row['approvalSlaHours']),
            updatedAt: toDate(row['updatedAt']),
          },
        });
      restored += 1;
    }

    for (const row of stateRowsIn) {
      await tx
        .insert(lifecycleStates)
        .values({
          projectId: String(row['projectId']),
          state: String(row['state']) as LifecycleStateValue,
          reason: String(row['reason'] ?? ''),
          changedAt: toDate(row['changedAt']),
        })
        .onConflictDoUpdate({
          target: lifecycleStates.projectId,
          set: {
            state: String(row['state']) as LifecycleStateValue,
            reason: String(row['reason'] ?? ''),
            changedAt: toDate(row['changedAt']),
          },
        });
      restored += 1;
    }

    for (const row of connectionRowsIn) {
      const connectedAt = toDateOrNull(row['connectedAt']);
      const lastCheckedAt = toDateOrNull(row['lastCheckedAt']);
      await tx
        .insert(instagramConnections)
        .values({
          projectId: String(row['projectId']),
          providerAccountId: String(row['providerAccountId']),
          username: String(row['username']),
          state: String(row['state']) as ConnectionState,
          connectedAt,
          lastCheckedAt,
        })
        .onConflictDoUpdate({
          target: instagramConnections.projectId,
          set: {
            providerAccountId: String(row['providerAccountId']),
            username: String(row['username']),
            state: String(row['state']) as ConnectionState,
            connectedAt,
            lastCheckedAt,
          },
        });
      restored += 1;
    }

    for (const row of secretRowsIn) {
      // One credential per kind per project is the schema's unique key, so a
      // restore replaces the value for a kind and keeps the live row's id.
      await tx
        .insert(secrets)
        .values({
          secretId: String(row['secretId']),
          projectId: String(row['projectId']),
          kind: String(row['kind']) as SecretKind,
          ciphertext: String(row['ciphertext']),
          keyVersion: Number(row['keyVersion']),
          updatedAt: toDate(row['updatedAt']),
        })
        .onConflictDoUpdate({
          target: [secrets.projectId, secrets.kind],
          set: {
            ciphertext: String(row['ciphertext']),
            keyVersion: Number(row['keyVersion']),
            updatedAt: toDate(row['updatedAt']),
          },
        });
      restored += 1;
    }

    for (const row of auditRowsIn) {
      // Never updated: an entry already in the store is left exactly as it is.
      await tx
        .insert(auditEntries)
        .values({
          entryId: String(row['entryId']),
          projectId: row['projectId'] === null || row['projectId'] === undefined ? null : String(row['projectId']),
          actor: String(row['actor']) as 'owner' | 'system' | 'worker',
          action: String(row['action']),
          subjectKind: String(row['subjectKind']),
          subjectId: String(row['subjectId']),
          details: (row['details'] ?? null) as Record<string, unknown> | null,
          occurredAt: toDate(row['occurredAt']),
        })
        .onConflictDoNothing();
      restored += 1;
    }

    // BR1.13: the restore itself is recorded, naming the snapshot it applied.
    await appendAudit(tx, {
      projectId: null,
      actor: 'owner',
      action: 'snapshot.restored',
      subjectKind: 'snapshot',
      subjectId: snapshot.checksum.slice(0, 16),
      details: { checksum: snapshot.checksum, restored },
      occurredAt: at,
    });

    return { checksum: snapshot.checksum, restored };
  }, db);
}
