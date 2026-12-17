import { switchProvider } from '@/foundation/provider/operations';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { providerSwitchBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, providerSwitchBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    const controls = await switchProvider(access.db, access.owner.ownerId, owned.projectId, {
      capability: body.data.capability,
      provider: body.data.provider,
    });
    return jsonOk({ providers: controls });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/providers/switch',
      action: 'switch',
      projectId: owned.projectId,
    });
  }
}
