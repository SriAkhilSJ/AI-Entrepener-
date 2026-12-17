/**
 * POST /api/settings — the niche, the token cap, pause and resume (C13, C18, S6).
 *
 * `pause` is the one action here the AI could take on its own: the stop-loss
 * pauses with no owner present, so a body that says `by: 'ai'` is not a claim of
 * authority. `resume` is owner-only, and so is everything else.
 */

import { openDb } from '@/db/client';
import { requireOwner } from '@/foundation/auth/guard';
import {
  assertSameOrigin,
  failureResponse,
  jsonResponse,
  readJson,
  sessionFromRequest,
} from '@/foundation/auth/request';
import { getSettings, pause, resume, setDailyTokenCap, setNiche } from '@/foundation/workspace/settings';
import { resetOnOwnerResume, stopLossState } from '@/foundation/mind/stopLoss';
import { logger } from '@/shared/logger';
import { settingsActionSchema } from '@/shared/schemas';

export const dynamic = 'force-dynamic';

/**
 * GET /api/settings — the owner's settings, and nobody else's (A25).
 *
 * The session is required here for the same reason it is on the POST: the
 * settings name the niche and the model, which are the owner's business and a
 * map of what to attack for anyone who is not the owner.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const db = await openDb();
    const now = new Date();
    const session = await sessionFromRequest(db, request, now);
    if (!session.ok) return failureResponse(session.error, 503);

    const owner = requireOwner(session.value, now);
    if (!owner.ok) return failureResponse(owner.error, 401);

    const settings = await getSettings(db, { session: owner.value, now });
    if (!settings.ok) return failureResponse(settings.error, 503);
    return jsonResponse({ ok: true, settings: settings.value });
  } catch {
    return failureResponse(
      { code: 'DB_UNAVAILABLE', message: 'The database is not responding. Try again in a moment.', retryable: true },
      503,
    );
  }
}

export async function POST(request: Request): Promise<Response> {
  const origin = assertSameOrigin(request);
  if (!origin.ok) return failureResponse(origin.error, 403);

  const body = await readJson(request);
  if (!body.ok) return failureResponse(body.error, 400);

  const parsed = settingsActionSchema.safeParse(body.value);
  if (!parsed.success) {
    return failureResponse({ code: 'INVALID_INPUT', message: 'That setting is not quite right.', retryable: false }, 400);
  }

  try {
    const db = await openDb();
    const now = new Date();
    const session = await sessionFromRequest(db, request, now);
    if (!session.ok) return failureResponse(session.error, 503);

    const owner = requireOwner(session.value, now);
    if (!owner.ok) return failureResponse(owner.error, 401);

    const action = parsed.data;
    switch (action.action) {
      case 'setNiche': {
        const result = await setNiche(db, { session: owner.value, niche: action.niche, now });
        if (!result.ok) return failureResponse(result.error, 400);
        return jsonResponse({ ok: true, changed: result.value.changed, appliesFrom: 'the next run' });
      }
      case 'setDailyTokenCap': {
        const result = await setDailyTokenCap(db, {
          session: owner.value,
          dailyTokenCap: action.dailyTokenCap,
          now,
        });
        if (!result.ok) return failureResponse(result.error, 400);
        return jsonResponse({ ok: true, changed: result.value.changed });
      }
      case 'pause': {
        const result = await pause(db, { by: 'owner', reason: action.reason, now });
        if (!result.ok) return failureResponse(result.error, 400);
        return jsonResponse({ ok: true, paused: result.value.paused });
      }
      case 'resume': {
        const result = await resume(db, { session: owner.value, now });
        if (!result.ok) return failureResponse(result.error, 401);

        // u3-mind's stop-loss keeps a receipt: how many weeks in a row had no
        // sale. The owner's resume is the way back, so the receipt is cleared
        // wherever it happens — otherwise the next reading would count the same
        // zero-sale streak again and pause a machine the owner just restarted.
        const stopLoss = await stopLossState(db, now);
        if (stopLoss.ok && (stopLoss.value.consecutiveZeroSaleWeeks > 0 || stopLoss.value.firedAt !== null)) {
          await resetOnOwnerResume(db, now);
        }

        return jsonResponse({ ok: true, paused: result.value.paused });
      }
    }
  } catch (error) {
    logger.error('settings.crashed', { error });
    return failureResponse(
      { code: 'DB_UNAVAILABLE', message: 'The database is not responding. Try again in a moment.', retryable: true },
      503,
    );
  }
}
