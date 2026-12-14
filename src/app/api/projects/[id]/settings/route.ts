/**
 * PATCH /api/projects/[id]/settings — the per-project switches (C1, BR1.6).
 *
 * A business-model change is applied going forward and its previous value is kept
 * in the audit entry the repository writes, so history is never rewritten.
 */

import { readJson, jsonResponse } from '@/foundation/auth/request';
import { projectRepo } from '@/foundation/project/repo';
import { guard, refusalFor } from '../../shared';

export const dynamic = 'force-dynamic';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;

  const { id } = await params;
  const payload = await readJson(request);
  if (!payload.ok) return refusalFor(new TypeError('the body is not JSON'), 'u1.projects.settings_failed');

  try {
    const project = await projectRepo(access.owner.ownerId, { db: access.db }).updateSettings(
      id as never,
      payload.value as never,
    );
    return jsonResponse({ ok: true, project });
  } catch (error) {
    return refusalFor(error, 'u1.projects.settings_failed');
  }
}
