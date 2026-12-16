import { consumeOperationConfirmation } from '@/foundation/provider/operations';
import { retryRender } from '@/foundation/content/renderService';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { studioRetryBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, studioRetryBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    const consumed = await consumeOperationConfirmation(
      access.db,
      access.owner.ownerId,
      owned.projectId,
      {
        authorizationRef: body.data.authorizationRef,
        operationRef: body.data.operationRef,
        kind: 'render',
        estimateMinor: body.data.estimateMinor,
      },
    );
    const result = await retryRender(
      access.db,
      access.owner.ownerId,
      owned.projectId,
      body.data.contentItemId,
      { confirmedOperation: consumed.snapshot },
    );
    return jsonOk({
      renderId: result.renderId,
      jobId: result.jobId,
      renderJob: {
        renderId: result.renderJob.renderId,
        status: result.renderJob.status,
        renderer: result.renderJob.renderer,
        format: result.renderJob.format,
      },
      job: { jobId: result.job.jobId, kind: result.job.kind, status: result.job.status },
    });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/studio/retry',
      action: 'retry',
      projectId: owned.projectId,
    });
  }
}
