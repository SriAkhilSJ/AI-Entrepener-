/** Owner ops counts (project-scoped only, no PII). */

import { and, desc, eq } from 'drizzle-orm';
import { jsonResponse } from '@/foundation/auth/request';
import { commerceRefusal, guard, ownedProjectId } from '@/app/api/commerce/shared';
import { auditEntries } from '@/foundation/db/schema';
import {
  countCheckoutsByState,
  countDeliveriesByState,
  countOutbox,
  countRefundsByState,
} from '@/foundation/commerce/repo';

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
    const [checkouts, deliveries, refunds, outbox] = await Promise.all([
      countCheckoutsByState(access.db, projectId),
      countDeliveriesByState(access.db, projectId),
      countRefundsByState(access.db, projectId),
      countOutbox(access.db, projectId),
    ]);
    const [lastRetention] = await access.db
      .select({ occurredAt: auditEntries.occurredAt, details: auditEntries.details })
      .from(auditEntries)
      .where(
        and(
          eq(auditEntries.projectId, projectId),
          eq(auditEntries.action, 'retention.swept'),
        ),
      )
      .orderBy(desc(auditEntries.occurredAt))
      .limit(1);
    const details = lastRetention?.details;
    const rowsAffected =
      details && typeof details === 'object' && 'rowsAffected' in details
        ? Number((details as Record<string, unknown>)['rowsAffected'] ?? 0)
        : 0;
    return jsonResponse({
      ok: true,
      projectId,
      counts: {
        checkouts: {
          pending: checkouts.Pending,
          confirmed: checkouts.Confirmed,
          expired: checkouts.Expired,
        },
        deliveries: {
          expired: deliveries.Expired,
          exhausted: deliveries.Exhausted,
          revoked: deliveries.Revoked,
          issued: deliveries.Issued,
          downloaded: deliveries.Downloaded,
        },
        refunds: {
          processing: refunds.Processing,
          backlog:
            refunds.Requested +
            refunds.Dispatching +
            refunds.Uncertain +
            refunds.Processing,
          succeeded: refunds.Succeeded,
          failed: refunds.Failed,
        },
        outbox: { pending: outbox.pending, failed: outbox.failed },
        lastRetentionSweep: {
          occurredAt: lastRetention?.occurredAt ? lastRetention.occurredAt.toISOString() : null,
          rowsAffected,
        },
        webhookEvents: await countWebhookCount(access.db, projectId),
      },
    });
  } catch (error) {
    return commerceRefusal(error, 'commerce.ops_get_failed');
  }
}

async function countWebhookCount(
  db: Parameters<typeof countOutbox>[0],
  projectId: string,
): Promise<number> {
  const { countWebhookEvents } = await import('@/foundation/commerce/repo');
  return countWebhookEvents(db, projectId);
}
