import {
  createDataRequestService,
  processDataRequest,
} from '@/foundation/commerce/privacy';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { dataRequestBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, dataRequestBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    const subjectRef = body.data.subjectRef ?? 'portfolio-owner';
    const created = await createDataRequestService(access.db, owned.projectId, {
      kind: body.data.kind,
      subjectRef,
      format: body.data.kind === 'export' ? body.data.format ?? null : null,
    });
    const processed = await processDataRequest(access.db, owned.projectId, created.requestId);
    const req = processed.request;
    return jsonOk({
      request: {
        requestId: req.requestId,
        kind: req.kind,
        format: req.format,
        state: req.state,
        resultRef: req.resultRef,
        requestedAt: req.requestedAt,
        completedAt: req.completedAt,
        errorCode: req.errorCode,
      },
      summary:
        body.data.kind === 'export'
          ? { format: req.format, ready: processed.payload !== undefined }
          : { state: req.state },
    });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/data/requests',
      action: body.data.kind,
      projectId: owned.projectId,
    });
  }
}
