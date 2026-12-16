/**
 * The test database and its fixtures.
 *
 * One PGlite instance per test file (real Postgres, no service), the generated
 * migration applied once, then `reset` + `seed` before each test so no test can
 * see another's rows.
 *
 * This file is both the vitest `setupFiles` entry (it sets the environment) and
 * a module the tests import for `openTestDb`.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { sql } from 'drizzle-orm';
import { setDb, type Db } from '../src/db/client';
import { schema, sessions } from '../src/db/schema';
import { reset, seed, type SeedResult } from '../src/db/seed';
import { requireOwner, type OwnerSession } from '../src/foundation/auth/guard';

/** A fixed "now", so every fixture and assertion uses the same clock. */
export const NOW = new Date('2026-12-10T09:00:00.000+05:30');
export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const env = process.env as Record<string, string | undefined>;
env.NODE_ENV = env.NODE_ENV ?? 'test';
env.SESSION_SECRET = env.SESSION_SECRET ?? 'test-session-secret-0123456789abcdef';
env.TICK_SECRET = env.TICK_SECRET ?? 'test-tick-secret-0123456789abcdef';
env.APP_ORIGIN = env.APP_ORIGIN ?? 'http://127.0.0.1:3100';
env.DATA_KEY_V1 = env.DATA_KEY_V1 ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
env.DATABASE_URL = env.DATABASE_URL ?? 'postgres://unused@localhost:5432/unused';
// u4-shop: the product store is the local one in tests, and it lives where the
// fixtures wrote the file — so a route reading `productStoreFromEnv()` and a
// fixture calling `testStore()` are looking at the same directory. The default in
// `src/foundation/shop/storage.ts` is untouched.
env.PRODUCT_STORE_DIR = env.PRODUCT_STORE_DIR ?? 'test-results/product-store';
// u6-commerce: test-only payment secrets for HMAC verification. Never production secrets.
env.RAZORPAY_WEBHOOK_SECRET = env.RAZORPAY_WEBHOOK_SECRET ?? 'test-razorpay-webhook-secret-0123456789abcdef';
env.RAZORPAY_KEY_ID = env.RAZORPAY_KEY_ID ?? 'rzp_test_key_fixture';
env.RAZORPAY_KEY_SECRET = env.RAZORPAY_KEY_SECRET ?? 'test-razorpay-key-secret-fixture';

let cached: Db | null = null;
let client: PGlite | null = null;
let seedResult: SeedResult | null = null;

function migrationSql(): string {
  const dir = join(process.cwd(), 'drizzle');
  const files = readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  return files.map((file) => readFileSync(join(dir, file), 'utf8')).join('\n');
}

/** Opens (once per test file) the in-process database and applies the migration. */
export async function openTestDb(): Promise<Db> {
  if (cached) return cached;
  client = new PGlite();
  await client.waitReady;
  await client.exec(migrationSql().replaceAll('--> statement-breakpoint', '\n'));
  const db = drizzle(client, { schema }) as unknown as Db;
  setDb(db);
  cached = db;
  return db;
}

/**
 * The u2-runtime unit command (recorded by plan Step 2):
 *   npx vitest run tests/jobs tests/ledger tests/provider tests/media tests/reconcile
 *
 * Truncate, then seed. Every test starts from the same place.
 */
export async function freshDb(db: Db, now: Date = NOW): Promise<SeedResult> {
  await reset(db);
  await clearInstagramTables(db);
  await clearU2Tables(db);
  await clearContentTables(db);
  await clearBrainTables(db);
  await clearU6Tables(db);
  await clearU7Tables(db);
  seedResult = await seed(db, now);
  return seedResult;
}

/** Empties the seven u7-learning tables in FK-safe order. Test fixtures only. */
export async function clearU7Tables(db: Db): Promise<void> {
  await db.execute(
    sql`TRUNCATE TABLE
      learning_playbook_evidence, learning_experiment, learning_plan_change,
      learning_weekly_analysis, learning_playbook_entry, learning_metric_daily,
      learning_metric_fact
      RESTART IDENTITY CASCADE`,
  );
}

/** Empties the fifteen u6-commerce tables in FK-safe order. Test fixtures only. */
export async function clearU6Tables(db: Db): Promise<void> {
  await db.execute(
    sql`TRUNCATE TABLE
      commerce_fact_outbox, commerce_webhook_event, commerce_data_request,
      commerce_retention_policy, commerce_content_deal, commerce_commission_import,
      commerce_refund, commerce_delivery, commerce_sale, commerce_checkout,
      commerce_buyer, commerce_click_out, commerce_affiliate_link,
      commerce_listing, commerce_offer
      RESTART IDENTITY CASCADE`,
  );
}

/** Empties the fifteen u2-runtime tables. Test fixtures only. */
export async function clearU2Tables(db: Db): Promise<void> {
  await db.execute(
    sql`TRUNCATE TABLE
      operation_confirmation,
      delivery_grant, media_object, over_cap_authorization, operation, overage,
      ops_hold, money_exception, settlement, reservation, cap_state,
      cost_estimate, quality_evaluation, provider_config, job
      RESTART IDENTITY CASCADE`,
  );
}

/**
 * The u3-brain unit command (recorded by plan Step 2):
 *   npx vitest run tests/brain
 *
 * Empties the seven u3-brain tables. Test fixtures only.
 */
export async function clearBrainTables(db: Db): Promise<void> {
  await db.execute(
    sql`TRUNCATE TABLE
      creative_brief, decision_record, strategy, source,
      affiliate_candidate, opportunity, research_report
      RESTART IDENTITY CASCADE`,
  );
}

/**
 * Empties the seven u4-content tables. Test fixtures only.
 * Declared before the brain tables are cleared so the strategy/brief foreign
 * keys never need a cascade to reach them.
 */
export async function clearContentTables(db: Db): Promise<void> {
  await db.execute(
    sql`TRUNCATE TABLE
      "authorization", "approval", "review_item", "content_evaluation",
      "render_job", "content_item", "content_plan"
      RESTART IDENTITY CASCADE`,
  );
}

/** Empties the six u5-instagram tables. Test fixtures only. */
export async function clearInstagramTables(db: Db): Promise<void> {
  await db.execute(
    sql`TRUNCATE TABLE
      "instagram_webhook_event", "instagram_dm_message", "instagram_conversation",
      "instagram_comment", "instagram_insight_snapshot", "instagram_publication"
      RESTART IDENTITY CASCADE`,
  );
}

/** The ids the seed created, for tests that only need "an item like the seed's". */
export function seeded(): SeedResult {
  if (!seedResult) throw new Error('freshDb() must run before seeded() is read.');
  return seedResult;
}

export async function closeTestDb(): Promise<void> {
  await client?.close();
  client = null;
  cached = null;
  setDb(null);
}

/** Truncates the fact tables only, for the money and fact tests. */
export async function clearFacts(db: Db): Promise<void> {
  await db.execute(sql`TRUNCATE TABLE sales_fact, reach_snapshot, visit_fact, usage_fact, comment`);
}

/** Truncates the queue tables only, for tests that build their own items. */
export async function clearQueue(db: Db): Promise<void> {
  await db.execute(sql`TRUNCATE TABLE queue_item, decision, attempt, finding, schedule, pending_trigger, product CASCADE`);
}

/**
 * A live owner session, minted the way the app mints one: a row, then the guard.
 * Every owner-only function in the tests takes this, which is the point — a
 * handler has no way to make one.
 */
export async function ownerSession(db: Db, now: Date = NOW): Promise<OwnerSession> {
  const sessionId = `test-session-${Math.random().toString(16).slice(2)}`;
  const [row] = await db
    .insert(sessions)
    .values({
      sessionId,
      issuedAt: now,
      lastSeenAt: now,
      expiresAt: new Date(now.getTime() + 30 * DAY),
    })
    .returning();
  const owner = requireOwner(row ?? null, now);
  if (!owner.ok) throw new Error('could not mint the owner session');
  return owner.value;
}
