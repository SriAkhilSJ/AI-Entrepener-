import { askBrain } from '@/foundation/brain/brainAsk';
import { resolveBrainDeps } from '@/foundation/brain/runtime';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { askBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, askBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    const deps = resolveBrainDeps(access.db);
    const result = await askBrain(
      access.db,
      owned.projectId,
      deps.hub,
      { question: body.data.question },
      { metricsPort: deps.metricsPort, now: deps.now, logger: deps.logger },
    );
    if (!result.ok || result.refused) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: {
            code: 'UNGROUNDED_ANSWER',
            message: 'The Brain could not ground an answer in your records, so it gave no answer.',
            retryable: false,
          },
        }),
        { status: 422, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } },
      );
    }
    return jsonOk({
      answer: result.answer,
      provider: result.provider,
      model: result.model,
      sources: result.sources,
      metricsState: result.metricsState,
      refused: false,
      decisionId: result.decision?.decisionId ?? null,
    });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/brain/ask',
      action: 'brain.ask',
      projectId: owned.projectId,
    });
  }
}
