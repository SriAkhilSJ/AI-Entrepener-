/** Owner manual reconciliation: check / confirm_refund / confirm_not_refunded. */

import { z } from 'zod';
import { jsonResponse } from '@/foundation/auth/request';
import {
  commerceRefusal,
  guard,
  ownedProjectId,
  readStrictBody,
} from '@/app/api/commerce/shared';
import { resolveUncertainRefund } from '@/foundation/commerce/refund';
import { getRefund } from '@/foundation/commerce/repo';

export const dynamic = 'force-dynamic';

const schema = z
  .object({
    projectId: z.string().min(1),
    action: z.enum(['check', 'confirm_refund', 'confirm_not_refunded']),
    refundRef: z.string().min(1).optional(),
  })
  .strict();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ refundId: string }> },
): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, schema);
  if (!body.ok) return body.response;
  try {
    const { refundId } = await params;
    const projectId = await ownedProjectId(access.db, access.owner.ownerId, body.value.projectId);
    // Project-scope check first: a foreign refund is 404 before any provider call.
    await getRefund(access.db, projectId, refundId);
    const result = await resolveUncertainRefund(
      access.db,
      access.owner.ownerId,
      {
        refundId,
        action: body.value.action,
        ...(body.value.refundRef === undefined ? {} : { refundRef: body.value.refundRef }),
      },
    );
    return jsonResponse({ ok: true, refund: result.refund, outcome: result.outcome });
  } catch (error) {
    return commerceRefusal(error, 'commerce.refund_resolve_post_failed');
  }
}
