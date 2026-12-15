/** Owner affiliate links: create tracked /go link and list. */

import { z } from 'zod';
import { jsonResponse } from '@/foundation/auth/request';
import {
  commerceRefusal,
  guard,
  ownedProjectId,
  readStrictBody,
} from '@/app/api/commerce/shared';
import {
  createAffiliateLinkService,
  listAffiliateLinksService,
} from '@/foundation/commerce/affiliate';

export const dynamic = 'force-dynamic';

const schema = z
  .object({
    projectId: z.string().min(1),
    offerId: z.string().min(1),
    targetUrl: z.string().min(1),
    program: z.string().nullable().optional(),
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
    const page = await listAffiliateLinksService(access.db, projectId, {
      ...(url.searchParams.get('cursor') ? { cursor: url.searchParams.get('cursor')! } : {}),
      ...(url.searchParams.get('limit') ? { limit: Number(url.searchParams.get('limit')) } : {}),
    });
    return jsonResponse({ ok: true, items: page.items, nextCursor: page.nextCursor });
  } catch (error) {
    return commerceRefusal(error, 'commerce.affiliate_links_get_failed');
  }
}

export async function POST(request: Request): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, schema);
  if (!body.ok) return body.response;
  try {
    const projectId = await ownedProjectId(access.db, access.owner.ownerId, body.value.projectId);
    const result = await createAffiliateLinkService(access.db, {
      projectId,
      offerId: body.value.offerId,
      targetUrl: body.value.targetUrl,
      ...(body.value.program === undefined ? {} : { program: body.value.program }),
    });
    return jsonResponse({ ok: true, ...result }, 201);
  } catch (error) {
    return commerceRefusal(error, 'commerce.affiliate_links_post_failed');
  }
}
