/** GET /api/learning/analyses — project-scoped weekly analyses (no answer text). */

import { jsonResponse } from '@/foundation/auth/request';
import { listWeeklyAnalyses } from '@/foundation/learning/repo';
import { guard, learningRefusal, ownedProjectId, sanitizeAnalysis } from '@/app/api/learning/shared';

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
    const page = await listWeeklyAnalyses(access.db, projectId, {
      ...(cursor !== null ? { cursor } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
    return jsonResponse({
      ok: true,
      projectId,
      items: page.items.map(sanitizeAnalysis),
      nextCursor: page.nextCursor,
    });
  } catch (error) {
    return learningRefusal(error, 'learning.analyses_get_failed');
  }
}
