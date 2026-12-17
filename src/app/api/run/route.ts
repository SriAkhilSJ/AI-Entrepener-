/**
 * POST /api/run — "Run now" (u3-mind, frontend-components.md; u5-face's plan
 * Step 9, security-design §1).
 *
 * The manual trigger is the daily run with a different word for why: the same
 * `runOnce`, so the same pause check, the same two caps, the same limits and the
 * same single-flight guard. A manual run can therefore never spend more than a
 * scheduled one, and it cannot run twice at once.
 *
 * **One run a minute**, as u5-face's security design asks: a press starts a run,
 * and a second press inside the same minute is refused with one sentence and no
 * spend. The limit is consumed only when a press would actually start something,
 * which is why the in-flight check comes first: a run already going answers as it
 * always did ("A run is already going.") and costs nothing, rather than being
 * counted against the next minute.
 *
 * The owner's session is the only way in (S6): a route has no other authority,
 * and `runOnce` never reads a session, so this is where the check lives.
 */

import { openDb } from '@/db/client';
import { requireOwner } from '@/foundation/auth/guard';
import { checkRateLimit } from '@/foundation/auth/rate-limit';
import {
  assertSameOrigin,
  failureResponse,
  jsonResponse,
  sessionFromRequest,
} from '@/foundation/auth/request';
import { mindContextFor } from '@/foundation/mind/registration';
import { runOnce } from '@/foundation/mind/run';
import { runLeaseHolder } from '@/foundation/mind/store';
import { logger } from '@/shared/logger';

export const dynamic = 'force-dynamic';

/** The manual trigger's own bucket: one press a minute (security-design §1). */
export const MANUAL_RUN_BUCKET = 'run:manual';
export const MANUAL_RUNS_PER_WINDOW = 1;
export const MANUAL_RUN_WINDOW_MS = 60_000;

export const MANUAL_RUN_RATE_SENTENCE =
  'A run already started this minute. The next one can start a minute after it. Your queue is unchanged.';

export async function POST(request: Request): Promise<Response> {
  const origin = assertSameOrigin(request);
  if (!origin.ok) return failureResponse(origin.error, 403);

  try {
    const db = await openDb();
    const now = new Date();

    const session = await sessionFromRequest(db, request, now);
    if (!session.ok) return failureResponse(session.error, 503);

    const owner = requireOwner(session.value, now);
    if (!owner.ok) return failureResponse(owner.error, 401);

    // A run that is already going is not a new run: answer it the way it has
    // always been answered, and do not spend the minute's one press on it.
    const lease = await runLeaseHolder(db);
    const inFlight = lease.ok && lease.value !== null && lease.value.expiresAt.getTime() > now.getTime();

    if (!inFlight) {
      const limit = await checkRateLimit(db, {
        bucket: MANUAL_RUN_BUCKET,
        now,
        max: MANUAL_RUNS_PER_WINDOW,
        windowMs: MANUAL_RUN_WINDOW_MS,
      });
      if (!limit.ok) {
        if (limit.error.code !== 'RATE_LIMITED') return failureResponse(limit.error, 503);
        logger.warn('run.rate_limited', { bucket: MANUAL_RUN_BUCKET });
        return failureResponse(
          { code: 'RATE_LIMITED', message: MANUAL_RUN_RATE_SENTENCE, retryable: false },
          429,
        );
      }
    }

    const result = await runOnce(mindContextFor(db, now), 'manual');
    if (!result.ok) return failureResponse(result.error, 503);

    return jsonResponse({
      ok: true,
      started: result.value.started,
      runId: result.value.runId,
      state: result.value.state,
      note: result.value.note,
      queued: result.value.queued,
      tokensUsed: result.value.tokensUsed,
    });
  } catch (error) {
    logger.error('run.crashed', { error });
    return failureResponse(
      { code: 'DB_UNAVAILABLE', message: 'The database is not responding. Try again in a moment.', retryable: true },
      503,
    );
  }
}
