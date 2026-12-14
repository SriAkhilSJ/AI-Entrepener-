/**
 * POST /api/queue — approve, edit, reject, re-time, and answer "did it post?"
 * (C14, C13, S6).
 *
 * Every call needs the owner session. The route reads it, mints the branded
 * `OwnerSession` through the guard, and passes it down — the decide functions
 * have no other way in.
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
import { approve, edit, reapprove, reject, resolveUnknown } from '@/foundation/queue/decide';
import { resolveOwnerAnswer } from '@/foundation/voice/read';
import { triggerManufacture } from '@/foundation/clock/tick';
import { registry } from '@/foundation/clock/registry';
import { logger } from '@/shared/logger';
import { queueActionSchema } from '@/shared/schemas';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const origin = assertSameOrigin(request);
  if (!origin.ok) return failureResponse(origin.error, 403);

  const body = await readJson(request);
  if (!body.ok) return failureResponse(body.error, 400);

  const parsed = queueActionSchema.safeParse(body.value);
  if (!parsed.success) {
    return failureResponse(
      { code: 'INVALID_INPUT', message: 'Something in that form is missing or not quite right.', retryable: false },
      400,
    );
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
      case 'approve': {
        const result = await approve(db, {
          session: owner.value,
          queueItemId: action.queueItemId,
          scheduledFor: action.scheduledFor,
          now,
        });
        if (!result.ok) return failureResponse(result.error, 400);
        return jsonResponse({ ok: true, changed: result.value.changed });
      }
      case 'edit': {
        const result = await edit(db, {
          session: owner.value,
          queueItemId: action.queueItemId,
          body: action.body,
          now,
        });
        if (!result.ok) return failureResponse(result.error, 400);
        return jsonResponse({ ok: true, changed: result.value.changed });
      }
      case 'reject': {
        const result = await reject(db, {
          session: owner.value,
          queueItemId: action.queueItemId,
          reason: action.reason,
          now,
        });
        if (!result.ok) return failureResponse(result.error, 400);
        return jsonResponse({ ok: true, changed: result.value.changed });
      }
      case 'reapprove': {
        const result = await reapprove(db, {
          session: owner.value,
          queueItemId: action.queueItemId,
          scheduledFor: action.scheduledFor,
          now,
          triggerManufacture: async (queueItemId) =>
            triggerManufacture(db, { registry: registry(), queueItemId, now }),
        });
        if (!result.ok) return failureResponse(result.error, 400);
        return jsonResponse({ ok: true, changed: result.value.changed, manufactureFired: result.value.manufactureFired });
      }
      case 'resolveUnknown': {
        const result = await resolveUnknown(db, {
          session: owner.value,
          queueItemId: action.queueItemId,
          posted: action.posted,
          ...(action.scheduledFor ? { scheduledFor: action.scheduledFor } : {}),
          now,
        });
        if (!result.ok) return failureResponse(result.error, 400);

        // u1 moves the item; u2 records the owner's answer and closes its own
        // Publication for that attempt. If applying fails, the row keeps the
        // answer and the next read pass applies it (BR2.3, BR2.6).
        const answered = await resolveOwnerAnswer(
          { db, now },
          { queueItemId: action.queueItemId, posted: action.posted },
        );
        if (!answered.ok) {
          logger.error('queue.owner_answer_not_recorded', { code: answered.error.code });
        } else if (!answered.value.applied) {
          logger.warn('queue.owner_answer_deferred', {
            recorded: answered.value.recorded,
            message: 'The publication keeps the answer; the next read pass applies it.',
          });
        }
        return jsonResponse({ ok: true, changed: result.value.changed });
      }
    }
  } catch (error) {
    logger.error('queue.crashed', { error });
    return failureResponse(
      { code: 'DB_UNAVAILABLE', message: 'The database is not responding. Try again in a moment.', retryable: true },
      503,
    );
  }
}
