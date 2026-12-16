import { disconnectInstagram } from '@/foundation/instagram/connection';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { instagramDisconnectBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, instagramDisconnectBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    const display = await disconnectInstagram(access.db, access.owner.ownerId, {
      projectId: owned.projectId,
    });
    return jsonOk({ connection: display });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/instagram/disconnect',
      action: 'disconnect',
      projectId: owned.projectId,
    });
  }
}
