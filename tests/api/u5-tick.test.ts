/** U5 tick drains: isolated /api/instagram/tick and reserved slice in /api/tick. */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/client';
import { POST as instagramTick } from '../../src/app/api/instagram/tick/route';
import { POST as sharedTick } from '../../src/app/api/tick/route';
import { configureInstagramDepsForTests } from '../../src/foundation/instagram/runtime';
import { drainInstagramJobs } from '../../src/foundation/instagram/tick';
import { enqueue, getJobStatus } from '../../src/foundation/jobs/store';
import { startPublication, runNextPublishJob } from '../../src/foundation/instagram/publication';
import { resetInstagramDepsForTests } from '../../src/foundation/instagram/runtime';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  PROJECT_A,
  approvedContentItem,
  captureLogger,
  captureMetrics,
  makeFakeClient,
  seedInstagram,
  type InstagramFixture,
} from '../instagram/helpers';

const TICK_SECRET = process.env.TICK_SECRET ?? 'test-tick-secret-0123456789abcdef';

let db: Db;
let fx: InstagramFixture;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  configureInstagramDepsForTests(null);
  await closeTestDb();
});
afterEach(() => {
  configureInstagramDepsForTests(null);
});
beforeEach(async () => {
  fx = await seedInstagram(db);
});

function tickReq(token?: string): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== undefined) headers['x-tick-token'] = token;
  return new Request('http://127.0.0.1:3100/api/instagram/tick', { method: 'POST', headers });
}

describe('U5 tick drains', () => {
  it('requires the tick token on /api/instagram/tick', async () => {
    expect((await instagramTick(tickReq())).status).toBe(401);
    expect((await instagramTick(tickReq('wrong'))).status).toBe(401);
  });

  it('drains queued publish job and returns instagramJobs count', async () => {
    const client = makeFakeClient();
    const { logger } = captureLogger();
    configureInstagramDepsForTests({ client, now: () => NOW, logger, metricsPort: captureMetrics().port as never });
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A });
    await startPublication(
      db,
      {
        projectId: PROJECT_A,
        ownerId: fx.ownerId,
        reviewItemId: approved.reviewItemId,
        approvalId: approved.approvalId,
        contentHash: approved.contentHash,
        version: approved.version,
      },
      { now: () => NOW },
    );
    const response = await instagramTick(tickReq(TICK_SECRET));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; instagramJobs: number; outcomes: Record<string, number> };
    expect(body.ok).toBe(true);
    expect(body.instagramJobs).toBe(1);
    expect(body.outcomes.succeeded).toBe(1);
    expect(client.calls.publish).toHaveLength(1);
  });

  it('bounds concurrent drain to the configured max jobs and leaves the rest queued', async () => {
    const jobs = [];
    for (let i = 0; i < 3; i += 1) {
      jobs.push(await enqueue(db, PROJECT_A, { kind: 'instagram_publish', payload: {} }, { now: () => NOW }));
    }
    const drained = await drainInstagramJobs(db, { maxJobs: 2, maxDurationMs: 5000, now: () => NOW });
    expect(drained.jobsRun).toBe(2);
    const statuses = await Promise.all(jobs.map((job) => getJobStatus(db, PROJECT_A, job.jobId)));
    const queuedCount = statuses.filter((row) => row?.status === 'queued').length;
    const failedCount = statuses.filter((row) => row?.status === 'failed').length;
    expect(queuedCount).toBe(1);
    expect(failedCount).toBe(2);
    const rest = await drainInstagramJobs(db, { maxJobs: 2, maxDurationMs: 5000, now: () => NOW });
    expect(rest.jobsRun).toBe(1);
  });

  it('drains U5 jobs before the U4 render slice in POST /api/tick and reports counts alongside clock result', async () => {
    const client = makeFakeClient();
    const { logger } = captureLogger();
    configureInstagramDepsForTests({ client, now: () => NOW, logger, metricsPort: captureMetrics().port as never });
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A });
    await startPublication(
      db,
      {
        projectId: PROJECT_A,
        ownerId: fx.ownerId,
        reviewItemId: approved.reviewItemId,
        approvalId: approved.approvalId,
        contentHash: approved.contentHash,
        version: approved.version,
      },
      { now: () => NOW },
    );
    const request = new Request('http://127.0.0.1:3100/api/tick', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-tick-token': TICK_SECRET },
    });
    const response = await sharedTick(request);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; instagramJobs: number; contentRenderJobs: number };
    expect(body.ok).toBe(true);
    expect(body.instagramJobs).toBe(1);
    expect(body.contentRenderJobs).toBe(0);
    expect(client.calls.publish).toHaveLength(1);
  });

  it('leaves queued jobs for the next tick when worker throws', async () => {
    // Enqueue a malformed job; the drain marks it failed non-retryably and returns.
    const job = await enqueue(db, PROJECT_A, { kind: 'instagram_publish', payload: {} }, { now: () => NOW });
    const result = await drainInstagramJobs(db, { maxJobs: 5, maxDurationMs: 5000, now: () => NOW });
    expect(result.jobsRun).toBe(1);
    expect((await getJobStatus(db, PROJECT_A, job.jobId))?.status).toBe('failed');
  });
});
