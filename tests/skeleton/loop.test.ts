import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Db } from '../../src/db/client';
import { NOW } from '../setup';
import { resetU1 } from '../fixtures/u1';
import {
  createIntegrationScenario,
  runSkeleton,
  makeModelSeam,
  makeInstagramSeam,
  makeRazorpaySeam,
  makeSchedulerSeam,
  type SkeletonSeams,
} from '../fixtures/skeleton';
import { setupSkeletonDb, teardownSkeletonDb, makeSkeletonSeams } from './helpers';

let db: Db;

beforeAll(async () => {
  db = await setupSkeletonDb();
});

afterAll(async () => {
  await teardownSkeletonDb();
});

describe('U1 loop skeleton — happy path', () => {
  it('runs the full loop with all seams in success mode', async () => {
    const scenario = createIntegrationScenario();
    const seams = makeSkeletonSeams('success');
    const run = await runSkeleton(scenario, seams);
    expect(run.green).toBe(true);
    expect(run.result).toBe('passed');
    expect(run.scenarioId).toBe(scenario.scenarioId);
    expect(new Date(run.completedAt).getTime()).toBeGreaterThan(new Date(run.startedAt).getTime());
  });

  it('fails the run when the model seam is in failure mode', async () => {
    const scenario = createIntegrationScenario();
    const seams: SkeletonSeams = {
      model: makeModelSeam('failure'),
      instagram: makeInstagramSeam('success'),
      razorpay: makeRazorpaySeam('success'),
      scheduler: makeSchedulerSeam('success'),
    };
    const run = await runSkeleton(scenario, seams);
    expect(run.green).toBe(false);
    expect(run.result).toBe('failed');
  });

  it('fails the run when the instagram seam is in failure mode', async () => {
    const scenario = createIntegrationScenario();
    const seams: SkeletonSeams = {
      model: makeModelSeam('success'),
      instagram: makeInstagramSeam('failure'),
      razorpay: makeRazorpaySeam('success'),
      scheduler: makeSchedulerSeam('success'),
    };
    const run = await runSkeleton(scenario, seams);
    expect(run.green).toBe(false);
  });

  it('fails the run when the razorpay seam is in failure mode', async () => {
    const scenario = createIntegrationScenario();
    const seams: SkeletonSeams = {
      model: makeModelSeam('success'),
      instagram: makeInstagramSeam('success'),
      razorpay: makeRazorpaySeam('failure'),
      scheduler: makeSchedulerSeam('success'),
    };
    const run = await runSkeleton(scenario, seams);
    expect(run.green).toBe(false);
  });

  it('fails the run when the scheduler seam is in failure mode', async () => {
    const scenario = createIntegrationScenario();
    const seams: SkeletonSeams = {
      model: makeModelSeam('success'),
      instagram: makeInstagramSeam('success'),
      razorpay: makeRazorpaySeam('success'),
      scheduler: makeSchedulerSeam('failure'),
    };
    const run = await runSkeleton(scenario, seams);
    expect(run.green).toBe(false);
  });

  it('records a SkeletonRunRecord with the fixed NOW timestamps', async () => {
    const scenario = createIntegrationScenario();
    const seams = makeSkeletonSeams('success');
    const run = await runSkeleton(scenario, seams, NOW);
    expect(run.startedAt).toBe(NOW.toISOString());
  });

  it('resets the U1 tables cleanly between runs', async () => {
    await resetU1(db);
    const scenario = createIntegrationScenario();
    const seams = makeSkeletonSeams('success');
    const run = await runSkeleton(scenario, seams);
    expect(run.green).toBe(true);
  });
});
