/**
 * The job store (W1, BR2.1) — enqueue, read status, list.
 *
 * A job is a small, durable record of asynchronous work. The status read is one
 * row by primary key plus the project filter, so it is the same cost whether the
 * project has one job or ten thousand (performance-design NFR3.1). Every read
 * starts from `scope(projectId)`: another project's job is simply not found.
 *
 * Nothing here claims or runs anything; that is `runner.ts`, which owns the
 * lease, attempt and retry rules.
 */

import { and, desc, eq } from 'drizzle-orm';
import type { Db, Tx } from '../db/client';
import { jobs, type JobStatusValue } from '../db/u2-schema';
import { scope } from '../db/tenancy';

type Handle = Db | Tx;

/* -------------------------------------------------------------------------- *
 * Refusals and public shapes.
 * -------------------------------------------------------------------------- */

export type JobErrorCode = 'INVALID_INPUT' | 'INVALID_PAYLOAD' | 'NOT_FOUND' | 'TIMEOUT';

export class JobError extends Error {
  readonly code: JobErrorCode;
  readonly retryable: boolean;
  readonly field?: string;
  readonly timedOut?: boolean;

  constructor(
    code: JobErrorCode,
    message?: string,
    details: { retryable?: boolean; field?: string; timedOut?: boolean } = {},
  ) {
    super(message ?? code);
    this.name = 'JobError';
    this.code = code;
    this.retryable = details.retryable ?? false;
    this.field = details.field;
    this.timedOut = details.timedOut;
  }
}

export type JobStatus = JobStatusValue;

export type Job = {
  jobId: string;
  projectId: string;
  kind: string;
  status: JobStatus;
  attempt: number;
  payload: Record<string, unknown>;
  leasedUntil: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
  createdAt: string;
};

export type JobDbRow = {
  job_id: string;
  project_id: string;
  kind: string;
  status: JobStatus;
  attempt: number;
  payload: Record<string, unknown> | null;
  leased_until: Date | string | null;
  started_at: Date | string | null;
  finished_at: Date | string | null;
  last_error: string | null;
  created_at: Date | string;
};

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

/** Maps a raw-SQL row (snake_case columns, as `db.execute` returns them). */
export function jobFromRow(row: JobDbRow): Job {
  return {
    jobId: row.job_id,
    projectId: row.project_id,
    kind: row.kind,
    status: row.status,
    attempt: row.attempt,
    payload: row.payload ?? {},
    leasedUntil: iso(row.leased_until),
    startedAt: iso(row.started_at),
    finishedAt: iso(row.finished_at),
    lastError: row.last_error,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
  };
}

/** Maps a Drizzle query-builder row (camelCase properties). */
function jobFromDbRow(row: typeof jobs.$inferSelect): Job {
  return {
    jobId: row.jobId,
    projectId: row.projectId,
    kind: row.kind,
    status: row.status,
    attempt: row.attempt,
    payload: row.payload ?? {},
    leasedUntil: iso(row.leasedUntil),
    startedAt: iso(row.startedAt),
    finishedAt: iso(row.finishedAt),
    lastError: row.lastError,
    createdAt: iso(row.createdAt) ?? new Date(0).toISOString(),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

function validateKind(kind: unknown): string {
  if (typeof kind !== 'string' || kind.trim() === '') {
    throw new JobError('INVALID_INPUT', 'A job needs a kind.', { field: 'kind' });
  }
  const trimmed = kind.trim();
  if (trimmed.length > 120) {
    throw new JobError('INVALID_INPUT', 'A job kind must be 120 characters or fewer.', { field: 'kind' });
  }
  return trimmed;
}

/**
 * NFR7.5: the payload is stored as JSON and must be a plain object. A job kind
 * with a stricter schema (a U2 consumer's `.strict()` Zod schema) validates it
 * before calling `enqueue`; this guard refuses non-objects and unserializable
 * values so no row can carry something the runner cannot read back.
 */
function validatePayload(payload: unknown): Record<string, unknown> {
  if (payload === undefined || payload === null) return {};
  if (typeof payload !== 'object' || Array.isArray(payload)) {
    throw new JobError('INVALID_PAYLOAD', 'A job payload must be a JSON object.', { field: 'payload' });
  }
  let serialized: string;
  try {
    serialized = JSON.stringify(payload);
  } catch {
    throw new JobError('INVALID_PAYLOAD', 'A job payload must be JSON-serializable.', { field: 'payload' });
  }
  const parsed = JSON.parse(serialized) as unknown;
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new JobError('INVALID_PAYLOAD', 'A job payload must be a JSON object.', { field: 'payload' });
  }
  return parsed as Record<string, unknown>;
}

/* -------------------------------------------------------------------------- *
 * Store API.
 * -------------------------------------------------------------------------- */

export type EnqueueInput = {
  kind: string;
  payload?: Record<string, unknown>;
  jobId?: string;
  createdAt?: Date;
};

export type EnqueueOptions = { now?: () => Date };

/** Writes one queued job. Status is `queued`, attempt 1, readable immediately. */
export async function enqueue(
  db: Handle,
  rawProjectId: string,
  input: EnqueueInput,
  options: EnqueueOptions = {},
): Promise<Job> {
  const projectId = scope(rawProjectId).projectId;
  const kind = validateKind(input.kind);
  const payload = validatePayload(input.payload);
  const now = options.now ?? (() => new Date());
  const at = input.createdAt ?? now();

  const values: typeof jobs.$inferInsert = {
    projectId,
    kind,
    status: 'queued',
    attempt: 1,
    payload,
    createdAt: at,
  };
  if (input.jobId !== undefined) {
    if (!isUuid(input.jobId)) {
      throw new JobError('INVALID_INPUT', 'jobId must be a UUID.', { field: 'jobId' });
    }
    values.jobId = input.jobId;
  }

  const [row] = await db.insert(jobs).values(values).returning();
  if (!row) throw new Error('the job insert wrote no row');
  return jobFromDbRow(row);
}

/**
 * Reads one job's status for a project. Another project's job, a missing id or
 * a malformed id all answer `null` — the route turns that into NotFound, and no
 * caller learns whether a job id exists somewhere else.
 */
export async function getJobStatus(
  db: Handle,
  rawProjectId: string,
  jobId: string,
): Promise<Job | null> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(jobId)) return null;
  const [row] = await db
    .select()
    .from(jobs)
    .where(and(eq(jobs.projectId, projectId), eq(jobs.jobId, jobId)))
    .limit(1);
  return row ? jobFromDbRow(row) : null;
}

export const getJob = getJobStatus;

export type ListJobsOptions = {
  status?: JobStatus;
  limit?: number;
};

/** Lists a project's jobs, newest first. */
export async function listJobs(
  db: Handle,
  rawProjectId: string,
  options: ListJobsOptions = {},
): Promise<Job[]> {
  const projectId = scope(rawProjectId).projectId;
  const limit = Math.min(200, Math.max(1, Math.trunc(options.limit ?? 50)));
  const where =
    options.status === undefined
      ? eq(jobs.projectId, projectId)
      : and(eq(jobs.projectId, projectId), eq(jobs.status, options.status));
  const rows = await db
    .select()
    .from(jobs)
    .where(where)
    .orderBy(desc(jobs.createdAt))
    .limit(limit);
  return rows.map((row) => jobFromDbRow(row));
}
