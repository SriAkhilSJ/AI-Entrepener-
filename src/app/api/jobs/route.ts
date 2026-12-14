/**
 * /api/jobs — enqueue a job (POST) and read its status (GET) (W1, BR2.1).
 *
 * The owner session is checked first (the same `guard`/`refusalFor` pair the
 * u1 project routes use), then the named project must belong to that owner.
 * Enqueue validates the body with a strict Zod schema before any write; a read
 * asks for `jobId` (or `id`) plus `projectId`, and another project's job is
 * `NOT_FOUND`, never a row.
 */

import { z } from 'zod';

import { readJson, jsonResponse, failureResponse } from '@/foundation/auth/request';
import { scope } from '@/foundation/db/tenancy';
import { JobError, enqueue, getJobStatus } from '@/foundation/jobs/store';
import { ProjectNotFound, projectRepo } from '@/foundation/project/repo';
import { PLAIN_MESSAGES } from '@/shared/errors';
import { guard, refusalFor } from '../projects/shared';

export const dynamic = 'force-dynamic';

const enqueueBodySchema = z
  .object({
    projectId: z.string().min(1),
    kind: z.string().trim().min(1).max(120),
    payload: z.record(z.unknown()).optional(),
  })
  .strict();

function jobsRefusalFor(error: unknown, event: string): Response {
  if (error instanceof JobError) {
    const status = error.code === 'NOT_FOUND' ? 404 : 400;
    return failureResponse(
      { code: error.code, message: error.message, retryable: error.retryable },
      status,
    );
  }
  return refusalFor(error, event);
}

export async function POST(request: Request): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;

  const body = await readJson(request);
  if (!body.ok) {
    return refusalFor(new TypeError('the body is not JSON'), 'u2.jobs.enqueue_failed');
  }

  const parsed = enqueueBodySchema.safeParse(body.value);
  if (!parsed.success) {
    return refusalFor(
      new TypeError(parsed.error.issues[0]?.message ?? 'the body is not a job'),
      'u2.jobs.enqueue_failed',
    );
  }

  try {
    const projectId = scope(parsed.data.projectId).projectId;
    const project = await projectRepo(access.owner.ownerId, { db: access.db }).get(projectId);
    if (!project) throw new ProjectNotFound(projectId);

    const job = await enqueue(access.db, projectId, {
      kind: parsed.data.kind,
      ...(parsed.data.payload === undefined ? {} : { payload: parsed.data.payload }),
    });
    return jsonResponse({ ok: true, job }, 201);
  } catch (error) {
    return jobsRefusalFor(error, 'u2.jobs.enqueue_failed');
  }
}

export async function GET(request: Request): Promise<Response> {
  const access = await guard(request);
  if (!access.ok) return access.response;

  const url = new URL(request.url);
  const rawProjectId = url.searchParams.get('projectId') ?? '';
  const jobId = url.searchParams.get('jobId') ?? url.searchParams.get('id') ?? '';
  if (jobId.trim() === '') {
    return failureResponse(
      { code: 'INVALID_INPUT', message: PLAIN_MESSAGES.INVALID_INPUT, retryable: false },
      400,
    );
  }

  try {
    const projectId = scope(rawProjectId).projectId;
    const project = await projectRepo(access.owner.ownerId, { db: access.db }).get(projectId);
    if (!project) throw new ProjectNotFound(projectId);

    const job = await getJobStatus(access.db, projectId, jobId.trim());
    if (!job) {
      return failureResponse(
        { code: 'NOT_FOUND', message: PLAIN_MESSAGES.NOT_FOUND, retryable: false },
        404,
      );
    }
    return jsonResponse({ ok: true, job });
  } catch (error) {
    return jobsRefusalFor(error, 'u2.jobs.status_failed');
  }
}
