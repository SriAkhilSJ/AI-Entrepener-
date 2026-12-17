/**
 * /api/content — owner-only content plan, item, render, evaluation and submit.
 *
 * The session and same-origin check run before the body is parsed; the named
 * project must belong to the signed-in owner before anything is read or
 * written. Strict Zod schemas reject unknown fields. No route performs a
 * public action: publishing, selling and DM replies belong to U5/U6.
 */

import { z } from 'zod';

import { readJson, jsonResponse, failureResponse } from '@/foundation/auth/request';
import { scope } from '@/foundation/db/tenancy';
import { ContentError, createItem, createPlan, listItems, listPlans } from '@/foundation/content/contentRepo';
import { startRender } from '@/foundation/content/renderService';
import { resolveContentDeps } from '@/foundation/content/runtime';
import { submitForReview } from '@/foundation/content/reviewDesk';
import { ProjectNotFound, projectRepo } from '@/foundation/project/repo';
import { ProviderError } from '@/foundation/provider/types';
import { guard, refusalFor } from '../projects/shared';

export const dynamic = 'force-dynamic';

const pillarSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(500),
  })
  .strict();

const calendarSchema = z
  .object({
    date: z.string().trim().min(1).max(40),
    format: z.enum(['single_image', 'carousel', 'reel']),
    campaignId: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

const campaignSchema = z
  .object({
    campaignId: z.string().trim().min(1).max(120),
    objective: z.string().trim().min(1).max(500),
    startsAt: z.string().trim().min(1).max(40).optional(),
    endsAt: z.string().trim().min(1).max(40).optional(),
  })
  .strict();

const mediaSchema = z
  .object({
    mediaId: z.string().min(1),
    order: z.number().int().min(0),
    altText: z.string().optional(),
  })
  .strict();

const createPlanSchema = z
  .object({
    action: z.literal('create_plan'),
    projectId: z.string().min(1),
    strategyId: z.string().min(1),
    objective: z.string().trim().min(1).max(500),
    pillars: z.array(pillarSchema).max(50).optional(),
    calendar: z.array(calendarSchema).max(30).optional(),
    campaigns: z.array(campaignSchema).optional(),
  })
  .strict();

const createItemSchema = z
  .object({
    action: z.literal('create_item'),
    projectId: z.string().min(1),
    planId: z.string().min(1),
    briefId: z.string().min(1),
    objective: z.string().trim().min(1).max(500),
    format: z.enum(['single_image', 'carousel', 'reel']),
    caption: z.string().min(1),
    firstComment: z.string().nullable().optional(),
    locationId: z.string().nullable().optional(),
    isAffiliate: z.boolean().optional(),
    disclosure: z.string().nullable().optional(),
    media: z.array(mediaSchema),
    linkUrl: z.string().nullable().optional(),
  })
  .strict();

const renderSchema = z
  .object({
    action: z.literal('render'),
    projectId: z.string().min(1),
    contentItemId: z.string().min(1),
    rendererKind: z.enum(['local', 'canva', 'gemini_omni']).optional(),
  })
  .strict();

const evaluateSchema = z
  .object({
    action: z.literal('evaluate'),
    projectId: z.string().min(1),
    contentItemId: z.string().min(1),
  })
  .strict();

const submitSchema = z
  .object({
    action: z.literal('submit'),
    projectId: z.string().min(1),
    contentItemId: z.string().min(1),
  })
  .strict();

const contentPostSchema = z.discriminatedUnion('action', [
  createPlanSchema,
  createItemSchema,
  renderSchema,
  evaluateSchema,
  submitSchema,
]);

const CONTENT_STATUS: Record<string, number> = {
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
  EVALUATION_REQUIRED: 409,
  EVALUATION_FAILED: 422,
  RENDER_FAILED: 422,
  PREVIEW_TOO_LARGE: 413,
  BUDGET_APPROVAL_REQUIRED: 402,
};

function contentRefusalFor(error: unknown, event: string): Response {
  if (error instanceof ContentError) {
    return failureResponse(
      { code: error.code, message: error.message, retryable: error.retryable },
      CONTENT_STATUS[error.code] ?? 400,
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

export async function POST(request: Request): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;

  const body = await readJson(request);
  if (!body.ok) {
    return refusalFor(new TypeError('the body is not JSON'), 'u4.content.request_failed');
  }
  const parsed = contentPostSchema.safeParse(body.value);
  if (!parsed.success) {
    return refusalFor(
      new TypeError(parsed.error.issues[0]?.message ?? 'the body is not a content request'),
      'u4.content.request_failed',
    );
  }

  try {
    const projectId = scope(parsed.data.projectId).projectId;
    const project = await projectRepo(access.owner.ownerId, { db: access.db }).get(projectId);
    if (!project) throw new ProjectNotFound(projectId);
    const deps = resolveContentDeps(access.db);

    switch (parsed.data.action) {
      case 'create_plan': {
        const plan = await createPlan(
          access.db,
          projectId,
          {
            strategyId: parsed.data.strategyId,
            objective: parsed.data.objective,
            ...(parsed.data.pillars === undefined ? {} : { pillars: parsed.data.pillars }),
            ...(parsed.data.calendar === undefined ? {} : { calendar: parsed.data.calendar }),
            ...(parsed.data.campaigns === undefined ? {} : { campaigns: parsed.data.campaigns }),
          },
          { now: deps.now },
        );
        return jsonResponse({ ok: true, plan }, 201);
      }

      case 'create_item': {
        const item = await createItem(
          access.db,
          projectId,
          {
            planId: parsed.data.planId,
            briefId: parsed.data.briefId,
            objective: parsed.data.objective,
            format: parsed.data.format,
            caption: parsed.data.caption,
            ...(parsed.data.firstComment === undefined
              ? {}
              : { firstComment: parsed.data.firstComment }),
            ...(parsed.data.locationId === undefined
              ? {}
              : { locationId: parsed.data.locationId }),
            ...(parsed.data.isAffiliate === undefined
              ? {}
              : { isAffiliate: parsed.data.isAffiliate }),
            ...(parsed.data.disclosure === undefined
              ? {}
              : { disclosure: parsed.data.disclosure }),
            media: parsed.data.media,
            ...(parsed.data.linkUrl === undefined ? {} : { linkUrl: parsed.data.linkUrl }),
          },
          { now: deps.now },
        );
        return jsonResponse({ ok: true, item }, 201);
      }

      case 'render': {
        const started = await startRender(access.db, projectId, parsed.data.contentItemId, {
          ...deps.renderDeps,
          ...(parsed.data.rendererKind === undefined
            ? {}
            : { rendererKind: parsed.data.rendererKind }),
        });
        return jsonResponse(
          {
            ok: true,
            renderId: started.renderId,
            jobId: started.jobId,
            renderJob: started.renderJob,
            job: started.job,
          },
          202,
        );
      }

      case 'evaluate': {
        const evaluation = await deps.evaluator(
          access.db,
          projectId,
          parsed.data.contentItemId,
          deps.hub,
          { now: deps.now, logger: deps.logger },
        );
        return jsonResponse({ ok: true, evaluation });
      }

      case 'submit': {
        const reviewItem = await submitForReview(
          access.db,
          projectId,
          parsed.data.contentItemId,
          { now: deps.now, logger: deps.logger },
        );
        return jsonResponse({ ok: true, reviewItem }, 201);
      }
    }
  } catch (error) {
    return contentRefusalFor(error, 'u4.content.request_failed');
  }
}

export async function GET(request: Request): Promise<Response> {
  const access = await guard(request);
  if (!access.ok) return access.response;

  try {
    const url = new URL(request.url);
    const projectId = scope(url.searchParams.get('projectId') ?? '').projectId;
    const project = await projectRepo(access.owner.ownerId, { db: access.db }).get(projectId);
    if (!project) throw new ProjectNotFound(projectId);

    const plans = await listPlans(access.db, projectId);
    const items = await listItems(access.db, projectId);
    return jsonResponse({
      ok: true,
      projectId,
      plan: plans[0] ?? null,
      plans,
      items,
    });
  } catch (error) {
    return contentRefusalFor(error, 'u4.content.read_failed');
  }
}
