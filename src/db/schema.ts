/**
 * The schema for the foundation unit.
 *
 * One schema, two engines: Postgres in production, PGlite (WASM Postgres) in
 * tests. Nothing here uses an extension, a generated column or a feature the
 * two do not share.
 *
 * Every table is append-only except `QueueItem`, `WorkspaceSettings`, `Attempt`
 * and `PendingTrigger` (entities.md). Indexes are declared on the tables and
 * listed, once, in `./indexes.ts` so a test can assert they reached the database.
 */

import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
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
import type { Claim, Link, Listing, PlanChange } from '../shared/schemas';
import {
  capStates,
  costEstimates,
  deliveryGrants,
  jobs,
  mediaObjects,
  moneyExceptions,
  operations,
  opsHolds,
  overCapAuthorizations,
  overages,
  providerConfigs,
  qualityEvaluations,
  reservations,
  settlements,
  u2Schema,
} from '../foundation/db/u2-schema';
import {
  affiliateCandidates,
  creativeBriefFormatValue,
  creativeBriefs,
  decisionRecordStateValue,
  decisionRecords,
  opportunities,
  researchReportStatusValue,
  researchReports,
  sources,
  strategies,
  u3Schema,
} from '../foundation/db/u3-schema';
import {
  approvalStateValue,
  approvals,
  authorizations,
  authorityActionValue,
  contentEvaluations,
  contentFormatValue,
  contentItemStateValue,
  contentItems,
  contentPlans,
  renderJobs,
  renderStatusValue,
  rendererKindValue,
  reviewItems,
  reviewKindValue,
  reviewStateValue,
  u4Schema,
} from '../foundation/db/u4-schema';
import { u5Schema } from '../foundation/db/u5-schema';
import { u6Schema } from '../foundation/db/u6-schema';
import { u7Schema } from '../foundation/db/u7-schema';

export const queueKind = pgEnum('queue_kind', ['post', 'reply', 'listing', 'link', 'plan_change']);

export const queueState = pgEnum('queue_state', [
  'waiting',
  'approved',
  'rejected',
  'expired',
  'publishing',
  'published',
  'applied',
  'held',
  'missed',
  'reschedule_required',
  'unknown',
]);

export const decisionAction = pgEnum('decision_action', [
  'enqueue',
  'approve',
  'edit',
  'reject',
  'reschedule',
  'expire',
  'hold',
  'publish_ok',
  'publish_failed',
  'publish_unknown',
  'publish_missed',
]);

export const attemptState = pgEnum('attempt_state', ['open', 'closed', 'stranded']);

export const saleKind = pgEnum('sale_kind', ['sale', 'delivery', 'refund', 'click_out']);

export const deliveryState = pgEnum('delivery_state', ['delivered', 'undelivered']);

export const findingMoment = pgEnum('finding_moment', ['draft', 'product', 'publish']);

export const actorKind = pgEnum('actor_kind', ['ai', 'owner', 'clock', 'system']);

export const scheduleKind = pgEnum('schedule_kind', ['run', 'publish', 'manufacture', 'read', 'missed_run']);

/**
 * u2-voice's three words (BR1.2). There is no fourth.
 */
export const accountLinkState = pgEnum('account_link_state', ['not_connected', 'connected', 'needs_reauthorisation']);

export const connectionCheckOutcome = pgEnum('connection_check_outcome', ['ok', 'expired', 'revoked', 'unreachable']);

export const publicationKind = pgEnum('publication_kind', ['post', 'reply', 'listing', 'link']);

export const publicationState = pgEnum('publication_state', ['pending', 'posted', 'failed', 'unknown']);

/* ------------------------------------------------------------------------- *
 * u3-mind — the brain's five tables (functional-design/entities.md).
 *
 * Nothing here touches a u1 table. The pause is u1's `workspace_settings.paused`
 * (C18); these tables hold only what the unit itself owns: one run's outcome,
 * the playbook's arithmetic, the week's reading, a proposal, and the counter.
 * ------------------------------------------------------------------------- */

export const runTrigger = pgEnum('run_trigger', ['daily', 'manual', 'catch_up']);

export const runState = pgEnum('run_state', ['running', 'produced', 'nothing', 'defect', 'failed', 'missed']);

export const playbookKind = pgEnum('playbook_kind', ['hook', 'format', 'timing', 'price', 'topic', 'length']);

export const playbookConfidence = pgEnum('playbook_confidence', ['weak', 'moderate', 'strong']);

export const funnelGate = pgEnum('funnel_gate', ['impressions', 'engagement', 'clicks', 'visits', 'sales']);

export const planChangeState = pgEnum('plan_change_state', [
  'proposed',
  'approved',
  'applied',
  'reverted',
  'rejected',
]);

export const changeOutcome = pgEnum('change_outcome', ['improved', 'flat', 'worse']);


const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const createdAt = () => ts('created_at').notNull().defaultNow();

/** AccessGate — the single account (S1). Written by the install step, never by a route. */
export const accounts = pgTable('account', {
  accountId: uuid('account_id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: createdAt(),
});

/** AccessGate — one row per signed-in browser. Expiry is server-side (S4). */
export const sessions = pgTable(
  'session',
  {
    sessionId: text('session_id').primaryKey(),
    issuedAt: ts('issued_at').notNull(),
    lastSeenAt: ts('last_seen_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
  },
  (table) => [index('session_expires_at_idx').on(table.expiresAt)],
);

/** AccessGate — a login counter keyed by address (S3). Five a minute, in Postgres. */
export const rateLimits = pgTable('rate_limit', {
  bucket: text('bucket').primaryKey(),
  windowStartedAt: ts('window_started_at').notNull(),
  count: integer('count').notNull().default(0),
});

/** Workspace — exactly one row (workspaceId = 'primary'). */
export const workspaceSettings = pgTable('workspace_settings', {
  workspaceId: text('workspace_id').primaryKey().default('primary'),
  niche: text('niche').notNull().default(''),
  nicheChangedAt: ts('niche_changed_at'),
  modelBaseUrl: text('model_base_url').notNull().default(''),
  modelName: text('model_name').notNull().default(''),
  keyRef: text('key_ref').notNull().default(''),
  paymentProvider: text('payment_provider').notNull().default(''),
  paused: boolean('paused').notNull().default(false),
  pausedBy: actorKind('paused_by'),
  pausedReason: text('paused_reason'),
  dailyTokenCap: integer('daily_token_cap').notNull().default(4000),
  createdAt: createdAt(),
});

/** ReviewQueue — the item whose state the whole product turns on. */
export const queueItems = pgTable(
  'queue_item',
  {
    queueItemId: uuid('queue_item_id').primaryKey().defaultRandom(),
    kind: queueKind('kind').notNull(),
    state: queueState('state').notNull().default('waiting'),
    scheduledFor: ts('scheduled_for'),
    scheduleConsumed: boolean('schedule_consumed').notNull().default(false),
    body: text('body').notNull(),
    hashtags: jsonb('hashtags').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    imageRef: text('image_ref'),
    commentRef: text('comment_ref'),
    claims: jsonb('claims').$type<Claim[]>().notNull().default(sql`'[]'::jsonb`),
    listing: jsonb('listing').$type<Listing>(),
    link: jsonb('link').$type<Link>(),
    planChange: jsonb('plan_change').$type<PlanChange>(),
    errorMessage: text('error_message'),
    lastRejectionReason: text('last_rejection_reason'),
    editedAt: ts('edited_at'),
    createdAt: createdAt(),
  },
  (table) => [
    index('queue_item_state_scheduled_idx').on(table.state, table.scheduledFor),
    index('queue_item_created_at_idx').on(table.createdAt),
  ],
);

/** ReviewQueue — append-only. The approval rule is read from here. */
export const decisions = pgTable(
  'decision',
  {
    decisionId: uuid('decision_id').primaryKey().defaultRandom(),
    queueItemId: uuid('queue_item_id')
      .notNull()
      .references(() => queueItems.queueItemId, { onDelete: 'cascade' }),
    action: decisionAction('action').notNull(),
    body: text('body'),
    scheduledFor: ts('scheduled_for'),
    reason: text('reason'),
    decidedAt: ts('decided_at').notNull(),
    actor: actorKind('actor').notNull(),
  },
  (table) => [index('decision_item_decided_idx').on(table.queueItemId, table.decidedAt)],
);

/** ReviewQueue — one open attempt per item (partial unique index). */
export const attempts = pgTable(
  'attempt',
  {
    attemptId: uuid('attempt_id').primaryKey().defaultRandom(),
    queueItemId: uuid('queue_item_id')
      .notNull()
      .references(() => queueItems.queueItemId, { onDelete: 'cascade' }),
    startedAt: ts('started_at').notNull(),
    state: attemptState('state').notNull().default('open'),
  },
  (table) => [
    uniqueIndex('attempt_one_open_per_item_idx')
      .on(table.queueItemId)
      .where(sql`${table.state} = 'open'`),
    index('attempt_state_started_idx').on(table.state, table.startedAt),
  ],
);

/** Guardrails — append-only. Every refusal names its moment. */
export const findings = pgTable(
  'finding',
  {
    findingId: uuid('finding_id').primaryKey().defaultRandom(),
    subjectRef: text('subject_ref').notNull(),
    moment: findingMoment('moment').notNull(),
    rule: text('rule').notNull(),
    plainReason: text('plain_reason').notNull(),
    createdAt: createdAt(),
  },
  (table) => [index('finding_subject_idx').on(table.subjectRef)],
);

/** Chronicle — append-only. A correction is a new entry naming the old one. */
export const activityEntries = pgTable(
  'activity_entry',
  {
    entryId: uuid('entry_id').primaryKey().defaultRandom(),
    at: ts('at').notNull(),
    actor: actorKind('actor').notNull(),
    action: text('action').notNull(),
    runId: text('run_id'),
    itemRef: text('item_ref'),
    reason: text('reason'),
    supersedesEntryId: uuid('supersedes_entry_id'),
  },
  (table) => [index('activity_entry_at_idx').on(table.at)],
);

/** Chronicle — one row per tick. A 30-minute gap raises the banner (HB1). */
export const heartbeats = pgTable(
  'heartbeat',
  {
    heartbeatId: uuid('heartbeat_id').primaryKey().defaultRandom(),
    at: ts('at').notNull(),
  },
  (table) => [index('heartbeat_at_idx').on(table.at)],
);

/** Conductor — the clock's rows. One schedule per item. */
export const schedules = pgTable(
  'schedule',
  {
    scheduleId: uuid('schedule_id').primaryKey().defaultRandom(),
    queueItemId: uuid('queue_item_id')
      .notNull()
      .references(() => queueItems.queueItemId, { onDelete: 'cascade' }),
    kind: scheduleKind('kind').notNull(),
    at: ts('at').notNull(),
    timezone: text('timezone').notNull().default('Asia/Kolkata'),
    enabled: boolean('enabled').notNull().default(true),
  },
  (table) => [uniqueIndex('schedule_one_per_item_idx').on(table.queueItemId)],
);

/** Conductor — a manufacture that could not run yet (C6 payload, stored whole). */
export const pendingTriggers = pgTable('pending_trigger', {
  triggerId: uuid('trigger_id').primaryKey().defaultRandom(),
  queueItemId: uuid('queue_item_id').notNull(),
  decisionId: uuid('decision_id').notNull(),
  contentHash: text('content_hash').notNull(),
  approvedBody: text('approved_body').notNull(),
  format: text('format').notNull(),
  title: text('title').notNull(),
  price: integer('price').notNull(),
  brief: text('brief').notNull(),
  imageRef: text('image_ref'),
  claims: jsonb('claims').$type<Claim[]>().notNull().default(sql`'[]'::jsonb`),
  reason: text('reason'),
  at: ts('at').notNull(),
  attempts: integer('attempts').notNull().default(0),
});

/** MetricsVault — a platform comment (C21). */
export const comments = pgTable(
  'comment',
  {
    commentId: uuid('comment_id').primaryKey().defaultRandom(),
    eventId: text('event_id').notNull().unique(),
    platformCommentId: text('platform_comment_id').notNull(),
    postRef: text('post_ref').notNull(),
    author: text('author').notNull(),
    body: text('body').notNull(),
    seenAt: ts('seen_at').notNull(),
  },
  (table) => [index('comment_seen_at_idx').on(table.seenAt)],
);

/** MetricsVault — a reach reading (C21). */
export const reachSnapshots = pgTable(
  'reach_snapshot',
  {
    snapshotId: uuid('snapshot_id').primaryKey().defaultRandom(),
    eventId: text('event_id').notNull().unique(),
    capturedAt: ts('captured_at').notNull(),
    postRef: text('post_ref').notNull(),
    views: integer('views').notNull().default(0),
    likes: integer('likes').notNull().default(0),
    commentsCount: integer('comments_count').notNull().default(0),
    follows: integer('follows').notNull().default(0),
    clicks: integer('clicks').notNull().default(0),
    saves: integer('saves').notNull().default(0),
  },
  (table) => [index('reach_snapshot_captured_at_idx').on(table.capturedAt)],
);

/** MetricsVault — per-post visits, written only by u4 (C16). */
export const visitFacts = pgTable(
  'visit_fact',
  {
    visitFactId: uuid('visit_fact_id').primaryKey().defaultRandom(),
    eventId: text('event_id').notNull().unique(),
    postRef: text('post_ref').notNull(),
    visits: integer('visits').notNull(),
    at: ts('at').notNull(),
  },
  (table) => [index('visit_fact_at_idx').on(table.at)],
);

/** MetricsVault — money, one fact per provider event id (C7). */
export const salesFacts = pgTable(
  'sales_fact',
  {
    salesFactId: uuid('sales_fact_id').primaryKey().defaultRandom(),
    eventId: text('event_id').notNull().unique(),
    saleIdRef: text('sale_id_ref'),
    productRef: text('product_ref'),
    postRef: text('post_ref'),
    platform: text('platform'),
    /** Minor units (paise). Integers only, so money never drifts. */
    amount: integer('amount').notNull(),
    kind: saleKind('kind').notNull(),
    deliveryState: deliveryState('delivery_state'),
    at: ts('at').notNull(),
  },
  (table) => [index('sales_fact_sale_at_idx').on(table.saleIdRef, table.at)],
);

/** Chronicle — one row per model call (C22). Powers the daily cap. */
export const usageFacts = pgTable(
  'usage_fact',
  {
    usageFactId: uuid('usage_fact_id').primaryKey().defaultRandom(),
    eventId: text('event_id').notNull().unique(),
    at: ts('at').notNull(),
    tokensIn: integer('tokens_in').notNull(),
    tokensOut: integer('tokens_out').notNull(),
    runId: text('run_id'),
  },
  (table) => [index('usage_fact_at_idx').on(table.at)],
);

/** The product record u4 writes once (C6d); publishing reads it, never u4. */
export const products = pgTable(
  'product',
  {
    productId: text('product_id').primaryKey(),
    queueItemId: uuid('queue_item_id')
      .notNull()
      .references(() => queueItems.queueItemId, { onDelete: 'cascade' }),
    fileRef: text('file_ref').notNull(),
    buyUrl: text('buy_url').notNull(),
    title: text('title').notNull(),
    format: text('format').notNull(),
    price: integer('price').notNull(),
    guardrailPassed: boolean('guardrail_passed').notNull(),
    createdAt: createdAt(),
  },
  (table) => [index('product_item_idx').on(table.queueItemId)],
);

/**
 * u2-voice — the one Instagram connection (entities.md). The token is stored
 * encrypted and is never readable by a handler: only `voice/platform/credentials`
 * decrypts it, in memory, for the length of one call (S17, S18, BR5.2).
 *
 * `token_ciphertext` and `token_expires_at` are both present or both absent, and
 * `connected` requires a token — both enforced by the database, so no code path
 * can leave a half-connection behind.
 */
export const accountLinks = pgTable(
  'account_link',
  {
    accountLinkId: uuid('account_link_id').primaryKey().defaultRandom(),
    platform: text('platform').notNull().default('instagram'),
    accountRef: text('account_ref').notNull(),
    displayName: text('display_name'),
    tokenCiphertext: text('token_ciphertext'),
    tokenExpiresAt: ts('token_expires_at'),
    state: accountLinkState('state').notNull().default('not_connected'),
    lastCommentReadAt: ts('last_comment_read_at'),
    lastCheckedAt: ts('last_checked_at'),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (table) => [
    // One row per platform account; version one has exactly one.
    uniqueIndex('account_link_platform_account_idx').on(table.platform, table.accountRef),
    check(
      'account_link_token_pair_check',
      sql`(${table.tokenCiphertext} IS NULL) = (${table.tokenExpiresAt} IS NULL)`,
    ),
    check(
      'account_link_connected_needs_token_check',
      sql`${table.state} <> 'connected' OR ${table.tokenCiphertext} IS NOT NULL`,
    ),
  ],
);

/**
 * u2-voice — one attempt to put one item on the platform (entities.md).
 * `attempt_id` is unique: that is the mechanical reason a repeated answer can
 * never become a second post (BR2.2).
 */
export const publications = pgTable(
  'publication',
  {
    publicationId: uuid('publication_id').primaryKey().defaultRandom(),
    queueItemId: uuid('queue_item_id').notNull(),
    attemptId: uuid('attempt_id').notNull().unique(),
    accountLinkId: uuid('account_link_id').references(() => accountLinks.accountLinkId, { onDelete: 'set null' }),
    kind: publicationKind('kind').notNull(),
    platformPostId: text('platform_post_id'),
    platformCommentId: text('platform_comment_id'),
    state: publicationState('state').notNull().default('pending'),
    failureReason: text('failure_reason'),
    attemptedAt: ts('attempted_at').notNull(),
    resolvedAt: ts('resolved_at'),
    lastReachReadAt: ts('last_reach_read_at'),
    reachReads: integer('reach_reads').notNull().default(0),
    confirmedByOwner: boolean('confirmed_by_owner').notNull().default(false),
    /**
     * The owner's answer to "did it post?", written durably before it is applied.
     * `posted` or `not_posted`, cleared once the answer has reached the row. A row
     * carrying a marker is never stranded: the read pass applies it (BR2.6, repair
     * finding 4).
     */
    ownerAnswer: text('owner_answer'),
  },
  (table) => [
    // The reconciliation pass and the reach pass both filter on state (PF9, BR2.6).
    index('publication_state_attempted_idx').on(table.state, table.attemptedAt),
    index('publication_item_idx').on(table.queueItemId),
  ],
);

/** u2-voice — the last thing the platform said about the token (entities.md). */
export const connectionChecks = pgTable(
  'connection_check',
  {
    connectionCheckId: uuid('connection_check_id').primaryKey().defaultRandom(),
    accountLinkId: uuid('account_link_id')
      .notNull()
      .references(() => accountLinks.accountLinkId, { onDelete: 'cascade' }),
    outcome: connectionCheckOutcome('outcome').notNull(),
    detail: text('detail'),
    checkedAt: ts('checked_at').notNull(),
  },
  (table) => [index('connection_check_link_checked_idx').on(table.accountLinkId, table.checkedAt)],
);

/** u3-mind — one attempt by the AI: its angle, what it produced, what it spent. */
export const runs = pgTable(
  'run',
  {
    runId: uuid('run_id').primaryKey().defaultRandom(),
    trigger: runTrigger('trigger').notNull(),
    startedAt: ts('started_at').notNull(),
    finishedAt: ts('finished_at'),
    state: runState('state').notNull().default('running'),
    angle: text('angle'),
    angleBasis: text('angle_basis'),
    tokensUsed: integer('tokens_used').notNull().default(0),
    postDrafts: integer('post_drafts').notNull().default(0),
    replyDrafts: integer('reply_drafts').notNull().default(0),
    listingDrafts: integer('listing_drafts').notNull().default(0),
    refusedDrafts: integer('refused_drafts').notNull().default(0),
    note: text('note'),
  },
  (table) => [index('run_started_at_idx').on(table.startedAt)],
);

/**
 * u3-mind — a pattern the AI believes works, with the figures behind it.
 * A retired entry is kept, never deleted (BR4.4).
 */
export const playbookEntries = pgTable(
  'playbook_entry',
  {
    playbookEntryId: uuid('playbook_entry_id').primaryKey().defaultRandom(),
    pattern: text('pattern').notNull(),
    kind: playbookKind('kind').notNull(),
    evidencePostRefs: jsonb('evidence_post_refs').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    evidenceSummary: text('evidence_summary').notNull(),
    confidence: playbookConfidence('confidence').notNull(),
    uses: integer('uses').notNull().default(0),
    wins: integer('wins').notNull().default(0),
    firstSeenAt: ts('first_seen_at').notNull(),
    lastUsedAt: ts('last_used_at'),
    retiredAt: ts('retired_at'),
  },
  (table) => [uniqueIndex('playbook_entry_pattern_kind_idx').on(table.pattern, table.kind)],
);

/**
 * u3-mind — Monday's reading. One row per week: `week_start` is unique, so a
 * re-run updates rather than duplicates (performance-design §3, TM2).
 */
export const weeklyAnalyses = pgTable(
  'weekly_analysis',
  {
    analysisId: uuid('analysis_id').primaryKey().defaultRandom(),
    weekStart: date('week_start').notNull(),
    weekEnd: date('week_end').notNull(),
    salesCount: integer('sales_count').notNull(),
    revenuePaise: integer('revenue_paise').notNull(),
    clicks: integer('clicks').notNull(),
    visits: integer('visits').notNull(),
    reach: integer('reach').notNull(),
    /** Impressions the funnel divides by: likes, comments, saves and follows. */
    engagement: integer('engagement').notNull().default(0),
    weakestGate: funnelGate('weakest_gate').notNull(),
    gateNumbers: text('gate_numbers').notNull(),
    /** Per-post reach, for the screen's table (entities.md constraint). */
    perPost: jsonb('per_post').$type<{ postRef: string; views: number; clicks: number }[]>().notNull().default(sql`'[]'::jsonb`),
    /** One plain sentence, model-written or assembled from the numbers. */
    sentence: text('sentence').notNull(),
    comparedToAnalysisId: uuid('compared_to_analysis_id'),
    createdAt: ts('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('weekly_analysis_week_start_idx').on(table.weekStart),
    index('weekly_analysis_created_at_idx').on(table.createdAt),
  ],
);

/** u3-mind — a proposed change, its three options, and whether it worked. */
export const planChanges = pgTable(
  'plan_change',
  {
    planChangeId: uuid('plan_change_id').primaryKey().defaultRandom(),
    analysisId: uuid('analysis_id')
      .notNull()
      .references(() => weeklyAnalyses.analysisId, { onDelete: 'cascade' }),
    /** The queue item this proposal crossed into; u1 applies it, u3 reads it back. */
    queueItemId: uuid('queue_item_id'),
    weakestGate: funnelGate('weakest_gate').notNull(),
    options: jsonb('options').$type<{ option: string; why: string }[]>().notNull().default(sql`'[]'::jsonb`),
    chosen: text('chosen').notNull(),
    expectedEffect: text('expected_effect').notNull(),
    /** Sales in the four weeks before the change — the comparison AC14.4.2 needs. */
    baselineSalesCount: integer('baseline_sales_count').notNull(),
    baselineGateValue: doublePrecision('baseline_gate_value').notNull(),
    state: planChangeState('state').notNull().default('proposed'),
    appliedAt: ts('applied_at'),
    outcomeMeasuredAt: ts('outcome_measured_at'),
    outcome: changeOutcome('outcome'),
  },
  (table) => [index('plan_change_analysis_idx').on(table.analysisId)],
);

/**
 * u3-mind — the one row that decides whether the machine may keep going. The
 * pause itself is u1's (C18); this row is only the count and the receipt.
 */
export const stopLossStates = pgTable('stop_loss_state', {
  stopLossStateId: text('stop_loss_state_id').primaryKey().default('primary'),
  consecutiveZeroSaleWeeks: integer('consecutive_zero_sale_weeks').notNull().default(0),
  firedAt: ts('fired_at'),
  reason: text('reason'),
  lastCountedWeekStart: date('last_counted_week_start'),
  updatedAt: ts('updated_at').notNull(),
});

/**
 * u3-mind — the lock that makes one run one run across instances.
 *
 * One row, ever. A run inserts it, or takes it over once it has expired, in a
 * single statement; the loser of that race finds no row and skips. The row is
 * deleted when the run finishes, so a crash leaves only an expiry to wait out.
 */
export const runLeases = pgTable('run_lease', {
  leaseId: text('lease_id').primaryKey().default('primary'),
  /** Who holds it: a random id per attempt, so a stale holder cannot delete a new one. */
  holder: text('holder').notNull(),
  acquiredAt: ts('acquired_at').notNull(),
  expiresAt: ts('expires_at').notNull(),
});

/* ------------------------------------------------------------------------- *
 * u4-shop — manufacture, the sale, the delivery link, the click-out and the
 * refund the provider reports (functional-design/entities.md).
 *
 * Nothing here touches a u1 table. The one name that had to move is `product`:
 * u1 already owns a `product` table for C6d's published record, so this unit's
 * richer Product entity lives in `shop_product` and the C6d row is written
 * through `recordProduct` with the same `productId`. That is recorded as a
 * deviation in `code-summary.md`.
 * ------------------------------------------------------------------------- */

export const productFormat = pgEnum('product_format', ['pdf_guide', 'ebook', 'prompt_pack', 'course']);

export const shopProductState = pgEnum('shop_product_state', [
  'manufacturing',
  'ready',
  'refused',
  'withdrawn',
]);

export const priceOrigin = pgEnum('price_origin', ['ladder', 'owner']);

export const shopSaleState = pgEnum('shop_sale_state', ['paid', 'delivered', 'paid_not_delivered', 'refunded']);

export const paymentProviderName = pgEnum('payment_provider_name', ['razorpay']);

export const linkTokenKind = pgEnum('link_token_kind', ['buy', 'affiliate']);

export const shopOrphanKind = pgEnum('shop_orphan_kind', ['payment', 'refund']);

/**
 * The product: one sellable file, made from one approved listing, with the
 * guardrail result that allowed it to be offered and the price that was chosen.
 *
 * `state ready` requires a stored file — the database says so, so no code path
 * can leave a "ready" product with nothing to hand over (BR4.3).
 */
export const shopProducts = pgTable(
  'shop_product',
  {
    productId: text('product_id').primaryKey(),
    /** One product per approved listing (BR1.1). */
    listingQueueItemId: uuid('listing_queue_item_id')
      .notNull()
      .references(() => queueItems.queueItemId, { onDelete: 'cascade' }),
    format: productFormat('format').notNull(),
    title: text('title').notNull(),
    /** The stored object's key; absent until the file is stored and verified. */
    fileRef: text('file_ref'),
    fileBytes: integer('file_bytes'),
    pricePaise: integer('price_paise').notNull(),
    priceSource: priceOrigin('price_source').notNull(),
    state: shopProductState('state').notNull().default('manufacturing'),
    /** One plain sentence when the guardrail refused the finished product. */
    refusalReason: text('refusal_reason'),
    manufacturedAt: ts('manufactured_at'),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('shop_product_listing_idx').on(table.listingQueueItemId),
    index('shop_product_state_idx').on(table.state),
    check('shop_product_price_positive_check', sql`${table.pricePaise} > 0`),
    check(
      'shop_product_ready_needs_file_check',
      sql`${table.state} <> 'ready' OR (${table.fileRef} IS NOT NULL AND ${table.fileBytes} > 0)`,
    ),
    check(
      'shop_product_refused_needs_reason_check',
      sql`${table.state} <> 'refused' OR ${table.refusalReason} IS NOT NULL`,
    ),
  ],
);

/**
 * The sale: one payment the provider confirmed. `providerPaymentId` is the
 * idempotence key — the unique index is the mechanical reason a replayed webhook
 * cannot become a second sale (BR3.2).
 *
 * `paid_not_delivered` is a state of its own precisely so a paid customer with
 * no file can never be counted as revenue (BR2.2).
 */
export const sales = pgTable(
  'sale',
  {
    saleId: uuid('sale_id').primaryKey().defaultRandom(),
    provider: paymentProviderName('provider').notNull().default('razorpay'),
    providerPaymentId: text('provider_payment_id').notNull().unique(),
    /** The provider's collectible this payment belongs to, when it names one. */
    providerOrderId: text('provider_order_id'),
    productId: text('product_id')
      .notNull()
      .references(() => shopProducts.productId),
    amountPaise: integer('amount_paise').notNull(),
    currency: text('currency').notNull().default('INR'),
    /** The provider's buyer reference or a masked contact — never card data. */
    buyerRef: text('buyer_ref').notNull(),
    /** The post that produced the sale, when a click-out recorded one (BR4.2). */
    postRef: text('post_ref'),
    state: shopSaleState('state').notNull().default('paid'),
    /**
     * The delivery fact for this sale has not reached u1's fold yet. It is the
     * only thing a `read` pass has to retry, and it is never set for a
     * `paid_not_delivered` sale — that one writes no delivery fact at all.
     */
    factPending: boolean('fact_pending').notNull().default(true),
    paidAt: ts('paid_at').notNull(),
    deliveredAt: ts('delivered_at'),
    createdAt: createdAt(),
  },
  (table) => [
    index('sale_state_paid_idx').on(table.state, table.paidAt),
    index('sale_product_idx').on(table.productId),
    check('sale_amount_positive_check', sql`${table.amountPaise} > 0`),
    check(
      'sale_delivered_needs_time_check',
      sql`${table.state} <> 'delivered' OR ${table.deliveredAt} IS NOT NULL`,
    ),
  ],
);

/**
 * The delivery: a private, expiring, download-limited link, and what it was used
 * for. Only the hash is stored; the token itself is never kept (BR2.3).
 */
export const deliveries = pgTable(
  'delivery',
  {
    deliveryId: uuid('delivery_id').primaryKey().defaultRandom(),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sales.saleId, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    downloads: integer('downloads').notNull().default(0),
    maxDownloads: integer('max_downloads').notNull().default(5),
    expiresAt: ts('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index('delivery_sale_idx').on(table.saleId),
    index('delivery_expires_at_idx').on(table.expiresAt),
    check('delivery_downloads_within_cap_check', sql`${table.downloads} >= 0`),
    check('delivery_max_downloads_positive_check', sql`${table.maxDownloads} > 0`),
  ],
);

/**
 * The link token a post carries: `/go/<token>`. Generated before the caption is
 * written, so the approved text contains the real address (BR4.4).
 */
export const linkTokens = pgTable(
  'link_token',
  {
    token: text('token').primaryKey(),
    kind: linkTokenKind('kind').notNull(),
    /** Filled when the draft is enqueued; absent for the seconds in between. */
    queueItemId: uuid('queue_item_id').references(() => queueItems.queueItemId, {
      onDelete: 'cascade',
    }),
    /** The affiliate destination, https only. The only redirect target there is. */
    targetUrl: text('target_url'),
    platform: text('platform'),
    createdAt: createdAt(),
  },
  (table) => [
    index('link_token_item_idx').on(table.queueItemId),
    check('link_token_target_https_check', sql`${table.targetUrl} IS NULL OR ${table.targetUrl} LIKE 'https://%'`),
    check(
      'link_token_affiliate_needs_target_check',
      sql`${table.kind} <> 'affiliate' OR ${table.targetUrl} IS NOT NULL`,
    ),
  ],
);

/**
 * A click on a buy or affiliate link, attributed to the post that carried it.
 * Never a sale, never revenue (BR3.1).
 */
export const clickOuts = pgTable(
  'click_out',
  {
    clickOutId: uuid('click_out_id').primaryKey().defaultRandom(),
    linkToken: text('link_token').notNull(),
    postRef: text('post_ref'),
    platform: text('platform'),
    targetUrl: text('target_url').notNull(),
    clickedAt: ts('clicked_at').notNull(),
  },
  (table) => [
    index('click_out_token_clicked_idx').on(table.linkToken, table.clickedAt),
    check('click_out_target_https_check', sql`${table.targetUrl} LIKE 'https://%' OR ${table.targetUrl} LIKE '/%'`),
  ],
);

/** A refund the provider reported. The AI never issues one (BR2.4). */
export const refunds = pgTable(
  'refund',
  {
    refundId: uuid('refund_id').primaryKey().defaultRandom(),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sales.saleId, { onDelete: 'cascade' }),
    providerRefundId: text('provider_refund_id').notNull().unique(),
    amountPaise: integer('amount_paise').notNull(),
    reason: text('reason'),
    refundedAt: ts('refunded_at').notNull(),
  },
  (table) => [
    index('refund_sale_idx').on(table.saleId),
    check('refund_amount_positive_check', sql`${table.amountPaise} > 0`),
  ],
);

/**
 * A provider message this unit could not place: a payment for a product it does
 * not have, or a refund for a payment it never saw. Recorded with one sentence,
 * never silently dropped (§7) — and shown to the owner on the Sales screen.
 *
 * A **refund** orphan also carries the payment it names and its amount, because a
 * payment webhook that arrives later must be able to apply it (finding: a refund
 * that lands before its payment). `appliedAt` marks the ones a later pass placed.
 *
 * `eventRef` is unique so a replayed orphan is one row, exactly like a replayed sale.
 */
export const shopOrphans = pgTable(
  'shop_orphan',
  {
    orphanId: uuid('orphan_id').primaryKey().defaultRandom(),
    kind: shopOrphanKind('kind').notNull(),
    eventRef: text('event_ref').notNull().unique(),
    providerRef: text('provider_ref').notNull(),
    /** For a refund orphan: the provider payment it belongs to. */
    paymentRef: text('payment_ref'),
    /** For a refund orphan: the amount, so the refund row can be written later. */
    amountPaise: integer('amount_paise'),
    sentence: text('sentence').notNull(),
    /** Set when a later payment webhook applied this message; unapplied rows are shown. */
    appliedAt: ts('applied_at'),
    at: ts('at').notNull(),
  },
  (table) => [
    index('shop_orphan_at_idx').on(table.at),
    index('shop_orphan_payment_ref_idx').on(table.paymentRef),
    check(
      'shop_orphan_refund_needs_amount_check',
      sql`${table.kind} <> 'refund' OR (${table.amountPaise} IS NOT NULL AND ${table.amountPaise} > 0)`,
    ),
  ],
);

export const queueItemRelations = relations(queueItems, ({ many }) => ({
  decisions: many(decisions),
  attempts: many(attempts),
}));

export const decisionRelations = relations(decisions, ({ one }) => ({
  item: one(queueItems, { fields: [decisions.queueItemId], references: [queueItems.queueItemId] }),
}));

export const attemptRelations = relations(attempts, ({ one }) => ({
  item: one(queueItems, { fields: [attempts.queueItemId], references: [queueItems.queueItemId] }),
}));

export const schema = {
  accounts,
  sessions,
  rateLimits,
  workspaceSettings,
  queueItems,
  decisions,
  attempts,
  findings,
  activityEntries,
  heartbeats,
  schedules,
  pendingTriggers,
  comments,
  reachSnapshots,
  visitFacts,
  salesFacts,
  usageFacts,
  products,
  accountLinks,
  publications,
  connectionChecks,
  runs,
  playbookEntries,
  weeklyAnalyses,
  planChanges,
  stopLossStates,
  runLeases,
  shopProducts,
  sales,
  deliveries,
  linkTokens,
  clickOuts,
  refunds,
  shopOrphans,
  ...u2Schema,
  ...u3Schema,
  ...u4Schema,
  ...u5Schema,
  ...u6Schema,
  ...u7Schema,
};

export {
  capStates,
  costEstimates,
  deliveryGrants,
  jobs,
  mediaObjects,
  moneyExceptions,
  operations,
  opsHolds,
  overCapAuthorizations,
  overages,
  providerConfigs,
  qualityEvaluations,
  reservations,
  settlements,
  researchReports,
  opportunities,
  affiliateCandidates,
  sources,
  strategies,
  creativeBriefs,
  decisionRecords,
  researchReportStatusValue,
  creativeBriefFormatValue,
  decisionRecordStateValue,
  contentPlans,
  contentItems,
  renderJobs,
  contentEvaluations,
  reviewItems,
  approvals,
  authorizations,
  contentFormatValue,
  contentItemStateValue,
  rendererKindValue,
  renderStatusValue,
  reviewKindValue,
  reviewStateValue,
  approvalStateValue,
  authorityActionValue,
};

export type QueueItemRow = typeof queueItems.$inferSelect;
export type DecisionRow = typeof decisions.$inferSelect;
export type AttemptRow = typeof attempts.$inferSelect;
export type WorkspaceSettingsRow = typeof workspaceSettings.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type ActivityEntryRow = typeof activityEntries.$inferSelect;
export type SalesFactRow = typeof salesFacts.$inferSelect;
export type ProductRow = typeof products.$inferSelect;
export type PendingTriggerRow = typeof pendingTriggers.$inferSelect;
export type AccountLinkRow = typeof accountLinks.$inferSelect;
export type PublicationRow = typeof publications.$inferSelect;
export type ConnectionCheckRow = typeof connectionChecks.$inferSelect;
export type AccountLinkState = (typeof accountLinkState.enumValues)[number];
export type PublicationStateValue = (typeof publicationState.enumValues)[number];
export type QueueState = (typeof queueState.enumValues)[number];
export type QueueKindValue = (typeof queueKind.enumValues)[number];
export type DecisionAction = (typeof decisionAction.enumValues)[number];
export type ActorKind = (typeof actorKind.enumValues)[number];
export type AttemptState = (typeof attemptState.enumValues)[number];

export type RunRow = typeof runs.$inferSelect;
export type RunStateValue = (typeof runState.enumValues)[number];
export type RunTriggerValue = (typeof runTrigger.enumValues)[number];
export type PlaybookEntryRow = typeof playbookEntries.$inferSelect;
export type PlaybookKindValue = (typeof playbookKind.enumValues)[number];
export type PlaybookConfidenceValue = (typeof playbookConfidence.enumValues)[number];
export type WeeklyAnalysisRow = typeof weeklyAnalyses.$inferSelect;
export type FunnelGate = (typeof funnelGate.enumValues)[number];
export type PlanChangeRow = typeof planChanges.$inferSelect;
export type PlanChangeStateValue = (typeof planChangeState.enumValues)[number];
export type ChangeOutcomeValue = (typeof changeOutcome.enumValues)[number];
export type StopLossStateRow = typeof stopLossStates.$inferSelect;
export type RunLeaseRow = typeof runLeases.$inferSelect;

export type ShopProductRow = typeof shopProducts.$inferSelect;
export type SaleRow = typeof sales.$inferSelect;
export type DeliveryRow = typeof deliveries.$inferSelect;
export type LinkTokenRow = typeof linkTokens.$inferSelect;
export type ClickOutRow = typeof clickOuts.$inferSelect;
export type RefundRow = typeof refunds.$inferSelect;
export type ShopOrphanRow = typeof shopOrphans.$inferSelect;
export type ProductFormatValue = (typeof productFormat.enumValues)[number];
export type ShopProductStateValue = (typeof shopProductState.enumValues)[number];
export type PriceOriginValue = (typeof priceOrigin.enumValues)[number];
export type ShopSaleStateValue = (typeof shopSaleState.enumValues)[number];
export type LinkTokenKindValue = (typeof linkTokenKind.enumValues)[number];
