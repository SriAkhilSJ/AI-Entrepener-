import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { INDEXES } from '../../src/db/indexes';
import {
  attempts,
  comments,
  decisions,
  queueItems,
  salesFacts,
  schedules,
  sessions,
} from '../../src/db/schema';

const TABLES = [
  'account',
  'activity_entry',
  'attempt',
  'comment',
  'decision',
  'finding',
  'heartbeat',
  'pending_trigger',
  'product',
  'queue_item',
  'rate_limit',
  'reach_snapshot',
  'sales_fact',
  'schedule',
  'session',
  'usage_fact',
  'visit_fact',
  'workspace_settings',
];

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  await freshDb(db);
});

describe('the schema', () => {
  it('creates every table the unit names', async () => {
    const rows = (await db.execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_schema = 'public'`,
    )) as unknown as { rows: { table_name: string }[] };
    const present = new Set(rows.rows.map((row) => row.table_name));
    for (const table of TABLES) {
      expect(present.has(table), `${table} is missing`).toBe(true);
    }
  });

  it('reaches the database with every index performance-design names', async () => {
    const rows = (await db.execute<{ indexname: string }>(
      sql`select indexname from pg_indexes where schemaname = 'public'`,
    )) as unknown as { rows: { indexname: string }[] };
    const present = new Set(rows.rows.map((row) => row.indexname));
    for (const index of INDEXES) {
      expect(present.has(index.name), `${index.name} is missing`).toBe(true);
    }
  });

  it('holds one schedule per item', async () => {
    const [item] = await db
      .insert(queueItems)
      .values({ kind: 'post', body: 'one', imageRef: 'r2://one.png' })
      .returning();
    await db.insert(schedules).values({
      queueItemId: item!.queueItemId,
      kind: 'publish',
      at: new Date(),
    });
    await expect(
      db.insert(schedules).values({ queueItemId: item!.queueItemId, kind: 'publish', at: new Date() }),
    ).rejects.toThrow();
  });

  it('holds one fact per eventId, on every fact kind', async () => {
    await db.insert(comments).values({
      eventId: 'evt-1',
      platformCommentId: 'c-1',
      postRef: 'post-1',
      author: '@a',
      body: 'hello',
      seenAt: new Date(),
    });
    await expect(
      db.insert(comments).values({
        eventId: 'evt-1',
        platformCommentId: 'c-1',
        postRef: 'post-1',
        author: '@a',
        body: 'hello again',
        seenAt: new Date(),
      }),
    ).rejects.toThrow();

    await db.insert(salesFacts).values({ eventId: 'sale-evt-1', amount: 100, kind: 'click_out', at: new Date() });
    await expect(
      db.insert(salesFacts).values({ eventId: 'sale-evt-1', amount: 100, kind: 'click_out', at: new Date() }),
    ).rejects.toThrow();
  });

  it('holds one open attempt per item, and allows a closed one beside it', async () => {
    const [item] = await db.insert(queueItems).values({ kind: 'post', body: 'one' }).returning();
    await db.insert(attempts).values({ queueItemId: item!.queueItemId, startedAt: new Date(), state: 'open' });
    await expect(
      db.insert(attempts).values({ queueItemId: item!.queueItemId, startedAt: new Date(), state: 'open' }),
    ).rejects.toThrow();
    await db.insert(attempts).values({ queueItemId: item!.queueItemId, startedAt: new Date(), state: 'closed' });
  });

  it('cascades a deleted item to its decisions and attempts', async () => {
    const [item] = await db.insert(queueItems).values({ kind: 'post', body: 'one' }).returning();
    const itemId = item!.queueItemId;
    await db.insert(decisions).values({ queueItemId: itemId, action: 'enqueue', actor: 'ai', decidedAt: new Date() });
    await db.insert(attempts).values({ queueItemId: itemId, startedAt: new Date(), state: 'closed' });

    await db.execute(sql`delete from queue_item where queue_item_id = ${itemId}`);

    const leftDecisions = await db.select().from(decisions);
    const leftAttempts = await db.select().from(attempts);
    expect(leftDecisions.filter((row) => row.queueItemId === itemId)).toHaveLength(0);
    expect(leftAttempts.filter((row) => row.queueItemId === itemId)).toHaveLength(0);
  });

  it('refuses a state or kind outside its enum', async () => {
    await expect(
      db.execute(sql`insert into queue_item (kind, state, body) values ('article', 'waiting', 'x')`),
    ).rejects.toThrow();
    await expect(
      db.execute(sql`insert into queue_item (kind, state, body) values ('post', 'queued', 'x')`),
    ).rejects.toThrow();
  });

  it('stores a session with its expiry as a timestamp', async () => {
    const now = new Date('2026-12-10T00:00:00.000Z');
    const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    await db.insert(sessions).values({
      sessionId: randomUUID(),
      issuedAt: now,
      lastSeenAt: now,
      expiresAt: expires,
    });
    const [row] = await db.select().from(sessions);
    expect(row?.expiresAt).toBeInstanceOf(Date);
    expect(row?.expiresAt.getTime()).toBe(expires.getTime());
  });
});
