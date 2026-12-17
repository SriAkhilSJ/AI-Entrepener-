import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { enqueue, getJobStatus } from '../../src/foundation/jobs/store';
import { claimNext, fail, runNext, retryDelayMs } from '../../src/foundation/jobs/runner';
import { NOW, PROJECT_A, seedU2 } from '../fixtures/u2';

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

describe('job retry', () => {
  it('retries a retryable failure with jitter up to three attempts, then closes as failed', async () => {
    const clock = makeClock();
    const options = {
      now: clock.now,
      retryBaseMs: 100,
      retryJitterMs: 200,
      random: () => 0.5,
    };
    const job = await enqueue(db, PROJECT_A, { kind: 'publish' }, { now: clock.now });

    // Attempt 1.
    const first = await claimNext(db, options);
    expect(first?.jobId).toBe(job.jobId);
    expect(first?.attempt).toBe(1);

    const afterFirst = await fail(db, job.jobId, { message: 'temporary outage', retryable: true }, options);
    expect(afterFirst?.status).toBe('queued');
    expect(afterFirst?.attempt).toBe(2);
    expect(afterFirst?.lastError).toBe('temporary outage');
    // Delay = base * 2^(attempt-1) + jitter: 100 + 100 = 200 ms.
    const firstDelay = new Date(afterFirst!.leasedUntil!).getTime() - clock.now().getTime();
    expect(firstDelay).toBe(retryDelayMs(1, options));
    expect(firstDelay).toBe(200);

    // Not claimable until the jitter delay has passed.
    expect(await claimNext(db, options)).toBeNull();
    clock.advance(firstDelay);

    // Attempt 2.
    const second = await claimNext(db, options);
    expect(second?.jobId).toBe(job.jobId);
    expect(second?.attempt).toBe(2);
    const afterSecond = await fail(db, job.jobId, { message: 'still down', retryable: true }, options);
    expect(afterSecond?.status).toBe('queued');
    expect(afterSecond?.attempt).toBe(3);
    // Delay = 100 * 2 + 100 = 300 ms.
    const secondDelay = new Date(afterSecond!.leasedUntil!).getTime() - clock.now().getTime();
    expect(secondDelay).toBe(retryDelayMs(2, options));
    expect(secondDelay).toBe(300);
    clock.advance(secondDelay);

    // Attempt 3 — no attempts left, so the retryable failure closes the job.
    const third = await claimNext(db, options);
    expect(third?.jobId).toBe(job.jobId);
    expect(third?.attempt).toBe(3);
    const afterThird = await fail(db, job.jobId, { message: 'gave up', retryable: true }, options);
    expect(afterThird?.status).toBe('failed');
    expect(afterThird?.attempt).toBe(3);
    expect(afterThird?.finishedAt).toBe(clock.now().toISOString());
    expect(afterThird?.leasedUntil).toBeNull();

    // No fourth attempt is ever made.
    clock.advance(60_000);
    expect(await claimNext(db, options)).toBeNull();
  });

  it('never retries a permanent error', async () => {
    const clock = makeClock();
    const job = await enqueue(db, PROJECT_A, { kind: 'publish' }, { now: clock.now });
    const claimed = await claimNext(db, { now: clock.now });
    expect(claimed?.attempt).toBe(1);

    const failed = await fail(
      db,
      job.jobId,
      { message: 'invalid payload', retryable: false },
      { now: clock.now },
    );
    expect(failed?.status).toBe('failed');
    expect(failed?.attempt).toBe(1);
    expect(failed?.finishedAt).toBe(clock.now().toISOString());
    expect(failed?.lastError).toBe('invalid payload');

    clock.advance(60_000);
    expect(await claimNext(db, { now: clock.now })).toBeNull();
    expect((await getJobStatus(db, PROJECT_A, job.jobId))?.status).toBe('failed');
  });

  it('records a timeout as timed_out without retrying', async () => {
    const clock = makeClock();
    const job = await enqueue(db, PROJECT_A, { kind: 'video' }, { now: clock.now });

    const result = await runNext(
      db,
      async (_claimed, context) =>
        new Promise<never>((_, reject) => {
          context.signal.addEventListener('abort', () => reject(new Error('aborted by timeout')));
        }),
      { now: clock.now, timeoutMs: 25, retryBaseMs: 1, retryJitterMs: 0, random: () => 0 },
    );

    expect(result).not.toBeNull();
    expect(result!.outcome).toBe('timed_out');
    expect(result!.job.status).toBe('timed_out');
    expect(result!.job.jobId).toBe(job.jobId);
    expect(result!.job.finishedAt).not.toBeNull();
    expect(result!.job.leasedUntil).toBeNull();

    clock.advance(60_000);
    expect(await claimNext(db, { now: clock.now })).toBeNull();
    expect((await getJobStatus(db, PROJECT_A, job.jobId))?.status).toBe('timed_out');
  });

  it('runNext succeeds and closes the job', async () => {
    const clock = makeClock();
    const job = await enqueue(db, PROJECT_A, { kind: 'publish' }, { now: clock.now });
    const result = await runNext(db, async (claimed) => ({ echoed: claimed.jobId }), {
      now: clock.now,
      timeoutMs: 1_000,
    });

    expect(result?.outcome).toBe('succeeded');
    expect(result?.job.status).toBe('succeeded');
    expect(result?.job.jobId).toBe(job.jobId);
    expect(result?.result).toEqual({ echoed: job.jobId });
  });

  it('runNext treats a handler error with retryable false as permanent', async () => {
    const clock = makeClock();
    const job = await enqueue(db, PROJECT_A, { kind: 'publish' }, { now: clock.now });
    const result = await runNext(
      db,
      async () => {
        throw Object.assign(new Error('bad request'), { retryable: false });
      },
      { now: clock.now, timeoutMs: 1_000, retryBaseMs: 1, retryJitterMs: 0, random: () => 0 },
    );

    expect(result?.outcome).toBe('failed');
    expect(result?.job.status).toBe('failed');
    expect(result?.job.jobId).toBe(job.jobId);
    expect(result?.job.attempt).toBe(1);
  });
});
