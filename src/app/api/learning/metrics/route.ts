/** GET /api/learning/metrics — project-scoped C7 MetricsView. */

import { jsonResponse } from '@/foundation/auth/request';
import { asProjectId } from '@/foundation/db/tenancy';
import { createMetricsVaultPort } from '@/foundation/learning/metricsVault';
import { LearningError } from '@/foundation/learning/errors';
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
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    if (from === null || to === null) {
      throw new LearningError('INVALID_INPUT', 'from and to are required.', { field: 'from' });
    }
    const port = createMetricsVaultPort(access.db);
    const view = await port.readMetrics(asProjectId(projectId), { from, to });
    return jsonResponse({ ok: true, projectId, ...view });
  } catch (error) {
    return learningRefusal(error, 'learning.metrics_get_failed');
  }
}
