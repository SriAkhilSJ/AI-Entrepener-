import type { Db } from '../../src/db/client';
import { closeTestDb, openTestDb, freshDb, NOW } from '../setup';
import { resetU1 } from '../fixtures/u1';
import {
  createIntegrationScenario,
  makeModelSeam,
  makeInstagramSeam,
  makeRazorpaySeam,
  makeSchedulerSeam,
  type SkeletonSeams,
} from '../fixtures/skeleton';

export { NOW };

export async function setupSkeletonDb(): Promise<Db> {
  const db = await openTestDb();
  await freshDb(db);
  await resetU1(db);
  return db;
}

export async function teardownSkeletonDb(): Promise<void> {
  await closeTestDb();
}

export function makeSkeletonSeams(behavior: 'success' | 'failure' = 'success'): SkeletonSeams {
  const b = behavior;
  return {
    model: makeModelSeam(b),
    instagram: makeInstagramSeam(b),
    razorpay: makeRazorpaySeam(b),
    scheduler: makeSchedulerSeam(b),
  };
}

export { createIntegrationScenario };
