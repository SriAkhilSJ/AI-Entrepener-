/** Owner privacy requests: create/process/retrieve export and list. */

import { z } from 'zod';
import { jsonResponse } from '@/foundation/auth/request';
import {
  commerceRefusal,
  guard,
  ownedProjectId,
  readStrictBody,
} from '@/app/api/commerce/shared';
import {
  createDataRequestService,
  listDataRequestsService,
  processDataRequest,
  retrieveDataRequestExport,
} from '@/foundation/commerce/privacy';

export const dynamic = 'force-dynamic';

const createSchema = z
  .object({
    action: z.literal('create'),
    projectId: z.string().min(1),
    kind: z.enum(['export', 'deletion']),
    subjectRef: z.string().min(1),
    format: z.enum(['json', 'csv']).nullable().optional(),
  })
  .strict();

const processSchema = z
  .object({
    action: z.literal('process'),
    projectId: z.string().min(1),
    requestId: z.string().min(1),
  })
  .strict();

const retrieveSchema = z
  .object({
    action: z.literal('retrieve'),
    projectId: z.string().min(1),
    requestId: z.string().min(1),
  })
  .strict();

const postSchema = z.discriminatedUnion('action', [createSchema, processSchema, retrieveSchema]);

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
    const requestId = url.searchParams.get('requestId');
    if (requestId) {
      const result = await retrieveDataRequestExport(access.db, projectId, requestId, {
        logger: undefined,
      });
      return jsonResponse({ ok: true, request: result.request, payload: result.payload });
    }
    const page = await listDataRequestsService(access.db, projectId, {
      ...(url.searchParams.get('cursor') ? { cursor: url.searchParams.get('cursor')! } : {}),
      ...(url.searchParams.get('limit') ? { limit: Number(url.searchParams.get('limit')) } : {}),
    });
    return jsonResponse({ ok: true, items: page.items, nextCursor: page.nextCursor });
  } catch (error) {
    return commerceRefusal(error, 'commerce.privacy_requests_get_failed');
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
      const created = await createDataRequestService(access.db, projectId, {
        kind: body.value.kind,
        subjectRef: body.value.subjectRef,
        ...(body.value.format === undefined ? {} : { format: body.value.format }),
      });
      return jsonResponse({ ok: true, request: created }, 201);
    }
    if (body.value.action === 'process') {
      const result = await processDataRequest(access.db, projectId, body.value.requestId);
      return jsonResponse({ ok: true, request: result.request, payload: result.payload });
    }
    const result = await retrieveDataRequestExport(access.db, projectId, body.value.requestId);
    return jsonResponse({ ok: true, request: result.request, payload: result.payload });
  } catch (error) {
    return commerceRefusal(error, 'commerce.privacy_requests_post_failed');
  }
}
