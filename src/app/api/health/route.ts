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

export const dynamic = 'force-dynamic';

const VERSION = process.env.npm_package_version ?? '0.1.0';

export async function GET(): Promise<Response> {
  let db: 'ok' | 'fail' = 'fail';
  let lastTickAt: string | null = null;

  try {
    const handle = await openDb();
    const status = await heartbeatStatus(handle, new Date());
    if (status.ok) {
      db = 'ok';
      lastTickAt = status.value.lastAt?.toISOString() ?? null;
    }
  } catch {
    db = 'fail';
  }

  return jsonResponse({ app: 'ok', db, lastTickAt, version: VERSION }, db === 'ok' ? 200 : 503);
}
