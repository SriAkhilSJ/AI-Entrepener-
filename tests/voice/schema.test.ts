/**
 * The data model (u2-voice, entities.md).
 *
 * What is asserted here is what the database refuses: a second Publication for one
 * attempt, a token without an expiry, a `connected` row without a token, and a
 * state outside the three words. Those are the invariants the rest of the unit
 * leans on, so they are checked where they are enforced — in Postgres.
 */

import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { accountLinks, connectionChecks, publications } from '../../src/db/schema';
import { NOW } from '../setup';
import { clearVoice } from './helpers';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearVoice(db);
});

async function aLink(state: 'not_connected' | 'connected' | 'needs_reauthorisation' = 'connected'): Promise<string> {
  const [row] = await db
    .insert(accountLinks)
    .values({
      accountRef: 'ig-account-1',
      state,
      tokenCiphertext: state === 'not_connected' ? null : 'v1.iv.tag.cipher',
      tokenExpiresAt: state === 'not_connected' ? null : new Date(NOW.getTime() + 1000),
      createdAt: NOW,
      updatedAt: NOW,
    })
    .returning({ accountLinkId: accountLinks.accountLinkId });
  return row!.accountLinkId;
}

describe('the voice data model', () => {
  it('creates the three tables this unit owns', async () => {
    const rows = (await db.execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_schema = 'public'`,
    )) as unknown as { rows: { table_name: string }[] };
    const present = new Set(rows.rows.map((row) => row.table_name));
    for (const table of ['account_link', 'publication', 'connection_check']) {
      expect(present.has(table), `${table} is missing`).toBe(true);
    }
  });

  it('reaches the database with the index on Publication.state', async () => {
    const rows = (await db.execute<{ indexname: string }>(
      sql`select indexname from pg_indexes where schemaname = 'public' and tablename = 'publication'`,
    )) as unknown as { rows: { indexname: string }[] };
    const present = new Set(rows.rows.map((row) => row.indexname));
    expect(present.has('publication_state_attempted_idx')).toBe(true);
    expect(present.has('publication_attempt_id_unique')).toBe(true);
  });

  it('holds one publication per attempt, and a second one is refused', async () => {
    const linkId = await aLink();
    const attemptId = randomUUID();
    await db.insert(publications).values({
      queueItemId: randomUUID(),
      attemptId,
      accountLinkId: linkId,
      kind: 'post',
      state: 'pending',
      attemptedAt: NOW,
    });
    await expect(
      db.insert(publications).values({
        queueItemId: randomUUID(),
        attemptId,
        accountLinkId: linkId,
        kind: 'post',
        state: 'pending',
        attemptedAt: NOW,
      }),
    ).rejects.toThrow();
  });

  it('refuses a token without an expiry, and an expiry without a token', async () => {
    await expect(
      db.insert(accountLinks).values({
        accountRef: 'half-one',
        state: 'needs_reauthorisation',
        tokenCiphertext: 'v1.iv.tag.cipher',
        tokenExpiresAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(accountLinks).values({
        accountRef: 'half-two',
        state: 'needs_reauthorisation',
        tokenCiphertext: null,
        tokenExpiresAt: new Date(NOW.getTime() + 1000),
        createdAt: NOW,
        updatedAt: NOW,
      }),
    ).rejects.toThrow();
  });

  it('refuses a connected row with no token', async () => {
    await expect(
      db.insert(accountLinks).values({
        accountRef: 'connected-without-token',
        state: 'connected',
        tokenCiphertext: null,
        tokenExpiresAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      }),
    ).rejects.toThrow();
  });

  it('keeps the three words, and no fourth', async () => {
    const values = (await db.execute<{ enumlabel: string }>(
      sql`select e.enumlabel from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'account_link_state' order by e.enumsortorder`,
    )) as unknown as { rows: { enumlabel: string }[] };
    expect(values.rows.map((row) => row.enumlabel)).toEqual(['not_connected', 'connected', 'needs_reauthorisation']);

    await expect(
      db.execute(sql`insert into account_link (account_ref, state, created_at, updated_at) values ('x', 'expired', now(), now())`),
    ).rejects.toThrow();
  });

  it('keeps the four publication states, and refuses a fifth', async () => {
    const values = (await db.execute<{ enumlabel: string }>(
      sql`select e.enumlabel from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'publication_state' order by e.enumsortorder`,
    )) as unknown as { rows: { enumlabel: string }[] };
    expect(values.rows.map((row) => row.enumlabel)).toEqual(['pending', 'posted', 'failed', 'unknown']);

    await expect(
      db.execute(sql`insert into publication (queue_item_id, attempt_id, kind, state, attempted_at) values (gen_random_uuid(), gen_random_uuid(), 'post', 'retrying', now())`),
    ).rejects.toThrow();
  });

  it('stores a connection check against the link it belongs to', async () => {
    const linkId = await aLink();
    await db.insert(connectionChecks).values({ accountLinkId: linkId, outcome: 'ok', checkedAt: NOW });
    const [row] = await db.select().from(connectionChecks);
    expect(row?.accountLinkId).toBe(linkId);
    expect(row?.checkedAt).toBeInstanceOf(Date);
  });
});
