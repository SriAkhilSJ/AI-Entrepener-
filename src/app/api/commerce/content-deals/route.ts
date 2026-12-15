/** Owner content deals: create, transition, list/detail. */

import { z } from 'zod';
import { jsonResponse } from '@/foundation/auth/request';
import {
  commerceRefusal,
  guard,
  ownedProjectId,
  readStrictBody,
} from '@/app/api/commerce/shared';
import {
  createContentDealService,
  getContentDealService,
  listContentDealsService,
  transitionContentDeal,
} from '@/foundation/commerce/contentDeal';

export const dynamic = 'force-dynamic';

const createSchema = z
  .object({
    action: z.literal('create'),
    projectId: z.string().min(1),
    offerId: z.string().min(1),
    clientRef: z.string().min(1),
    title: z.string().min(1),
    deliverables: z.array(z.record(z.string(), z.unknown())).min(1),
    amountMinor: z.number().int().min(0),
    currency: z.string().min(1).optional(),
  })
  .strict();

const transitionSchema = z
  .object({
    action: z.literal('transition'),
    projectId: z.string().min(1),
    dealId: z.string().min(1),
    to: z.enum(['Active', 'DeliverablesSubmitted', 'Approved', 'Paid', 'Completed', 'Cancelled']),
    deliverables: z.array(z.record(z.string(), z.unknown())).min(1).optional(),
    ownerConfirmedPayment: z.boolean().optional(),
  })
  .strict();

const postSchema = z.discriminatedUnion('action', [createSchema, transitionSchema]);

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
    const dealId = url.searchParams.get('dealId');
    if (dealId) {
      const deal = await getContentDealService(access.db, projectId, dealId);
      return jsonResponse({ ok: true, deal });
    }
    const page = await listContentDealsService(access.db, projectId, {
      ...(url.searchParams.get('cursor') ? { cursor: url.searchParams.get('cursor')! } : {}),
      ...(url.searchParams.get('limit') ? { limit: Number(url.searchParams.get('limit')) } : {}),
    });
    return jsonResponse({ ok: true, items: page.items, nextCursor: page.nextCursor });
  } catch (error) {
    return commerceRefusal(error, 'commerce.content_deals_get_failed');
  }
}

export async function POST(request: Request): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, postSchema);
  if (!body.ok) return body.response;
  try {
    const projectId = await ownedProjectId(access.db, access.owner.ownerId, body.value.projectId);
    if (body.value.action === 'create') {
      const deal = await createContentDealService(access.db, {
        projectId,
        offerId: body.value.offerId,
        clientRef: body.value.clientRef,
        title: body.value.title,
        deliverables: body.value.deliverables,
        amountMinor: body.value.amountMinor,
        ...(body.value.currency === undefined ? {} : { currency: body.value.currency }),
      });
      return jsonResponse({ ok: true, deal }, 201);
    }
    const deal = await transitionContentDeal(access.db, {
      projectId,
      dealId: body.value.dealId,
      to: body.value.to,
      ...(body.value.deliverables === undefined ? {} : { deliverables: body.value.deliverables }),
      ...(body.value.ownerConfirmedPayment === undefined
        ? {}
        : { ownerConfirmedPayment: body.value.ownerConfirmedPayment }),
    });
    return jsonResponse({ ok: true, deal });
  } catch (error) {
    return commerceRefusal(error, 'commerce.content_deals_post_failed');
  }
}
