/** Owner refund execution (consumes existing console authorization) and list. */

import { z } from 'zod';
import { jsonResponse } from '@/foundation/auth/request';
import {
  commerceRefusal,
  guard,
  ownedProjectId,
  readStrictBody,
} from '@/app/api/commerce/shared';
import { executeRefund } from '@/foundation/commerce/refund';
import { listRefunds } from '@/foundation/commerce/repo';

export const dynamic = 'force-dynamic';

const schema = z
  .object({
    projectId: z.string().min(1),
    saleId: z.string().min(1),
    amountMinor: z.number().int().positive(),
    authorizationId: z.string().min(1),
    reason: z.string().min(1),
  })
  .strict();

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
    const stateRaw = url.searchParams.get('state');
    const page = await listRefunds(access.db, projectId, {
      ...(url.searchParams.get('cursor') ? { cursor: url.searchParams.get('cursor')! } : {}),
      ...(url.searchParams.get('limit') ? { limit: Number(url.searchParams.get('limit')) } : {}),
      ...(stateRaw &&
      ['Requested', 'Dispatching', 'Uncertain', 'Processing', 'Succeeded', 'Failed'].includes(
        stateRaw,
      )
        ? { state: stateRaw as never }
        : {}),
    });
    return jsonResponse({ ok: true, items: page.items, nextCursor: page.nextCursor });
  } catch (error) {
    return commerceRefusal(error, 'commerce.refunds_get_failed');
  }
}

export async function POST(request: Request): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, schema);
  if (!body.ok) return body.response;
  try {
    const projectId = await ownedProjectId(access.db, access.owner.ownerId, body.value.projectId);
    const refund = await executeRefund(access.db, projectId, access.owner.ownerId, {
      saleId: body.value.saleId,
      amountMinor: body.value.amountMinor,
      authorizationId: body.value.authorizationId,
      reason: body.value.reason,
    });
    return jsonResponse({ ok: true, refund }, 201);
  } catch (error) {
    return commerceRefusal(error, 'commerce.refunds_post_failed');
  }
}
