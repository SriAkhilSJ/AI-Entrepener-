/** GET /api/learning/ops — exact bounded owner summary (no PII/customer data). */

import { jsonResponse } from '@/foundation/auth/request';
import {
  countPlaybookByState,
  countRunningExperiments,
  latestPlanChange,
  latestWeeklyAnalysis,
} from '@/foundation/learning/repo';
import { guard, learningRefusal, ownedProjectId } from '@/app/api/learning/shared';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const access = await guard(request);
  if (!access.ok) return access.response;
  try {
    const url = new URL(request.url);
    const projectId = await ownedProjectId(
      access.db,
      access.owner.ownerId,
      url.searchParams.get('projectId') ?? '',
    );
    const [analysis, plan, runningExperiments, playbook] = await Promise.all([
      latestWeeklyAnalysis(access.db, projectId),
      latestPlanChange(access.db, projectId),
      countRunningExperiments(access.db, projectId),
      countPlaybookByState(access.db, projectId),
    ]);
    return jsonResponse({
      projectId,
      lastAnalysisWeekKey: analysis?.weekKey ?? null,
      lastAnalysisState: analysis?.state ?? null,
      activePlanState: plan?.state ?? null,
      runningExperiments,
      ownerInputRequired: analysis?.ownerInputRequired ?? false,
      playbookActive: playbook.active,
      playbookRetired: playbook.retired,
    });
  } catch (error) {
    return learningRefusal(error, 'learning.ops_get_failed');
  }
}
