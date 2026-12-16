import { getRefund } from '@/foundation/commerce/repo';
import { resolveUncertainRefund } from '@/foundation/commerce/refund';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { refundResolveBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ refundId: string }> },
): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const { refundId } = await params;
  const body = await readStrictBody(request, refundResolveBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    await getRefund(access.db, owned.projectId, refundId);
    const result = await resolveUncertainRefund(access.db, access.owner.ownerId, {
      refundId,
      action: body.data.action,
      ...(body.data.refundRef ? { refundRef: body.data.refundRef } : {}),
    });
    return jsonOk({
      refund: {
        refundId: result.refund.refundId,
        saleId: result.refund.saleId,
        amountMinor: result.refund.amountMinor,
        state: result.refund.state,
        failureCode: result.refund.failureCode,
      },
      outcome: result.outcome,
    });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/refunds/[refundId]/resolve',
      action: body.data.action,
      projectId: owned.projectId,
    });
  }
}
