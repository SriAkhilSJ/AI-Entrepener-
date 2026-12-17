/**
 * Step 4 — what the database itself guarantees for u1's seven records.
 *
 * These are the assertions that would still hold if every line of application
 * code were deleted: the tables, the indexes, the unique keys, the write-once
 * audit, the frozen vocabularies. Everything the rules call "refused" is refused
 * here, at the row, not by a caller remembering to check.
 */

import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { INDEXES, UNIQUE_KEYS } from '../../src/foundation/db/indexes';
import {
  auditEntries,
  instagramConnections,
  lifecycleStates,
  ownerSessions,
  projectSettings,
  projects,
  secrets,
} from '../../src/foundation/db/schema';
import { NOW, anOwner, refusal, resetU1 } from '../fixtures/u1';

const TABLES = [
  'project',
  'project_settings',
  'lifecycle_state',
  'owner_session',
  'secret',
  'instagram_connection',
  'audit_entry',
];

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  await resetU1(db);
});

async function probe<T>(query: ReturnType<typeof sql>): Promise<T[]> {
  const result = (await db.execute(query)) as unknown as { rows: T[] };
  return result.rows;
}

/** A project row, written directly — these tests are about the table, not the repo. */
async function aRow(overrides: { name?: string; niche?: string } = {}): Promise<string> {
  const [row] = await db
    .insert(projects)
    .values({
      ownerId: anOwner(),
      name: overrides.name ?? 'Niche Notes',
      niche: overrides.niche ?? 'Personal finance',
      businessModel: 'content',
    })
    .returning();
  return row!.projectId;
}

describe('the u1 schema', () => {
  it('creates all seven records the unit owns', async () => {
    const rows = await probe<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_schema = 'public'`,
    );
    const present = new Set(rows.map((row) => row.table_name));
    for (const table of TABLES) {
      expect(present.has(table), `${table} is missing`).toBe(true);
    }
  });

  it('reaches the database with every index performance-design names', async () => {
    const rows = await probe<{ indexname: string }>(
      sql`select indexname from pg_indexes where schemaname = 'public'`,
    );
    const present = new Set(rows.map((row) => row.indexname));
    for (const index of INDEXES) {
      expect(present.has(index.name), `${index.name} is missing`).toBe(true);
    }
  });

  it('holds every unique key the rules depend on', async () => {
    const rows = await probe<{ indexname: string }>(
      sql`select indexname from pg_indexes where schemaname = 'public'`,
    );
    const present = new Set(rows.map((row) => row.indexname));
    for (const key of UNIQUE_KEYS) {
      expect(present.has(key.name), `${key.name} is missing`).toBe(true);
    }
  });

  it('refuses a second project bound to the same Instagram account (BR1.9)', async () => {
    const first = await aRow();
    const second = await aRow();
    await db.insert(instagramConnections).values({
      projectId: first,
      providerAccountId: '17841400000000000',
      username: '@niche.notes',
    });
    await expect(
      db.insert(instagramConnections).values({
        projectId: second,
        providerAccountId: '17841400000000000',
        username: '@someone.else',
      }),
    ).rejects.toThrow();
  });

  it('holds one connection row per project, and one secret per kind', async () => {
    const projectId = await aRow();
    await db.insert(instagramConnections).values({
      projectId,
      providerAccountId: '17841400000000001',
      username: '@niche.notes',
    });
    await expect(
      db.insert(instagramConnections).values({
        projectId,
        providerAccountId: '17841400000000002',
        username: '@second',
      }),
    ).rejects.toThrow();

    await db.insert(secrets).values({ projectId, kind: 'instagram_token', ciphertext: 'aXY=', keyVersion: 1 });
    await expect(
      db.insert(secrets).values({ projectId, kind: 'instagram_token', ciphertext: 'aXk=', keyVersion: 1 }),
    ).rejects.toThrow();
    // A different kind is a different credential and is allowed.
    await db.insert(secrets).values({ projectId, kind: 'payment_key', ciphertext: 'aXo=', keyVersion: 1 });
  });

  it('holds one settings row and one lifecycle row per project', async () => {
    const projectId = await aRow();
    await db.insert(projectSettings).values({ projectId });
    await expect(db.insert(projectSettings).values({ projectId })).rejects.toThrow();

    await db.insert(lifecycleStates).values({ projectId, state: 'Active', reason: '' });
    await expect(
      db.insert(lifecycleStates).values({ projectId, state: 'Paused', reason: '' }),
    ).rejects.toThrow();
  });

  it('refuses to update or delete an audit entry (BR1.11)', async () => {
    const projectId = await aRow();
    const [entry] = await db
      .insert(auditEntries)
      .values({
        projectId,
        actor: 'owner',
        action: 'project.created',
        subjectKind: 'project',
        subjectId: projectId,
        occurredAt: NOW,
      })
      .returning();

    expect(
      await refusal(
        db.update(auditEntries).set({ action: 'project.renamed' }).where(sql`${auditEntries.entryId} = ${entry!.entryId}`),
      ),
    ).toMatch(/write-once/);

    expect(
      await refusal(db.delete(auditEntries).where(sql`${auditEntries.entryId} = ${entry!.entryId}`)),
    ).toMatch(/write-once/);  });

  it('refuses to erase the audit by truncating it (BR1.11)', async () => {
    const projectId = await aRow();
    await db.insert(auditEntries).values({
      projectId,
      actor: 'owner',
      action: 'project.created',
      subjectKind: 'project',
      subjectId: projectId,
      occurredAt: NOW,
    });

    // A row-level check is not enough: TRUNCATE never fires UPDATE or DELETE
    // triggers, so the table carries a statement-level one of its own.
    expect(await refusal(db.execute(sql`TRUNCATE TABLE audit_entry`))).toMatch(/write-once/);
    expect(await refusal(db.execute(sql`TRUNCATE TABLE project CASCADE`))).toMatch(/write-once/);

    expect(await db.select().from(auditEntries)).toHaveLength(1);
    expect(await db.select().from(projects)).toHaveLength(1);
  });

  it('refuses to erase an audit entry by deleting its project', async () => {    const projectId = await aRow();
    await db.insert(auditEntries).values({
      projectId,
      actor: 'owner',
      action: 'project.created',
      subjectKind: 'project',
      subjectId: projectId,
      occurredAt: NOW,
    });
    await expect(db.delete(projects).where(sql`${projects.projectId} = ${projectId}`)).rejects.toThrow();
  });

  it('cascades a deleted project to its settings, state, secrets and connection', async () => {
    const projectId = await aRow();
    await db.insert(projectSettings).values({ projectId });
    await db.insert(lifecycleStates).values({ projectId, state: 'Active', reason: '' });
    await db.insert(secrets).values({ projectId, kind: 'provider_key', ciphertext: 'aXY=', keyVersion: 1 });
    await db.insert(instagramConnections).values({
      projectId,
      providerAccountId: '17841400000000003',
      username: '@gone',
    });

    await db.delete(projects).where(sql`${projects.projectId} = ${projectId}`);

    expect(await db.select().from(projectSettings)).toHaveLength(0);
    expect(await db.select().from(lifecycleStates)).toHaveLength(0);
    expect(await db.select().from(secrets)).toHaveLength(0);
    expect(await db.select().from(instagramConnections)).toHaveLength(0);
  });

  it('refuses a business model or lifecycle state outside the frozen vocabulary', async () => {
    const projectId = await aRow();
    await expect(
      db.execute(
        sql`insert into project (owner_id, name, niche, business_model) values (${randomUUID()}, 'x', 'y', 'creator')`,
      ),
    ).rejects.toThrow();
    await expect(
      db.insert(lifecycleStates).values({ projectId, state: 'Running' as never, reason: '' }),
    ).rejects.toThrow();
  });

  it('refuses a blank project name or niche (BR1.3)', async () => {
    expect(await refusal(aRow({ name: '   ' }))).toMatch(/project_name_check/);
    expect(await refusal(aRow({ niche: '' }))).toMatch(/project_niche_check/);
  });

  it('refuses an Error state with no reason (BR1.4)', async () => {
    const projectId = await aRow();
    expect(
      await refusal(db.insert(lifecycleStates).values({ projectId, state: 'Error', reason: '   ' })),
    ).toMatch(/lifecycle_state_error_needs_reason_check/);
    await db.insert(lifecycleStates).values({ projectId, state: 'Error', reason: 'Instagram token revoked' });
  });

  it('refuses a session that expires before it was issued', async () => {
    const issued = new Date('2026-12-10T09:00:00.000Z');
    expect(
      await refusal(
        db.insert(ownerSessions).values({
          sessionId: randomUUID(),
          ownerId: anOwner(),
          issuedAt: issued,
          expiresAt: new Date(issued.getTime() - 1),
        }),
      ),
    ).toMatch(/owner_session_expiry_after_issue_check/);
  });
});
