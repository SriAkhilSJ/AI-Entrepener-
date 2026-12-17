/**
 * POST /api/instagram/tick — isolated U5 drain (same X-Tick-Token as /api/tick).
 * Claims at most 10 U5 jobs or stops claiming at 15 s; in-flight calls finish
 * under the 30 s client timeout. Never touches ManualReview rows.
 */

import { openDb } from '@/db/client';
import { constantTimeEquals, failureResponse, jsonResponse } from '@/foundation/auth/request';
import { drainInstagramJobs } from '@/foundation/instagram/tick';
import { logger } from '@/shared/logger';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const expected = process.env.TICK_SECRET;
  const provided = request.headers.get('x-tick-token') ?? '';
  if (expected === undefined || expected === '' || !constantTimeEquals(provided, expected)) {
    logger.warn('tick.rejected', { reason: 'bad token' });
    return failureResponse(
      { code: 'FORBIDDEN', message: 'That action needs the owner signed in.', retryable: false },
      401,
    );
  }
  try {
    const db = await openDb();
    const result = await drainInstagramJobs(db, { maxJobs: 10, maxDurationMs: 15_000 });
    return jsonResponse({ ok: true, instagramJobs: result.jobsRun, outcomes: result.outcomes });
  } catch (error) {
    logger.error('tick.instagram_failed', { error: error instanceof Error ? error.message : 'unknown' });
    return failureResponse(
      { code: 'ENGINE_ERROR', message: 'The Instagram drain could not run.', retryable: true },
      500,
    );
  }
}
