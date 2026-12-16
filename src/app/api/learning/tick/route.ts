/**
 * POST /api/learning/tick — dedicated U7 bounded weekly-analysis tick.
 *
 * Authenticated ONLY by `X-Tick-Token` compared constant-time with the
 * server-only `TICK_SECRET`. Missing/empty/wrong token logs the exact closed
 * failure event, appends one portfolio U1 audit row and returns 401
 * TICK_UNAUTHORIZED without running any job or exposing the token. Existing
 * /api/tick is untouched.
 */

import { openDb } from '@/db/client';
import { constantTimeEquals, failureResponse, jsonResponse } from '@/foundation/auth/request';
import { drainLearningTick } from '@/foundation/learning/tick';
import { appendLearningAudit } from '@/foundation/learning/repo';
import { requestFailureLogFields } from '@/foundation/learning/errors';
import { resolveLearningRuntime } from '@/foundation/learning/runtime';
import { logger } from '@/shared/logger';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const expected = process.env.TICK_SECRET;
  const provided = request.headers.get('x-tick-token') ?? '';
  if (expected === undefined || expected === '' || !constantTimeEquals(provided, expected)) {
    logger.warn(
      'learning.request_failed',
      requestFailureLogFields('learning_tick', 'TICK_UNAUTHORIZED'),
    );
    try {
      const db = await openDb();
      await appendLearningAudit(db, {
        projectId: null,
        actor: 'system',
        action: 'learning.request_refused',
        subjectKind: 'learning_request',
        subjectId: 'learning_tick',
        details: { reasonCode: 'TICK_UNAUTHORIZED' },
        occurredAt: new Date(),
      });
    } catch {
      // The refusal response stays closed even when the audit write cannot run.
    }
    return failureResponse(
      { code: 'TICK_UNAUTHORIZED', message: 'The tick token is not valid.', retryable: false },
      401,
    );
  }
  try {
    const db = await openDb();
    const runtime = resolveLearningRuntime(db);
    const now = runtime.now();
    const result = await drainLearningTick(db, {
      now,
      maxProjects: 20,
      budgetMs: 45_000,
      perProjectMs: 10_000,
    });
    return jsonResponse({ ok: true, ...result });
  } catch {
    logger.error('learning.request_failed', requestFailureLogFields('learning_tick', 'INVALID_INPUT'));
    return failureResponse(
      {
        code: 'INVALID_INPUT',
        message: 'The learning tick could not run. Try again in a moment.',
        retryable: true,
      },
      503,
    );
  }
}
