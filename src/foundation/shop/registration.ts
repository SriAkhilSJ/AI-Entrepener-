/**
 * What this unit registers with u1's Conductor (u4-shop, functional-spec §1).
 *
 * Exactly one handler: `manufacture`. Nothing else — `run` and `missed_run` are
 * u3's, `publish` and `read` are u2's, and registering them here would be this
 * unit claiming work it does not do.
 *
 * Registration is a no-op for a kind that already has a handler, so a test keeps
 * its own stub and the app still gets the real one when nothing is set. That is
 * also what lets the app ship without this unit: with nothing registered, the
 * clock reports "that part isn't ready yet" and nothing is manufactured.
 */

import { openDb } from '../../db/client';
import { ok, type Result } from '../../shared/result';
import { hasJob, registerJob, registry, type JobHandler, type Registry } from '../clock/registry';
import { manufacture } from './manufacture';
import { productStoreFromEnv, type ProductStore } from './storage';

export type ShopContext = {
  openDb: typeof openDb;
  /** Swapped in tests for the local directory; production reads the private bucket. */
  store: () => ProductStore;
  now: () => Date;
};

export function buildShopContext(): ShopContext {
  return {
    openDb,
    store: () => productStoreFromEnv(),
    now: () => new Date(),
  };
}

/**
 * The one seam a test uses to swap the store. A setter rather than an import-time
 * branch, so the production path carries no test code.
 */
let contextFactory: (() => ShopContext) | null = null;

export function setShopContextFactory(factory: (() => ShopContext) | null): void {
  contextFactory = factory;
}

export function shopContext(): ShopContext {
  return contextFactory === null ? buildShopContext() : contextFactory();
}

/** u1 calls this with `{ queueItemId, … }`; the owner's price rides along when they typed one. */
export function createManufactureHandler(context: ShopContext = shopContext()): JobHandler {
  return async (payload): Promise<Result<{ ok: boolean }>> => {
    const queueItemId = typeof payload.queueItemId === 'string' ? payload.queueItemId : '';
    if (queueItemId === '') return ok({ ok: false });

    const db = await context.openDb();
    const ownerPricePaise =
      typeof payload.pricePaise === 'number'
        ? payload.pricePaise
        : typeof payload.ownerPricePaise === 'number'
          ? payload.ownerPricePaise
          : null;

    const result = await manufacture(
      db,
      { queueItemId, ownerPricePaise },
      { store: context.store(), now: context.now() },
    );

    // A refusal is an answer, not a failure of the handler: the listing is held
    // and the clock must not treat it as a crashed job to retry.
    if (!result.ok) return ok({ ok: false });
    return ok({ ok: result.value.state === 'ready' || result.value.state === 'already' });
  };
}

export function registerShop(target: Registry, context?: ShopContext): void {
  if (!hasJob(target, 'manufacture')) {
    registerJob(target, 'manufacture', createManufactureHandler(context ?? shopContext()));
  }
}

/** Registers on the app's registry. Safe to call on every tick. */
export function ensureShopRegistered(target: Registry = registry(), context?: ShopContext): void {
  registerShop(target, context);
}
