import { runResearch, DEFAULT_SEARCH_COST_CEILING_MINOR } from '@/foundation/brain/researchDesk';
import { resolveBrainDeps } from '@/foundation/brain/runtime';
import { consumeOperationConfirmation } from '@/foundation/provider/operations';
import { projectRepo } from '@/foundation/project/repo';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { researchBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, researchBodySchema);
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
        kind: 'research',
        estimateMinor: body.data.estimateMinor,
      },
    );
    let niche = body.data.niche;
    if (!niche) {
      const project = await projectRepo(access.owner.ownerId, { db: access.db }).get(
        owned.projectId as never,
      );
      niche = project?.niche ?? '';
    }
    const deps = resolveBrainDeps(access.db);
    const result = await runResearch(
      access.db,
      owned.projectId,
      deps.hub,
      { niche },
      {
        now: deps.now,
        logger: deps.logger,
        confirmedOperation: consumed.snapshot,
        costCeilingMinor: Math.max(DEFAULT_SEARCH_COST_CEILING_MINOR, consumed.snapshot.estimateMinor),
      },
    );
    return jsonOk({
      report: result.report,
      sources: result.sources,
      droppedClaims: result.droppedClaims,
      searchCalls: result.searchCalls,
      followUpCalls: result.followUpCalls,
    });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/brain/research',
      action: 'research',
      projectId: owned.projectId,
    });
  }
}
