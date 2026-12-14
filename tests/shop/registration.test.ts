/**
 * The one handler this unit registers (u4-shop, functional-spec §1, C10, C17).
 *
 * `manufacture` is registered, called with the payload u1 sends, and a refusal is
 * an answer rather than a crashed job. A kind that already has a handler is left
 * alone, which is what lets a test keep its own stub.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { closeTestDb, freshDb, openTestDb, NOW } from '../setup';
import type { Db } from '../../src/db/client';
import { queueItems, shopProducts } from '../../src/db/schema';
import { createRegistry, hasJob, registerJob } from '../../src/foundation/clock/registry';
import { ensureShopRegistered, registerShop, setShopContextFactory, shopContext } from '../../src/foundation/shop/registration';
import { approvedListing, clearShop, testStore } from './fixtures';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearShop(db);
  setShopContextFactory(null);
});

describe('registering the handler', () => {
  it('registers exactly manufacture, and keeps a handler that is already there', () => {
    const target = createRegistry();
    registerShop(target);
    expect(hasJob(target, 'manufacture')).toBe(true);
    expect(target.jobs.size).toBe(1);
    expect([...target.jobs.keys()]).toEqual(['manufacture']);

    const own = createRegistry();
    void registerJob(own, 'manufacture', async () => ({ ok: true, value: { ok: false } }));
    const before = own.jobs.get('manufacture');
    registerShop(own);
    expect(own.jobs.get('manufacture')).toBe(before);
  });

  it('exposes the app context a test can swap', () => {
    expect(shopContext().store().kind).toBe('local');
    setShopContextFactory(() => ({ openDb: async () => db, store: testStore, now: () => NOW }));
    expect(shopContext().store().kind).toBe(testStore().kind);
    expect(shopContext().now().getTime()).toBe(NOW.getTime());
  });
});

describe('running the handler', () => {
  it('manufactures the listing the clock names, and reports ok', async () => {
    const listing = await approvedListing(db, NOW);
    setShopContextFactory(() => ({ openDb: async () => db, store: testStore, now: () => NOW }));

    const target = createRegistry();
    ensureShopRegistered(target);
    const handler = target.jobs.get('manufacture');
    expect(handler).toBeDefined();

    const result = await handler!({ queueItemId: listing.queueItemId });
    expect(result.ok && result.value.ok).toBe(true);

    const rows = await db.select().from(shopProducts).where(eq(shopProducts.listingQueueItemId, listing.queueItemId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.state).toBe('ready');
  });

  it('takes the owner’s price from the payload when it rides along', async () => {
    const listing = await approvedListing(db, NOW);
    setShopContextFactory(() => ({ openDb: async () => db, store: testStore, now: () => NOW }));

    const target = createRegistry();
    registerShop(target);
    const result = await target.jobs.get('manufacture')!({ queueItemId: listing.queueItemId, pricePaise: 49_900 });
    expect(result.ok && result.value.ok).toBe(true);

    const [row] = await db.select().from(shopProducts).where(eq(shopProducts.listingQueueItemId, listing.queueItemId));
    expect(row?.pricePaise).toBe(49_900);
    expect(row?.priceSource).toBe('owner');
  });

  it('answers a refusal as ok:false without crashing, and holds the listing', async () => {
    const listing = await approvedListing(db, NOW, { body: 'Guaranteed income in one week.' });
    setShopContextFactory(() => ({ openDb: async () => db, store: testStore, now: () => NOW }));

    const target = createRegistry();
    registerShop(target);
    const result = await target.jobs.get('manufacture')!({ queueItemId: listing.queueItemId });
    expect(result.ok && result.value.ok).toBe(false);

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, listing.queueItemId));
    expect(item?.state).toBe('held');
  });

  it('answers false for a payload with no queue item', async () => {
    setShopContextFactory(() => ({ openDb: async () => db, store: testStore, now: () => NOW }));
    const target = createRegistry();
    registerShop(target);
    const result = await target.jobs.get('manufacture')!({});
    expect(result.ok && result.value.ok).toBe(false);
  });
});
