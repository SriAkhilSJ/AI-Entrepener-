/**
 * The records u3-brain owns (functional-design/entities.md).
 *
 * Seven project-scoped tables: the sourced research report with its five
 * sections and provenance, the opportunities and affiliate candidates it found,
 * the sources behind each claim, the strategy and creative brief in the C8
 * shape, and the per-decision record with at most one proposed change.
 *
 * The migration is `drizzle/0008_u3_brain.sql`. The provider/model immutability
 * trigger on `research_report` is stored there because it is the database's own
 * proof that the first successful pair is never overwritten (BR3.4).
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

/* -------------------------------------------------------------------------- *
 * Frozen vocabularies.
 * -------------------------------------------------------------------------- */

export const researchReportStatusValue = pgEnum('research_report_status', [
  'Running',
  'Complete',
  'Incomplete',
  'StrategyReady',
]);

export const creativeBriefFormatValue = pgEnum('creative_brief_format', [
  'single_image',
  'carousel',
  'reel',
]);

export const decisionRecordStateValue = pgEnum('decision_record_state', [
  'Open',
  'Proposed',
  'Decided',
  'Withdrawn',
]);

export type Contributor = { provider: string; model: string; searches: number };
export type ResearchSection = 'problems' | 'demand' | 'competitors' | 'trends' | 'gaps';
export type StrategyOfferKind = 'affiliate' | 'own_product' | 'content';
export type DecisionProposedChangeScope = 'offer' | 'format' | 'angle' | 'niche';

export type ProposedChange = {
  scope: DecisionProposedChangeScope;
  isNicheChange: boolean;
  current: string;
  proposed: string;
  evidence: { decisionId: string; observed: string; expected: string };
};

/* -------------------------------------------------------------------------- *
 * ResearchReport — one research run for a niche, with every claim sourced.
 * -------------------------------------------------------------------------- */

export const researchReports = pgTable(
  'research_report',
  {
    reportId: uuid('report_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    niche: text('niche').notNull(),
    status: researchReportStatusValue('status').notNull().default('Running'),
    /** First successful search call's pair; set once, never overwritten. */
    provider: text('provider'),
    model: text('model'),
    contributors: jsonb('contributors').$type<Contributor[]>().notNull().default(sql`'[]'::jsonb`),
    problems: jsonb('problems').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    demand: jsonb('demand').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    competitors: jsonb('competitors').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    trends: jsonb('trends').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    gaps: jsonb('gaps').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    missingSections: jsonb('missing_sections')
      .$type<ResearchSection[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    failureReason: text('failure_reason'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('research_report_project_created_idx').on(table.projectId, table.createdAt.desc()),
    check('research_report_niche_check', sql`length(btrim(${table.niche})) between 1 and 200`),
    check(
      'research_report_provider_pair_check',
      sql`(${table.provider} IS NULL) = (${table.model} IS NULL)`,
    ),
    check(
      'research_report_provider_non_blank_check',
      sql`(${table.provider} IS NULL OR length(btrim(${table.provider})) > 0) AND (${table.model} IS NULL OR length(btrim(${table.model})) > 0)`,
    ),
    check(
      'research_report_contributors_array_check',
      sql`jsonb_typeof(${table.contributors}) = 'array'`,
    ),
    check(
      'research_report_sections_array_check',
      sql`jsonb_typeof(${table.problems}) = 'array' AND jsonb_typeof(${table.demand}) = 'array' AND jsonb_typeof(${table.competitors}) = 'array' AND jsonb_typeof(${table.trends}) = 'array' AND jsonb_typeof(${table.gaps}) = 'array'`,
    ),
    check(
      'research_report_missing_sections_valid_check',
      sql`jsonb_typeof(${table.missingSections}) = 'array' AND ${table.missingSections} <@ '["problems","demand","competitors","trends","gaps"]'::jsonb`,
    ),
    check(
      'research_report_incomplete_needs_missing_check',
      sql`${table.status} <> 'Incomplete' OR (jsonb_typeof(${table.missingSections}) = 'array' AND jsonb_array_length(${table.missingSections}) >= 1 AND ${table.failureReason} IS NOT NULL AND length(btrim(${table.failureReason})) > 0)`,
    ),
    check(
      'research_report_non_incomplete_clean_check',
      sql`${table.status} = 'Incomplete' OR (${table.missingSections} = '[]'::jsonb AND ${table.failureReason} IS NULL)`,
    ),
  ],
);

/* -------------------------------------------------------------------------- *
 * Opportunity / AffiliateCandidate — what the research found.
 * -------------------------------------------------------------------------- */

export const opportunities = pgTable(
  'opportunity',
  {
    opportunityId: uuid('opportunity_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    reportId: uuid('report_id')
      .notNull()
      .references(() => researchReports.reportId, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    monetisation: text('monetisation').notNull(),
    evidence: jsonb('evidence').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
  },
  (table) => [
    index('opportunity_project_report_idx').on(table.projectId, table.reportId),
    check('opportunity_title_check', sql`length(btrim(${table.title})) > 0`),
    check('opportunity_monetisation_check', sql`length(btrim(${table.monetisation})) > 0`),
    check('opportunity_evidence_array_check', sql`jsonb_typeof(${table.evidence}) = 'array'`),
  ],
);

export const affiliateCandidates = pgTable(
  'affiliate_candidate',
  {
    candidateId: uuid('candidate_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    reportId: uuid('report_id')
      .notNull()
      .references(() => researchReports.reportId, { onDelete: 'cascade' }),
    program: text('program').notNull(),
    commission: text('commission'),
    payoutTerms: text('payout_terms'),
    cookieWindowDays: integer('cookie_window_days'),
    sourceUrl: text('source_url').notNull(),
    missingNotes: jsonb('missing_notes').$type<Record<string, string>>(),
  },
  (table) => [
    index('affiliate_candidate_project_report_idx').on(table.projectId, table.reportId),
    check('affiliate_candidate_program_check', sql`length(btrim(${table.program})) > 0`),
    check(
      'affiliate_candidate_source_url_check',
      sql`length(btrim(${table.sourceUrl})) > 0`,
    ),
    check(
      'affiliate_candidate_cookie_window_days_check',
      sql`${table.cookieWindowDays} IS NULL OR ${table.cookieWindowDays} >= 0`,
    ),
    check(
      'affiliate_candidate_missing_notes_object_check',
      sql`${table.missingNotes} IS NULL OR jsonb_typeof(${table.missingNotes}) = 'object'`,
    ),
  ],
);

/* -------------------------------------------------------------------------- *
 * Source — a fetched source behind a claim, with the pair that fetched it.
 * -------------------------------------------------------------------------- */

export const sources = pgTable(
  'source',
  {
    sourceId: uuid('source_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    reportId: uuid('report_id')
      .notNull()
      .references(() => researchReports.reportId, { onDelete: 'cascade' }),
    claimKey: text('claim_key').notNull(),
    url: text('url').notNull(),
    title: text('title').notNull(),
    accessedAt: ts('accessed_at').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    excerpt: text('excerpt'),
    /** A source that cannot be re-read is marked false, never dropped. */
    reverified: boolean('reverified').notNull().default(true),
  },
  (table) => [
    index('source_project_report_idx').on(table.projectId, table.reportId),
    check('source_claim_key_check', sql`length(btrim(${table.claimKey})) > 0`),
    check('source_url_check', sql`length(btrim(${table.url})) > 0`),
    check('source_title_check', sql`length(btrim(${table.title})) > 0`),
    check('source_provider_check', sql`length(btrim(${table.provider})) > 0`),
    check('source_model_check', sql`length(btrim(${table.model})) > 0`),
  ],
);

/* -------------------------------------------------------------------------- *
 * Strategy / CreativeBrief — the C8 shapes, with alternatives additive.
 * -------------------------------------------------------------------------- */

export const strategies = pgTable(
  'strategy',
  {
    strategyId: uuid('strategy_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    reportId: uuid('report_id')
      .notNull()
      .references(() => researchReports.reportId, { onDelete: 'cascade' }),
    niche: text('niche').notNull(),
    audience: text('audience').notNull(),
    offer: jsonb('offer')
      .$type<{ kind: StrategyOfferKind; proposition: string }>()
      .notNull(),
    angle: text('angle').notNull(),
    alternatives: jsonb('alternatives')
      .$type<{ title: string; summary: string; tradeoff: string }[]>()
      .notNull(),
    sources: jsonb('sources')
      .$type<{ url: string; title: string; accessedAt: string }[]>()
      .notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('strategy_project_report_idx').on(table.projectId, table.reportId),
    index('strategy_project_created_idx').on(table.projectId, table.createdAt.desc()),
    uniqueIndex('strategy_report_unique').on(table.reportId),
    check('strategy_niche_check', sql`length(btrim(${table.niche})) between 1 and 200`),
    check('strategy_audience_check', sql`length(btrim(${table.audience})) > 0`),
    check('strategy_angle_check', sql`length(btrim(${table.angle})) > 0`),
    check(
      'strategy_offer_shape_check',
      sql`jsonb_typeof(${table.offer}) = 'object' AND ${table.offer}->>'kind' IN ('affiliate', 'own_product', 'content') AND jsonb_typeof(${table.offer}->'proposition') = 'string' AND length(btrim(${table.offer}->>'proposition')) > 0`,
    ),
    check(
      'strategy_alternatives_count_check',
      sql`jsonb_typeof(${table.alternatives}) = 'array' AND jsonb_array_length(${table.alternatives}) >= 2`,
    ),
    check(
      'strategy_sources_non_empty_check',
      sql`jsonb_typeof(${table.sources}) = 'array' AND jsonb_array_length(${table.sources}) >= 1`,
    ),
  ],
);

export const creativeBriefs = pgTable(
  'creative_brief',
  {
    briefId: uuid('brief_id').primaryKey().defaultRandom(),
    strategyId: uuid('strategy_id')
      .notNull()
      .references(() => strategies.strategyId, { onDelete: 'cascade' }),
    projectId: uuid('project_id').notNull(),
    format: creativeBriefFormatValue('format').notNull(),
    objective: text('objective').notNull(),
    keyMessage: text('key_message').notNull(),
    callToAction: text('call_to_action').notNull(),
    mustInclude: jsonb('must_include').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    mustAvoid: jsonb('must_avoid').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  },
  (table) => [
    index('creative_brief_project_strategy_idx').on(table.projectId, table.strategyId),
    uniqueIndex('creative_brief_strategy_unique').on(table.strategyId),
    check('creative_brief_objective_check', sql`length(btrim(${table.objective})) > 0`),
    check('creative_brief_key_message_check', sql`length(btrim(${table.keyMessage})) > 0`),
    check(
      'creative_brief_call_to_action_check',
      sql`length(btrim(${table.callToAction})) > 0`,
    ),
    check(
      'creative_brief_must_include_array_check',
      sql`jsonb_typeof(${table.mustInclude}) = 'array'`,
    ),
    check(
      'creative_brief_must_avoid_array_check',
      sql`jsonb_typeof(${table.mustAvoid}) = 'array'`,
    ),
  ],
);

/* -------------------------------------------------------------------------- *
 * DecisionRecord — objective, hypothesis, expected before actual, and one
 * proposed change shaped so U7 can build a PlanChange without guessing.
 * -------------------------------------------------------------------------- */

export const decisionRecords = pgTable(
  'decision_record',
  {
    decisionId: uuid('decision_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    strategyId: uuid('strategy_id')
      .notNull()
      .references(() => strategies.strategyId, { onDelete: 'cascade' }),
    state: decisionRecordStateValue('state').notNull().default('Open'),
    provider: text('provider'),
    model: text('model'),
    objective: text('objective').notNull(),
    hypothesis: text('hypothesis').notNull(),
    evidence: jsonb('evidence').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    expected: text('expected').notNull(),
    actual: text('actual'),
    evaluation: text('evaluation'),
    next: text('next'),
    proposedChange: jsonb('proposed_change').$type<ProposedChange>(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('decision_record_project_strategy_idx').on(table.projectId, table.strategyId),
    index('decision_record_project_created_idx').on(table.projectId, table.createdAt.desc()),
    check(
      'decision_record_provider_pair_check',
      sql`(${table.provider} IS NULL) = (${table.model} IS NULL)`,
    ),
    check('decision_record_objective_check', sql`length(btrim(${table.objective})) > 0`),
    check('decision_record_hypothesis_check', sql`length(btrim(${table.hypothesis})) > 0`),
    check('decision_record_evidence_array_check', sql`jsonb_typeof(${table.evidence}) = 'array'`),
    check('decision_record_expected_check', sql`length(btrim(${table.expected})) > 0`),
    check(
      'decision_record_proposed_change_shape_check',
      sql`${table.proposedChange} IS NULL OR (jsonb_typeof(${table.proposedChange}) = 'object' AND ${table.proposedChange} ? 'scope' AND ${table.proposedChange} ? 'isNicheChange' AND ${table.proposedChange} ? 'current' AND ${table.proposedChange} ? 'proposed' AND ${table.proposedChange} ? 'evidence' AND ${table.proposedChange}->>'scope' IN ('offer', 'format', 'angle', 'niche') AND jsonb_typeof(${table.proposedChange}->'isNicheChange') = 'boolean' AND jsonb_typeof(${table.proposedChange}->'current') = 'string' AND jsonb_typeof(${table.proposedChange}->'proposed') = 'string' AND jsonb_typeof(${table.proposedChange}->'evidence') = 'object' AND ((${table.proposedChange}->>'scope' = 'niche') = (${table.proposedChange}->>'isNicheChange')::boolean))`,
    ),
  ],
);

export const u3Schema = {
  researchReports,
  opportunities,
  affiliateCandidates,
  sources,
  strategies,
  creativeBriefs,
  decisionRecords,
};

export type ResearchReportRow = typeof researchReports.$inferSelect;
export type OpportunityRow = typeof opportunities.$inferSelect;
export type AffiliateCandidateRow = typeof affiliateCandidates.$inferSelect;
export type SourceRow = typeof sources.$inferSelect;
export type StrategyRow = typeof strategies.$inferSelect;
export type CreativeBriefRow = typeof creativeBriefs.$inferSelect;
export type DecisionRecordRow = typeof decisionRecords.$inferSelect;

export type ResearchReportStatus = (typeof researchReportStatusValue.enumValues)[number];
export type CreativeBriefFormat = (typeof creativeBriefFormatValue.enumValues)[number];
export type DecisionRecordState = (typeof decisionRecordStateValue.enumValues)[number];
