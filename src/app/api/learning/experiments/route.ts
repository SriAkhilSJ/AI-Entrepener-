/** GET /api/learning/experiments — project-scoped experiments list. */

import { jsonResponse } from '@/foundation/auth/request';
import { listExperiments } from '@/foundation/learning/repo';
import { guard, learningRefusal, ownedProjectId } from '@/app/api/learning/shared';

export const dynamic = 'force-dynamic';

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
    const page = await listExperiments(access.db, projectId, {
      ...(cursor !== null ? { cursor } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
    return jsonResponse({ ok: true, projectId, items: page.items, nextCursor: page.nextCursor });
  } catch (error) {
    return learningRefusal(error, 'learning.experiments_get_failed');
  }
}
