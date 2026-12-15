/**
 * /api/review — the owner's single cross-project approvals surface.
 *
 * GET returns the owner's Waiting (and held) review items across all of their
 * projects, newest first, with keyset cursor pagination (max 50 per page).
 * POST approves, rejects or edits one item with a strict Zod body; another
 * owner's project/item is NotFound. Every decision is the owner's.
 */

import { z } from 'zod';

import { readJson, jsonResponse, failureResponse } from '@/foundation/auth/request';
import { scope } from '@/foundation/db/tenancy';
import { ContentError } from '@/foundation/content/contentRepo';
import {
  approveItem,
  editReviewItem,
  listApprovalQueue,
  rejectItem,
  type EditReviewItemPatch,
} from '@/foundation/content/reviewDesk';
import { resolveContentDeps } from '@/foundation/content/runtime';
import { ProviderError } from '@/foundation/provider/types';
import { guard, refusalFor } from '../projects/shared';

export const dynamic = 'force-dynamic';

const mediaSchema = z
  .object({
    mediaId: z.string().min(1),
    order: z.number().int().min(0),
    altText: z.string().optional(),
  })
  .strict();

const approveSchema = z
  .object({
    action: z.literal('approve'),
    projectId: z.string().min(1),
    itemId: z.string().min(1),
    version: z.number().int().min(1),
    contentHash: z.string().min(1),
    scheduledAt: z.union([z.string().min(1), z.date()]).optional(),
  })
  .strict();

const rejectSchema = z
  .object({
    action: z.literal('reject'),
    projectId: z.string().min(1),
    itemId: z.string().min(1),
    version: z.number().int().min(1),
    contentHash: z.string().min(1),
    reason: z.string().min(1),
  })
  .strict();

const editSchema = z
  .object({
    action: z.literal('edit'),
    projectId: z.string().min(1),
    itemId: z.string().min(1),
    patch: z.record(z.unknown()).optional(),
    caption: z.string().optional(),
    disclosure: z.string().nullable().optional(),
    media: z.array(mediaSchema).optional(),
    firstComment: z.string().nullable().optional(),
    locationId: z.string().nullable().optional(),
    linkUrl: z.string().nullable().optional(),
    to: z.string().optional(),
    text: z.string().optional(),
    saleId: z.string().optional(),
    amountMinor: z.number().int().min(0).optional(),
  })
  .strict();

const reviewPostSchema = z.discriminatedUnion('action', [
  approveSchema,
  rejectSchema,
  editSchema,
]);

const REVIEW_STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  INVALID_INPUT: 400,
  MISSING_PROJECT_SCOPE: 400,
  INVALID_STATE: 409,
  APPROVAL_STALE: 409,
  APPROVAL_NOT_ACTIVE: 409,
  APPROVAL_SCOPE_MISMATCH: 409,
  PROJECT_PAUSED: 409,
  AUTHORIZATION_CONSUMED: 409,
  AUTHORIZATION_EXPIRED: 409,
  PREVIEW_TOO_LARGE: 413,
};

function reviewRefusalFor(error: unknown, event: string): Response {
  if (error instanceof ContentError) {
    return failureResponse(
      { code: error.code, message: error.message, retryable: error.retryable },
      REVIEW_STATUS[error.code] ?? 400,
    );
  }
  if (error instanceof ProviderError) {
    return failureResponse(
      { code: error.code, message: error.message, retryable: error.retryable },
      error.code === 'PROVIDER_UNAVAILABLE' ? 503 : 400,
    );
  }
  return refusalFor(error, event);
}

export async function GET(request: Request): Promise<Response> {
  const access = await guard(request);
  if (!access.ok) return access.response;

  try {
    const url = new URL(request.url);
    const cursorRaw = url.searchParams.get('cursor');
    const cursor = cursorRaw === null || cursorRaw === '' ? undefined : cursorRaw;
    const limitRaw = url.searchParams.get('limit');
    let limit: number | undefined;
    if (limitRaw !== null && limitRaw !== '') {
      if (!/^\d+$/.test(limitRaw)) {
        throw new ContentError('INVALID_INPUT', 'limit must be a positive integer.', {
          field: 'limit',
        });
      }
      limit = Number(limitRaw);
      if (!Number.isInteger(limit) || limit < 1) {
        throw new ContentError('INVALID_INPUT', 'limit must be a positive integer.', {
          field: 'limit',
        });
      }
    }
    const deps = resolveContentDeps(access.db);
    const page = await listApprovalQueue(access.db, access.owner.ownerId, {
      ...(cursor === undefined ? {} : { cursor }),
      ...(limit === undefined ? {} : { limit }),
      now: deps.now,
    });
    return jsonResponse({ ok: true, items: page.items, nextCursor: page.nextCursor });
  } catch (error) {
    return reviewRefusalFor(error, 'u4.review.read_failed');
  }
}

export async function POST(request: Request): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;

  const body = await readJson(request);
  if (!body.ok) {
    return refusalFor(new TypeError('the body is not JSON'), 'u4.review.request_failed');
  }
  const parsed = reviewPostSchema.safeParse(body.value);
  if (!parsed.success) {
    return refusalFor(
      new TypeError(parsed.error.issues[0]?.message ?? 'the body is not a review request'),
      'u4.review.request_failed',
    );
  }

  try {
    const data = parsed.data;
    const projectId = scope(data.projectId).projectId;
    const deps = resolveContentDeps(access.db);
    const options = { now: deps.now, logger: deps.logger };

    if (data.action === 'approve') {
      const approval = await approveItem(
        access.db,
        access.owner.ownerId,
        projectId,
        data.itemId,
        data.version,
        data.contentHash,
        data.scheduledAt,
        options,
      );
      return jsonResponse({ ok: true, approval });
    }

    if (data.action === 'reject') {
      const reviewItem = await rejectItem(
        access.db,
        access.owner.ownerId,
        projectId,
        data.itemId,
        data.version,
        data.contentHash,
        data.reason,
        options,
      );
      return jsonResponse({ ok: true, reviewItem });
    }

    const editPatch: EditReviewItemPatch = {
      ...(data.patch === undefined ? {} : data.patch),
    };
    const flat: Partial<Record<string, unknown>> = {
      caption: data.caption,
      disclosure: data.disclosure,
      media: data.media,
      firstComment: data.firstComment,
      locationId: data.locationId,
      linkUrl: data.linkUrl,
      to: data.to,
      text: data.text,
      saleId: data.saleId,
      amountMinor: data.amountMinor,
    };
    for (const [key, value] of Object.entries(flat)) {
      if (value !== undefined) editPatch[key] = value;
    }
    const reviewItem = await editReviewItem(
      access.db,
      access.owner.ownerId,
      projectId,
      data.itemId,
      editPatch,
      options,
    );
    return jsonResponse({ ok: true, reviewItem });
  } catch (error) {
    return reviewRefusalFor(error, 'u4.review.request_failed');
  }
}
