/**
 * GET /api/projects — the portfolio. POST /api/projects — a new project (C1, §W2).
 *
 * The list is the owner's own projects and nothing else (BR1.14): the repository is
 * built from the session's owner id, so there is no argument that could widen it.
 *
 * Create validates before it writes (BR1.3, BR1.4): the body is parsed against the
 * boundary schema, which refuses an unknown field rather than dropping it, and the
 * project, its settings, its `Initializing` state and its audit entry land in one
 * transaction.
 */

import { readJson, jsonResponse } from '@/foundation/auth/request';
import { projectRepo } from '@/foundation/project/repo';
import { guard, refusalFor } from './shared';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const access = await guard(request);
  if (!access.ok) return access.response;

  try {
    const projects = await projectRepo(access.owner.ownerId, { db: access.db }).list();
    return jsonResponse({ ok: true, projects });
  } catch (error) {
    return refusalFor(error, 'u1.projects.list_failed');
  }
}

export async function POST(request: Request): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;

  const body = await readJson(request);
  if (!body.ok) return refusalFor(new TypeError('the body is not JSON'), 'u1.projects.create_failed');

  try {
    const project = await projectRepo(access.owner.ownerId, { db: access.db }).create(body.value as never);
    return jsonResponse({ ok: true, project }, 201);
  } catch (error) {
    return refusalFor(error, 'u1.projects.create_failed');
  }
}
