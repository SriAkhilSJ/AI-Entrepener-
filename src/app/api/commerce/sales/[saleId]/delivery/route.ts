/** Owner issues/retrieves an existing private delivery link for a sale. */

import { z } from 'zod';
import { jsonResponse } from '@/foundation/auth/request';
import {
  commerceRefusal,
  guard,
  ownedProjectId,
  readStrictBody,
} from '@/app/api/commerce/shared';
import { issueDelivery } from '@/foundation/commerce/delivery';

export const dynamic = 'force-dynamic';

const schema = z.object({ projectId: z.string().min(1) }).strict();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ saleId: string }> },
): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, schema);
  if (!body.ok) return body.response;
  try {
    const { saleId } = await params;
    const projectId = await ownedProjectId(access.db, access.owner.ownerId, body.value.projectId);
    const delivery = await issueDelivery(access.db, projectId, saleId, { actor: 'owner' });
    return jsonResponse({ ok: true, delivery });
  } catch (error) {
    return commerceRefusal(error, 'commerce.sale_delivery_post_failed');
  }
}
