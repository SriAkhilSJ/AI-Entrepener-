/**
 * The records u2-runtime owns (functional-design/entities.md).
 *
 * Fourteen tables, all project-scoped while the money tables keep the two
 * cap-row anchors (`drawn_portfolio_row`, `drawn_project_day`) so settle, expiry
 * and the OpsHold always adjust the rows that were actually drawn.
 *
 * The migration is `drizzle/0007_u2_runtime.sql`. The deferred trigger on
 * `reservation` is stored there because it is the database's own proof that a
 * committed reservation can never be a half-written claim.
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
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/* -------------------------------------------------------------------------- *
 * Frozen vocabularies.
 * -------------------------------------------------------------------------- */

export const jobStatusValue = pgEnum('job_status', [
  'queued',
  'running',
  'succeeded',
  'failed',
  'timed_out',
  'cancelled',
]);

export const capabilityValue = pgEnum('capability', [
  'reasoning',
  'copy',
  'image',
  'video',
  'search',
  'render',
]);

export const capScopeValue = pgEnum('cap_scope', ['portfolio', 'project']);

export const overCapKindValue = pgEnum('over_cap_kind', ['portfolio_lifetime', 'project_daily']);

export const operationStateValue = pgEnum('operation_state', [
  'dispatched',
  'settled',
  'released',
  'exception',
]);

export const mediaKindValue = pgEnum('media_kind', [
  'image',
  'carousel_slide',
  'reel',
  'product_file',
]);

/* -------------------------------------------------------------------------- *
 * Job — one asynchronous unit of work with visible status (BR2.1, BR2.2).
 * -------------------------------------------------------------------------- */

export const jobs = pgTable(
  'job',
  {
    jobId: uuid('job_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    kind: text('kind').notNull(),
    status: jobStatusValue('status').notNull().default('queued'),
    attempt: integer('attempt').notNull().default(1),
    /** The validated job payload (NFR7.5). */
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    leasedUntil: ts('leased_until'),
    startedAt: ts('started_at'),
    finishedAt: ts('finished_at'),
    lastError: text('last_error'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('job_status_created_at_idx').on(table.status, table.createdAt),
    check('job_attempt_range_check', sql`${table.attempt} between 1 and 3`),
    check('job_kind_check', sql`length(btrim(${table.kind})) > 0`),
  ],
);

/* -------------------------------------------------------------------------- *
 * ProviderConfig / QualityEvaluation — selection is data, not branches.
 * -------------------------------------------------------------------------- */

export const providerConfigs = pgTable(
  'provider_config',
  {
    projectId: uuid('project_id').notNull(),
    capability: capabilityValue('capability').notNull(),
    providers: jsonb('providers').$type<unknown[]>().notNull(),
    taskTypes: jsonb('task_types').$type<string[]>().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.capability] }),
    check('provider_config_providers_array_check', sql`jsonb_typeof(${table.providers}) = 'array'`),
    check('provider_config_task_types_array_check', sql`jsonb_typeof(${table.taskTypes}) = 'array'`),
  ],
);

export const qualityEvaluations = pgTable(
  'quality_evaluation',
  {
    evaluationId: uuid('evaluation_id').primaryKey().defaultRandom(),
    capability: capabilityValue('capability').notNull(),
    provider: text('provider').notNull(),
    score: doublePrecision('score').notNull(),
    basis: text('basis').notNull(),
    evaluatedAt: ts('evaluated_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
  },
  (table) => [
    index('quality_evaluation_capability_provider_idx').on(
      table.capability,
      table.provider,
      table.evaluatedAt.desc(),
    ),
    check('quality_evaluation_score_range_check', sql`${table.score} >= 0 AND ${table.score} <= 1`),
    check('quality_evaluation_basis_check', sql`length(btrim(${table.basis})) > 0`),
    check('quality_evaluation_expiry_check', sql`${table.expiresAt} > ${table.evaluatedAt}`),
  ],
);

/* -------------------------------------------------------------------------- *
 * CostEstimate — the pre-call estimate that becomes the reservation.
 * -------------------------------------------------------------------------- */

export const costEstimates = pgTable(
  'cost_estimate',
  {
    estimateId: uuid('estimate_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    capability: capabilityValue('capability').notNull(),
    estimateMinor: integer('estimate_minor').notNull(),
    ceilingMinor: integer('ceiling_minor').notNull(),
  },
  (table) => [
    check('cost_estimate_estimate_non_negative_check', sql`${table.estimateMinor} >= 0`),
    check('cost_estimate_ceiling_non_negative_check', sql`${table.ceilingMinor} >= 0`),
  ],
);

/* -------------------------------------------------------------------------- *
 * CapState — one portfolio row and one row per (projectId, IST day).
 * -------------------------------------------------------------------------- */

export const capStates = pgTable(
  'cap_state',
  {
    capRowId: uuid('cap_row_id').primaryKey().defaultRandom(),
    scope: capScopeValue('scope').notNull(),
    projectId: uuid('project_id'),
    day: text('day'),
    limitMinor: integer('limit_minor').notNull(),
    spentMinor: integer('spent_minor').notNull().default(0),
    reservedMinor: integer('reserved_minor').notNull().default(0),
  },
  (table) => [
    // NULLS NOT DISTINCT in the migration: one (portfolio, NULL, NULL) row and
    // one (project, projectId, day) row.
    uniqueIndex('cap_state_scope_project_day_unique').on(table.scope, table.projectId, table.day),
    check('cap_state_limit_non_negative_check', sql`${table.limitMinor} >= 0`),
    check('cap_state_spent_non_negative_check', sql`${table.spentMinor} >= 0`),
    check('cap_state_reserved_non_negative_check', sql`${table.reservedMinor} >= 0`),
    check(
      'cap_state_scope_shape_check',
      sql`(${table.scope} = 'portfolio' AND ${table.projectId} IS NULL AND ${table.day} IS NULL)
        OR (${table.scope} = 'project' AND ${table.projectId} IS NOT NULL AND ${table.day} IS NOT NULL)`,
    ),
  ],
);

/* -------------------------------------------------------------------------- *
 * Reservation / Settlement / OpsHold / Overage / MoneyException.
 * -------------------------------------------------------------------------- */

export const reservations = pgTable(
  'reservation',
  {
    reservationId: uuid('reservation_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    operationRef: text('operation_ref').notNull(),
    estimateId: uuid('estimate_id').references(() => costEstimates.estimateId),
    reservedMinor: integer('reserved_minor'),
    drawnPortfolioRow: uuid('drawn_portfolio_row').references(() => capStates.capRowId),
    drawnProjectDay: uuid('drawn_project_day').references(() => capStates.capRowId),
    expiresAt: ts('expires_at').notNull(),
    expiredAt: ts('expired_at'),
    settledAt: ts('settled_at'),
    releasedAt: ts('released_at'),
  },
  (table) => [
    uniqueIndex('reservation_project_operation_unique').on(table.projectId, table.operationRef),
    index('reservation_expires_at_idx').on(table.expiresAt),
    check(
      'reservation_reserved_non_negative_check',
      sql`${table.reservedMinor} IS NULL OR ${table.reservedMinor} >= 0`,
    ),
  ],
);

export const settlements = pgTable(
  'settlement',
  {
    settlementId: uuid('settlement_id').primaryKey().defaultRandom(),
    reservationId: uuid('reservation_id')
      .notNull()
      .references(() => reservations.reservationId),
    operationRef: text('operation_ref').notNull(),
    projectId: uuid('project_id').notNull(),
    actualMinor: integer('actual_minor').notNull(),
    overageMinor: integer('overage_minor').notNull().default(0),
    hardLimitBreached: boolean('hard_limit_breached').notNull().default(false),
    lateSettlement: boolean('late_settlement').notNull().default(false),
    correctsRelease: boolean('corrects_release').notNull().default(false),
    providerRef: text('provider_ref').notNull(),
    settledAt: ts('settled_at').notNull(),
  },
  (table) => [
    uniqueIndex('settlement_reservation_unique').on(table.reservationId),
    uniqueIndex('settlement_project_operation_unique').on(table.projectId, table.operationRef),
    check('settlement_actual_non_negative_check', sql`${table.actualMinor} >= 0`),
    check('settlement_overage_non_negative_check', sql`${table.overageMinor} >= 0`),
  ],
);

export const moneyExceptions = pgTable(
  'money_exception',
  {
    exceptionId: uuid('exception_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    operationRef: text('operation_ref').notNull(),
    openedAt: ts('opened_at').notNull(),
    resolvedAt: ts('resolved_at'),
    ownerNote: text('owner_note'),
  },
  (table) => [
    uniqueIndex('money_exception_open_unique')
      .on(table.projectId, table.operationRef)
      .where(sql`${table.resolvedAt} IS NULL`),
    index('money_exception_project_open_idx').on(table.projectId, table.resolvedAt),
  ],
);

export const opsHolds = pgTable(
  'ops_hold',
  {
    holdId: uuid('hold_id').primaryKey().defaultRandom(),
    exceptionId: uuid('exception_id')
      .notNull()
      .references(() => moneyExceptions.exceptionId),
    projectId: uuid('project_id').notNull(),
    heldMinor: integer('held_minor').notNull(),
    drawnPortfolioRow: uuid('drawn_portfolio_row')
      .notNull()
      .references(() => capStates.capRowId),
    drawnProjectDay: uuid('drawn_project_day')
      .notNull()
      .references(() => capStates.capRowId),
    openedAt: ts('opened_at').notNull(),
    releasedAt: ts('released_at'),
  },
  (table) => [
    uniqueIndex('ops_hold_exception_unique').on(table.exceptionId),
    check('ops_hold_held_non_negative_check', sql`${table.heldMinor} >= 0`),
  ],
);

export const overages = pgTable(
  'overage',
  {
    overageId: uuid('overage_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    reservationId: uuid('reservation_id')
      .notNull()
      .references(() => reservations.reservationId),
    deltaMinor: integer('delta_minor').notNull(),
    hardLimitBreached: boolean('hard_limit_breached').notNull().default(false),
    openedAt: ts('opened_at').notNull(),
    acknowledgedAt: ts('acknowledged_at'),
  },
  (table) => [
    uniqueIndex('overage_reservation_unique').on(table.reservationId),
    index('overage_project_unack_idx').on(table.projectId, table.acknowledgedAt),
    check('overage_delta_non_negative_check', sql`${table.deltaMinor} >= 0`),
  ],
);

/* -------------------------------------------------------------------------- *
 * Operation — a dispatched provider call that has not settled yet.
 * -------------------------------------------------------------------------- */

export const operations = pgTable(
  'operation',
  {
    operationRef: text('operation_ref').notNull(),
    projectId: uuid('project_id').notNull(),
    jobId: uuid('job_id'),
    provider: text('provider').notNull(),
    model: text('model'),
    qualityEvidence: jsonb('quality_evidence').$type<Record<string, unknown>>(),
    usage: jsonb('usage').$type<Record<string, unknown>>(),
    state: operationStateValue('state').notNull().default('dispatched'),
    dispatchedAt: ts('dispatched_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.operationRef], name: 'operation_pkey' }),
    index('operation_state_dispatched_at_idx').on(table.state, table.dispatchedAt),
    check('operation_provider_check', sql`length(btrim(${table.provider})) > 0`),
  ],
);

/* -------------------------------------------------------------------------- *
 * OverCapAuthorization — one named operation beyond one named cap.
 * -------------------------------------------------------------------------- */

export const overCapAuthorizations = pgTable(
  'over_cap_authorization',
  {
    authorizationId: uuid('authorization_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    operationRef: text('operation_ref').notNull(),
    capKind: overCapKindValue('cap_kind').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    issuedAt: ts('issued_at').notNull(),
    expiresAt: ts('expires_at'),
    consumedAt: ts('consumed_at'),
  },
  (table) => [
    uniqueIndex('over_cap_authorization_project_operation_unique').on(
      table.projectId,
      table.operationRef,
    ),
    index('over_cap_authorization_project_issued_idx').on(table.projectId, table.issuedAt),
    check('over_cap_authorization_amount_non_negative_check', sql`${table.amountMinor} >= 0`),
  ],
);

/* -------------------------------------------------------------------------- *
 * OperationConfirmation — W8 immutable confirmed-operation snapshot (U8).
 * Additive U2-owned record: authorization_ref is single-use and bound to the
 * provider/model/capability/quality/estimate/benefit/target/overcap snapshot.
 * -------------------------------------------------------------------------- */

export const operationConfirmations = pgTable(
  'operation_confirmation',
  {
    authorizationRef: uuid('authorization_ref').primaryKey(),
    projectId: uuid('project_id').notNull(),
    operationRef: text('operation_ref').notNull(),
    kind: text('kind').notNull(),
    targetId: text('target_id'),
    capability: text('capability').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    estimateMinor: integer('estimate_minor').notNull(),
    qualityEvaluation: jsonb('quality_evaluation').$type<Record<string, unknown>>().notNull(),
    expectedBenefit: text('expected_benefit').notNull(),
    snapshotFingerprint: text('snapshot_fingerprint').notNull(),
    overCapAuthorizationId: uuid('over_cap_authorization_id'),
    note: text('note').notNull(),
    issuedAt: ts('issued_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    consumedAt: ts('consumed_at'),
  },
  (table) => [
    index('operation_confirmation_project_operation_idx').on(table.projectId, table.operationRef),
    index('operation_confirmation_project_issued_idx').on(table.projectId, table.issuedAt),
    check('operation_confirmation_kind_check', sql`${table.kind} IN ('run', 'research', 'render')`),
    check('operation_confirmation_capability_check', sql`${table.capability} IN ('reasoning', 'search', 'render')`),
    check('operation_confirmation_operation_ref_check', sql`length(btrim(${table.operationRef})) between 1 and 200`),
    check('operation_confirmation_provider_check', sql`length(btrim(${table.provider})) between 1 and 120`),
    check('operation_confirmation_model_check', sql`length(btrim(${table.model})) between 1 and 160`),
    check('operation_confirmation_expected_benefit_check', sql`length(btrim(${table.expectedBenefit})) between 1 and 500`),
    check('operation_confirmation_fingerprint_check', sql`length(btrim(${table.snapshotFingerprint})) between 1 and 128`),
    check('operation_confirmation_note_check', sql`length(btrim(${table.note})) between 1 and 500`),
    check('operation_confirmation_estimate_non_negative_check', sql`${table.estimateMinor} >= 0`),
    check('operation_confirmation_expiry_order_check', sql`${table.expiresAt} > ${table.issuedAt}`),
    check('operation_confirmation_consumed_order_check', sql`${table.consumedAt} IS NULL OR ${table.consumedAt} >= ${table.issuedAt}`),
    check('operation_confirmation_quality_object_check', sql`jsonb_typeof(${table.qualityEvaluation}) = 'object'`),
  ],
);

/* -------------------------------------------------------------------------- *
 * MediaObject / DeliveryGrant — project-scoped stored files.
 * -------------------------------------------------------------------------- */

export const mediaObjects = pgTable(
  'media_object',
  {
    mediaId: uuid('media_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    kind: mediaKindValue('kind').notNull(),
    key: text('key').notNull(),
    bytes: integer('bytes').notNull(),
    contentType: text('content_type').notNull(),
    ownerKind: text('owner_kind').notNull(),
    ownerId: text('owner_id').notNull(),
    expiresAt: ts('expires_at'),
    retentionDays: integer('retention_days'),
  },
  (table) => [
    index('media_object_project_idx').on(table.projectId),
    uniqueIndex('media_object_key_unique').on(table.key),
    check('media_object_bytes_non_negative_check', sql`${table.bytes} >= 0`),
    check(
      'media_object_retention_days_check',
      sql`${table.retentionDays} IS NULL OR ${table.retentionDays} > 0`,
    ),
  ],
);

export const deliveryGrants = pgTable(
  'delivery_grant',
  {
    grantId: uuid('grant_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    mediaId: uuid('media_id')
      .notNull()
      .references(() => mediaObjects.mediaId, { onDelete: 'cascade' }),
    expiresAt: ts('expires_at').notNull(),
    maxDownloads: integer('max_downloads').notNull(),
    downloads: integer('downloads').notNull().default(0),
  },
  (table) => [
    index('delivery_grant_media_idx').on(table.mediaId),
    check('delivery_grant_max_downloads_positive_check', sql`${table.maxDownloads} >= 1`),
    check('delivery_grant_downloads_range_check', sql`${table.downloads} >= 0 AND ${table.downloads} <= ${table.maxDownloads}`),
  ],
);

export const u2Schema = {
  jobs,
  providerConfigs,
  qualityEvaluations,
  costEstimates,
  capStates,
  reservations,
  settlements,
  moneyExceptions,
  opsHolds,
  overages,
  operations,
  overCapAuthorizations,
  operationConfirmations,
  mediaObjects,
  deliveryGrants,
};

export type JobRow = typeof jobs.$inferSelect;
export type ProviderConfigRow = typeof providerConfigs.$inferSelect;
export type QualityEvaluationRow = typeof qualityEvaluations.$inferSelect;
export type CostEstimateRow = typeof costEstimates.$inferSelect;
export type CapStateRow = typeof capStates.$inferSelect;
export type ReservationRow = typeof reservations.$inferSelect;
export type SettlementRow = typeof settlements.$inferSelect;
export type MoneyExceptionRow = typeof moneyExceptions.$inferSelect;
export type OpsHoldRow = typeof opsHolds.$inferSelect;
export type OverageRow = typeof overages.$inferSelect;
export type OperationRow = typeof operations.$inferSelect;
export type OverCapAuthorizationRow = typeof overCapAuthorizations.$inferSelect;
export type OperationConfirmationRow = typeof operationConfirmations.$inferSelect;
export type MediaObjectRow = typeof mediaObjects.$inferSelect;
export type DeliveryGrantRow = typeof deliveryGrants.$inferSelect;

export type Capability = (typeof capabilityValue.enumValues)[number];
export type JobStatusValue = (typeof jobStatusValue.enumValues)[number];
export type CapScope = (typeof capScopeValue.enumValues)[number];
export type OverCapKind = (typeof overCapKindValue.enumValues)[number];
export type OperationStateValue = (typeof operationStateValue.enumValues)[number];
export type MediaKindValue = (typeof mediaKindValue.enumValues)[number];
