import { runWeeklyAnalysis } from '@/foundation/learning/weeklyAnalysis';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { learningRunBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, learningRunBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    const analysis = await runWeeklyAnalysis(access.db, owned.projectId, {
      trigger: 'owner',
      ownerId: access.owner.ownerId,
    });
    return jsonOk({
      analysis: analysis
        ? {
            analysisId: analysis.analysisId,
            weekKey: analysis.weekKey,
            state: analysis.state,
            weakestGate: analysis.weakestGate,
            patternSummary: analysis.patternSummary,
            ownerInputRequired: analysis.ownerInputRequired,
            ownerQuestion: analysis.ownerQuestion,
          }
        : null,
    });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/learning/run',
      action: 'run',
      projectId: owned.projectId,
    });
  }
}
