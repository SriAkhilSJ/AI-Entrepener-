/** GET/POST /api/learning/plan-changes — list proposals, propose through U4. */

import { z } from 'zod';
import { jsonResponse } from '@/foundation/auth/request';
import { learningPlanScopeValue } from '@/foundation/db/u7-schema';
import { listPlanChanges } from '@/foundation/learning/repo';
import { proposePlanChangeDetailed } from '@/foundation/learning/planChange';
import { resolveLearningRuntime } from '@/foundation/learning/runtime';
import { guard, learningRefusal, ownedProjectId, readStrictBody } from '@/app/api/learning/shared';

export const dynamic = 'force-dynamic';

const postSchema = z
  .object({
    projectId: z.string().min(1),
    scope: z.enum(learningPlanScopeValue.enumValues),
    current: z.string().trim().min(1).max(1000),
    proposed: z.string().trim().min(1).max(1000),
    evidence: z
      .object({
        decisionId: z.string().min(1),
        observed: z.string().trim().min(1).max(1000),
        expected: z.string().trim().min(1).max(1000),
      })
      .strict(),
    attempt: z.number().int().min(1).max(3),
  })
  .strict();

export async function GET(request: Request): Promise<Response> {
  const access = await guard(request);
  if (!access.ok) return access.response;
  try {
    const url = new URL(request.url);
    const projectId = await ownedProjectId(
      access.db,
      access.owner.ownerId,
      url.searchParams.get('projectId') ?? '',
    );
    const cursor = url.searchParams.get('cursor');
    const limitRaw = url.searchParams.get('limit');
    const limit = limitRaw === null ? undefined : Number(limitRaw);
    const page = await listPlanChanges(access.db, projectId, {
      ...(cursor !== null ? { cursor } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
    return jsonResponse({ ok: true, projectId, items: page.items, nextCursor: page.nextCursor });
  } catch (error) {
    return learningRefusal(error, 'learning.plan_changes_get_failed');
  }
}

export async function POST(request: Request): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, postSchema);
  if (!body.ok) return body.response;
  try {
    const projectId = await ownedProjectId(access.db, access.owner.ownerId, body.value.projectId);
    const now = resolveLearningRuntime(access.db).now();
    const result = await proposePlanChangeDetailed(
      access.db,
      {
        projectId,
        scope: body.value.scope,
        current: body.value.current,
        proposed: body.value.proposed,
        evidence: body.value.evidence,
        attempt: body.value.attempt,
      },
      { now: () => now, actor: 'owner', ownerId: access.owner.ownerId },
    );
    return jsonResponse({
      ok: true,
      reviewItemId: result.reviewItemId,
      planChangeId: result.planChangeId,
      planChange: result.planChange,
    });
  } catch (error) {
    return learningRefusal(error, 'learning.plan_changes_post_failed');
  }
}
