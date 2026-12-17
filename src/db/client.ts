/**
 * One database handle, two engines.
 *
 * Production: a pooled `pg` connection to the Postgres in `DATABASE_URL`.
 * Tests and the e2e build: PGlite, real Postgres compiled to WASM, so the
 * suite needs no service and no credentials. Both speak the same generated SQL,
 * because `schema.ts` uses nothing the two do not share.
 *
 * `setDb` is the one testing seam: it swaps the handle without a branch in any
 * query. Nothing else in the codebase knows which engine it is talking to.
 */

import { drizzle as drizzleNode } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { Pool } from 'pg';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from './schema';
import { optionalEnv } from '../shared/env';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
/** A transaction handle is structurally a `Db`; nothing here needs the difference. */
export type Tx = Db;

type Holder = {
  db: Db | null;
  pool: Pool | null;
  engine: 'postgres' | 'pglite' | null;
  opening: Promise<Db> | null;
};

const GLOBAL_KEY = '__ai_founder_db__';

function holder(): Holder {
  const store = globalThis as unknown as Record<string, Holder | undefined>;
  const existing = store[GLOBAL_KEY];
  if (existing) return existing;
  const created: Holder = { db: null, pool: null, engine: null, opening: null };
  store[GLOBAL_KEY] = created;
  return created;
}

/** Injection point for the test suite and the e2e build. */
export function setDb(db: Db | null): void {
  const box = holder();
  box.db = db;
  box.opening = null;
  if (db === null) box.engine = null;
}

export function dbEngine(): 'postgres' | 'pglite' | null {
  return holder().engine;
}

function migrationSql(): string {
  const dir = join(process.cwd(), 'drizzle');
  if (!existsSync(dir)) return '';
  const files = readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  return files
    .map((file) => readFileSync(join(dir, file), 'utf8'))
    .join('\n');
}

/** Applies the generated migration to PGlite (tests and the e2e build only). */
export async function migratePglite(client: {
  exec: (sql: string) => Promise<unknown>;
}): Promise<void> {
  const sql = migrationSql().replaceAll('--> statement-breakpoint', '\n');
  if (sql.trim() === '') return;
  await client.exec(sql);
}

async function createPgliteDb(): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const dataDir = process.env.PGLITE_DATA_DIR;
  const client = dataDir ? new PGlite(dataDir) : new PGlite();
  await client.waitReady;
  await migratePglite(client);
  const db = drizzlePglite(client, { schema }) as unknown as Db;
  const seedOnBoot = optionalEnv('SEED_ON_BOOT', '0') === '1';
  const consoleTimingFixture =
    process.env.CONSOLE_TIMING_FIXTURE === '1' && process.env.SEED_CONSOLE_FIXTURE === '1';
  if (seedOnBoot && (process.env.NODE_ENV !== 'production' || consoleTimingFixture)) {
    const { seed } = await import('./seed');
    await seed(db);
  }
  return db;
}

function createPostgresDb(): Db {
  // `statement_timeout` is u1's backstop (performance-design NFR1.1–1.5 budget
  // every call far below 5 s). It is set on the pool, so every statement from
  // every unit carries it without a `SET` per query.
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4, statement_timeout: 5_000 });
  holder().pool = pool;
  return drizzleNode(pool, { schema }) as unknown as Db;
}

/** The app's handle. Throws only when the environment itself is unconfigured. */
export function getDb(): Db {
  const box = holder();
  if (box.db) return box.db;
  const engine = optionalEnv('DATABASE_DRIVER', 'postgres');
  if (engine === 'pglite') {
    throw new Error('The pglite handle is created asynchronously; call openDb() first.');
  }
  box.db = createPostgresDb();
  box.engine = 'postgres';
  return box.db;
}

/** Async open, used by the routes and by the e2e build. Safe under concurrent first requests. */
export async function openDb(): Promise<Db> {
  const box = holder();
  if (box.db) return box.db;
  if (box.opening) return box.opening;

  const engine = optionalEnv('DATABASE_DRIVER', 'postgres');
  box.opening =
    engine === 'pglite'
      ? createPgliteDb().then((db) => {
          box.db = db;
          box.engine = 'pglite';
          box.opening = null;
          return db;
        })
      : Promise.resolve(createPostgresDb()).then((db) => {
          box.db = db;
          box.engine = 'postgres';
          box.opening = null;
          return db;
        });

  return box.opening;
}

export async function closeDb(): Promise<void> {
  const box = holder();
  await box.pool?.end();
  box.pool = null;
  box.db = null;
  box.engine = null;
}

/** One transaction, one unit of database work (performance-design: transaction scope). */
export async function withTransaction<T>(db: Db, work: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => work(tx as unknown as Tx));
}
