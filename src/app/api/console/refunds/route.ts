import { authorizeRefund } from '@/foundation/content/reviewDesk';
import { executeRefund } from '@/foundation/commerce/refund';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { refundBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, refundBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    const authorized = await authorizeRefund(access.db, access.owner.ownerId, owned.projectId, {
      saleId: body.data.saleId,
      amountMinor: body.data.amountMinor,
      reason: body.data.reason,
    });
    const refund = await executeRefund(access.db, owned.projectId, access.owner.ownerId, {
      saleId: body.data.saleId,
      amountMinor: body.data.amountMinor,
      authorizationId: authorized.authorizationId,
      reason: body.data.reason,
    });
    return jsonOk({
      refund: {
        refundId: refund.refundId,
        saleId: refund.saleId,
        amountMinor: refund.amountMinor,
        state: refund.state,
        failureCode: refund.failureCode,
      },
    });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/refunds',
      action: 'refund',
      projectId: owned.projectId,
    });
  }
}
