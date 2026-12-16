/**
 * GET /api/health — reachable without authentication, and without secrets
 * (monitoring-design.md).
 *
 * `{app, db, lastTickAt, version}` and a 200 only while the database answers.
 * The owner never reads this directly; the banner and the smoke test do.
 */

import { openDb } from '@/db/client';
import { jsonResponse } from '@/foundation/auth/request';
import { heartbeatStatus } from '@/foundation/chronicle/append';
import { HEALTH_TIMEOUT_MS } from '@/foundation/operations/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 10;

const VERSION = process.env.npm_package_version ?? '0.1.0';

let healthTimeoutMsOverride: number | null = null;
export function __setHealthTimeoutMsForTest(ms: number | null): void {
  healthTimeoutMsOverride = ms;
}

function withHardTimeout<T>(operation: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    timer.unref?.();
    operation.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export async function GET(): Promise<Response> {
  let db: 'ok' | 'fail' = 'fail';
  let lastTickAt: string | null = null;

  try {
    const timeoutMs = healthTimeoutMsOverride ?? HEALTH_TIMEOUT_MS;
    const status = await withHardTimeout(
      (async () => {
        const handle = await openDb();
        return heartbeatStatus(handle, new Date());
      })(),
      timeoutMs,
    );
    if (status.ok) {
      db = 'ok';
      lastTickAt = status.value.lastAt?.toISOString() ?? null;
    }
  } catch {
    db = 'fail';
  }

  return jsonResponse({ app: 'ok', db, lastTickAt, version: VERSION }, db === 'ok' ? 200 : 503);
}
