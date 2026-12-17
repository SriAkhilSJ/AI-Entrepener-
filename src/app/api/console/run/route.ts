import { runNow } from '@/foundation/provider/operations';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { runBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, runBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    const result = await runNow(access.db, access.owner.ownerId, owned.projectId, {
      operationRef: body.data.operationRef,
      estimateMinor: body.data.estimateMinor,
      authorizationRef: body.data.authorizationRef,
    });
    return jsonOk({ jobId: result.jobId, started: result.started, reservationId: result.reservationId });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/run',
      action: 'run',
      projectId: owned.projectId,
    });
  }
}
