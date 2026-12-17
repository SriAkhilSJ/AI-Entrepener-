import { recordOwnerAnswer } from '@/foundation/learning/planChange';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { learningAnswerBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, learningAnswerBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    const analysis = await recordOwnerAnswer(
      access.db,
      access.owner.ownerId,
      owned.projectId,
      body.data.analysisId,
      body.data.answer,
    );
    return jsonOk({
      analysis: {
        analysisId: analysis.analysisId,
        state: analysis.state,
        answeredAt: analysis.answeredAt,
        ownerInputRequired: analysis.ownerInputRequired,
        answerRecorded: true,
      },
    });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/learning/answer',
      action: 'answer',
      projectId: owned.projectId,
    });
  }
}
