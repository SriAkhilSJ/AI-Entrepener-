import { sql } from 'drizzle-orm';
import { openDb } from '../../db/client';
import { heartbeatStatus } from '../chronicle/append';
import { emitOpsLog } from './log';
import { READINESS_TIMEOUT_MS, type OpsErrorCode, type OpsLogger } from './types';

export type ReadyCheckValue = 'ok' | 'fail';
export type ReadyResult = {
  status: 'ok' | 'degraded';
  checks: { database: ReadyCheckValue; storage: ReadyCheckValue; queue: ReadyCheckValue };
};

export type ReadyChecks = {
  database: () => Promise<unknown>;
  storage: () => Promise<unknown>;
  queue: () => Promise<unknown>;
};

function withCheckTimeout(check: () => Promise<unknown>, ms: number): Promise<'ok' | 'timeout' | 'fail'> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve('timeout');
    }, ms);
    timer.unref?.();
    Promise.resolve()
      .then(check)
      .then(
        () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve('ok');
        },
        () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve('fail');
        },
      );
  });
}

/** C16 readiness: three checks in parallel, each with its own hard timeout. */
export async function evaluateReadiness(input: {
  checks: ReadyChecks;
  timeoutMs?: number;
  logger?: OpsLogger;
}): Promise<ReadyResult> {
  const timeoutMs = input.timeoutMs ?? READINESS_TIMEOUT_MS;
  const [database, storage, queue] = await Promise.all([
    withCheckTimeout(input.checks.database, timeoutMs),
    withCheckTimeout(input.checks.storage, timeoutMs),
    withCheckTimeout(input.checks.queue, timeoutMs),
  ]);
  const checks: ReadyResult['checks'] = {
    database: database === 'ok' ? 'ok' : 'fail',
    storage: storage === 'ok' ? 'ok' : 'fail',
    queue: queue === 'ok' ? 'ok' : 'fail',
  };
  const status: ReadyResult['status'] =
    checks.database === 'ok' && checks.storage === 'ok' && checks.queue === 'ok' ? 'ok' : 'degraded';
  if (status === 'degraded') {
    let errorCode: OpsErrorCode;
    if (database === 'timeout' || storage === 'timeout' || queue === 'timeout') errorCode = 'CHECK_TIMEOUT';
    else if (checks.database === 'fail') errorCode = 'DB_UNAVAILABLE';
    else if (checks.storage === 'fail') errorCode = 'STORAGE_UNAVAILABLE';
    else errorCode = 'QUEUE_UNAVAILABLE';
    emitOpsLog(input.logger, {
      event: 'ops.ready_failed',
      operation: 'ready',
      state: 'degraded',
      errorCode,
    });
  }
  return { status, checks };
}

function defaultStorageCheck(env: Record<string, string | undefined>): Promise<void> {
  const configured = Boolean(env.SUPABASE_URL || env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_MEDIA_BUCKET);
  if (!configured) {
    if (env.NODE_ENV === 'production' && env.DATABASE_DRIVER !== 'pglite') {
      return Promise.reject(new Error('storage not configured'));
    }
    return Promise.resolve();
  }
  const complete = Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY && env.SUPABASE_MEDIA_BUCKET);
  return complete ? Promise.resolve() : Promise.reject(new Error('storage misconfigured'));
}

export function createDefaultReadinessChecks(env: Record<string, string | undefined> = process.env): ReadyChecks {
  return {
    async database() {
      const db = await openDb();
      const status = await heartbeatStatus(db, new Date());
      if (!status.ok) throw new Error('database heartbeat failed');
    },
    async storage() {
      await defaultStorageCheck(env);
    },
    async queue() {
      const db = await openDb();
      await db.execute(sql.raw('SELECT 1 FROM "job" LIMIT 1'));
    },
  };
}
