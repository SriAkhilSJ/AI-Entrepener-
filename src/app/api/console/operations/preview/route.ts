import { previewOperation } from '@/foundation/provider/operations';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { previewBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, previewBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    const preview = await previewOperation(access.db, access.owner.ownerId, owned.projectId, {
      kind: body.data.kind,
      ...(body.data.targetId ? { targetId: body.data.targetId } : {}),
      ...(body.data.operationRef ? { operationRef: body.data.operationRef } : {}),
    });
    return jsonOk({ ...preview });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/operations/preview',
      action: 'preview',
      projectId: owned.projectId,
    });
  }
}
