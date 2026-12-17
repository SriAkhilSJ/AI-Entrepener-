import { proposeLatestDecisionPlanChange } from '@/foundation/learning/readModels';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { planChangeBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, planChangeBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    const result = await proposeLatestDecisionPlanChange(
      access.db,
      access.owner.ownerId,
      owned.projectId,
    );
    return jsonOk({ reviewItemId: result.reviewItemId, planChangeId: result.planChangeId, approved: false });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/brain/plan-change',
      action: 'plan-change',
      projectId: owned.projectId,
    });
  }
}
