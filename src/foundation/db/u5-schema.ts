/**
 * The records u5-instagram owns (functional-design/entities.md).
 *
 * Six project-scoped tables: publication, insight_snapshot, comment,
 * conversation, dm_message and webhook_event. Table names carry the
 * `instagram_` prefix because the retired foundation already owns `publication`
 * and `comment`. The migration is `drizzle/0010_u5_instagram.sql`.
 */

import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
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

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const publicationKindValue = pgEnum('instagram_publication_kind', [
  'image',
  'carousel',
  'reel',
]);

export const publicationStateValue = pgEnum('instagram_publication_state', [
  'Pending',
  'Publishing',
  'Reconciling',
  'RateLimited',
  'ManualReview',
  'Published',
  'Failed',
  'BlockedReconnect',
]);

export const insightLevelValue = pgEnum('instagram_insight_level', ['account', 'media']);

export const insightSourceValue = pgEnum('instagram_insight_source', [
  'instagram_native_insight',
  'instagram_story_link_click',
]);

export const commentKindValue = pgEnum('instagram_comment_kind', ['comment', 'mention']);

export const commentStateValue = pgEnum('instagram_comment_state', [
  'New',
  'Reviewed',
  'Replied',
  'Ignored',
]);

export const conversationStateValue = pgEnum('instagram_conversation_state', [
  'Open',
  'WindowExpired',
  'Closed',
]);

export const conversationOutcomeValue = pgEnum('instagram_conversation_outcome', [
  'None',
  'Qualified',
  'NotQualified',
  'LinkShared',
  'Purchased',
  'Declined',
]);

export const dmDirectionValue = pgEnum('instagram_dm_direction', ['inbound', 'outbound']);

export const dmStateValue = pgEnum('instagram_dm_state', [
  'Received',
  'Pending',
  'Reconciling',
  'RateLimited',
  'ManualReview',
  'Sent',
  'Failed',
  'BlockedReconnect',
]);

export const webhookFieldValue = pgEnum('instagram_webhook_field', [
  'comments',
  'messages',
  'mentions',
]);

export type PublishPayload = {
  kind: 'image' | 'carousel' | 'reel';
  caption: string;
  media: Array<{ mediaId: string; order: number; altText?: string }>;
  firstComment?: string;
  locationId?: string;
};

export const publications = pgTable(
  'instagram_publication',
  {
    publicationId: uuid('publication_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    operationRef: text('operation_ref').notNull(),
    reviewItemId: uuid('review_item_id').notNull(),
    version: integer('version').notNull(),
    contentHash: text('content_hash').notNull(),
    kind: publicationKindValue('kind').notNull(),
    payload: jsonb('payload').$type<PublishPayload>().notNull(),
    operationMarker: text('operation_marker').notNull(),
    state: publicationStateValue('state').notNull().default('Pending'),
    attempt: integer('attempt').notNull().default(1),
    platformPostId: text('platform_post_id'),
    permalink: text('permalink'),
    failureCode: text('failure_code'),
    failureReason: text('failure_reason'),
    nextAttemptAt: ts('next_attempt_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    publishedAt: ts('published_at'),
  },
  (table) => [
    index('instagram_publication_project_state_updated_idx').on(
      table.projectId,
      table.state,
      table.updatedAt.desc(),
    ),
    uniqueIndex('instagram_publication_project_operation_ref_unique').on(
      table.projectId,
      table.operationRef,
    ),
    index('instagram_publication_project_review_version_hash_idx').on(
      table.projectId,
      table.reviewItemId,
      table.version,
      table.contentHash,
    ),
    uniqueIndex('instagram_publication_project_platform_post_unique')
      .on(table.projectId, table.platformPostId)
      .where(sql`${table.platformPostId} IS NOT NULL`),
    check('instagram_publication_version_check', sql`${table.version} >= 1`),
    check(
      'instagram_publication_attempt_check',
      sql`${table.attempt} >= 1 AND ${table.attempt} <= 3`,
    ),
    check(
      'instagram_publication_nonblank_check',
      sql`length(btrim(${table.operationRef})) > 0 AND length(btrim(${table.contentHash})) > 0 AND length(btrim(${table.operationMarker})) > 0`,
    ),
    check(
      'instagram_publication_published_check',
      sql`${table.state} <> 'Published' OR (${table.platformPostId} IS NOT NULL AND length(btrim(${table.platformPostId})) > 0 AND ${table.permalink} IS NOT NULL AND length(btrim(${table.permalink})) > 0 AND ${table.publishedAt} IS NOT NULL)`,
    ),
    check(
      'instagram_publication_failed_check',
      sql`${table.state} <> 'Failed' OR (${table.failureCode} IS NOT NULL AND length(btrim(${table.failureCode})) > 0 AND ${table.failureReason} IS NOT NULL AND length(btrim(${table.failureReason})) > 0)`,
    ),
    check(
      'instagram_publication_blocked_check',
      sql`${table.state} <> 'BlockedReconnect' OR ${table.failureCode} = 'TOKEN_REVOKED'`,
    ),
    check(
      'instagram_publication_ratelimited_check',
      sql`${table.state} <> 'RateLimited' OR (${table.nextAttemptAt} IS NOT NULL AND ${table.failureCode} = 'RATE_LIMITED')`,
    ),
    check(
      'instagram_publication_manualreview_check',
      sql`${table.state} <> 'ManualReview' OR (${table.failureCode} IS NOT NULL AND length(btrim(${table.failureCode})) > 0 AND ${table.failureReason} IS NOT NULL AND length(btrim(${table.failureReason})) > 0)`,
    ),
  ],
);

export const insightSnapshots = pgTable(
  'instagram_insight_snapshot',
  {
    snapshotId: uuid('snapshot_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    level: insightLevelValue('level').notNull(),
    publicationId: uuid('publication_id'),
    providerObjectId: text('provider_object_id'),
    source: insightSourceValue('source').notNull(),
    metrics: jsonb('metrics').$type<Record<string, number>>().notNull().default(sql`'{}'::jsonb`),
    windowStart: ts('window_start').notNull(),
    windowEnd: ts('window_end').notNull(),
    fetchedAt: ts('fetched_at').notNull().defaultNow(),
    dedupeKey: text('dedupe_key').notNull(),
  },
  (table) => [
    index('instagram_insight_project_level_fetched_idx').on(
      table.projectId,
      table.level,
      table.fetchedAt.desc(),
    ),
    uniqueIndex('instagram_insight_dedupe_key_unique').on(table.dedupeKey),
    check(
      'instagram_insight_level_link_check',
      sql`(${table.level} = 'account' AND ${table.publicationId} IS NULL) OR (${table.level} = 'media' AND ${table.publicationId} IS NOT NULL)`,
    ),
    check('instagram_insight_metrics_object_check', sql`jsonb_typeof(${table.metrics}) = 'object'`),
    check('instagram_insight_window_check', sql`${table.windowEnd} > ${table.windowStart}`),
    check(
      'instagram_insight_dedupe_nonblank_check',
      sql`length(btrim(${table.dedupeKey})) > 0`,
    ),
  ],
);

export const comments = pgTable(
  'instagram_comment',
  {
    commentId: uuid('comment_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    providerCommentId: text('provider_comment_id').notNull(),
    providerMediaId: text('provider_media_id'),
    publicationId: uuid('publication_id'),
    authorRef: text('author_ref').notNull(),
    text: text('text').notNull(),
    kind: commentKindValue('kind').notNull(),
    postedAt: ts('posted_at').notNull(),
    receivedAt: ts('received_at').notNull().defaultNow(),
    state: commentStateValue('state').notNull().default('New'),
  },
  (table) => [
    index('instagram_comment_project_received_idx').on(table.projectId, table.receivedAt.desc()),
    uniqueIndex('instagram_comment_project_provider_id_unique').on(
      table.projectId,
      table.providerCommentId,
    ),
    check(
      'instagram_comment_provider_id_nonblank_check',
      sql`length(btrim(${table.providerCommentId})) > 0`,
    ),
  ],
);

export const conversations = pgTable(
  'instagram_conversation',
  {
    conversationId: uuid('conversation_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    participantRef: text('participant_ref').notNull(),
    state: conversationStateValue('state').notNull().default('Open'),
    lastInboundAt: ts('last_inbound_at').notNull(),
    windowExpiresAt: ts('window_expires_at').notNull(),
    qualified: boolean('qualified').notNull().default(false),
    outcome: conversationOutcomeValue('outcome').notNull().default('None'),
    outcomeNote: text('outcome_note'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('instagram_conversation_project_updated_idx').on(table.projectId, table.updatedAt.desc()),
    uniqueIndex('instagram_conversation_project_participant_unique').on(
      table.projectId,
      table.participantRef,
    ),
    check(
      'instagram_conversation_participant_nonblank_check',
      sql`length(btrim(${table.participantRef})) > 0`,
    ),
    check(
      'instagram_conversation_window_check',
      sql`${table.windowExpiresAt} = ${table.lastInboundAt} + interval '24 hours'`,
    ),
  ],
);

export const dmMessages = pgTable(
  'instagram_dm_message',
  {
    messageId: uuid('message_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.conversationId, { onDelete: 'cascade' }),
    direction: dmDirectionValue('direction').notNull(),
    providerMessageId: text('provider_message_id'),
    text: text('text').notNull(),
    operationRef: text('operation_ref'),
    operationMarker: text('operation_marker'),
    reviewItemId: uuid('review_item_id'),
    contentHash: text('content_hash'),
    state: dmStateValue('state').notNull(),
    attempt: integer('attempt'),
    failureCode: text('failure_code'),
    failureReason: text('failure_reason'),
    nextAttemptAt: ts('next_attempt_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    sentAt: ts('sent_at'),
  },
  (table) => [
    index('instagram_dm_project_state_updated_idx').on(
      table.projectId,
      table.state,
      table.updatedAt.desc(),
    ),
    uniqueIndex('instagram_dm_project_provider_message_unique').on(
      table.projectId,
      table.providerMessageId,
    ),
    uniqueIndex('instagram_dm_project_operation_ref_unique')
      .on(table.projectId, table.operationRef)
      .where(sql`${table.operationRef} IS NOT NULL`),
    index('instagram_dm_project_conversation_created_idx').on(
      table.projectId,
      table.conversationId,
      table.createdAt.desc(),
    ),
    check(
      'instagram_dm_message_attempt_check',
      sql`${table.attempt} IS NULL OR (${table.attempt} >= 1 AND ${table.attempt} <= 3)`,
    ),
    check(
      'instagram_dm_message_inbound_received_check',
      sql`${table.direction} <> 'inbound' OR (${table.state} = 'Received' AND ${table.providerMessageId} IS NOT NULL AND length(btrim(${table.providerMessageId})) > 0)`,
    ),
    check(
      'instagram_dm_message_sent_check',
      sql`${table.state} <> 'Sent' OR (${table.direction} = 'outbound' AND ${table.providerMessageId} IS NOT NULL AND length(btrim(${table.providerMessageId})) > 0 AND ${table.sentAt} IS NOT NULL)`,
    ),
    check(
      'instagram_dm_message_pending_check',
      sql`${table.state} <> 'Pending' OR (${table.direction} = 'outbound' AND ${table.operationRef} IS NOT NULL AND length(btrim(${table.operationRef})) > 0 AND ${table.operationMarker} IS NOT NULL AND length(btrim(${table.operationMarker})) > 0 AND ${table.attempt} IS NOT NULL)`,
    ),
    check(
      'instagram_dm_message_failed_check',
      sql`${table.state} <> 'Failed' OR (${table.failureCode} IS NOT NULL AND length(btrim(${table.failureCode})) > 0 AND ${table.failureReason} IS NOT NULL AND length(btrim(${table.failureReason})) > 0)`,
    ),
    check(
      'instagram_dm_message_blocked_check',
      sql`${table.state} <> 'BlockedReconnect' OR ${table.failureCode} = 'TOKEN_REVOKED'`,
    ),
    check(
      'instagram_dm_message_ratelimited_check',
      sql`${table.state} <> 'RateLimited' OR (${table.nextAttemptAt} IS NOT NULL AND ${table.failureCode} = 'RATE_LIMITED')`,
    ),
    check(
      'instagram_dm_message_manualreview_check',
      sql`${table.state} <> 'ManualReview' OR (${table.failureCode} IS NOT NULL AND length(btrim(${table.failureCode})) > 0 AND ${table.failureReason} IS NOT NULL AND length(btrim(${table.failureReason})) > 0)`,
    ),
    check(
      'instagram_dm_message_provider_id_nonblank_check',
      sql`${table.providerMessageId} IS NULL OR length(btrim(${table.providerMessageId})) > 0`,
    ),
  ],
);

export const webhookEvents = pgTable(
  'instagram_webhook_event',
  {
    eventId: uuid('event_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    providerEventId: text('provider_event_id').notNull(),
    field: webhookFieldValue('field').notNull(),
    receivedAt: ts('received_at').notNull().defaultNow(),
    processedAt: ts('processed_at'),
  },
  (table) => [
    uniqueIndex('instagram_webhook_project_provider_event_unique').on(
      table.projectId,
      table.providerEventId,
    ),
    check(
      'instagram_webhook_provider_event_nonblank_check',
      sql`length(btrim(${table.providerEventId})) > 0`,
    ),
  ],
);

export const u5Schema = {
  instagramPublications: publications,
  instagramInsightSnapshots: insightSnapshots,
  instagramComments: comments,
  instagramConversations: conversations,
  instagramDmMessages: dmMessages,
  instagramWebhookEvents: webhookEvents,
  publicationKindValue,
  publicationStateValue,
  insightLevelValue,
  insightSourceValue,
  commentKindValue,
  commentStateValue,
  conversationStateValue,
  conversationOutcomeValue,
  dmDirectionValue,
  dmStateValue,
  webhookFieldValue,
};

export type PublicationRow = typeof publications.$inferSelect;
export type InsightSnapshotRow = typeof insightSnapshots.$inferSelect;
export type CommentRow = typeof comments.$inferSelect;
export type ConversationRow = typeof conversations.$inferSelect;
export type DmMessageRow = typeof dmMessages.$inferSelect;
export type WebhookEventRow = typeof webhookEvents.$inferSelect;

export type PublicationKind = (typeof publicationKindValue.enumValues)[number];
export type PublicationState = (typeof publicationStateValue.enumValues)[number];
export type InsightLevel = (typeof insightLevelValue.enumValues)[number];
export type InsightSource = (typeof insightSourceValue.enumValues)[number];
export type CommentKind = (typeof commentKindValue.enumValues)[number];
export type CommentState = (typeof commentStateValue.enumValues)[number];
export type ConversationState = (typeof conversationStateValue.enumValues)[number];
export type ConversationOutcome = (typeof conversationOutcomeValue.enumValues)[number];
export type DmDirection = (typeof dmDirectionValue.enumValues)[number];
export type DmState = (typeof dmStateValue.enumValues)[number];
export type WebhookField = (typeof webhookFieldValue.enumValues)[number];
