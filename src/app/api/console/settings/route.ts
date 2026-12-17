import { projectRepo, setAutonomyMode } from '@/foundation/project/repo';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { settingsBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, settingsBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    let project = null;
    if (body.data.autonomyMode) {
      project = await setAutonomyMode(
        access.db,
        access.owner.ownerId,
        owned.projectId,
        body.data.autonomyMode,
      );
    }
    if (body.data.patch) {
      project = await projectRepo(access.owner.ownerId, { db: access.db }).updateSettings(
        owned.projectId as never,
        body.data.patch,
      );
    }
    if (!project) {
      project = await projectRepo(access.owner.ownerId, { db: access.db }).get(owned.projectId as never);
    }
    return jsonOk({ project });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/settings',
      action: 'settings',
      projectId: owned.projectId,
    });
  }
}
