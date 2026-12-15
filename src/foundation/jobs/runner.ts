/**
 * The job runner (W1, BR2.1, BR2.2).
 *
 * Claim is one `UPDATE ... WHERE job_id = (SELECT ... FOR UPDATE SKIP LOCKED
 * LIMIT 1) RETURNING *` statement: the row lock and the state change are the
 * same statement, so two workers cannot claim one job and a second worker skips
 * a locked row rather than blocking behind it (scalability-design NFR1.1).
 *
 * The attempt counter is 1-based and capped at 3 by the table itself. A queued
 * job starts at attempt 1; a retryable failure with attempts left puts it back
 * in `queued` one attempt higher and not before a jittered delay (carried in
 * `leased_until` while queued). Reclaiming a `running` job whose lease expired
 * also counts as a new start. Three failed attempts close the job as `failed`;
 * a non-retryable error closes it immediately; a timeout closes it as
 * `timed_out`.
 */

import { sql, type SQL } from 'drizzle-orm';
import type { Db, Tx } from '../db/client';
import {
  JobError,
  jobFromRow,
  type Job,
  type JobDbRow,
} from './store';

type Handle = Db | Tx;

export const MAX_JOB_ATTEMPTS = 3;
export const DEFAULT_LEASE_MS = 5 * 60 * 1000;
export const DEFAULT_JOB_TIMEOUT_MS = 10 * 60 * 1000;
/** Base backoff before jitter, doubled per attempt. */
export const DEFAULT_RETRY_BASE_MS = 250;
/** Upper bound of the random jitter added to the retry delay. */
export const DEFAULT_RETRY_JITTER_MS = 500;

export type RunnerOptions = {
  now?: () => Date;
  leaseMs?: number;
  /** Injectable random source (0..1) so a test can make jitter deterministic. */
  random?: () => number;
  retryBaseMs?: number;
  retryJitterMs?: number;
  timeoutMs?: number;
  /** Optional kind filter for workers that claim only their own jobs. */
  kind?: string;
};

export type JobFailure = {
  message: string;
  retryable?: boolean;
};

export type JobContext = {
  signal: AbortSignal;
};

export type JobHandler<T = unknown> = (job: Job, context: JobContext) => Promise<T> | T;

export type RunOutcome = 'succeeded' | 'queued' | 'failed' | 'timed_out';

export type RunResult<T = unknown> = {
  job: Job;
  outcome: RunOutcome;
  result?: T;
  error?: unknown;
};

async function queryRows<T>(handle: Handle, statement: SQL): Promise<T[]> {
  const result = (await handle.execute(statement)) as unknown;
  if (Array.isArray(result)) return result as T[];
  const rows = (result as { rows?: unknown[] }).rows;
  return (rows ?? []) as T[];
}

function failValidation(message: string, field: string): never {
  throw new JobError('INVALID_INPUT', message, { field });
}

function positiveMs(value: number | undefined, fallback: number): number {
  const resolved = value ?? fallback;
  if (!Number.isFinite(resolved) || resolved <= 0) return fallback;
  return resolved;
}

/* -------------------------------------------------------------------------- *
 * claim.
 * -------------------------------------------------------------------------- */

/**
 * Claims the oldest available job, or returns `null` when none is ready.
 *
 * Available means: queued and not waiting out a retry delay, or running with an
 * expired lease (the crashed worker's job comes back).
 */
export async function claimNext(db: Handle, options: RunnerOptions = {}): Promise<Job | null> {
  const now = options.now ?? (() => new Date());
  const at = now();
  const leaseMs = positiveMs(options.leaseMs, DEFAULT_LEASE_MS);
  const leasedUntil = new Date(at.getTime() + leaseMs);
  const kind = typeof options.kind === 'string' && options.kind.trim() !== '' ? options.kind.trim() : null;
  const kindFilter = kind === null ? sql`TRUE` : sql`kind = ${kind}`;

  const rows = await queryRows<JobDbRow>(
    db,
    sql`UPDATE job
        SET status = 'running',
            leased_until = ${leasedUntil},
            started_at = COALESCE(started_at, ${at}),
            attempt = CASE
              WHEN status = 'running' THEN LEAST(attempt + 1, ${MAX_JOB_ATTEMPTS})
              ELSE attempt
            END,
            finished_at = NULL
        WHERE job_id = (
          SELECT job_id FROM job
          WHERE ${kindFilter}
            AND ((status = 'queued' AND (leased_until IS NULL OR leased_until <= ${at}))
              OR (status = 'running' AND leased_until IS NOT NULL AND leased_until < ${at}))
          ORDER BY created_at
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        RETURNING *`,
  );
  return rows[0] === undefined ? null : jobFromRow(rows[0]);
}

export const claim = claimNext;

/* -------------------------------------------------------------------------- *
 * Closing transitions.
 * -------------------------------------------------------------------------- */

type HandleTransition = RunnerOptions & { jobId: string };

async function closeJob(
  db: Handle,
  input: HandleTransition & {
    status: 'succeeded' | 'failed' | 'timed_out';
    lastError: string | null;
  },
): Promise<Job | null> {
  const jobId = input.jobId;
  if (typeof jobId !== 'string' || jobId.trim() === '') failValidation('jobId is required', 'jobId');
  const now = input.now ?? (() => new Date());
  const at = now();
  const rows = await queryRows<JobDbRow>(
    db,
    sql`UPDATE job
        SET status = ${input.status},
            leased_until = NULL,
            finished_at = ${at},
            last_error = ${input.lastError}
        WHERE job_id = ${jobId} AND status = 'running'
        RETURNING *`,
  );
  return rows[0] === undefined ? null : jobFromRow(rows[0]);
}

export async function succeed(
  db: Handle,
  jobId: string,
  options: RunnerOptions = {},
): Promise<Job | null> {
  return closeJob(db, { ...options, jobId, status: 'succeeded', lastError: null });
}

export async function timeout(
  db: Handle,
  jobId: string,
  options: RunnerOptions = {},
): Promise<Job | null> {
  return closeJob(db, { ...options, jobId, status: 'timed_out', lastError: 'job timed out' });
}

export function retryDelayMs(attempt: number, options: RunnerOptions = {}): number {
  const base = positiveMs(options.retryBaseMs, DEFAULT_RETRY_BASE_MS);
  const jitterMax = Math.max(0, options.retryJitterMs ?? DEFAULT_RETRY_JITTER_MS);
  const random = options.random ?? Math.random;
  const raw = random();
  const unit = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0.5;
  const backoff = base * 2 ** Math.max(0, attempt - 1);
  return Math.max(0, Math.floor(backoff + unit * jitterMax));
}

function cleanMessage(message: unknown): string {
  if (typeof message === 'string' && message.trim() !== '') return message.trim().slice(0, 1000);
  return 'job failed';
}

/**
 * Records a failed run. A retryable failure with attempts left returns the job
 * to `queued` with a jittered delay; everything else closes it as `failed`.
 */
export async function fail(
  db: Db,
  jobId: string,
  failure: JobFailure | string,
  options: RunnerOptions = {},
): Promise<Job | null> {
  if (typeof jobId !== 'string' || jobId.trim() === '') failValidation('jobId is required', 'jobId');
  const normalized: JobFailure =
    typeof failure === 'string'
      ? { message: failure, retryable: true }
      : { message: failure.message, retryable: failure.retryable ?? true };
  const now = options.now ?? (() => new Date());

  return db.transaction(async (tx) => {
    const handle = tx as unknown as Handle;
    const rows = await queryRows<JobDbRow>(
      handle,
      sql`SELECT * FROM job WHERE job_id = ${jobId} FOR UPDATE`,
    );
    const current = rows[0];
    if (!current) return null;
    // A closed job is not re-opened by a late failure report.
    if (current.status !== 'running') return jobFromRow(current);

    const at = now();
    const message = cleanMessage(normalized.message);
    const retryable = normalized.retryable === true;

    if (retryable && current.attempt < MAX_JOB_ATTEMPTS) {
      const delay = retryDelayMs(current.attempt, options);
      const availableAt = new Date(at.getTime() + delay);
      const updated = await queryRows<JobDbRow>(
        handle,
        sql`UPDATE job
            SET status = 'queued',
                attempt = LEAST(attempt + 1, ${MAX_JOB_ATTEMPTS}),
                leased_until = ${availableAt},
                finished_at = NULL,
                last_error = ${message}
            WHERE job_id = ${jobId}
            RETURNING *`,
      );
      return updated[0] === undefined ? null : jobFromRow(updated[0]);
    }

    const updated = await queryRows<JobDbRow>(
      handle,
      sql`UPDATE job
          SET status = 'failed',
              leased_until = NULL,
              finished_at = ${at},
              last_error = ${message}
          WHERE job_id = ${jobId}
          RETURNING *`,
    );
    return updated[0] === undefined ? null : jobFromRow(updated[0]);
  });
}

/* -------------------------------------------------------------------------- *
 * runNext — claim, run under a timeout, close.
 * -------------------------------------------------------------------------- */

function failureFromError(error: unknown): JobFailure {
  if (error && typeof error === 'object') {
    const record = error as { message?: unknown; retryable?: unknown };
    const message = typeof record.message === 'string' ? record.message : '';
    const retryable = typeof record.retryable === 'boolean' ? record.retryable : true;
    return { message: cleanMessage(message), retryable };
  }
  if (typeof error === 'string') return { message: cleanMessage(error), retryable: true };
  return { message: 'job failed', retryable: true };
}

function isTimeout(error: unknown): boolean {
  return error instanceof JobError && (error.code === 'TIMEOUT' || error.timedOut === true);
}

/**
 * Claims one job, runs it under a timeout, and records the outcome. Returns
 * `null` when no job was claimable.
 */
export async function runNext<T = unknown>(
  db: Db,
  handler: JobHandler<T>,
  options: RunnerOptions = {},
): Promise<RunResult<T> | null> {
  const job = await claimNext(db, options);
  if (!job) return null;

  const timeoutMs = positiveMs(options.timeoutMs, DEFAULT_JOB_TIMEOUT_MS);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new JobError('TIMEOUT', 'job timed out', { timedOut: true }));
    }, timeoutMs);
  });

  try {
    const result = await Promise.race([
      Promise.resolve().then(() => handler(job, { signal: controller.signal })),
      timeoutPromise,
    ]);
    if (timer !== undefined) clearTimeout(timer);
    const closed = (await succeed(db, job.jobId, options)) ?? job;
    return { job: closed, outcome: 'succeeded', result };
  } catch (error) {
    if (timer !== undefined) clearTimeout(timer);

    if (isTimeout(error)) {
      const closed = (await timeout(db, job.jobId, options)) ?? job;
      return { job: closed, outcome: 'timed_out', error };
    }

    const failure = failureFromError(error);
    const closed = (await fail(db, job.jobId, failure, options)) ?? job;
    return {
      job: closed,
      outcome: closed.status === 'queued' ? 'queued' : 'failed',
      error,
    };
  }
}
