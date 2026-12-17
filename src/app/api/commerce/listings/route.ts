/** Owner listings: create/edit (submits to U4 review) and list/detail. */

import { z } from 'zod';
import { jsonResponse, failureResponse } from '@/foundation/auth/request';
import {
  commerceRefusal,
  guard,
  ownedProjectId,
  readStrictBody,
} from '@/app/api/commerce/shared';
import {
  createListing,
  editListing,
  listListingsForProject,
} from '@/foundation/commerce/listing';
import { getListing } from '@/foundation/commerce/repo';

export const dynamic = 'force-dynamic';

const createSchema = z
  .object({
    action: z.literal('create'),
    projectId: z.string().min(1),
    offerId: z.string().min(1),
    title: z.string().min(1),
    priceMinor: z.number().int().min(0),
    currency: z.string().min(1),
    whatBuyerReceives: z.string().min(1),
    fileMediaId: z.string().nullable().optional(),
  })
  .strict();

const editSchema = z
  .object({
    action: z.literal('edit'),
    projectId: z.string().min(1),
    listingId: z.string().min(1),
    title: z.string().min(1).optional(),
    priceMinor: z.number().int().min(0).optional(),
    currency: z.string().min(1).optional(),
    whatBuyerReceives: z.string().min(1).optional(),
    fileMediaId: z.string().nullable().optional(),
    checkoutPath: z.string().min(1).optional(),
  })
  .strict();

const submitSchema = z
  .object({
    action: z.literal('submit'),
    projectId: z.string().min(1),
    listingId: z.string().min(1),
  })
  .strict();

const postSchema = z.discriminatedUnion('action', [createSchema, editSchema, submitSchema]);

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
    const listingId = url.searchParams.get('listingId');
    if (listingId) {
      const listing = await getListing(access.db, projectId, listingId);
      return jsonResponse({ ok: true, listing });
    }
    const page = await listListingsForProject(access.db, projectId, {
      ...(url.searchParams.get('cursor') ? { cursor: url.searchParams.get('cursor')! } : {}),
      ...(url.searchParams.get('limit') ? { limit: Number(url.searchParams.get('limit')) } : {}),
    });
    return jsonResponse({ ok: true, items: page.items, nextCursor: page.nextCursor });
  } catch (error) {
    return commerceRefusal(error, 'commerce.listings_get_failed');
  }
}

export async function POST(request: Request): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, postSchema);
  if (!body.ok) return body.response;
  try {
    const projectId = await ownedProjectId(access.db, access.owner.ownerId, body.value.projectId);
    let row;
    if (body.value.action === 'create') {
      row = await createListing(access.db, projectId, {
        offerId: body.value.offerId,
        title: body.value.title,
        priceMinor: body.value.priceMinor,
        currency: body.value.currency,
        whatBuyerReceives: body.value.whatBuyerReceives,
        ...(body.value.fileMediaId === undefined ? {} : { fileMediaId: body.value.fileMediaId }),
      });
    } else if (body.value.action === 'edit') {
      row = await editListing(access.db, projectId, body.value.listingId, {
        ...(body.value.title === undefined ? {} : { title: body.value.title }),
        ...(body.value.priceMinor === undefined ? {} : { priceMinor: body.value.priceMinor }),
        ...(body.value.currency === undefined ? {} : { currency: body.value.currency }),
        ...(body.value.whatBuyerReceives === undefined
          ? {}
          : { whatBuyerReceives: body.value.whatBuyerReceives }),
        ...(body.value.fileMediaId === undefined ? {} : { fileMediaId: body.value.fileMediaId }),
        ...(body.value.checkoutPath === undefined ? {} : { checkoutPath: body.value.checkoutPath }),
      });
    } else {
      row = await editListing(access.db, projectId, body.value.listingId, {});
    }
    if (!row) return failureResponse({ code: 'NOT_FOUND', message: 'That listing was not found.', retryable: false }, 404);
    return jsonResponse(
      {
        ok: true,
        listingId: row.listingId,
        version: row.version,
        contentHash: row.contentHash,
        reviewItemId: row.reviewItemId,
        state: row.state,
        listing: row,
      },
      body.value.action === 'create' ? 201 : 200,
    );
  } catch (error) {
    return commerceRefusal(error, 'commerce.listings_post_failed');
  }
}
