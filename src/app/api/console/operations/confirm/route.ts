import { confirmOperation } from '@/foundation/provider/operations';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { confirmBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, confirmBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    const confirmation = await confirmOperation(access.db, access.owner.ownerId, owned.projectId, {
      operationRef: body.data.operationRef,
      kind: body.data.kind,
      ...(body.data.targetId ? { targetId: body.data.targetId } : {}),
      estimateMinor: body.data.estimateMinor,
      note: body.data.note,
      ...(body.data.overCapAuthorizationId
        ? { overCapAuthorizationId: body.data.overCapAuthorizationId }
        : {}),
    });
    return jsonOk({ ...confirmation });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/operations/confirm',
      action: 'confirm',
      projectId: owned.projectId,
    });
  }
}
