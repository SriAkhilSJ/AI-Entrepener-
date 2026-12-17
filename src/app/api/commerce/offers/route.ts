/** Owner offers: create and cursor list (<=50). */

import { z } from 'zod';
import { jsonResponse } from '@/foundation/auth/request';
import {
  commerceRefusal,
  guard,
  ownedProjectId,
  readStrictBody,
} from '@/app/api/commerce/shared';
import {
  createOfferForProject,
  listOffersForProject,
} from '@/foundation/commerce/listing';

export const dynamic = 'force-dynamic';

const createSchema = z
  .object({
    projectId: z.string().min(1),
    kind: z.enum(['affiliate', 'own_product', 'content_deal']),
    title: z.string().min(1),
    description: z.string().min(1),
    priceMinor: z.number().int().min(0).nullable().optional(),
    currency: z.string().min(1).optional(),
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
    const kindRaw = url.searchParams.get('kind');
    const limitRaw = url.searchParams.get('limit');
    const page = await listOffersForProject(access.db, projectId, {
      ...(url.searchParams.get('cursor') ? { cursor: url.searchParams.get('cursor')! } : {}),
      ...(limitRaw ? { limit: Number(limitRaw) } : {}),
      ...(kindRaw === 'affiliate' || kindRaw === 'own_product' || kindRaw === 'content_deal'
        ? { kind: kindRaw }
        : {}),
    });
    return jsonResponse({ ok: true, items: page.items, nextCursor: page.nextCursor });
  } catch (error) {
    return commerceRefusal(error, 'commerce.offers_get_failed');
  }
}

export async function POST(request: Request): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, createSchema);
  if (!body.ok) return body.response;
  try {
    const projectId = await ownedProjectId(access.db, access.owner.ownerId, body.value.projectId);
    const offer = await createOfferForProject(access.db, projectId, {
      kind: body.value.kind,
      title: body.value.title,
      description: body.value.description,
      ...(body.value.priceMinor === undefined ? {} : { priceMinor: body.value.priceMinor }),
      ...(body.value.currency === undefined ? {} : { currency: body.value.currency }),
    });
    return jsonResponse({ ok: true, offer }, 201);
  } catch (error) {
    return commerceRefusal(error, 'commerce.offers_post_failed');
  }
}
