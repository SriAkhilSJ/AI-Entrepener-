/** POST /api/learning/plan-changes/[planChangeId]/sync — bind U4 approval exactly. */

import { z } from 'zod';
import { jsonResponse } from '@/foundation/auth/request';
import { syncPlanChangeApproval } from '@/foundation/learning/planChange';
import { resolveLearningRuntime } from '@/foundation/learning/runtime';
import { guard, learningRefusal, ownedProjectId, readStrictBody } from '@/app/api/learning/shared';

export const dynamic = 'force-dynamic';

const schema = z.object({ projectId: z.string().min(1) }).strict();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ planChangeId: string }> },
): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, schema);
  if (!body.ok) return body.response;
  try {
    const { planChangeId } = await params;
    const projectId = await ownedProjectId(access.db, access.owner.ownerId, body.value.projectId);
    const now = resolveLearningRuntime(access.db).now();
    const result = await syncPlanChangeApproval(
      access.db,
      access.owner.ownerId,
      projectId,
      planChangeId,
      { now: () => now },
    );
    return jsonResponse({
      ok: true,
      planChange: result.planChange,
      experiment: result.experiment,
    });
  } catch (error) {
    return learningRefusal(error, 'learning.plan_change_sync_failed');
  }
}
