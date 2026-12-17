import { connectInstagramWithToken } from '@/foundation/instagram/connection';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { instagramConnectBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, instagramConnectBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    const display = await connectInstagramWithToken(access.db, access.owner.ownerId, {
      projectId: owned.projectId,
      providerAccountId: body.data.providerAccountId,
      username: body.data.username,
      token: body.data.token,
    });
    return jsonOk({ connection: display });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/instagram/connect',
      action: 'connect',
      projectId: owned.projectId,
    });
  }
}
