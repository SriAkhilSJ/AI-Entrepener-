/** POST /api/learning/weekly/[analysisId]/answer — owner answer to the three-failure question. */

import { z } from 'zod';
import { jsonResponse } from '@/foundation/auth/request';
import { recordOwnerAnswer } from '@/foundation/learning/planChange';
import { resolveLearningRuntime } from '@/foundation/learning/runtime';
import {
  guard,
  learningRefusal,
  ownedProjectId,
  readStrictBody,
  sanitizeAnalysis,
} from '@/app/api/learning/shared';

export const dynamic = 'force-dynamic';

const schema = z.object({ answer: z.string().min(1).max(500) }).strict();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ analysisId: string }> },
): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, schema);
  if (!body.ok) return body.response;
  try {
    const url = new URL(request.url);
    const projectId = await ownedProjectId(
      access.db,
      access.owner.ownerId,
      url.searchParams.get('projectId') ?? '',
    );
    const { analysisId } = await params;
    const now = resolveLearningRuntime(access.db).now();
    const analysis = await recordOwnerAnswer(
      access.db,
      access.owner.ownerId,
      projectId,
      analysisId,
      body.value.answer,
      { now: () => now },
    );
    return jsonResponse({ ok: true, analysis: sanitizeAnalysis(analysis) });
  } catch (error) {
    return learningRefusal(error, 'learning.answer_post_failed');
  }
}
