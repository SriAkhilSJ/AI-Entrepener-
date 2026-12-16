/** POST /api/learning/weekly/run — owner-triggered weekly analysis. */

import { z } from 'zod';
import { jsonResponse } from '@/foundation/auth/request';
import { runWeeklyAnalysis } from '@/foundation/learning/weeklyAnalysis';
import { LearningError } from '@/foundation/learning/errors';
import { resolveLearningRuntime } from '@/foundation/learning/runtime';
import {
  guard,
  learningRefusal,
  ownedProjectId,
  readStrictBody,
  sanitizeAnalysis,
} from '@/app/api/learning/shared';

export const dynamic = 'force-dynamic';

const schema = z.object({ projectId: z.string().min(1) }).strict();

export async function POST(request: Request): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, schema);
  if (!body.ok) return body.response;
  try {
    const projectId = await ownedProjectId(access.db, access.owner.ownerId, body.value.projectId);
    const now = resolveLearningRuntime(access.db).now();
    const analysis = await runWeeklyAnalysis(access.db, projectId, {
      now,
      trigger: 'owner',
      ownerId: access.owner.ownerId,
    });
    if (analysis === null) throw new LearningError('INVALID_INPUT', 'The analysis was skipped.');
    return jsonResponse({ ok: true, analysis: sanitizeAnalysis(analysis) });
  } catch (error) {
    return learningRefusal(error, 'learning.weekly_run_failed');
  }
}
