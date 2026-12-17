/**
 * The u4-content repository (functional-design/entities.md, BR4.1–BR4.5,
 * FR5.1–FR5.5): content plans, items, render jobs and evaluation records.
 *
 * Every call starts from `scope(projectId)` and every query filters by the
 * project. Another project's plan/item/job/evaluation is `NotFound` (or `null`
 * on the single-row read), never a row. Every mutating call commits with one
 * U1 audit entry in the same transaction.
 */

import { and, desc, eq, inArray } from 'drizzle-orm';

import { appendAudit } from '../audit/writer';
import { transaction, type Db, type Tx } from '../db/client';
import type { AuditActor } from '../db/schema';
import {
  contentEvaluations,
  contentItems,
  contentPlans,
  renderJobs,
  reviewItems,
  type ContentEvaluationRow,
  type ContentItemRow,
  type ContentItemState,
  type ContentPlanRow,
  type PlanCalendarEntry,
  type PlanCampaign,
  type PlanPillar,
  type RendererKind,
  type RenderJobRow,
  type RenderStatus,
} from '../db/u4-schema';
import { mediaObjects } from '../db/u2-schema';
import { creativeBriefs, strategies } from '../db/u3-schema';
import { scope } from '../db/tenancy';
import {
  reelPlanSchema,
  type StoredReelPlan,
} from './reelPlan';
import {
  publishContentHash,
  type ContentFormat,
  type MediaRef,
  type ReviewKind,
} from '../../shared/contracts/v1';

type Handle = Db | Tx;

/* -------------------------------------------------------------------------- *
 * Public shapes.
 * -------------------------------------------------------------------------- */

export type ContentPlan = {
  planId: string;
  projectId: string;
  strategyId: string;
  objective: string;
  pillars: PlanPillar[];
  calendar: PlanCalendarEntry[];
  campaigns: PlanCampaign[];
  createdAt: string;
};

export type ContentItem = {
  contentItemId: string;
  projectId: string;
  planId: string;
  briefId: string;
  objective: string;
  format: ContentFormat;
  caption: string;
  firstComment: string | null;
  locationId: string | null;
  isAffiliate: boolean;
  disclosure: string | null;
  media: MediaRef[];
  /** Persisted structured plan for reel items; null/undefined for other formats. */
  reelPlan?: StoredReelPlan | null;
  linkUrl: string | null;
  version: number;
  contentHash: string;
  state: ContentItemState;
  createdAt: string;
  updatedAt: string;
};

export type RenderJob = {
  renderId: string;
  projectId: string;
  contentItemId: string;
  format: ContentFormat;
  renderer: RendererKind;
  status: RenderStatus;
  outputMediaIds: string[];
  failureReason: string | null;
  createdAt: string;
  finishedAt: string | null;
};

export type ContentEvaluation = {
  evaluationId: string;
  projectId: string;
  contentItemId: string;
  version: number;
  contentHash: string;
  hook: number;
  relevance: number;
  brand: number;
  quality: number;
  cta: number;
  passed: boolean;
  failureReasons: string[];
  rubricVersion: string;
  createdAt: string;
};

export type EvaluationScores = {
  hook: number;
  relevance: number;
  brand: number;
  quality: number;
  cta: number;
};

export type RejectedForRedraft = {
  itemId: string;
  projectId: string;
  kind: ReviewKind;
  subjectId: string;
  contentHash: string;
  version: number;
  rejectionReason: string;
  updatedAt: string;
};

/* -------------------------------------------------------------------------- *
 * Refusals.
 * -------------------------------------------------------------------------- */

export type ContentErrorCode =
  | 'NOT_FOUND'
  | 'INVALID_INPUT'
  | 'INVALID_STATE'
  | 'RENDER_FAILED'
  | 'EVALUATION_FAILED'
  | 'EVALUATION_REQUIRED'
  | 'APPROVAL_STALE'
  | 'APPROVAL_NOT_ACTIVE'
  | 'APPROVAL_SCOPE_MISMATCH'
  | 'PROJECT_PAUSED'
  | 'AUTHORIZATION_CONSUMED'
  | 'AUTHORIZATION_EXPIRED'
  | 'BUDGET_APPROVAL_REQUIRED'
  | 'PREVIEW_TOO_LARGE'
  | 'CONFIRMATION_STALE';

export class ContentError extends Error {
  readonly code: ContentErrorCode;
  readonly retryable = false;
  readonly field?: string;
  readonly details?: Record<string, unknown>;
  readonly failureReasons?: string[];

  constructor(
    code: ContentErrorCode,
    message?: string,
    options: {
      field?: string;
      details?: Record<string, unknown>;
      failureReasons?: string[];
    } = {},
  ) {
    super(message ?? code);
    this.name = 'ContentError';
    this.code = code;
    this.field = options.field;
    this.details = options.details;
    this.failureReasons = options.failureReasons;
  }
}

/* -------------------------------------------------------------------------- *
 * Constants and small helpers.
 * -------------------------------------------------------------------------- */

export const CONTENT_FORMATS_LIST: readonly ContentFormat[] = [
  'single_image',
  'carousel',
  'reel',
];

export const DEFAULT_EVALUATION_THRESHOLD = 0.6;
export const CONTENT_RUBRIC_VERSION = 'content-rubric-v1';
export const RUBRIC_FIELDS = ['hook', 'relevance', 'brand', 'quality', 'cta'] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function iso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

function asDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function nonBlank(value: unknown, field: string, maxLength?: number): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ContentError('INVALID_INPUT', `${field} is required.`, { field });
  }
  const trimmed = value.trim();
  if (maxLength !== undefined && trimmed.length > maxLength) {
    throw new ContentError('INVALID_INPUT', `${field} must be ${maxLength} characters or fewer.`, {
      field,
    });
  }
  return trimmed;
}

function optionalString(
  value: unknown,
  field: string,
): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new ContentError('INVALID_INPUT', `${field} must be a string.`, { field });
  }
  return value;
}

function optionalNonBlankString(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ContentError('INVALID_INPUT', `${field} must not be blank.`, { field });
  }
  return value.trim();
}

/* -------------------------------------------------------------------------- *
 * Row mapping.
 * -------------------------------------------------------------------------- */

function planFromRow(row: ContentPlanRow): ContentPlan {
  return {
    planId: row.planId,
    projectId: row.projectId,
    strategyId: row.strategyId,
    objective: row.objective,
    pillars: Array.isArray(row.pillars) ? row.pillars.map((entry) => ({ ...entry })) : [],
    calendar: Array.isArray(row.calendar) ? row.calendar.map((entry) => ({ ...entry })) : [],
    campaigns: Array.isArray(row.campaigns) ? row.campaigns.map((entry) => ({ ...entry })) : [],
    createdAt: iso(row.createdAt),
  };
}

function itemFromRow(row: ContentItemRow): ContentItem {
  return {
    contentItemId: row.contentItemId,
    projectId: row.projectId,
    planId: row.planId,
    briefId: row.briefId,
    objective: row.objective,
    format: row.format,
    caption: row.caption,
    firstComment: row.firstComment,
    locationId: row.locationId,
    isAffiliate: row.isAffiliate,
    disclosure: row.disclosure,
    media: Array.isArray(row.media) ? row.media.map((entry) => ({ ...entry })) : [],
    reelPlan:
      row.reelPlan !== null && row.reelPlan !== undefined
        ? (row.reelPlan as unknown as StoredReelPlan)
        : null,
    linkUrl: row.linkUrl,
    version: row.version,
    contentHash: row.contentHash,
    state: row.state,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

function renderJobFromRow(row: RenderJobRow): RenderJob {
  return {
    renderId: row.renderId,
    projectId: row.projectId,
    contentItemId: row.contentItemId,
    format: row.format,
    renderer: row.renderer,
    status: row.status,
    outputMediaIds: Array.isArray(row.outputMediaIds) ? [...row.outputMediaIds] : [],
    failureReason: row.failureReason,
    createdAt: iso(row.createdAt),
    finishedAt: row.finishedAt === null ? null : iso(row.finishedAt),
  };
}

function evaluationFromRow(row: ContentEvaluationRow): ContentEvaluation {
  return {
    evaluationId: row.evaluationId,
    projectId: row.projectId,
    contentItemId: row.contentItemId,
    version: row.version,
    contentHash: row.contentHash,
    hook: row.hook,
    relevance: row.relevance,
    brand: row.brand,
    quality: row.quality,
    cta: row.cta,
    passed: row.passed,
    failureReasons: Array.isArray(row.failureReasons) ? [...row.failureReasons] : [],
    rubricVersion: row.rubricVersion,
    createdAt: iso(row.createdAt),
  };
}

function validateStoredReelPlan(
  format: ContentFormat,
  raw: StoredReelPlan | null | undefined,
): StoredReelPlan | null {
  if (raw === undefined || raw === null) return null;
  if (format !== 'reel') {
    throw new ContentError('INVALID_INPUT', 'Only a reel item may carry a reel plan.', {
      field: 'reelPlan',
    });
  }
  const { requestId, ...planPart } = raw;
  const parsed = reelPlanSchema.safeParse(planPart);
  if (!parsed.success) {
    throw new ContentError(
      'INVALID_INPUT',
      `reelPlan is not valid: ${parsed.error.issues[0]?.message ?? 'invalid shape'}.`,
      { field: 'reelPlan' },
    );
  }
  if (requestId !== undefined && (typeof requestId !== 'string' || requestId.trim() === '' || requestId.length > 100)) {
    throw new ContentError('INVALID_INPUT', 'reelPlan.requestId must be 1-100 characters.', {
      field: 'reelPlan',
    });
  }
  return {
    ...parsed.data,
    durationSec: Math.round(parsed.data.scenes.reduce((sum, scene) => sum + scene.durationSec, 0) * 1000) / 1000,
    ...(requestId === undefined ? {} : { requestId: requestId.trim() }),
  };
}

function validateFormat(value: unknown, field = 'format'): ContentFormat {
  if (value !== 'single_image' && value !== 'carousel' && value !== 'reel') {
    throw new ContentError('INVALID_INPUT', `${field} must be single_image, carousel or reel.`, {
      field,
    });
  }
  return value;
}

/* -------------------------------------------------------------------------- *
 * Plan validation.
 * -------------------------------------------------------------------------- */

function parsePillars(value: unknown): PlanPillar[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new ContentError('INVALID_INPUT', 'pillars must be a list.', { field: 'pillars' });
  }
  if (value.length > 50) {
    throw new ContentError('INVALID_INPUT', 'A plan can have at most 50 pillars.', {
      field: 'pillars',
    });
  }
  return value.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new ContentError('INVALID_INPUT', `pillars[${index}] must be an object.`, {
        field: 'pillars',
      });
    }
    const name = nonBlank(entry['name'], `pillars[${index}].name`, 120);
    const description = nonBlank(entry['description'], `pillars[${index}].description`, 500);
    return { name, description };
  });
}

function parseCalendar(value: unknown): PlanCalendarEntry[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new ContentError('INVALID_INPUT', 'calendar must be a list.', { field: 'calendar' });
  }
  if (value.length > 30) {
    throw new ContentError('INVALID_INPUT', 'A plan can have at most 30 calendar entries.', {
      field: 'calendar',
    });
  }
  return value.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new ContentError('INVALID_INPUT', `calendar[${index}] must be an object.`, {
        field: 'calendar',
      });
    }
    const date = nonBlank(entry['date'], `calendar[${index}].date`, 40);
    const format = validateFormat(entry['format'], `calendar[${index}].format`);
    const campaignId = optionalNonBlankString(
      entry['campaignId'],
      `calendar[${index}].campaignId`,
    );
    return {
      date,
      format,
      ...(campaignId === null ? {} : { campaignId }),
    };
  });
}

function parseCampaigns(value: unknown): PlanCampaign[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new ContentError('INVALID_INPUT', 'campaigns must be a list.', { field: 'campaigns' });
  }
  return value.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new ContentError('INVALID_INPUT', `campaigns[${index}] must be an object.`, {
        field: 'campaigns',
      });
    }
    const campaignId = nonBlank(entry['campaignId'], `campaigns[${index}].campaignId`, 120);
    const objective = nonBlank(entry['objective'], `campaigns[${index}].objective`, 500);
    const startsAt = optionalNonBlankString(entry['startsAt'], `campaigns[${index}].startsAt`);
    const endsAt = optionalNonBlankString(entry['endsAt'], `campaigns[${index}].endsAt`);
    return {
      campaignId,
      objective,
      ...(startsAt === null ? {} : { startsAt }),
      ...(endsAt === null ? {} : { endsAt }),
    };
  });
}

/* -------------------------------------------------------------------------- *
 * Item validation: disclosure, media and canonical hash.
 * -------------------------------------------------------------------------- */

export function validateAffiliateDisclosure(
  isAffiliate: boolean,
  disclosure: string | null | undefined,
  caption: string,
): string | null {
  if (isAffiliate) {
    if (typeof disclosure !== 'string' || disclosure.trim() === '') {
      throw new ContentError(
        'INVALID_INPUT',
        'An affiliate item needs a non-blank disclosure on caption line 1.',
        { field: 'disclosure' },
      );
    }
    const firstLine = caption.replace(/\r\n/g, '\n').split('\n')[0] ?? '';
    if (firstLine !== disclosure) {
      throw new ContentError(
        'INVALID_INPUT',
        'Caption line 1 must equal the affiliate disclosure.',
        { field: 'disclosure' },
      );
    }
    return disclosure;
  }
  if (disclosure !== null && disclosure !== undefined) {
    throw new ContentError(
      'INVALID_INPUT',
      'A non-affiliate item must not carry a disclosure.',
      { field: 'disclosure' },
    );
  }
  return null;
}

async function validateAndNormalizeMedia(
  handle: Handle,
  projectId: string,
  format: ContentFormat,
  rawMedia: unknown,
): Promise<MediaRef[]> {
  if (!Array.isArray(rawMedia)) {
    throw new ContentError('INVALID_INPUT', 'media must be a list.', { field: 'media' });
  }

  const media: MediaRef[] = rawMedia.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new ContentError('INVALID_INPUT', `media[${index}] must be an object.`, {
        field: 'media',
      });
    }
    const mediaId = nonBlank(entry['mediaId'], `media[${index}].mediaId`, 200);
    const order = entry['order'];
    if (typeof order !== 'number' || !Number.isInteger(order) || order < 0) {
      throw new ContentError('INVALID_INPUT', `media[${index}].order must be a non-negative integer.`, {
        field: 'media',
      });
    }
    let altText: string | undefined;
    if (entry['altText'] !== undefined && entry['altText'] !== null) {
      if (typeof entry['altText'] !== 'string') {
        throw new ContentError('INVALID_INPUT', `media[${index}].altText must be a string.`, {
          field: 'media',
        });
      }
      altText = entry['altText'];
    }
    return {
      mediaId,
      order,
      ...(altText === undefined ? {} : { altText }),
    };
  });

  // BR4.2 — counts and ordering per format.
  if (format === 'single_image' && media.length !== 1) {
    throw new ContentError('INVALID_INPUT', 'A single_image item has exactly one media entry.', {
      field: 'media',
    });
  }
  if (format === 'carousel') {
    if (media.length < 2) {
      throw new ContentError('INVALID_INPUT', 'A carousel item needs two or more media entries.', {
        field: 'media',
      });
    }
    const orders = media.map((entry) => entry.order).sort((left, right) => left - right);
    const contiguous = orders.every((value, index) => value === index);
    if (!contiguous || new Set(orders).size !== orders.length) {
      throw new ContentError(
        'INVALID_INPUT',
        'Carousel media orders must be unique and contiguous starting at 0.',
        { field: 'media' },
      );
    }
  }
  if (format === 'reel' && media.length < 1) {
    throw new ContentError('INVALID_INPUT', 'A reel item needs at least one media entry.', {
      field: 'media',
    });
  }

  const mediaIds = media.map((entry) => entry.mediaId);
  if (new Set(mediaIds).size !== mediaIds.length) {
    throw new ContentError('INVALID_INPUT', 'media entries must have unique mediaId values.', {
      field: 'media',
    });
  }
  for (const mediaId of mediaIds) {
    if (!isUuid(mediaId)) {
      throw new ContentError('NOT_FOUND', 'A media item was not found in this project.', {
        field: 'media',
      });
    }
  }

  // Media ids must be U2 MediaStore objects in the same project (NFR21.5).
  const rows = await handle
    .select({
      mediaId: mediaObjects.mediaId,
      kind: mediaObjects.kind,
      contentType: mediaObjects.contentType,
    })
    .from(mediaObjects)
    .where(and(eq(mediaObjects.projectId, projectId), inArray(mediaObjects.mediaId, mediaIds)));

  if (rows.length !== mediaIds.length) {
    throw new ContentError('NOT_FOUND', 'A media item was not found in this project.', {
      field: 'media',
    });
  }

  if (format === 'reel') {
    const byId = new Map(rows.map((row) => [row.mediaId, row]));
    const hasRenderedVideo = media.some((entry) => {
      const row = byId.get(entry.mediaId);
      if (!row) return false;
      const contentType = row.contentType.split(';')[0]?.trim().toLowerCase() ?? '';
      return row.kind === 'reel' && contentType === 'video/mp4';
    });
    if (!hasRenderedVideo) {
      throw new ContentError(
        'INVALID_INPUT',
        'A reel needs at least one rendered video media entry (video/mp4).',
        { field: 'media' },
      );
    }
  }

  return media.sort((left, right) => left.order - right.order).map((entry) => ({ ...entry }));
}

export function computeItemContentHash(input: {
  format: ContentFormat;
  caption: string;
  media: MediaRef[];
  firstComment?: string | null;
  locationId?: string | null;
}): string {
  const firstComment = optionalString(input.firstComment, 'firstComment');
  const locationId = optionalString(input.locationId, 'locationId');
  return publishContentHash({
    format: input.format,
    caption: input.caption,
    media: input.media,
    ...(firstComment === null ? {} : { firstComment }),
    ...(locationId === null ? {} : { locationId }),
  });
}

/* -------------------------------------------------------------------------- *
 * Plans.
 * -------------------------------------------------------------------------- */

export type CreatePlanInput = {
  strategyId: string;
  objective: string;
  pillars?: PlanPillar[];
  calendar?: PlanCalendarEntry[];
  campaigns?: PlanCampaign[];
};

export type RepoOptions = { now?: () => Date; actor?: AuditActor };

export async function createPlan(
  db: Handle,
  rawProjectId: string,
  input: CreatePlanInput,
  options: RepoOptions = {},
): Promise<ContentPlan> {
  const projectId = scope(rawProjectId).projectId;
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'owner';
  const objective = nonBlank(input.objective, 'objective', 500);
  const pillars = parsePillars(input.pillars);
  const calendar = parseCalendar(input.calendar);
  const campaigns = parseCampaigns(input.campaigns);

  if (typeof input.strategyId !== 'string' || !isUuid(input.strategyId)) {
    throw new ContentError('NOT_FOUND', 'That strategy was not found for this project.', {
      field: 'strategyId',
    });
  }
  const strategyId = input.strategyId;

  return transaction(async (tx) => {
    const [strategy] = await tx
      .select({ strategyId: strategies.strategyId })
      .from(strategies)
      .where(and(eq(strategies.projectId, projectId), eq(strategies.strategyId, strategyId)))
      .limit(1);
    if (!strategy) {
      throw new ContentError('NOT_FOUND', 'That strategy was not found for this project.', {
        field: 'strategyId',
      });
    }

    const at = now();
    const [row] = await tx
      .insert(contentPlans)
      .values({
        projectId,
        strategyId,
        objective,
        pillars,
        calendar,
        campaigns,
        createdAt: at,
      })
      .returning();
    if (!row) throw new Error('the content_plan insert wrote no row');

    await appendAudit(tx, {
      projectId,
      actor,
      action: 'content.plan_created',
      subjectKind: 'content_plan',
      subjectId: row.planId,
      details: {
        planId: row.planId,
        strategyId,
        pillarCount: pillars.length,
        calendarCount: calendar.length,
        campaignCount: campaigns.length,
      },
      occurredAt: at,
    });

    return planFromRow(row);
  }, db);
}

export async function getPlan(
  db: Handle,
  rawProjectId: string,
  planId: string,
): Promise<ContentPlan | null> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(planId)) return null;
  const [row] = await db
    .select()
    .from(contentPlans)
    .where(and(eq(contentPlans.projectId, projectId), eq(contentPlans.planId, planId)))
    .limit(1);
  return row ? planFromRow(row) : null;
}

export async function listPlans(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number } = {},
): Promise<ContentPlan[]> {
  const projectId = scope(rawProjectId).projectId;
  const limit = Math.min(200, Math.max(1, Math.trunc(options.limit ?? 50)));
  const rows = await db
    .select()
    .from(contentPlans)
    .where(eq(contentPlans.projectId, projectId))
    .orderBy(desc(contentPlans.createdAt), desc(contentPlans.planId))
    .limit(limit);
  return rows.map((row) => planFromRow(row));
}

/* -------------------------------------------------------------------------- *
 * Items.
 * -------------------------------------------------------------------------- */

export type CreateItemInput = {
  planId: string;
  briefId: string;
  objective: string;
  format: ContentFormat;
  caption: string;
  firstComment?: string | null;
  locationId?: string | null;
  isAffiliate?: boolean;
  disclosure?: string | null;
  media: MediaRef[];
  reelPlan?: StoredReelPlan | null;
  linkUrl?: string | null;
};

export async function createItem(
  db: Handle,
  rawProjectId: string,
  input: CreateItemInput,
  options: RepoOptions = {},
): Promise<ContentItem> {
  const projectId = scope(rawProjectId).projectId;
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'owner';

  const objective = nonBlank(input.objective, 'objective', 500);
  const format = validateFormat(input.format);
  if (typeof input.caption !== 'string' || input.caption.trim() === '') {
    throw new ContentError('INVALID_INPUT', 'caption is required.', { field: 'caption' });
  }
  const caption = input.caption;
  const isAffiliate = input.isAffiliate === true;
  const disclosure = validateAffiliateDisclosure(isAffiliate, input.disclosure, caption);
  const reelPlan = validateStoredReelPlan(format, input.reelPlan);
  const firstComment = optionalString(input.firstComment, 'firstComment');
  const locationId = optionalString(input.locationId, 'locationId');
  const linkUrl = optionalNonBlankString(input.linkUrl, 'linkUrl');

  if (typeof input.planId !== 'string' || !isUuid(input.planId)) {
    throw new ContentError('NOT_FOUND', 'That content plan was not found in this project.', {
      field: 'planId',
    });
  }
  if (typeof input.briefId !== 'string' || !isUuid(input.briefId)) {
    throw new ContentError('NOT_FOUND', 'That creative brief was not found in this project.', {
      field: 'briefId',
    });
  }
  const planId = input.planId;
  const briefId = input.briefId;

  return transaction(async (tx) => {
    const [plan] = await tx
      .select({ planId: contentPlans.planId })
      .from(contentPlans)
      .where(and(eq(contentPlans.projectId, projectId), eq(contentPlans.planId, planId)))
      .limit(1);
    if (!plan) {
      throw new ContentError('NOT_FOUND', 'That content plan was not found in this project.', {
        field: 'planId',
      });
    }

    const [brief] = await tx
      .select({ briefId: creativeBriefs.briefId })
      .from(creativeBriefs)
      .where(and(eq(creativeBriefs.projectId, projectId), eq(creativeBriefs.briefId, briefId)))
      .limit(1);
    if (!brief) {
      throw new ContentError('NOT_FOUND', 'That creative brief was not found in this project.', {
        field: 'briefId',
      });
    }

    const media = await validateAndNormalizeMedia(tx, projectId, format, input.media);
    const contentHash = computeItemContentHash({
      format,
      caption,
      media,
      firstComment,
      locationId,
    });
    const at = now();

    const [row] = await tx
      .insert(contentItems)
      .values({
        projectId,
        planId,
        briefId,
        objective,
        format,
        caption,
        firstComment,
        locationId,
        isAffiliate,
        disclosure,
        media,
        reelPlan: reelPlan === null ? null : (reelPlan as unknown as Record<string, unknown>),
        linkUrl,
        version: 1,
        contentHash,
        state: 'Draft',
        createdAt: at,
        updatedAt: at,
      })
      .returning();
    if (!row) throw new Error('the content_item insert wrote no row');

    await appendAudit(tx, {
      projectId,
      actor,
      action: 'content.item_created',
      subjectKind: 'content_item',
      subjectId: row.contentItemId,
      details: {
        contentItemId: row.contentItemId,
        planId,
        briefId,
        format,
        version: 1,
        contentHash,
      },
      occurredAt: at,
    });

    return itemFromRow(row);
  }, db);
}

export async function getItem(
  db: Handle,
  rawProjectId: string,
  contentItemId: string,
): Promise<ContentItem | null> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(contentItemId)) return null;
  const [row] = await db
    .select()
    .from(contentItems)
    .where(
      and(
        eq(contentItems.projectId, projectId),
        eq(contentItems.contentItemId, contentItemId),
      ),
    )
    .limit(1);
  return row ? itemFromRow(row) : null;
}

export async function requireItem(
  db: Handle,
  rawProjectId: string,
  contentItemId: string,
): Promise<ContentItem> {
  const item = await getItem(db, rawProjectId, contentItemId);
  if (!item) {
    throw new ContentError('NOT_FOUND', 'That content item was not found in this project.', {
      field: 'contentItemId',
    });
  }
  return item;
}

export async function listItems(
  db: Handle,
  rawProjectId: string,
  options: { state?: ContentItemState; limit?: number } = {},
): Promise<ContentItem[]> {
  const projectId = scope(rawProjectId).projectId;
  const limit = Math.min(200, Math.max(1, Math.trunc(options.limit ?? 50)));
  const where =
    options.state === undefined
      ? eq(contentItems.projectId, projectId)
      : and(eq(contentItems.projectId, projectId), eq(contentItems.state, options.state));
  const rows = await db
    .select()
    .from(contentItems)
    .where(where)
    .orderBy(desc(contentItems.updatedAt), desc(contentItems.contentItemId))
    .limit(limit);
  return rows.map((row) => itemFromRow(row));
}

export type EditItemPatch = {
  objective?: string;
  caption?: string;
  firstComment?: string | null;
  locationId?: string | null;
  media?: MediaRef[];
  linkUrl?: string | null;
  isAffiliate?: boolean;
  disclosure?: string | null;
};

export type EditItemOptions = RepoOptions & {
  /** ReviewDesk edits keep the item's InReview/Approved state; other edits reset to Draft. */
  keepState?: boolean;
  /** Internal callers (renderService) may suppress the item_edited audit. */
  audit?: boolean;
};

const EDITABLE_ITEM_FIELDS = new Set([
  'objective',
  'caption',
  'firstComment',
  'locationId',
  'media',
  'linkUrl',
  'isAffiliate',
  'disclosure',
]);

export async function editItem(
  db: Handle,
  rawProjectId: string,
  contentItemId: string,
  patch: EditItemPatch,
  options: EditItemOptions = {},
): Promise<ContentItem> {
  const projectId = scope(rawProjectId).projectId;
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'owner';

  if (!isRecord(patch)) {
    throw new ContentError('INVALID_INPUT', 'patch must be an object.', { field: 'patch' });
  }
  for (const key of Object.keys(patch)) {
    if (!EDITABLE_ITEM_FIELDS.has(key)) {
      throw new ContentError('INVALID_INPUT', `${key} is not an editable content field.`, {
        field: key,
      });
    }
  }
  const changedFields = Object.entries(patch)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key);
  if (changedFields.length === 0) {
    throw new ContentError('INVALID_INPUT', 'An edit needs at least one field.', { field: 'patch' });
  }
  if (!isUuid(contentItemId)) {
    throw new ContentError('NOT_FOUND', 'That content item was not found in this project.', {
      field: 'contentItemId',
    });
  }

  return transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(contentItems)
      .where(
        and(
          eq(contentItems.projectId, projectId),
          eq(contentItems.contentItemId, contentItemId),
        ),
      )
      .for('update')
      .limit(1);
    if (!existing) {
      throw new ContentError('NOT_FOUND', 'That content item was not found in this project.', {
        field: 'contentItemId',
      });
    }

    const nextObjective =
      patch.objective === undefined
        ? existing.objective
        : nonBlank(patch.objective, 'objective', 500);
    const nextCaption = patch.caption === undefined ? existing.caption : patch.caption;
    if (typeof nextCaption !== 'string' || nextCaption.trim() === '') {
      throw new ContentError('INVALID_INPUT', 'caption is required.', { field: 'caption' });
    }
    const nextIsAffiliate =
      patch.isAffiliate === undefined ? existing.isAffiliate : patch.isAffiliate === true;
    const rawDisclosure =
      patch.disclosure === undefined ? existing.disclosure : patch.disclosure;
    const nextDisclosure = validateAffiliateDisclosure(
      nextIsAffiliate,
      rawDisclosure,
      nextCaption,
    );
    const nextFirstComment =
      patch.firstComment === undefined
        ? existing.firstComment
        : optionalString(patch.firstComment, 'firstComment');
    const nextLocationId =
      patch.locationId === undefined
        ? existing.locationId
        : optionalString(patch.locationId, 'locationId');
    const nextLinkUrl =
      patch.linkUrl === undefined
        ? existing.linkUrl
        : optionalNonBlankString(patch.linkUrl, 'linkUrl');
    const nextMedia =
      patch.media === undefined
        ? await validateAndNormalizeMedia(tx, projectId, existing.format, existing.media)
        : await validateAndNormalizeMedia(tx, projectId, existing.format, patch.media);

    const contentHash = computeItemContentHash({
      format: existing.format,
      caption: nextCaption,
      media: nextMedia,
      firstComment: nextFirstComment,
      locationId: nextLocationId,
    });
    const version = existing.version + 1;
    const at = now();
    const nextState: ContentItemState = options.keepState === true ? existing.state : 'Draft';

    const [row] = await tx
      .update(contentItems)
      .set({
        objective: nextObjective,
        caption: nextCaption,
        firstComment: nextFirstComment,
        locationId: nextLocationId,
        isAffiliate: nextIsAffiliate,
        disclosure: nextDisclosure,
        media: nextMedia,
        linkUrl: nextLinkUrl,
        version,
        contentHash,
        state: nextState,
        updatedAt: at,
      })
      .where(
        and(
          eq(contentItems.projectId, projectId),
          eq(contentItems.contentItemId, contentItemId),
        ),
      )
      .returning();
    if (!row) throw new Error('the content_item update wrote no row');

    if (options.audit !== false) {
      await appendAudit(tx, {
        projectId,
        actor,
        action: 'content.item_edited',
        subjectKind: 'content_item',
        subjectId: contentItemId,
        details: {
          contentItemId,
          previousVersion: existing.version,
          version,
          contentHash,
          changedFields,
        },
        occurredAt: at,
      });
    }

    return itemFromRow(row);
  }, db);
}

export async function updateItemState(
  db: Handle,
  rawProjectId: string,
  contentItemId: string,
  state: ContentItemState,
  options: RepoOptions & { audit?: boolean; auditAction?: string } = {},
): Promise<ContentItem> {
  const projectId = scope(rawProjectId).projectId;
  const allowed: readonly ContentItemState[] = [
    'Draft',
    'Evaluating',
    'Ready',
    'InReview',
    'Approved',
    'Rejected',
  ];
  if (!allowed.includes(state)) {
    throw new ContentError('INVALID_INPUT', `Unknown content item state ${String(state)}.`, {
      field: 'state',
    });
  }
  if (!isUuid(contentItemId)) {
    throw new ContentError('NOT_FOUND', 'That content item was not found in this project.', {
      field: 'contentItemId',
    });
  }
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'owner';

  return transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(contentItems)
      .where(
        and(
          eq(contentItems.projectId, projectId),
          eq(contentItems.contentItemId, contentItemId),
        ),
      )
      .for('update')
      .limit(1);
    if (!existing) {
      throw new ContentError('NOT_FOUND', 'That content item was not found in this project.', {
        field: 'contentItemId',
      });
    }
    const at = now();
    const [row] = await tx
      .update(contentItems)
      .set({ state, updatedAt: at })
      .where(
        and(
          eq(contentItems.projectId, projectId),
          eq(contentItems.contentItemId, contentItemId),
        ),
      )
      .returning();
    if (!row) throw new Error('the content_item update wrote no row');

    if (options.audit !== false) {
      await appendAudit(tx, {
        projectId,
        actor,
        action: options.auditAction ?? 'content.item_state_changed',
        subjectKind: 'content_item',
        subjectId: contentItemId,
        details: {
          contentItemId,
          previousState: existing.state,
          state,
          version: row.version,
          contentHash: row.contentHash,
        },
        occurredAt: at,
      });
    }
    return itemFromRow(row);
  }, db);
}

/* -------------------------------------------------------------------------- *
 * Render jobs.
 * -------------------------------------------------------------------------- */

const RENDERERS: readonly RendererKind[] = ['local', 'canva', 'gemini_omni'];

export type CreateRenderJobInput = {
  contentItemId: string;
  renderer?: RendererKind;
  format?: ContentFormat;
};

export async function createRenderJob(
  db: Handle,
  rawProjectId: string,
  input: CreateRenderJobInput,
  options: RepoOptions = {},
): Promise<RenderJob> {
  const projectId = scope(rawProjectId).projectId;
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'owner';

  if (!isUuid(input.contentItemId)) {
    throw new ContentError('NOT_FOUND', 'That content item was not found in this project.', {
      field: 'contentItemId',
    });
  }
  const renderer: RendererKind = input.renderer ?? 'local';
  if (!RENDERERS.includes(renderer)) {
    throw new ContentError('INVALID_INPUT', 'renderer must be local, canva or gemini_omni.', {
      field: 'renderer',
    });
  }
  if (input.format !== undefined) validateFormat(input.format);

  return transaction(async (tx) => {
    const [item] = await tx
      .select({ contentItemId: contentItems.contentItemId, format: contentItems.format })
      .from(contentItems)
      .where(
        and(
          eq(contentItems.projectId, projectId),
          eq(contentItems.contentItemId, input.contentItemId),
        ),
      )
      .limit(1);
    if (!item) {
      throw new ContentError('NOT_FOUND', 'That content item was not found in this project.', {
        field: 'contentItemId',
      });
    }
    const format = input.format ?? item.format;
    if (format !== item.format) {
      throw new ContentError('INVALID_INPUT', 'A render job format must match the content item format.', {
        field: 'format',
      });
    }
    const at = now();

    const [row] = await tx
      .insert(renderJobs)
      .values({
        projectId,
        contentItemId: item.contentItemId,
        format,
        renderer,
        status: 'Queued',
        outputMediaIds: [],
        failureReason: null,
        createdAt: at,
      })
      .returning();
    if (!row) throw new Error('the render_job insert wrote no row');

    await appendAudit(tx, {
      projectId,
      actor,
      action: 'content.render_queued',
      subjectKind: 'render_job',
      subjectId: row.renderId,
      details: {
        renderId: row.renderId,
        contentItemId: item.contentItemId,
        format,
        renderer,
      },
      occurredAt: at,
    });

    return renderJobFromRow(row);
  }, db);
}

export async function getRenderJob(
  db: Handle,
  rawProjectId: string,
  renderId: string,
): Promise<RenderJob | null> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(renderId)) return null;
  const [row] = await db
    .select()
    .from(renderJobs)
    .where(and(eq(renderJobs.projectId, projectId), eq(renderJobs.renderId, renderId)))
    .limit(1);
  return row ? renderJobFromRow(row) : null;
}

export async function claimRenderJob(
  db: Handle,
  rawProjectId: string,
  renderId?: string,
  options: RepoOptions = {},
): Promise<RenderJob> {
  const projectId = scope(rawProjectId).projectId;
  if (renderId !== undefined && !isUuid(renderId)) {
    throw new ContentError('NOT_FOUND', 'That render job was not found in this project.', {
      field: 'renderId',
    });
  }

  return transaction(async (tx) => {
    const query = tx
      .select()
      .from(renderJobs)
      .where(
        renderId === undefined
          ? and(eq(renderJobs.projectId, projectId), eq(renderJobs.status, 'Queued'))
          : and(eq(renderJobs.projectId, projectId), eq(renderJobs.renderId, renderId)),
      )
      .orderBy(renderJobs.createdAt, renderJobs.renderId)
      .for('update')
      .limit(1);
    const [existing] = await query;
    if (!existing) {
      throw new ContentError('NOT_FOUND', 'That render job was not found in this project.', {
        field: 'renderId',
      });
    }
    if (existing.status !== 'Queued') {
      throw new ContentError(
        'INVALID_STATE',
        `Only a Queued render job can be claimed (this one is ${existing.status}).`,
        { field: 'status' },
      );
    }
    const [row] = await tx
      .update(renderJobs)
      .set({ status: 'Running', failureReason: null })
      .where(
        and(
          eq(renderJobs.projectId, projectId),
          eq(renderJobs.renderId, existing.renderId),
        ),
      )
      .returning();
    if (!row) throw new Error('the render_job update wrote no row');

    const at = (options.now ?? (() => new Date()))();
    await appendAudit(tx, {
      projectId,
      actor: options.actor ?? 'worker',
      action: 'content.render_started',
      subjectKind: 'render_job',
      subjectId: row.renderId,
      details: {
        renderId: row.renderId,
        contentItemId: row.contentItemId,
        format: row.format,
        renderer: row.renderer,
      },
      occurredAt: at,
    });
    return renderJobFromRow(row);
  }, db);
}

export type FinishRenderJobInput =
  | { status: 'Succeeded'; outputMediaIds: string[]; renderer?: RendererKind }
  | { status: 'Failed'; failureReason: string; renderer?: RendererKind };

export async function finishRenderJob(
  db: Handle,
  rawProjectId: string,
  renderId: string,
  input: FinishRenderJobInput,
  options: RepoOptions = {},
): Promise<RenderJob> {
  const projectId = scope(rawProjectId).projectId;
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'worker';
  if (!isUuid(renderId)) {
    throw new ContentError('NOT_FOUND', 'That render job was not found in this project.', {
      field: 'renderId',
    });
  }
  if (input.renderer !== undefined && !RENDERERS.includes(input.renderer)) {
    throw new ContentError('INVALID_INPUT', 'renderer must be local, canva or gemini_omni.', {
      field: 'renderer',
    });
  }

  let outputMediaIds: string[];
  let failureReason: string | null;
  if (input.status === 'Succeeded') {
    if (
      !Array.isArray(input.outputMediaIds) ||
      input.outputMediaIds.length === 0 ||
      input.outputMediaIds.some((id) => typeof id !== 'string' || id.trim() === '')
    ) {
      throw new ContentError(
        'INVALID_INPUT',
        'A Succeeded render job needs at least one output media id.',
        { field: 'outputMediaIds' },
      );
    }
    outputMediaIds = [...input.outputMediaIds];
    failureReason = null;
  } else if (input.status === 'Failed') {
    if (typeof input.failureReason !== 'string' || input.failureReason.trim() === '') {
      throw new ContentError('INVALID_INPUT', 'A Failed render job needs a non-blank failureReason.', {
        field: 'failureReason',
      });
    }
    outputMediaIds = [];
    failureReason = input.failureReason.trim();
  } else {
    throw new ContentError('INVALID_INPUT', 'status must be Succeeded or Failed.', {
      field: 'status',
    });
  }

  return transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(renderJobs)
      .where(and(eq(renderJobs.projectId, projectId), eq(renderJobs.renderId, renderId)))
      .for('update')
      .limit(1);
    if (!existing) {
      throw new ContentError('NOT_FOUND', 'That render job was not found in this project.', {
        field: 'renderId',
      });
    }
    if (existing.status !== 'Running') {
      throw new ContentError(
        'INVALID_STATE',
        `Only a Running render job can be finished (this one is ${existing.status}).`,
        { field: 'status' },
      );
    }
    const at = now();
    const [row] = await tx
      .update(renderJobs)
      .set({
        status: input.status,
        outputMediaIds,
        failureReason,
        ...(input.renderer === undefined ? {} : { renderer: input.renderer }),
        finishedAt: at,
      })
      .where(and(eq(renderJobs.projectId, projectId), eq(renderJobs.renderId, renderId)))
      .returning();
    if (!row) throw new Error('the render_job update wrote no row');

    await appendAudit(tx, {
      projectId,
      actor,
      action: 'content.render_finished',
      subjectKind: 'render_job',
      subjectId: renderId,
      details: {
        renderId,
        contentItemId: row.contentItemId,
        format: row.format,
        renderer: row.renderer,
        status: row.status,
        mediaCount: row.outputMediaIds.length,
        ...(row.failureReason === null ? {} : { failureReason: row.failureReason }),
      },
      occurredAt: at,
    });

    return renderJobFromRow(row);
  }, db);
}

/* -------------------------------------------------------------------------- *
 * Evaluations.
 * -------------------------------------------------------------------------- */

export type RecordEvaluationInput = {
  contentItemId: string;
  version: number;
  contentHash: string;
  criteria?: Partial<EvaluationScores>;
  hook?: number;
  relevance?: number;
  brand?: number;
  quality?: number;
  cta?: number;
  passed?: boolean;
  failureReasons?: string[];
  rubricVersion?: string;
  threshold?: number;
};

function scoreFrom(input: RecordEvaluationInput, field: keyof EvaluationScores): number | undefined {
  const fromCriteria = input.criteria?.[field];
  return fromCriteria !== undefined ? fromCriteria : input[field];
}

function validateScore(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new ContentError(
      'INVALID_INPUT',
      `${field} must be a number between 0 and 1.`,
      { field },
    );
  }
  return value;
}

function normalizeFailureReasons(value: unknown, field = 'failureReasons'): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new ContentError('INVALID_INPUT', `${field} must be a list of codes.`, { field });
  }
  return value.map((entry) => nonBlank(entry, field, 80));
}

export async function recordEvaluation(
  db: Handle,
  rawProjectId: string,
  input: RecordEvaluationInput,
  options: RepoOptions & { audit?: boolean } = {},
): Promise<ContentEvaluation> {
  const projectId = scope(rawProjectId).projectId;
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'system';

  if (!isUuid(input.contentItemId)) {
    throw new ContentError('NOT_FOUND', 'That content item was not found in this project.', {
      field: 'contentItemId',
    });
  }
  if (!Number.isInteger(input.version) || input.version < 1) {
    throw new ContentError('INVALID_INPUT', 'version must be an integer >= 1.', {
      field: 'version',
    });
  }
  if (typeof input.contentHash !== 'string' || input.contentHash.trim() === '') {
    throw new ContentError('INVALID_INPUT', 'contentHash is required.', { field: 'contentHash' });
  }
  const hook = validateScore(scoreFrom(input, 'hook'), 'hook');
  const relevance = validateScore(scoreFrom(input, 'relevance'), 'relevance');
  const brand = validateScore(scoreFrom(input, 'brand'), 'brand');
  const quality = validateScore(scoreFrom(input, 'quality'), 'quality');
  const cta = validateScore(scoreFrom(input, 'cta'), 'cta');
  const threshold = input.threshold ?? DEFAULT_EVALUATION_THRESHOLD;
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    throw new ContentError('INVALID_INPUT', 'threshold must be between 0 and 1.', {
      field: 'threshold',
    });
  }
  const scores: EvaluationScores = { hook, relevance, brand, quality, cta };
  const computedPassed = RUBRIC_FIELDS.every((field) => scores[field] >= threshold);
  if (input.passed !== undefined && input.passed !== computedPassed) {
    throw new ContentError(
      'INVALID_INPUT',
      'passed must be true only when all five criteria meet the rubric threshold.',
      { field: 'passed' },
    );
  }
  const derivedReasons = RUBRIC_FIELDS.filter((field) => scores[field] < threshold).map(
    (field) => `LOW_${field.toUpperCase()}`,
  );
  let failureReasons: string[];
  if (computedPassed) {
    const provided = normalizeFailureReasons(input.failureReasons);
    if (provided.length > 0) {
      throw new ContentError(
        'INVALID_INPUT',
        'A passing evaluation carries no failure reasons.',
        { field: 'failureReasons' },
      );
    }
    failureReasons = [];
  } else {
    const provided = normalizeFailureReasons(input.failureReasons);
    failureReasons = provided.length > 0 ? provided : derivedReasons;
  }
  const rubricVersion =
    input.rubricVersion === undefined
      ? CONTENT_RUBRIC_VERSION
      : nonBlank(input.rubricVersion, 'rubricVersion', 80);

  return transaction(async (tx) => {
    const [item] = await tx
      .select({
        contentItemId: contentItems.contentItemId,
        version: contentItems.version,
        contentHash: contentItems.contentHash,
      })
      .from(contentItems)
      .where(
        and(
          eq(contentItems.projectId, projectId),
          eq(contentItems.contentItemId, input.contentItemId),
        ),
      )
      .limit(1);
    if (!item) {
      throw new ContentError('NOT_FOUND', 'That content item was not found in this project.', {
        field: 'contentItemId',
      });
    }
    if (item.version !== input.version || item.contentHash !== input.contentHash) {
      throw new ContentError(
        'INVALID_INPUT',
        'An evaluation must be tied to the current content version and contentHash.',
        { field: 'version' },
      );
    }
    const at = now();
    const [row] = await tx
      .insert(contentEvaluations)
      .values({
        projectId,
        contentItemId: input.contentItemId,
        version: input.version,
        contentHash: input.contentHash,
        hook,
        relevance,
        brand,
        quality,
        cta,
        passed: computedPassed,
        failureReasons,
        rubricVersion,
        createdAt: at,
      })
      .returning();
    if (!row) throw new Error('the content_evaluation insert wrote no row');

    if (options.audit !== false) {
      await appendAudit(tx, {
        projectId,
        actor,
        action: computedPassed ? 'content.evaluated' : 'content.evaluation_failed',
        subjectKind: 'content_item',
        subjectId: input.contentItemId,
        details: {
          evaluationId: row.evaluationId,
          contentItemId: input.contentItemId,
          version: input.version,
          contentHash: input.contentHash,
          passed: computedPassed,
          failureReasons,
          rubricVersion,
        },
        occurredAt: at,
      });
    }
    return evaluationFromRow(row);
  }, db);
}

export async function latestPassedEvaluation(
  db: Handle,
  rawProjectId: string,
  contentItemId: string,
  options: { version?: number; contentHash?: string } = {},
): Promise<ContentEvaluation | null> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(contentItemId)) return null;

  let version = options.version;
  let contentHash = options.contentHash;
  if (version === undefined || contentHash === undefined) {
    const [item] = await db
      .select({
        version: contentItems.version,
        contentHash: contentItems.contentHash,
      })
      .from(contentItems)
      .where(
        and(
          eq(contentItems.projectId, projectId),
          eq(contentItems.contentItemId, contentItemId),
        ),
      )
      .limit(1);
    if (!item) return null;
    if (version === undefined) version = item.version;
    if (contentHash === undefined) contentHash = item.contentHash;
  }

  const [row] = await db
    .select()
    .from(contentEvaluations)
    .where(
      and(
        eq(contentEvaluations.projectId, projectId),
        eq(contentEvaluations.contentItemId, contentItemId),
        eq(contentEvaluations.version, version),
        eq(contentEvaluations.contentHash, contentHash),
        eq(contentEvaluations.passed, true),
      ),
    )
    .orderBy(desc(contentEvaluations.createdAt), desc(contentEvaluations.evaluationId))
    .limit(1);
  return row ? evaluationFromRow(row) : null;
}

/* -------------------------------------------------------------------------- *
 * Rejected items for the next redraft run.
 * -------------------------------------------------------------------------- */

export async function listRejectedForRedraft(
  db: Handle,
  rawProjectId: string,
  options: { kind?: ReviewKind; limit?: number } = {},
): Promise<RejectedForRedraft[]> {
  const projectId = scope(rawProjectId).projectId;
  const limit = Math.min(200, Math.max(1, Math.trunc(options.limit ?? 50)));
  const where =
    options.kind === undefined
      ? and(eq(reviewItems.projectId, projectId), eq(reviewItems.state, 'Rejected'))
      : and(
          eq(reviewItems.projectId, projectId),
          eq(reviewItems.state, 'Rejected'),
          eq(reviewItems.kind, options.kind),
        );
  const rows = await db
    .select()
    .from(reviewItems)
    .where(where)
    .orderBy(desc(reviewItems.updatedAt), desc(reviewItems.itemId))
    .limit(limit);
  const out: RejectedForRedraft[] = [];
  for (const row of rows) {
    if (row.rejectionReason === null || row.rejectionReason.trim() === '') continue;
    out.push({
      itemId: row.itemId,
      projectId: row.projectId,
      kind: row.kind,
      subjectId: row.subjectId,
      contentHash: row.contentHash,
      version: row.version,
      rejectionReason: row.rejectionReason,
      updatedAt: iso(row.updatedAt),
    });
  }
  return out;
}

/**
 * Re-queues a Failed render job for the U2 job runner's retry attempt. Only a
 * Failed row can return to Queued; all other states are refused so a running or
 * succeeded render is never replayed.
 */
export async function requeueRenderJob(
  db: Handle,
  rawProjectId: string,
  renderId: string,
  options: RepoOptions = {},
): Promise<RenderJob> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(renderId)) {
    throw new ContentError('NOT_FOUND', 'That render job was not found in this project.', {
      field: 'renderId',
    });
  }
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'worker';
  return transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(renderJobs)
      .where(and(eq(renderJobs.projectId, projectId), eq(renderJobs.renderId, renderId)))
      .for('update')
      .limit(1);
    if (!existing) {
      throw new ContentError('NOT_FOUND', 'That render job was not found in this project.', {
        field: 'renderId',
      });
    }
    if (existing.status !== 'Failed') {
      throw new ContentError(
        'INVALID_STATE',
        `Only a Failed render job can be re-queued (this one is ${existing.status}).`,
        { field: 'status' },
      );
    }
    const at = now();
    const [row] = await tx
      .update(renderJobs)
      .set({ status: 'Queued', failureReason: null, finishedAt: null })
      .where(and(eq(renderJobs.projectId, projectId), eq(renderJobs.renderId, renderId)))
      .returning();
    if (!row) throw new Error('the render_job update wrote no row');
    await appendAudit(tx, {
      projectId,
      actor,
      action: 'content.render_requeued',
      subjectKind: 'render_job',
      subjectId: renderId,
      details: { renderId, contentItemId: row.contentItemId },
      occurredAt: at,
    });
    return renderJobFromRow(row);
  }, db);
}

/* -------------------------------------------------------------------------- *
 * Transaction retry for deadlock / serialization failures (BR4.15).
 *
 * Every attempt must restart from its own non-locking read and repeat every
 * lock and validation from scratch; no earlier check or result is reused.
 * -------------------------------------------------------------------------- */

function collectErrorSignals(error: unknown): { codes: string[]; messages: string[] } {
  const codes: string[] = [];
  const messages: string[] = [];
  const seen = new Set<unknown>();
  const visit = (value: unknown, depth: number): void => {
    if (depth > 6 || value === null || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    const record = value as { code?: unknown; message?: unknown; cause?: unknown };
    if (typeof record.code === 'string') codes.push(record.code);
    if (typeof record.message === 'string') messages.push(record.message);
    if (record.cause !== undefined) visit(record.cause, depth + 1);
  };
  visit(error, 0);
  return { codes, messages };
}

export function isRetryableTransactionError(error: unknown): boolean {
  const { codes, messages } = collectErrorSignals(error);
  if (codes.some((code) => code === '40001' || code === '40P01')) return true;
  return messages.some((message) => /deadlock detected|could not serialize access/i.test(message));
}

export async function runWithRetry<T>(
  work: (attempt: number) => Promise<T>,
  options: { maxAttempts?: number } = {},
): Promise<T> {
  const maxAttempts = Math.max(1, Math.trunc(options.maxAttempts ?? 5));
  let attempt = 0;
  for (;;) {
    attempt += 1;
    try {
      return await work(attempt);
    } catch (error) {
      if (attempt >= maxAttempts || !isRetryableTransactionError(error)) throw error;
    }
  }
}

export { asDate };
