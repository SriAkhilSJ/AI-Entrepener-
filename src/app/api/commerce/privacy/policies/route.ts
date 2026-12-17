/** Owner retention policies: upsert active policy and list. */

import { z } from 'zod';
import { jsonResponse } from '@/foundation/auth/request';
import {
  commerceRefusal,
  guard,
  ownedProjectId,
  readStrictBody,
} from '@/app/api/commerce/shared';
import {
  listRetentionPoliciesService,
  setRetentionPolicyService,
} from '@/foundation/commerce/privacy';

export const dynamic = 'force-dynamic';

const schema = z
  .object({
    projectId: z.string().min(1),
    dataType: z.enum([
      'buyer_contact',
      'dm_conversation',
      'comment_author',
      'click_meta',
      'sale_record',
      'refund_record',
      'delivery_record',
    ]),
    retentionDays: z.number().int().min(1),
    action: z.enum(['delete', 'anonymize', 'retain_financial']),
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
    const page = await listRetentionPoliciesService(access.db, projectId, {
      ...(url.searchParams.get('cursor') ? { cursor: url.searchParams.get('cursor')! } : {}),
      ...(url.searchParams.get('limit') ? { limit: Number(url.searchParams.get('limit')) } : {}),
    });
    return jsonResponse({ ok: true, items: page.items, nextCursor: page.nextCursor });
  } catch (error) {
    return commerceRefusal(error, 'commerce.privacy_policies_get_failed');
  }
}

export async function POST(request: Request): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, schema);
  if (!body.ok) return body.response;
  try {
    const projectId = await ownedProjectId(access.db, access.owner.ownerId, body.value.projectId);
    const policy = await setRetentionPolicyService(access.db, projectId, {
      dataType: body.value.dataType,
      retentionDays: body.value.retentionDays,
      action: body.value.action,
    });
    return jsonResponse({ ok: true, policy }, 201);
  } catch (error) {
    return commerceRefusal(error, 'commerce.privacy_policies_post_failed');
  }
}
