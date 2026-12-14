/**
 * /api/jobs — the owner and project boundary on real requests (BR2.1, BR1.2).
 *
 * No session is refused before anything is read; the named project must belong
 * to the signed-in owner; and a job of another project is `NOT_FOUND`.
 */

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { SESSION_COOKIE, sealCookieValue } from '../../src/foundation/auth/session';
import { sessionStore } from '../../src/foundation/session/store';
import { projectRepo } from '../../src/foundation/project/repo';
import { enqueue } from '../../src/foundation/jobs/store';
import { jobs } from '../../src/foundation/db/u2-schema';
import { GET as readJob, POST as enqueueJob } from '../../src/app/api/jobs/route';
import { NOW, OWNER_ID, PROJECT_A, PROJECT_B, seedU2 } from '../fixtures/u2';

const ORIGIN = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100';
const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret-0123456789abcdef';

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

async function cookieFor(owner: string = OWNER_ID): Promise<string> {
  const session = await sessionStore(db).issue(owner, { now: NOW });
  const sealed = await sealCookieValue(session.sessionId, SECRET);
  return `${SESSION_COOKIE}=${sealed}`;
}

function request(
  path: string,
  options: { method?: string; body?: unknown; cookie?: string | null; origin?: string | null } = {},
): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.origin = origin;
  if (options.cookie) headers.cookie = options.cookie;
  return new Request(`http://127.0.0.1:3100${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

describe('the jobs route', () => {
  it('refuses a request with no session on both verbs before touching the database', async () => {
    const post = await enqueueJob(
      request('/api/jobs', {
        method: 'POST',
        body: { projectId: PROJECT_A, kind: 'publish' },
      }),
    );
    expect(post.status).toBe(401);
    expect(((await post.json()) as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');

    const get = await readJob(request(`/api/jobs?projectId=${PROJECT_A}&jobId=${randomUUID()}`));
    expect(get.status).toBe(401);
    expect(((await get.json()) as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');

    expect(await db.select().from(jobs)).toHaveLength(0);
  });

  it('enqueues a validated job and reads its status back for the project', async () => {
    const cookie = await cookieFor();
    const created = await enqueueJob(
      request('/api/jobs', {
        method: 'POST',
        cookie,
        body: { projectId: PROJECT_A, kind: 'publish', payload: { postId: 'p-1' } },
      }),
    );
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      ok: boolean;
      job: { jobId: string; projectId: string; kind: string; status: string; payload: Record<string, unknown> };
    };
    expect(createdBody.ok).toBe(true);
    expect(createdBody.job.projectId).toBe(PROJECT_A);
    expect(createdBody.job.kind).toBe('publish');
    expect(createdBody.job.status).toBe('queued');
    expect(createdBody.job.payload).toEqual({ postId: 'p-1' });

    const read = await readJob(
      request(`/api/jobs?projectId=${PROJECT_A}&jobId=${createdBody.job.jobId}`, { cookie }),
    );
    expect(read.status).toBe(200);
    const readBody = (await read.json()) as { ok: boolean; job: { jobId: string; status: string } };
    expect(readBody.ok).toBe(true);
    expect(readBody.job.jobId).toBe(createdBody.job.jobId);
    expect(readBody.job.status).toBe('queued');

    // The `id` query alias is the same read.
    const alias = await readJob(
      request(`/api/jobs?projectId=${PROJECT_A}&id=${createdBody.job.jobId}`, { cookie }),
    );
    expect(alias.status).toBe(200);
  });

  it('refuses an unknown field, a malformed payload and a cross-origin write', async () => {
    const cookie = await cookieFor();
    const unknownField = await enqueueJob(
      request('/api/jobs', {
        method: 'POST',
        cookie,
        body: { projectId: PROJECT_A, kind: 'publish', surprise: true },
      }),
    );
    expect(unknownField.status).toBe(400);

    const badPayload = await enqueueJob(
      request('/api/jobs', {
        method: 'POST',
        cookie,
        body: { projectId: PROJECT_A, kind: 'publish', payload: ['not', 'an', 'object'] },
      }),
    );
    expect(badPayload.status).toBe(400);

    const blankKind = await enqueueJob(
      request('/api/jobs', {
        method: 'POST',
        cookie,
        body: { projectId: PROJECT_A, kind: '   ' },
      }),
    );
    expect(blankKind.status).toBe(400);

    const crossOrigin = await enqueueJob(
      request('/api/jobs', {
        method: 'POST',
        cookie,
        origin: 'https://evil.example',
        body: { projectId: PROJECT_A, kind: 'publish' },
      }),
    );
    expect(crossOrigin.status).toBe(403);

    expect(await db.select().from(jobs)).toHaveLength(0);

    const malformedProject = await enqueueJob(
      request('/api/jobs', {
        method: 'POST',
        cookie,
        body: { projectId: 'not-a-project', kind: 'publish' },
      }),
    );
    expect(malformedProject.status).toBe(400);
    expect(((await malformedProject.json()) as { error: { code: string } }).error.code).toBe(
      'MISSING_PROJECT_SCOPE',
    );
  });

  it('answers NotFound for another project’s job', async () => {
    const cookie = await cookieFor();
    const jobOfB = await enqueue(db, PROJECT_B, { kind: 'render' }, { now: () => NOW });

    const wrongProject = await readJob(
      request(`/api/jobs?projectId=${PROJECT_A}&jobId=${jobOfB.jobId}`, { cookie }),
    );
    expect(wrongProject.status).toBe(404);
    const body = (await wrongProject.json()) as { ok: boolean; error: { code: string } };
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('NOT_FOUND');

    const rightProject = await readJob(
      request(`/api/jobs?projectId=${PROJECT_B}&jobId=${jobOfB.jobId}`, { cookie }),
    );
    expect(rightProject.status).toBe(200);

    const missing = await readJob(
      request(`/api/jobs?projectId=${PROJECT_A}&jobId=${randomUUID()}`, { cookie }),
    );
    expect(missing.status).toBe(404);

    const missingJobId = await readJob(request(`/api/jobs?projectId=${PROJECT_A}`, { cookie }));
    expect(missingJobId.status).toBe(400);
  });

  it('answers NotFound for another owner’s project on both verbs', async () => {
    const otherOwner = randomUUID();
    const theirs = await projectRepo(otherOwner, { db, now: () => NOW }).create({
      name: 'Theirs',
      niche: 'Another niche',
      businessModel: 'content',
    });
    const theirJob = await enqueue(db, theirs.projectId, { kind: 'publish' }, { now: () => NOW });

    const cookie = await cookieFor();
    const post = await enqueueJob(
      request('/api/jobs', {
        method: 'POST',
        cookie,
        body: { projectId: theirs.projectId, kind: 'publish' },
      }),
    );
    expect(post.status).toBe(404);

    const get = await readJob(
      request(`/api/jobs?projectId=${theirs.projectId}&jobId=${theirJob.jobId}`, { cookie }),
    );
    expect(get.status).toBe(404);
  });
});
