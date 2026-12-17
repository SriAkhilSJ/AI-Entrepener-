/**
 * The records u6-commerce owns (functional-design/entities.md + plan Assumptions).
 *
 * Fifteen additive project-scoped tables, all prefixed `commerce_` so no retired
 * table (sale, refund, delivery, click_out, publication, comment) is touched.
 * The delivery-state enum is `commerce_delivery_state` because the retired schema
 * already owns `delivery_state`. The migration is `drizzle/0011_u6_commerce.sql`.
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

export const offerKindValue = pgEnum('offer_kind', ['affiliate', 'own_product', 'content_deal']);
export const listingStateValue = pgEnum('listing_state', ['Draft', 'InReview', 'Approved', 'Archived']);
export const clickSourceValue = pgEnum('click_source', ['own_go_redirect']);
export const checkoutStateValue = pgEnum('checkout_state', ['Pending', 'Confirmed', 'Expired']);
export const saleStateValue = pgEnum('sale_state', [
  'Paid',
  'DeliveryPending',
  'Delivered',
  'PartiallyRefunded',
  'Refunded',
]);
export const commerceDeliveryStateValue = pgEnum('commerce_delivery_state', [
  'Issued',
  'Downloaded',
  'Exhausted',
  'Expired',
  'Revoked',
]);
export const refundStateValue = pgEnum('refund_state', [
  'Requested',
  'Dispatching',
  'Uncertain',
  'Processing',
  'Succeeded',
  'Failed',
]);
export const commissionSourceValue = pgEnum('commission_source', ['program_report', 'owner_csv']);
export const commissionStatusValue = pgEnum('commission_status', ['estimate', 'confirmed']);
export const contentDealStateValue = pgEnum('content_deal_state', [
  'Draft',
  'Active',
  'DeliverablesSubmitted',
  'Approved',
  'Paid',
  'Completed',
  'Cancelled',
]);
export const retentionDataTypeValue = pgEnum('retention_data_type', [
  'buyer_contact',
  'dm_conversation',
  'comment_author',
  'click_meta',
  'sale_record',
  'refund_record',
  'delivery_record',
]);
export const retentionActionValue = pgEnum('retention_action', ['delete', 'anonymize', 'retain_financial']);
export const dataRequestKindValue = pgEnum('data_request_kind', ['export', 'deletion']);
export const dataRequestFormatValue = pgEnum('data_request_format', ['json', 'csv']);
export const dataRequestStateValue = pgEnum('data_request_state', [
  'Requested',
  'ExportReady',
  'Completed',
  'Failed',
]);
export const outboxStateValue = pgEnum('outbox_state', ['Pending', 'Sent']);

export type CommerceDeliveryItem = {
  name: string;
  dueAt?: string | null;
  approvedAt?: string | null;
  approvedBy?: string | null;
};

export const offers = pgTable(
  'commerce_offer',
  {
    offerId: uuid('offer_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    kind: offerKindValue('kind').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull(),
    priceMinor: integer('price_minor'),
    currency: text('currency').notNull().default('INR'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('commerce_offer_project_created_idx').on(table.projectId, table.createdAt.desc()),
    index('commerce_offer_project_kind_idx').on(table.projectId, table.kind),
    check(
      'commerce_offer_price_non_negative_check',
      sql`${table.priceMinor} IS NULL OR ${table.priceMinor} >= 0`,
    ),
    check(
      'commerce_offer_own_product_price_check',
      sql`${table.kind} <> 'own_product' OR ${table.priceMinor} IS NOT NULL`,
    ),
    check(
      'commerce_offer_nonblank_check',
      sql`length(btrim(${table.title})) > 0 AND length(btrim(${table.currency})) > 0`,
    ),
  ],
);

export const listings = pgTable(
  'commerce_listing',
  {
    listingId: uuid('listing_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    offerId: uuid('offer_id').notNull(),
    reviewItemId: uuid('review_item_id'),
    approvalId: uuid('approval_id'),
    title: text('title').notNull(),
    priceMinor: integer('price_minor').notNull(),
    currency: text('currency').notNull(),
    whatBuyerReceives: text('what_buyer_receives').notNull(),
    checkoutPath: text('checkout_path').notNull(),
    fileMediaId: uuid('file_media_id'),
    version: integer('version').notNull().default(1),
    contentHash: text('content_hash').notNull(),
    state: listingStateValue('state').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('commerce_listing_project_state_updated_idx').on(
      table.projectId,
      table.state,
      table.updatedAt.desc(),
    ),
    index('commerce_listing_project_offer_idx').on(table.projectId, table.offerId),
    check('commerce_listing_price_non_negative_check', sql`${table.priceMinor} >= 0`),
    check('commerce_listing_version_check', sql`${table.version} >= 1`),
    check(
      'commerce_listing_nonblank_check',
      sql`length(btrim(${table.title})) > 0 AND length(btrim(${table.whatBuyerReceives})) > 0 AND length(btrim(${table.checkoutPath})) > 0 AND length(btrim(${table.contentHash})) > 0 AND length(btrim(${table.currency})) > 0`,
    ),
    check(
      'commerce_listing_approved_linkage_check',
      sql`${table.state} <> 'Approved' OR (${table.reviewItemId} IS NOT NULL AND ${table.approvalId} IS NOT NULL)`,
    ),
  ],
);

export const affiliateLinks = pgTable(
  'commerce_affiliate_link',
  {
    linkId: uuid('link_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    offerId: uuid('offer_id').notNull(),
    token: text('token').notNull(),
    targetUrl: text('target_url').notNull(),
    program: text('program'),
    active: boolean('active').notNull().default(true),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('commerce_affiliate_link_token_unique').on(table.token),
    index('commerce_affiliate_link_project_offer_idx').on(table.projectId, table.offerId),
    index('commerce_affiliate_link_project_active_idx').on(table.projectId, table.active),
    check(
      'commerce_affiliate_link_nonblank_check',
      sql`length(btrim(${table.token})) > 0 AND length(btrim(${table.targetUrl})) > 0`,
    ),
  ],
);

export const clickOuts = pgTable(
  'commerce_click_out',
  {
    clickId: uuid('click_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    linkId: uuid('link_id').notNull(),
    token: text('token').notNull(),
    occurredAt: ts('occurred_at').notNull(),
    source: clickSourceValue('source').notNull(),
    referrerClass: text('referrer_class'),
    utm: jsonb('utm').$type<Record<string, string> | null>(),
  },
  (table) => [
    index('commerce_click_out_project_occurred_idx').on(table.projectId, table.occurredAt.desc()),
    index('commerce_click_out_project_link_occurred_idx').on(
      table.projectId,
      table.linkId,
      table.occurredAt,
    ),
    check('commerce_click_out_nonblank_check', sql`length(btrim(${table.token})) > 0`),
  ],
);

export const buyers = pgTable(
  'commerce_buyer',
  {
    buyerId: uuid('buyer_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    buyerRef: text('buyer_ref').notNull(),
    emailMasked: text('email_masked'),
    nameMasked: text('name_masked'),
    createdAt: ts('created_at').notNull().defaultNow(),
    anonymizedAt: ts('anonymized_at'),
  },
  (table) => [
    index('commerce_buyer_project_ref_idx').on(table.projectId, table.buyerRef),
    index('commerce_buyer_project_created_idx').on(table.projectId, table.createdAt),
    check('commerce_buyer_ref_nonblank_check', sql`length(btrim(${table.buyerRef})) > 0`),
  ],
);

export const checkouts = pgTable(
  'commerce_checkout',
  {
    checkoutId: uuid('checkout_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    listingId: uuid('listing_id').notNull(),
    listingVersion: integer('listing_version').notNull(),
    listingContentHash: text('listing_content_hash').notNull(),
    provider: text('provider').notNull(),
    providerRef: text('provider_ref').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull(),
    state: checkoutStateValue('state').notNull(),
    expiresAt: ts('expires_at').notNull(),
    expiredAt: ts('expired_at'),
    saleId: uuid('sale_id'),
    createdAt: ts('created_at').notNull().defaultNow(),
    completedAt: ts('completed_at'),
  },
  (table) => [
    uniqueIndex('commerce_checkout_provider_ref_unique').on(table.provider, table.providerRef),
    uniqueIndex('commerce_checkout_sale_unique').on(table.saleId),
    index('commerce_checkout_project_state_expires_idx').on(
      table.projectId,
      table.state,
      table.expiresAt,
    ),
    check('commerce_checkout_listing_version_check', sql`${table.listingVersion} >= 1`),
    check('commerce_checkout_amount_non_negative_check', sql`${table.amountMinor} >= 0`),
    check(
      'commerce_checkout_expired_check',
      sql`${table.state} <> 'Expired' OR ${table.expiredAt} IS NOT NULL`,
    ),
    check(
      'commerce_checkout_confirmed_check',
      sql`${table.state} <> 'Confirmed' OR (${table.saleId} IS NOT NULL AND ${table.completedAt} IS NOT NULL)`,
    ),
    check(
      'commerce_checkout_unconfirmed_no_sale_check',
      sql`${table.state} = 'Confirmed' OR ${table.saleId} IS NULL`,
    ),
  ],
);

export const sales = pgTable(
  'commerce_sale',
  {
    saleId: uuid('sale_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    checkoutId: uuid('checkout_id').notNull(),
    listingId: uuid('listing_id').notNull(),
    listingVersion: integer('listing_version').notNull(),
    listingContentHash: text('listing_content_hash').notNull(),
    buyerId: uuid('buyer_id').notNull(),
    provider: text('provider').notNull(),
    providerPaymentId: text('provider_payment_id').notNull(),
    providerRef: text('provider_ref').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull(),
    state: saleStateValue('state').notNull(),
    paidAt: ts('paid_at'),
    refundedMinor: integer('refunded_minor').notNull().default(0),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('commerce_sale_checkout_unique').on(table.checkoutId),
    uniqueIndex('commerce_sale_provider_payment_unique').on(
      table.provider,
      table.providerPaymentId,
    ),
    uniqueIndex('commerce_sale_provider_ref_unique').on(table.provider, table.providerRef),
    index('commerce_sale_project_created_idx').on(table.projectId, table.createdAt.desc()),
    index('commerce_sale_project_updated_idx').on(table.projectId, table.updatedAt.desc()),
    check('commerce_sale_listing_version_check', sql`${table.listingVersion} >= 1`),
    check('commerce_sale_amount_non_negative_check', sql`${table.amountMinor} >= 0`),
    check('commerce_sale_refunded_non_negative_check', sql`${table.refundedMinor} >= 0`),
    check(
      'commerce_sale_refunded_within_amount_check',
      sql`${table.refundedMinor} <= ${table.amountMinor}`,
    ),
    check(
      'commerce_sale_refunded_state_check',
      sql`${table.state} <> 'Refunded' OR ${table.refundedMinor} = ${table.amountMinor}`,
    ),
    check(
      'commerce_sale_partially_refunded_state_check',
      sql`${table.state} <> 'PartiallyRefunded' OR (${table.refundedMinor} > 0 AND ${table.refundedMinor} < ${table.amountMinor})`,
    ),
  ],
);

export const deliveries = pgTable(
  'commerce_delivery',
  {
    deliveryId: uuid('delivery_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    saleId: uuid('sale_id').notNull(),
    mediaId: uuid('media_id').notNull(),
    expiresAt: ts('expires_at').notNull(),
    maxDownloads: integer('max_downloads').notNull().default(5),
    downloadCount: integer('download_count').notNull().default(0),
    state: commerceDeliveryStateValue('state').notNull(),
    issuedAt: ts('issued_at').notNull(),
    lastDownloadAt: ts('last_download_at'),
  },
  (table) => [
    uniqueIndex('commerce_delivery_sale_unique').on(table.saleId),
    index('commerce_delivery_project_sale_idx').on(table.projectId, table.saleId),
    index('commerce_delivery_project_state_expires_idx').on(
      table.projectId,
      table.state,
      table.expiresAt,
    ),
    index('commerce_delivery_project_issued_idx').on(table.projectId, table.issuedAt),
    check('commerce_delivery_max_downloads_check', sql`${table.maxDownloads} > 0`),
    check('commerce_delivery_download_count_check', sql`${table.downloadCount} >= 0`),
    check(
      'commerce_delivery_downloads_within_max_check',
      sql`${table.downloadCount} <= ${table.maxDownloads}`,
    ),
  ],
);

export const refunds = pgTable(
  'commerce_refund',
  {
    refundId: uuid('refund_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    saleId: uuid('sale_id').notNull(),
    provider: text('provider').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    reason: text('reason').notNull(),
    operationKey: text('operation_key').notNull(),
    refundRef: text('refund_ref'),
    dispatchStartedAt: ts('dispatch_started_at'),
    providerRefundId: text('provider_refund_id'),
    state: refundStateValue('state').notNull(),
    requestedAt: ts('requested_at').notNull(),
    completedAt: ts('completed_at'),
    failureCode: text('failure_code'),
    updatedAt: ts('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('commerce_refund_operation_key_unique').on(table.operationKey),
    uniqueIndex('commerce_refund_provider_refund_unique')
      .on(table.provider, table.providerRefundId)
      .where(sql`${table.providerRefundId} IS NOT NULL`),
    uniqueIndex('commerce_refund_one_unresolved_per_sale_unique')
      .on(table.saleId)
      .where(sql`${table.state} IN ('Requested', 'Dispatching', 'Uncertain', 'Processing')`),
    index('commerce_refund_project_sale_idx').on(table.projectId, table.saleId),
    index('commerce_refund_project_state_updated_idx').on(
      table.projectId,
      table.state,
      table.updatedAt,
    ),
    index('commerce_refund_project_requested_idx').on(table.projectId, table.requestedAt),
    index('commerce_refund_state_updated_idx').on(table.state, table.updatedAt),
    check('commerce_refund_amount_non_negative_check', sql`${table.amountMinor} >= 0`),
    check(
      'commerce_refund_operation_key_nonblank_check',
      sql`length(btrim(${table.operationKey})) > 0`,
    ),
    check(
      'commerce_refund_requested_no_dispatch_check',
      sql`${table.state} <> 'Requested' OR ${table.dispatchStartedAt} IS NULL`,
    ),
    check(
      'commerce_refund_dispatched_needs_time_check',
      sql`${table.state} NOT IN ('Dispatching', 'Uncertain', 'Processing') OR ${table.dispatchStartedAt} IS NOT NULL`,
    ),
    check(
      'commerce_refund_succeeded_needs_completed_check',
      sql`${table.state} <> 'Succeeded' OR ${table.completedAt} IS NOT NULL`,
    ),
  ],
);

export const commissionImports = pgTable(
  'commerce_commission_import',
  {
    importId: uuid('import_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    offerId: uuid('offer_id').notNull(),
    source: commissionSourceValue('source').notNull(),
    status: commissionStatusValue('status').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull(),
    periodStart: ts('period_start'),
    periodEnd: ts('period_end'),
    rowRef: text('row_ref').notNull(),
    importedAt: ts('imported_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('commerce_commission_project_row_ref_unique').on(
      table.projectId,
      table.rowRef,
    ),
    index('commerce_commission_project_imported_idx').on(table.projectId, table.importedAt.desc()),
    check('commerce_commission_amount_non_negative_check', sql`${table.amountMinor} >= 0`),
    check(
      'commerce_commission_nonblank_check',
      sql`length(btrim(${table.rowRef})) > 0 AND length(btrim(${table.currency})) > 0`,
    ),
  ],
);

export const contentDeals = pgTable(
  'commerce_content_deal',
  {
    dealId: uuid('deal_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    offerId: uuid('offer_id').notNull(),
    clientRef: text('client_ref').notNull(),
    title: text('title').notNull(),
    deliverables: jsonb('deliverables').$type<CommerceDeliveryItem[]>().notNull(),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull(),
    state: contentDealStateValue('state').notNull(),
    ownerConfirmedPayment: boolean('owner_confirmed_payment').notNull().default(false),
    ownerConfirmedAt: ts('owner_confirmed_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('commerce_content_deal_project_state_updated_idx').on(
      table.projectId,
      table.state,
      table.updatedAt,
    ),
    check('commerce_content_deal_amount_non_negative_check', sql`${table.amountMinor} >= 0`),
    check(
      'commerce_content_deal_nonblank_check',
      sql`length(btrim(${table.clientRef})) > 0 AND length(btrim(${table.title})) > 0 AND length(btrim(${table.currency})) > 0`,
    ),
    check(
      'commerce_content_deal_deliverables_check',
      sql`jsonb_typeof(${table.deliverables}) = 'array' AND jsonb_array_length(${table.deliverables}) > 0`,
    ),
    check(
      'commerce_content_deal_paid_confirm_check',
      sql`${table.state} <> 'Paid' OR (${table.ownerConfirmedPayment} = true AND ${table.ownerConfirmedAt} IS NOT NULL)`,
    ),
  ],
);

export const retentionPolicies = pgTable(
  'commerce_retention_policy',
  {
    policyId: uuid('policy_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    dataType: retentionDataTypeValue('data_type').notNull(),
    retentionDays: integer('retention_days').notNull(),
    action: retentionActionValue('action').notNull(),
    active: boolean('active').notNull().default(true),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('commerce_retention_policy_active_unique')
      .on(table.projectId, table.dataType)
      .where(sql`${table.active} = true`),
    check('commerce_retention_policy_days_check', sql`${table.retentionDays} >= 1`),
  ],
);

export const dataRequests = pgTable(
  'commerce_data_request',
  {
    requestId: uuid('request_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    kind: dataRequestKindValue('kind').notNull(),
    subjectRef: text('subject_ref').notNull(),
    format: dataRequestFormatValue('format'),
    state: dataRequestStateValue('state').notNull(),
    resultRef: text('result_ref'),
    requestedAt: ts('requested_at').notNull().defaultNow(),
    completedAt: ts('completed_at'),
    errorCode: text('error_code'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('commerce_data_request_project_state_updated_idx').on(
      table.projectId,
      table.state,
      table.updatedAt,
    ),
    index('commerce_data_request_project_subject_idx').on(table.projectId, table.subjectRef),
    check(
      'commerce_data_request_subject_nonblank_check',
      sql`length(btrim(${table.subjectRef})) > 0`,
    ),
    check(
      'commerce_data_request_export_format_check',
      sql`${table.kind} <> 'export' OR ${table.format} IS NOT NULL`,
    ),
    check(
      'commerce_data_request_deletion_format_check',
      sql`${table.kind} <> 'deletion' OR ${table.format} IS NULL`,
    ),
  ],
);

const webhookEvents = pgTable(
  'commerce_webhook_event',
  {
    eventId: uuid('event_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    providerEventId: text('provider_event_id').notNull(),
    eventType: text('event_type').notNull(),
    receivedAt: ts('received_at').notNull().defaultNow(),
    processedAt: ts('processed_at'),
  },
  (table) => [
    uniqueIndex('commerce_webhook_project_event_unique').on(
      table.projectId,
      table.providerEventId,
    ),
    index('commerce_webhook_project_received_idx').on(table.projectId, table.receivedAt.desc()),
    check(
      'commerce_webhook_event_nonblank_check',
      sql`length(btrim(${table.providerEventId})) > 0 AND length(btrim(${table.eventType})) > 0`,
    ),
  ],
);

export const factOutbox = pgTable(
  'commerce_fact_outbox',
  {
    factId: text('fact_id').primaryKey(),
    projectId: uuid('project_id').notNull(),
    kind: text('kind').notNull(),
    occurredAt: ts('occurred_at').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    state: outboxStateValue('state').notNull().default('Pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: ts('next_attempt_at').notNull(),
    sentAt: ts('sent_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('commerce_fact_outbox_state_next_idx').on(table.state, table.nextAttemptAt),
    index('commerce_fact_outbox_project_state_next_idx').on(
      table.projectId,
      table.state,
      table.nextAttemptAt,
    ),
    check('commerce_fact_outbox_kind_check', sql`${table.kind} IN ('click', 'sale')`),
    check('commerce_fact_outbox_attempts_check', sql`${table.attempts} >= 0`),
  ],
);

export const commerceOffers = offers;
export const commerceListings = listings;
export const commerceAffiliateLinks = affiliateLinks;
export const commerceClickOuts = clickOuts;
export const commerceBuyers = buyers;
export const commerceCheckouts = checkouts;
export const commerceSales = sales;
export const commerceDeliveries = deliveries;
export const commerceRefunds = refunds;
export const commerceCommissionImports = commissionImports;
export const commerceContentDeals = contentDeals;
export const commerceRetentionPolicies = retentionPolicies;
export const commerceDataRequests = dataRequests;
export const commerceWebhookEvents = webhookEvents;
export const commerceFactOutbox = factOutbox;

export const u6Schema = {
  commerceOffers: offers,
  commerceListings: listings,
  commerceAffiliateLinks: affiliateLinks,
  commerceClickOuts: clickOuts,
  commerceBuyers: buyers,
  commerceCheckouts: checkouts,
  commerceSales: sales,
  commerceDeliveries: deliveries,
  commerceRefunds: refunds,
  commerceCommissionImports: commissionImports,
  commerceContentDeals: contentDeals,
  commerceRetentionPolicies: retentionPolicies,
  commerceDataRequests: dataRequests,
  commerceWebhookEvents: webhookEvents,
  commerceFactOutbox: factOutbox,
  offerKindValue,
  listingStateValue,
  clickSourceValue,
  checkoutStateValue,
  saleStateValue,
  commerceDeliveryStateValue,
  refundStateValue,
  commissionSourceValue,
  commissionStatusValue,
  contentDealStateValue,
  retentionDataTypeValue,
  retentionActionValue,
  dataRequestKindValue,
  dataRequestFormatValue,
  dataRequestStateValue,
  outboxStateValue,
};

export type OfferRow = typeof offers.$inferSelect;
export type ListingRow = typeof listings.$inferSelect;
export type AffiliateLinkRow = typeof affiliateLinks.$inferSelect;
export type ClickOutRow = typeof clickOuts.$inferSelect;
export type BuyerRow = typeof buyers.$inferSelect;
export type CheckoutRow = typeof checkouts.$inferSelect;
export type SaleRow = typeof sales.$inferSelect;
export type DeliveryRow = typeof deliveries.$inferSelect;
export type RefundRow = typeof refunds.$inferSelect;
export type CommissionImportRow = typeof commissionImports.$inferSelect;
export type ContentDealRow = typeof contentDeals.$inferSelect;
export type RetentionPolicyRow = typeof retentionPolicies.$inferSelect;
export type DataRequestRow = typeof dataRequests.$inferSelect;
export type CommerceWebhookEventRow = typeof webhookEvents.$inferSelect;
export type FactOutboxRow = typeof factOutbox.$inferSelect;

export type OfferKind = (typeof offerKindValue.enumValues)[number];
export type ListingState = (typeof listingStateValue.enumValues)[number];
export type CheckoutState = (typeof checkoutStateValue.enumValues)[number];
export type SaleState = (typeof saleStateValue.enumValues)[number];
export type CommerceDeliveryState = (typeof commerceDeliveryStateValue.enumValues)[number];
export type RefundState = (typeof refundStateValue.enumValues)[number];
export type CommissionSource = (typeof commissionSourceValue.enumValues)[number];
export type CommissionStatus = (typeof commissionStatusValue.enumValues)[number];
export type ContentDealState = (typeof contentDealStateValue.enumValues)[number];
export type RetentionDataType = (typeof retentionDataTypeValue.enumValues)[number];
export type RetentionAction = (typeof retentionActionValue.enumValues)[number];
export type DataRequestKind = (typeof dataRequestKindValue.enumValues)[number];
export type DataRequestFormat = (typeof dataRequestFormatValue.enumValues)[number];
export type DataRequestState = (typeof dataRequestStateValue.enumValues)[number];
export type OutboxState = (typeof outboxStateValue.enumValues)[number];
