import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { JobError, enqueue, getJobStatus, listJobs } from '../../src/foundation/jobs/store';
import { claimNext, succeed } from '../../src/foundation/jobs/runner';
import { MINUTE_MS, NOW, PROJECT_A, PROJECT_B, seedU2 } from '../fixtures/u2';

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

describe('job status', () => {
  it('is readable on the first read after enqueue (within 60 s, BR2.1)', async () => {
    const job = await enqueue(
      db,
      PROJECT_A,
      { kind: 'publish', payload: { postId: 'p-1' } },
      { now: () => NOW },
    );
    expect(job.status).toBe('queued');
    expect(job.attempt).toBe(1);
    expect(job.payload).toEqual({ postId: 'p-1' });

    // The status route answers from a single row read, so it is immediately readable.
    const read = await getJobStatus(db, PROJECT_A, job.jobId);
    expect(read).not.toBeNull();
    expect(read!.jobId).toBe(job.jobId);
    expect(read!.status).toBe('queued');
    expect(read!.createdAt).toBe(NOW.toISOString());
  });

  it('tracks queued -> running -> succeeded', async () => {
    let current = new Date(NOW.getTime());
    const now = () => new Date(current.getTime());
    const job = await enqueue(db, PROJECT_A, { kind: 'publish' }, { now });

    const claimed = await claimNext(db, { now, leaseMs: MINUTE_MS });
    expect(claimed?.jobId).toBe(job.jobId);
    expect((await getJobStatus(db, PROJECT_A, job.jobId))?.status).toBe('running');

    current = new Date(NOW.getTime() + 5_000);
    const closed = await succeed(db, job.jobId, { now });
    expect(closed?.status).toBe('succeeded');
    const read = await getJobStatus(db, PROJECT_A, job.jobId);
    expect(read?.status).toBe('succeeded');
    expect(read?.finishedAt).toBe(current.toISOString());
    expect(read?.leasedUntil).toBeNull();
  });

  it('is project-scoped: another project cannot read the job', async () => {
    const job = await enqueue(db, PROJECT_A, { kind: 'publish' }, { now: () => NOW });

    expect(await getJobStatus(db, PROJECT_B, job.jobId)).toBeNull();
    expect(await getJobStatus(db, PROJECT_A, 'not-a-uuid')).toBeNull();
    expect(await listJobs(db, PROJECT_B)).toHaveLength(0);
    expect(await listJobs(db, PROJECT_A)).toHaveLength(1);
  });

  it('lists newest first and filters by status', async () => {
    const first = await enqueue(
      db,
      PROJECT_A,
      { kind: 'publish', createdAt: new Date(NOW.getTime() - 10_000) },
      { now: () => NOW },
    );
    const second = await enqueue(db, PROJECT_A, { kind: 'render' }, { now: () => NOW });

    const all = await listJobs(db, PROJECT_A);
    expect(all.map((job) => job.jobId)).toEqual([second.jobId, first.jobId]);

    await claimNext(db, { now: () => NOW, leaseMs: MINUTE_MS });
    const running = await listJobs(db, PROJECT_A, { status: 'running' });
    expect(running).toHaveLength(1);
    expect(running[0]?.kind).toBe('publish');
    const queued = await listJobs(db, PROJECT_A, { status: 'queued' });
    expect(queued.map((job) => job.jobId)).toEqual([second.jobId]);
  });

  it('refuses an empty kind or a non-object payload', async () => {
    await expect(enqueue(db, PROJECT_A, { kind: '   ' })).rejects.toBeInstanceOf(JobError);
    await expect(
      enqueue(db, PROJECT_A, { kind: 'publish', payload: ['not', 'an', 'object'] as unknown as Record<string, unknown> }),
    ).rejects.toMatchObject({ code: 'INVALID_PAYLOAD' });
  });
});
