import { consoleGuard, jsonError, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { reelGenerateBodySchema } from '@/foundation/console/validation';
import { generateReel, isReelGenerationError } from '@/foundation/reel/creator';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const REEL_STATUS: Record<string, number> = {
  INVALID_INPUT: 400,
  NOT_FOUND: 404,
  PROJECT_PAUSED: 409,
  REEL_ALREADY_RUNNING: 409,
  MODEL_FAILED: 502,
  PLAN_INVALID: 422,
  RULE_REFUSED: 422,
  RENDER_FAILED: 422,
  STORAGE_FAILED: 503,
  EVALUATION_FAILED: 422,
  REVIEW_FAILED: 422,
  GENERATION_FAILED: 500,
};

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, reelGenerateBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;

  const idempotencyKey = request.headers.get('idempotency-key')?.trim() ?? '';
  if (idempotencyKey.length > 100) {
    return jsonError('INVALID_INPUT', 'Idempotency-Key must be 100 characters or fewer.', 400);
  }

  try {
    const result = await generateReel(access.db, owned.projectId, {
      objective: body.data.objective,
      ...(body.data.audienceHint ? { audienceHint: body.data.audienceHint } : {}),
      ...(idempotencyKey !== '' ? { requestId: idempotencyKey } : {}),
    });
    return jsonOk({ reel: result }, result.reused ? 200 : 201);
  } catch (error) {
    if (isReelGenerationError(error)) {
      return jsonError(
        error.code,
        error.message || 'The reel could not be generated.',
        REEL_STATUS[error.code] ?? 500,
      );
    }
    return jsonError('REEL_GENERATION_FAILED', 'The reel could not be generated.', 500);
  }
}
