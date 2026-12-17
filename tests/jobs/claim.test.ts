import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { enqueue, listJobs } from '../../src/foundation/jobs/store';
import { DEFAULT_LEASE_MS, claimNext } from '../../src/foundation/jobs/runner';
import { MINUTE_MS, NOW, PROJECT_A, seedU2 } from '../fixtures/u2';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await seedU2(db);
});

function makeClock(start: Date = NOW) {
  let current = new Date(start.getTime());
  return {
    now: () => new Date(current.getTime()),
    advance: (ms: number) => {
      current = new Date(current.getTime() + ms);
    },
  };
}

describe('job claim', () => {
  it('leases a job to one worker and a second worker gets nothing', async () => {
    const clock = makeClock();
    const job = await enqueue(db, PROJECT_A, { kind: 'publish', payload: { postId: 'p-1' } }, { now: clock.now });

    const first = await claimNext(db, { now: clock.now, leaseMs: 2 * MINUTE_MS });
    expect(first).not.toBeNull();
    expect(first!.jobId).toBe(job.jobId);
    expect(first!.status).toBe('running');
    expect(first!.attempt).toBe(1);
    expect(first!.startedAt).toBe(NOW.toISOString());
    expect(first!.leasedUntil).toBe(new Date(NOW.getTime() + 2 * MINUTE_MS).toISOString());

    const second = await claimNext(db, { now: clock.now, leaseMs: 2 * MINUTE_MS });
    expect(second).toBeNull();
  });

  it('two workers racing for one job: exactly one claims it', async () => {
    const clock = makeClock();
    await enqueue(db, PROJECT_A, { kind: 'publish' }, { now: clock.now });

    const results = await Promise.all([
      claimNext(db, { now: clock.now }),
      claimNext(db, { now: clock.now }),
    ]);
    const claimed = results.filter((entry) => entry !== null);
    expect(claimed).toHaveLength(1);
    expect(results.filter((entry) => entry === null)).toHaveLength(1);

    // A third worker still cannot take the leased job.
    expect(await claimNext(db, { now: clock.now })).toBeNull();
  });

  it('an expired lease returns the job to a worker', async () => {
    const clock = makeClock();
    await enqueue(db, PROJECT_A, { kind: 'publish' }, { now: clock.now });

    const first = await claimNext(db, { now: clock.now, leaseMs: MINUTE_MS });
    expect(first).not.toBeNull();

    // Still leased: no second claim.
    clock.advance(MINUTE_MS - 1);
    expect(await claimNext(db, { now: clock.now, leaseMs: MINUTE_MS })).toBeNull();

    // The lease expires at exactly now + leaseMs; after that the job is claimable again.
    clock.advance(2);
    const reclaimed = await claimNext(db, { now: clock.now, leaseMs: MINUTE_MS });
    expect(reclaimed).not.toBeNull();
    expect(reclaimed!.jobId).toBe(first!.jobId);
    expect(reclaimed!.status).toBe('running');
    expect(reclaimed!.attempt).toBe(2);
    expect(reclaimed!.leasedUntil).toBe(new Date(clock.now().getTime() + MINUTE_MS).toISOString());

    const jobs = await listJobs(db, PROJECT_A);
    expect(jobs).toHaveLength(1);
  });

  it('claims the oldest queued job first', async () => {
    const clock = makeClock();
    await enqueue(
      db,
      PROJECT_A,
      { kind: 'publish', createdAt: new Date(NOW.getTime() + 1000) },
      { now: clock.now },
    );
    const older = await enqueue(db, PROJECT_A, { kind: 'publish' }, { now: clock.now });

    const claimed = await claimNext(db, { now: clock.now, leaseMs: DEFAULT_LEASE_MS });
    expect(claimed?.jobId).toBe(older.jobId);
  });

  it('returns null when there is no queued job', async () => {
    expect(await claimNext(db, { now: () => NOW })).toBeNull();
  });
});
