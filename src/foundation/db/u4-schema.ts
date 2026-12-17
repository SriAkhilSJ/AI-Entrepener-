/**
 * The records u4-content owns (functional-design/entities.md).
 *
 * Seven project-scoped tables: the content plan, its content items, render jobs,
 * the five-criteria evaluation evidence, and the ReviewDesk approval surface
 * (review_item, approval, authorization).
 *
 * The migration is `drizzle/0009_u4_content.sql`. The approval immutability
 * trigger and partial unique active-approval index are stored there because the
 * database itself proves that an approval is bound to one tuple and that only
 * one Active approval exists per `(item_id, version, content_hash)`.
 */

import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import type { ContentFormat, MediaRef } from '../../shared/contracts/v1';
import { creativeBriefs, strategies } from './u3-schema';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/* -------------------------------------------------------------------------- *
 * Frozen vocabularies.
 * -------------------------------------------------------------------------- */

export const contentFormatValue = pgEnum('content_format', [
  'single_image',
  'carousel',
  'reel',
]);

export const contentItemStateValue = pgEnum('content_item_state', [
  'Draft',
  'Evaluating',
  'Ready',
  'InReview',
  'Approved',
  'Rejected',
]);

export const rendererKindValue = pgEnum('renderer_kind', ['local', 'canva', 'gemini_omni']);

export const renderStatusValue = pgEnum('render_status', [
  'Queued',
  'Running',
  'Succeeded',
  'Failed',
]);

export const reviewKindValue = pgEnum('review_kind', [
  'content',
  'listing',
  'dm_reply',
  'plan_change',
  'niche_change',
  'quality_override',
  'refund',
]);

export const reviewStateValue = pgEnum('review_state', [
  'Waiting',
  'Approved',
  'Rejected',
  'Superseded',
]);

export const approvalStateValue = pgEnum('approval_state', ['Active', 'Invalidated']);

export const authorityActionValue = pgEnum('authority_action', [
  'publish',
  'sell',
  'reply',
  'refund',
  'quality_override',
  'over_cap',
]);

/* -------------------------------------------------------------------------- *
 * JSON payload shapes (stored as jsonb, validated by repository + checks).
 * -------------------------------------------------------------------------- */

export type PlanPillar = { name: string; description: string };
export type PlanCalendarEntry = { date: string; format: ContentFormat; campaignId?: string };
export type PlanCampaign = {
  campaignId: string;
  objective: string;
  startsAt?: string;
  endsAt?: string;
};

/* -------------------------------------------------------------------------- *
 * ContentPlan — objective, pillars, calendar and campaigns.
 * -------------------------------------------------------------------------- */

export const contentPlans = pgTable(
  'content_plan',
  {
    planId: uuid('plan_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    strategyId: uuid('strategy_id')
      .notNull()
      .references(() => strategies.strategyId, { onDelete: 'cascade' }),
    objective: text('objective').notNull(),
    pillars: jsonb('pillars').$type<PlanPillar[]>().notNull().default(sql`'[]'::jsonb`),
    calendar: jsonb('calendar').$type<PlanCalendarEntry[]>().notNull().default(sql`'[]'::jsonb`),
    campaigns: jsonb('campaigns').$type<PlanCampaign[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('content_plan_project_created_idx').on(table.projectId, table.createdAt.desc()),
    check('content_plan_objective_check', sql`length(btrim(${table.objective})) > 0`),
    check(
      'content_plan_pillars_array_check',
      sql`jsonb_typeof(${table.pillars}) = 'array' AND jsonb_array_length(${table.pillars}) <= 50`,
    ),
    check(
      'content_plan_calendar_array_check',
      sql`jsonb_typeof(${table.calendar}) = 'array' AND jsonb_array_length(${table.calendar}) <= 30`,
    ),
    check(
      'content_plan_campaigns_array_check',
      sql`jsonb_typeof(${table.campaigns}) = 'array'`,
    ),
  ],
);

/* -------------------------------------------------------------------------- *
 * ContentItem — one produced piece of content with its public payload/version.
 * -------------------------------------------------------------------------- */

export const contentItems = pgTable(
  'content_item',
  {
    contentItemId: uuid('content_item_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => contentPlans.planId, { onDelete: 'cascade' }),
    briefId: uuid('brief_id')
      .notNull()
      .references(() => creativeBriefs.briefId, { onDelete: 'cascade' }),
    objective: text('objective').notNull(),
    format: contentFormatValue('format').notNull(),
    caption: text('caption').notNull(),
    firstComment: text('first_comment'),
    locationId: text('location_id'),
    isAffiliate: boolean('is_affiliate').notNull().default(false),
    disclosure: text('disclosure'),
    media: jsonb('media').$type<MediaRef[]>().notNull().default(sql`'[]'::jsonb`),
    /** Structured multi-scene Reel plan (additive, reel items only). */
    reelPlan: jsonb('reel_plan').$type<Record<string, unknown>>(),
    linkUrl: text('link_url'),
    version: integer('version').notNull().default(1),
    contentHash: text('content_hash').notNull(),
    state: contentItemStateValue('state').notNull().default('Draft'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('content_item_project_state_updated_idx').on(
      table.projectId,
      table.state,
      table.updatedAt.desc(),
    ),
    index('content_item_plan_idx').on(table.projectId, table.planId),
    check('content_item_objective_check', sql`length(btrim(${table.objective})) > 0`),
    check('content_item_caption_check', sql`length(btrim(${table.caption})) > 0`),
    check('content_item_version_check', sql`${table.version} >= 1`),
    check(
      'content_item_content_hash_check',
      sql`length(btrim(${table.contentHash})) > 0`,
    ),
    check(
      'content_item_media_array_check',
      sql`jsonb_typeof(${table.media}) = 'array'`,
    ),
    check(
      'content_item_media_format_check',
      sql`jsonb_typeof(${table.media}) = 'array' AND ((${table.format} = 'single_image' AND jsonb_array_length(${table.media}) = 1) OR (${table.format} = 'carousel' AND jsonb_array_length(${table.media}) >= 2) OR (${table.format} = 'reel' AND jsonb_array_length(${table.media}) >= 1))`,
    ),
    check(
      'content_item_reel_plan_object_check',
      sql`${table.reelPlan} IS NULL OR (jsonb_typeof(${table.reelPlan}) = 'object' AND ${table.format} = 'reel')`,
    ),
    check(
      'content_item_affiliate_disclosure_check',
      sql`(${table.isAffiliate} = true AND ${table.disclosure} IS NOT NULL AND length(btrim(${table.disclosure})) > 0 AND split_part(replace(${table.caption}, E'\\r\\n', E'\\n'), E'\\n', 1) = ${table.disclosure}) OR (${table.isAffiliate} = false AND ${table.disclosure} IS NULL)`,
    ),
  ],
);

/* -------------------------------------------------------------------------- *
 * RenderJob — one render attempt through the chosen renderer with fallback.
 * -------------------------------------------------------------------------- */

export const renderJobs = pgTable(
  'render_job',
  {
    renderId: uuid('render_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    contentItemId: uuid('content_item_id')
      .notNull()
      .references(() => contentItems.contentItemId, { onDelete: 'cascade' }),
    format: contentFormatValue('format').notNull(),
    renderer: rendererKindValue('renderer').notNull(),
    status: renderStatusValue('status').notNull().default('Queued'),
    outputMediaIds: jsonb('output_media_ids')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    failureReason: text('failure_reason'),
    createdAt: ts('created_at').notNull().defaultNow(),
    finishedAt: ts('finished_at'),
  },
  (table) => [
    index('render_job_project_item_idx').on(table.projectId, table.contentItemId),
    index('render_job_status_created_idx').on(table.status, table.createdAt),
    check(
      'render_job_output_media_array_check',
      sql`jsonb_typeof(${table.outputMediaIds}) = 'array'`,
    ),
    check(
      'render_job_succeeded_needs_output_check',
      sql`${table.status} <> 'Succeeded' OR jsonb_array_length(${table.outputMediaIds}) >= 1`,
    ),
    check(
      'render_job_failed_needs_reason_check',
      sql`${table.status} <> 'Failed' OR (${table.failureReason} IS NOT NULL AND length(btrim(${table.failureReason})) > 0)`,
    ),
    check(
      'render_job_failed_no_output_check',
      sql`${table.status} <> 'Failed' OR jsonb_array_length(${table.outputMediaIds}) = 0`,
    ),
    check(
      'render_job_non_failed_clean_reason_check',
      sql`${table.status} = 'Failed' OR ${table.failureReason} IS NULL`,
    ),
  ],
);

/* -------------------------------------------------------------------------- *
 * ContentEvaluation — the pre-approval five-criteria quality gate.
 * -------------------------------------------------------------------------- */

export const contentEvaluations = pgTable(
  'content_evaluation',
  {
    evaluationId: uuid('evaluation_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    contentItemId: uuid('content_item_id')
      .notNull()
      .references(() => contentItems.contentItemId, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    contentHash: text('content_hash').notNull(),
    hook: doublePrecision('hook').notNull(),
    relevance: doublePrecision('relevance').notNull(),
    brand: doublePrecision('brand').notNull(),
    quality: doublePrecision('quality').notNull(),
    cta: doublePrecision('cta').notNull(),
    passed: boolean('passed').notNull().default(false),
    failureReasons: jsonb('failure_reasons')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    rubricVersion: text('rubric_version').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('content_evaluation_project_item_version_hash_idx').on(
      table.projectId,
      table.contentItemId,
      table.version,
      table.contentHash,
    ),
    check('content_evaluation_version_check', sql`${table.version} >= 1`),
    check(
      'content_evaluation_content_hash_check',
      sql`length(btrim(${table.contentHash})) > 0`,
    ),
    check(
      'content_evaluation_hook_check',
      sql`${table.hook} >= 0 AND ${table.hook} <= 1`,
    ),
    check(
      'content_evaluation_relevance_check',
      sql`${table.relevance} >= 0 AND ${table.relevance} <= 1`,
    ),
    check('content_evaluation_brand_check', sql`${table.brand} >= 0 AND ${table.brand} <= 1`),
    check(
      'content_evaluation_quality_check',
      sql`${table.quality} >= 0 AND ${table.quality} <= 1`,
    ),
    check('content_evaluation_cta_check', sql`${table.cta} >= 0 AND ${table.cta} <= 1`),
    check(
      'content_evaluation_failure_reasons_array_check',
      sql`jsonb_typeof(${table.failureReasons}) = 'array'`,
    ),
    check(
      'content_evaluation_rubric_version_check',
      sql`length(btrim(${table.rubricVersion})) > 0`,
    ),
    check(
      'content_evaluation_passed_clean_check',
      sql`${table.passed} = false OR ${table.failureReasons} = '[]'::jsonb`,
    ),
  ],
);

/* -------------------------------------------------------------------------- *
 * ReviewItem — one versioned approval item on the cross-project queue.
 * -------------------------------------------------------------------------- */

export const reviewItems = pgTable(
  'review_item',
  {
    itemId: uuid('item_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    kind: reviewKindValue('kind').notNull(),
    subjectId: text('subject_id').notNull(),
    contentHash: text('content_hash').notNull(),
    version: integer('version').notNull().default(1),
    state: reviewStateValue('state').notNull().default('Waiting'),
    preview: jsonb('preview').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    rejectionReason: text('rejection_reason'),
    held: boolean('held').notNull().default(false),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('review_item_project_state_updated_idx').on(
      table.projectId,
      table.state,
      table.updatedAt.desc(),
    ),
    index('review_item_project_updated_item_idx').on(
      table.projectId,
      table.updatedAt.desc(),
      table.itemId,
    ),
    check('review_item_subject_id_check', sql`length(btrim(${table.subjectId})) > 0`),
    check('review_item_content_hash_check', sql`length(btrim(${table.contentHash})) > 0`),
    check('review_item_version_check', sql`${table.version} >= 1`),
    check(
      'review_item_preview_object_check',
      sql`jsonb_typeof(${table.preview}) = 'object'`,
    ),
    check(
      'review_item_rejected_needs_reason_check',
      sql`${table.state} <> 'Rejected' OR (${table.rejectionReason} IS NOT NULL AND length(btrim(${table.rejectionReason})) > 0 AND position(E'\\n' in ${table.rejectionReason}) = 0 AND position(E'\\r' in ${table.rejectionReason}) = 0)`,
    ),
    check(
      'review_item_non_rejected_no_reason_check',
      sql`${table.state} = 'Rejected' OR ${table.rejectionReason} IS NULL`,
    ),
  ],
);

/* -------------------------------------------------------------------------- *
 * Approval — immutable decision-bound approval for one ReviewItem version.
 * -------------------------------------------------------------------------- */

export const approvals = pgTable(
  'approval',
  {
    approvalId: uuid('approval_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => reviewItems.itemId, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    contentHash: text('content_hash').notNull(),
    approvedAt: ts('approved_at').notNull(),
    scheduledAt: ts('scheduled_at'),
    state: approvalStateValue('state').notNull().default('Active'),
    invalidatedAt: ts('invalidated_at'),
  },
  (table) => [
    index('approval_project_item_version_hash_idx').on(
      table.projectId,
      table.itemId,
      table.version,
      table.contentHash,
    ),
    uniqueIndex('approval_active_unique')
      .on(table.itemId, table.version, table.contentHash)
      .where(sql`${table.state} = 'Active'`),
    check('approval_version_check', sql`${table.version} >= 1`),
    check('approval_content_hash_check', sql`length(btrim(${table.contentHash})) > 0`),
    check(
      'approval_invalidated_needs_time_check',
      sql`${table.state} <> 'Invalidated' OR ${table.invalidatedAt} IS NOT NULL`,
    ),
    check(
      'approval_active_no_invalidated_time_check',
      sql`${table.state} = 'Invalidated' OR ${table.invalidatedAt} IS NULL`,
    ),
  ],
);

/* -------------------------------------------------------------------------- *
 * Authorization — single-use, tuple-bound permission for one external action.
 * -------------------------------------------------------------------------- */

export const authorizations = pgTable(
  'authorization',
  {
    authorizationId: uuid('authorization_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    approvalId: uuid('approval_id')
      .notNull()
      .references(() => approvals.approvalId, { onDelete: 'cascade' }),
    contentHash: text('content_hash').notNull(),
    action: authorityActionValue('action').notNull(),
    subjectId: text('subject_id').notNull(),
    amountMinor: integer('amount_minor'),
    version: integer('version').notNull(),
    expiresAt: ts('expires_at').notNull(),
    singleUse: boolean('single_use').notNull().default(true),
    consumedAt: ts('consumed_at'),
  },
  (table) => [
    index('authorization_project_approval_idx').on(table.projectId, table.approvalId),
    index('authorization_project_expires_idx').on(table.projectId, table.expiresAt),
    check('authorization_content_hash_check', sql`length(btrim(${table.contentHash})) > 0`),
    check('authorization_subject_id_check', sql`length(btrim(${table.subjectId})) > 0`),
    check('authorization_version_check', sql`${table.version} >= 1`),
    check(
      'authorization_amount_non_negative_check',
      sql`${table.amountMinor} IS NULL OR ${table.amountMinor} >= 0`,
    ),
    check(
      'authorization_amount_required_check',
      sql`${table.action} NOT IN ('refund', 'over_cap') OR ${table.amountMinor} IS NOT NULL`,
    ),
    check('authorization_single_use_check', sql`${table.singleUse} = true`),
  ],
);

export const u4Schema = {
  contentPlans,
  contentItems,
  renderJobs,
  contentEvaluations,
  reviewItems,
  approvals,
  authorizations,
};

export type ContentPlanRow = typeof contentPlans.$inferSelect;
export type ContentItemRow = typeof contentItems.$inferSelect;
export type RenderJobRow = typeof renderJobs.$inferSelect;
export type ContentEvaluationRow = typeof contentEvaluations.$inferSelect;
export type ReviewItemRow = typeof reviewItems.$inferSelect;
export type ApprovalRow = typeof approvals.$inferSelect;
export type AuthorizationRow = typeof authorizations.$inferSelect;

export type ContentFormatValue = (typeof contentFormatValue.enumValues)[number];
export type ContentItemState = (typeof contentItemStateValue.enumValues)[number];
export type RendererKind = (typeof rendererKindValue.enumValues)[number];
export type RenderStatus = (typeof renderStatusValue.enumValues)[number];
export type ReviewKindValue = (typeof reviewKindValue.enumValues)[number];
export type ReviewState = (typeof reviewStateValue.enumValues)[number];
export type ApprovalState = (typeof approvalStateValue.enumValues)[number];
export type AuthorityActionValue = (typeof authorityActionValue.enumValues)[number];

/* Re-export type-level contract names used by callers of this module. */
export type { AuthorityAction, ContentFormat, MediaRef, ReviewKind } from '../../shared/contracts/v1';
