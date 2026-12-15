/**
 * POST /api/projects/[id]/lifecycle — pause, resume, error, or any allowed move
 * (BR1.4, BR1.5, functional-spec §W4).
 *
 * The transition table decides, not this file: an iliegal move is refused with
 * `ILLEGAL_TRANSITION`, the state does not change, and the refusal is recorded
 * (§W4 §3). The console offers only `allowedNext(state)` and this route accepts
 * whatever the table allows, so nothing here has to be kept in step with the spec.
 */

import { z } from 'zod';

import { readJson, jsonResponse } from '@/foundation/auth/request';
import { onProjectPaused, onProjectResumed } from '@/foundation/content/reviewDesk';
import { lifecycleStateSchema, projectRepo } from '@/foundation/project/repo';
import { guard, refusalFor } from '../../shared';

export const dynamic = 'force-dynamic';

const body = z
  .object({
    state: lifecycleStateSchema,
    reason: z.string().max(280).optional(),
  })
  .strict();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;

  const { id } = await params;
  const payload = await readJson(request);
  if (!payload.ok) return refusalFor(new TypeError('the body is not JSON'), 'u1.projects.lifecycle_failed');

  const parsed = body.safeParse(payload.value);
  if (!parsed.success) {
    return refusalFor(
      new TypeError(parsed.error.issues[0]?.message ?? 'the body is not a lifecycle move'),
      'u1.projects.lifecycle_failed',
    );
  }

  try {
    const repo = projectRepo(access.owner.ownerId, { db: access.db });
    const before = await repo.get(id as never);
    const project = await repo.setLifecycle(
      id as never,
      parsed.data.state,
      parsed.data.reason ?? '',
    );
    // U4 content approval surface hooks (BR4.11): a real pause holds items and
    // blocks decisions; resuming from Paused returns approved-unscheduled items
    // to Waiting with their approvals invalidated. The lifecycle move itself is
    // already committed; the hook runs in its own transaction.
    if (parsed.data.state === 'Paused') {
      await onProjectPaused(access.db, id);
    } else if (before?.lifecycle === 'Paused' && parsed.data.state === 'Active') {
      await onProjectResumed(access.db, id);
    }
    return jsonResponse({ ok: true, project });
  } catch (error) {
    return refusalFor(error, 'u1.projects.lifecycle_failed');
  }
}
