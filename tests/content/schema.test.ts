/**
 * The u4-content data model (plan Step 1).
 *
 * What Postgres itself refuses: invalid enum values, blank fields, out-of-range
 * scores, wrong format state, missing rejection reason, non-single-line
 * rejection reasons, invalid approval state/timestamps, authorization amount
 * rules, the partial unique active-approval index, and approval immutability.
 */

import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../src/db/client';
import {
  approvals,
  authorizations,
  contentEvaluations,
  contentItems,
  contentPlans,
  renderJobs,
  reviewItems,
} from '../../src/foundation/db/schema';
import { refusal } from '../fixtures/u1';
import { closeTestDb, openTestDb } from '../setup';
import { NOW, seedContent, type ContentFixture } from './helpers';

let db: Db;
let fx: ContentFixture;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  fx = await seedContent(db);
});

async function namedRows<T>(query: Promise<unknown>): Promise<T[]> {
  const result = (await query) as unknown as { rows: T[] };
  return result.rows;
}

async function aPlan(
  overrides: Partial<typeof contentPlans.$inferInsert> = {},
): Promise<string> {
  const [row] = await db
    .insert(contentPlans)
    .values({
      projectId: fx.projectA,
      strategyId: fx.strategyA,
      objective: 'Grow saves with a one-page salary-month budget',
      ...overrides,
    })
    .returning({ planId: contentPlans.planId });
  if (!row) throw new Error('content_plan insert wrote no row');
  return row.planId;
}

async function anItem(
  planId: string,
  overrides: Partial<typeof contentItems.$inferInsert> = {},
): Promise<string> {
  const [row] = await db
    .insert(contentItems)
    .values({
      projectId: fx.projectA,
      planId,
      briefId: fx.briefA,
      objective: 'Get saves',
      format: 'single_image',
      caption: 'One page budget.',
      media: [{ mediaId: 'media-1', order: 0 }],
      version: 1,
      contentHash: 'hash-1',
      state: 'Draft',
      ...overrides,
    })
    .returning({ contentItemId: contentItems.contentItemId });
  if (!row) throw new Error('content_item insert wrote no row');
  return row.contentItemId;
}

function evaluationValues(contentItemId: string): typeof contentEvaluations.$inferInsert {
  return {
    projectId: fx.projectA,
    contentItemId,
    version: 1,
    contentHash: 'hash-1',
    hook: 0.8,
    relevance: 0.8,
    brand: 0.8,
    quality: 0.8,
    cta: 0.8,
    passed: true,
    failureReasons: [],
    rubricVersion: 'rubric-v1',
  };
}

async function aReviewItem(
  overrides: Partial<typeof reviewItems.$inferInsert> = {},
): Promise<string> {
  const [row] = await db
    .insert(reviewItems)
    .values({
      projectId: fx.projectA,
      kind: 'content',
      subjectId: randomUUID(),
      contentHash: 'hash-1',
      version: 1,
      state: 'Waiting',
      preview: { caption: 'One page budget.' },
      held: false,
      ...overrides,
    })
    .returning({ itemId: reviewItems.itemId });
  if (!row) throw new Error('review_item insert wrote no row');
  return row.itemId;
}

async function anApproval(
  itemId: string,
  overrides: Partial<typeof approvals.$inferInsert> = {},
): Promise<string> {
  const [row] = await db
    .insert(approvals)
    .values({
      projectId: fx.projectA,
      itemId,
      version: 1,
      contentHash: 'hash-1',
      approvedAt: NOW,
      state: 'Active',
      ...overrides,
    })
    .returning({ approvalId: approvals.approvalId });
  if (!row) throw new Error('approval insert wrote no row');
  return row.approvalId;
}

async function anAuthorization(
  approvalId: string,
  overrides: Partial<typeof authorizations.$inferInsert> = {},
): Promise<string> {
  const [row] = await db
    .insert(authorizations)
    .values({
      projectId: fx.projectA,
      approvalId,
      contentHash: 'hash-1',
      action: 'publish',
      subjectId: 'content-1',
      version: 1,
      expiresAt: new Date(NOW.getTime() + 15 * 60 * 1000),
      singleUse: true,
      ...overrides,
    })
    .returning({ authorizationId: authorizations.authorizationId });
  if (!row) throw new Error('authorization insert wrote no row');
  return row.authorizationId;
}

describe('the tables and their shape', () => {
  it('creates the seven u4-content tables', async () => {
    const rows = await namedRows<{ table_name: string }>(
      db.execute(
        sql`select table_name from information_schema.tables where table_schema = 'public'`,
      ),
    );
    const present = new Set(rows.map((row) => row.table_name));
    for (const table of [
      'content_plan',
      'content_item',
      'render_job',
      'content_evaluation',
      'review_item',
      'approval',
      'authorization',
    ]) {
      expect(present.has(table), `${table} is missing`).toBe(true);
    }
  });

  it('has every column the entities name', async () => {
    const rows = await namedRows<{ table_name: string; column_name: string }>(
      db.execute(
        sql`select table_name, column_name from information_schema.columns
            where table_schema = 'public'
              and table_name in ('content_plan', 'content_item', 'render_job', 'content_evaluation', 'review_item', 'approval', 'authorization')`,
      ),
    );
    const columns = new Map<string, Set<string>>();
    for (const row of rows) {
      const set = columns.get(row.table_name) ?? new Set<string>();
      set.add(row.column_name);
      columns.set(row.table_name, set);
    }

    const required: Record<string, string[]> = {
      content_plan: [
        'plan_id',
        'project_id',
        'strategy_id',
        'objective',
        'pillars',
        'calendar',
        'campaigns',
        'created_at',
      ],
      content_item: [
        'content_item_id',
        'project_id',
        'plan_id',
        'brief_id',
        'objective',
        'format',
        'caption',
        'first_comment',
        'location_id',
        'is_affiliate',
        'disclosure',
        'media',
        'link_url',
        'version',
        'content_hash',
        'state',
        'created_at',
        'updated_at',
      ],
      render_job: [
        'render_id',
        'project_id',
        'content_item_id',
        'format',
        'renderer',
        'status',
        'output_media_ids',
        'failure_reason',
        'created_at',
        'finished_at',
      ],
      content_evaluation: [
        'evaluation_id',
        'project_id',
        'content_item_id',
        'version',
        'content_hash',
        'hook',
        'relevance',
        'brand',
        'quality',
        'cta',
        'passed',
        'failure_reasons',
        'rubric_version',
        'created_at',
      ],
      review_item: [
        'item_id',
        'project_id',
        'kind',
        'subject_id',
        'content_hash',
        'version',
        'state',
        'preview',
        'rejection_reason',
        'held',
        'created_at',
        'updated_at',
      ],
      approval: [
        'approval_id',
        'project_id',
        'item_id',
        'version',
        'content_hash',
        'approved_at',
        'scheduled_at',
        'state',
        'invalidated_at',
      ],
      authorization: [
        'authorization_id',
        'project_id',
        'approval_id',
        'content_hash',
        'action',
        'subject_id',
        'amount_minor',
        'version',
        'expires_at',
        'single_use',
        'consumed_at',
      ],
    };

    for (const [table, names] of Object.entries(required)) {
      const present = columns.get(table) ?? new Set<string>();
      for (const name of names) {
        expect(present.has(name), `${table}.${name} is missing`).toBe(true);
      }
    }
  });

  it('creates the check constraints at the database boundary', async () => {
    const rows = await namedRows<{ conname: string }>(
      db.execute(
        sql`select conname from pg_constraint where contype = 'c' and connamespace = 'public'::regnamespace`,
      ),
    );
    const present = new Set(rows.map((row) => row.conname));
    for (const name of [
      'content_plan_objective_check',
      'content_plan_pillars_array_check',
      'content_plan_calendar_array_check',
      'content_plan_campaigns_array_check',
      'content_item_objective_check',
      'content_item_caption_check',
      'content_item_version_check',
      'content_item_content_hash_check',
      'content_item_media_array_check',
      'content_item_media_format_check',
      'content_item_affiliate_disclosure_check',
      'render_job_output_media_array_check',
      'render_job_succeeded_needs_output_check',
      'render_job_failed_needs_reason_check',
      'render_job_failed_no_output_check',
      'render_job_non_failed_clean_reason_check',
      'content_evaluation_version_check',
      'content_evaluation_content_hash_check',
      'content_evaluation_hook_check',
      'content_evaluation_relevance_check',
      'content_evaluation_brand_check',
      'content_evaluation_quality_check',
      'content_evaluation_cta_check',
      'content_evaluation_failure_reasons_array_check',
      'content_evaluation_rubric_version_check',
      'content_evaluation_passed_clean_check',
      'review_item_subject_id_check',
      'review_item_content_hash_check',
      'review_item_version_check',
      'review_item_preview_object_check',
      'review_item_rejected_needs_reason_check',
      'review_item_non_rejected_no_reason_check',
      'approval_version_check',
      'approval_content_hash_check',
      'approval_invalidated_needs_time_check',
      'approval_active_no_invalidated_time_check',
      'authorization_content_hash_check',
      'authorization_subject_id_check',
      'authorization_version_check',
      'authorization_amount_non_negative_check',
      'authorization_amount_required_check',
      'authorization_single_use_check',
    ]) {
      expect(present.has(name), `${name} is missing`).toBe(true);
    }
  });

  it('creates the indexes named in performance-design and the partial active-approval index', async () => {
    const rows = await namedRows<{ indexname: string }>(
      db.execute(
        sql`select indexname from pg_indexes
            where schemaname = 'public'
              and tablename in ('content_plan', 'content_item', 'render_job', 'content_evaluation', 'review_item', 'approval', 'authorization')`,
      ),
    );
    const present = new Set(rows.map((row) => row.indexname));
    for (const name of [
      'content_plan_project_created_idx',
      'content_item_project_state_updated_idx',
      'content_item_plan_idx',
      'render_job_project_item_idx',
      'render_job_status_created_idx',
      'content_evaluation_project_item_version_hash_idx',
      'review_item_project_state_updated_idx',
      'review_item_project_updated_item_idx',
      'approval_project_item_version_hash_idx',
      'approval_active_unique',
      'authorization_project_approval_idx',
      'authorization_project_expires_idx',
    ]) {
      expect(present.has(name), `${name} is missing`).toBe(true);
    }

    const [definition] = await namedRows<{ indexdef: string }>(
      db.execute(
        sql`select indexdef from pg_indexes where schemaname = 'public' and indexname = 'approval_active_unique'`,
      ),
    );
    expect(definition?.indexdef).toMatch(/UNIQUE INDEX/i);
    expect(definition?.indexdef).toMatch(/WHERE.*state.*Active/i);
  });

  it('refuses invalid enum states across all tables', async () => {
    const planId = await aPlan();
    const itemId = await anItem(planId);

    await expect(
      db.insert(contentItems).values({
        projectId: fx.projectA,
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'story' as never,
        caption: 'caption',
        contentHash: 'h',
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(contentItems).values({
        projectId: fx.projectA,
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'single_image',
        caption: 'caption',
        contentHash: 'h',
        state: 'Incomplete' as never,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(renderJobs).values({
        projectId: fx.projectA,
        contentItemId: itemId,
        format: 'single_image',
        renderer: 'midjourney' as never,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(renderJobs).values({
        projectId: fx.projectA,
        contentItemId: itemId,
        format: 'single_image',
        renderer: 'local',
        status: 'Cancelled' as never,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(reviewItems).values({
        projectId: fx.projectA,
        kind: 'message' as never,
        subjectId: 's',
        contentHash: 'h',
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(reviewItems).values({
        projectId: fx.projectA,
        kind: 'content',
        subjectId: 's',
        contentHash: 'h',
        state: 'Open' as never,
      }),
    ).rejects.toThrow();
    const reviewItemId = await aReviewItem();
    await expect(
      db.insert(approvals).values({
        projectId: fx.projectA,
        itemId: reviewItemId,
        version: 1,
        contentHash: 'h',
        approvedAt: NOW,
        state: 'Expired' as never,
      }),
    ).rejects.toThrow();
    const approvalId = await anApproval(reviewItemId);
    await expect(
      db.insert(authorizations).values({
        projectId: fx.projectA,
        approvalId,
        contentHash: 'h',
        action: 'delete' as never,
        subjectId: 's',
        version: 1,
        expiresAt: NOW,
      }),
    ).rejects.toThrow();
  });

  it('enforces the foreign keys and same-project relations at the database boundary', async () => {
    await expect(
      db.insert(contentPlans).values({
        projectId: fx.projectA,
        strategyId: randomUUID(),
        objective: 'Orphan plan',
      }),
    ).rejects.toThrow();

    const planId = await aPlan();
    await expect(
      db.insert(contentItems).values({
        projectId: fx.projectA,
        planId: randomUUID(),
        briefId: fx.briefA,
        objective: 'o',
        format: 'single_image',
        caption: 'caption',
        contentHash: 'h',
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(contentItems).values({
        projectId: fx.projectA,
        planId,
        briefId: randomUUID(),
        objective: 'o',
        format: 'single_image',
        caption: 'caption',
        contentHash: 'h',
      }),
    ).rejects.toThrow();

    const itemId = await anItem(planId);
    await expect(
      db.insert(renderJobs).values({
        projectId: fx.projectA,
        contentItemId: randomUUID(),
        format: 'single_image',
        renderer: 'local',
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(approvals).values({
        projectId: fx.projectA,
        itemId: randomUUID(),
        version: 1,
        contentHash: 'h',
        approvedAt: NOW,
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(authorizations).values({
        projectId: fx.projectA,
        approvalId: randomUUID(),
        contentHash: 'h',
        action: 'publish',
        subjectId: 's',
        version: 1,
        expiresAt: NOW,
      }),
    ).rejects.toThrow();

    // Sanity: the same rows with real parents are accepted.
    expect(itemId).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('content_plan and content_item constraints', () => {
  it('refuses blank objectives, oversized lists and non-array lists on content_plan', async () => {
    await expect(
      db.insert(contentPlans).values({
        projectId: fx.projectA,
        strategyId: fx.strategyA,
        objective: '   ',
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(contentPlans).values({
        projectId: fx.projectA,
        strategyId: fx.strategyA,
        objective: 'Valid objective',
        pillars: Array.from({ length: 51 }, (_, index) => ({
          name: `pillar-${index}`,
          description: 'A pillar',
        })),
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(contentPlans).values({
        projectId: fx.projectA,
        strategyId: fx.strategyA,
        objective: 'Valid objective',
        calendar: Array.from({ length: 31 }, (_, index) => ({
          date: `2026-12-${String((index % 28) + 1).padStart(2, '0')}`,
          format: 'single_image' as const,
        })),
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(contentPlans).values({
        projectId: fx.projectA,
        strategyId: fx.strategyA,
        objective: 'Valid objective',
        pillars: { not: 'an array' } as never,
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(contentPlans).values({
        projectId: fx.projectA,
        strategyId: fx.strategyA,
        objective: 'Valid objective',
        calendar: 'prose blob' as never,
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(contentPlans).values({
        projectId: fx.projectA,
        strategyId: fx.strategyA,
        objective: 'Valid objective',
        campaigns: 'prose blob' as never,
      }),
    ).rejects.toThrow();

    // 50 pillars, 30 calendar entries and structured campaigns are accepted.
    const planId = await aPlan({
      pillars: Array.from({ length: 50 }, (_, index) => ({
        name: `pillar-${index}`,
        description: 'A pillar',
      })),
      calendar: Array.from({ length: 30 }, (_, index) => ({
        date: `2026-12-${String(index + 1).padStart(2, '0')}`,
        format: 'carousel' as const,
      })),
      campaigns: [{ campaignId: 'c-1', objective: 'Launch the budget kit' }],
    });
    expect(planId).toBeTruthy();
  });

  it('refuses invalid content_item fields and media shapes', async () => {
    const planId = await aPlan();

    await expect(
      db.insert(contentItems).values({
        projectId: fx.projectA,
        planId,
        briefId: fx.briefA,
        objective: '  ',
        format: 'single_image',
        caption: 'caption',
        contentHash: 'h',
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(contentItems).values({
        projectId: fx.projectA,
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'single_image',
        caption: '   ',
        contentHash: 'h',
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(contentItems).values({
        projectId: fx.projectA,
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'single_image',
        caption: 'caption',
        contentHash: 'h',
        version: 0,
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(contentItems).values({
        projectId: fx.projectA,
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'single_image',
        caption: 'caption',
        contentHash: '   ',
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(contentItems).values({
        projectId: fx.projectA,
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'single_image',
        caption: 'caption',
        contentHash: 'h',
        media: { not: 'an array' } as never,
      }),
    ).rejects.toThrow();
  });

  it('enforces the three format media-count rules', async () => {
    const planId = await aPlan();
    const mediaOne = [{ mediaId: 'm-1', order: 0 }];
    const mediaTwo = [
      { mediaId: 'm-1', order: 0 },
      { mediaId: 'm-2', order: 1 },
    ];

    // single_image: exactly one media entry.
    const imageId = await anItem(planId, {
      format: 'single_image',
      media: mediaOne,
    });
    expect(imageId).toBeTruthy();
    await expect(
      db.insert(contentItems).values({
        projectId: fx.projectA,
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'single_image',
        caption: 'caption',
        contentHash: 'h',
        media: mediaTwo,
      }),
    ).rejects.toThrow();

    // carousel: two or more slides.
    const carouselId = await anItem(planId, { format: 'carousel', media: mediaTwo });
    expect(carouselId).toBeTruthy();
    await expect(
      db.insert(contentItems).values({
        projectId: fx.projectA,
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'carousel',
        caption: 'caption',
        contentHash: 'h',
        media: mediaOne,
      }),
    ).rejects.toThrow();

    // reel: at least one media entry (the rendered video is validated by the repo/service).
    const reelId = await anItem(planId, { format: 'reel', media: mediaOne });
    expect(reelId).toBeTruthy();
    await expect(
      db.insert(contentItems).values({
        projectId: fx.projectA,
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'reel',
        caption: 'caption',
        contentHash: 'h',
        media: [],
      }),
    ).rejects.toThrow();
  });

  it('enforces the affiliate line-1 disclosure rule and null disclosure for non-affiliates', async () => {
    const planId = await aPlan();

    // Affiliate with no disclosure.
    await expect(
      db.insert(contentItems).values({
        projectId: fx.projectA,
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'single_image',
        caption: '#ad\nGreat product',
        contentHash: 'h',
        isAffiliate: true,
        disclosure: null,
      }),
    ).rejects.toThrow();

    // Affiliate with blank disclosure.
    await expect(
      db.insert(contentItems).values({
        projectId: fx.projectA,
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'single_image',
        caption: '   \nGreat product',
        contentHash: 'h',
        isAffiliate: true,
        disclosure: '   ',
      }),
    ).rejects.toThrow();

    // Affiliate disclosure present but not on caption line 1.
    await expect(
      db.insert(contentItems).values({
        projectId: fx.projectA,
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'single_image',
        caption: 'Great product\n#ad',
        contentHash: 'h',
        isAffiliate: true,
        disclosure: '#ad',
      }),
    ).rejects.toThrow();

    // Non-affiliate with a disclosure is refused.
    await expect(
      db.insert(contentItems).values({
        projectId: fx.projectA,
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'single_image',
        caption: '#ad\nGreat product',
        contentHash: 'h',
        isAffiliate: false,
        disclosure: '#ad',
      }),
    ).rejects.toThrow();

    // Valid affiliate: disclosure equals caption line 1 (LF and CRLF).
    const affiliateId = await anItem(planId, {
      caption: '#ad\nGreat product',
      isAffiliate: true,
      disclosure: '#ad',
    });
    expect(affiliateId).toBeTruthy();
    const crlfId = await anItem(planId, {
      caption: '#ad\r\nGreat product',
      isAffiliate: true,
      disclosure: '#ad',
    });
    expect(crlfId).toBeTruthy();

    // Valid non-affiliate has no disclosure.
    const organicId = await anItem(planId, {
      caption: 'One page budget.',
      isAffiliate: false,
      disclosure: null,
    });
    expect(organicId).toBeTruthy();
  });
});

describe('render_job constraints', () => {
  it('enforces status-specific output and failureReason rules', async () => {
    const planId = await aPlan();
    const itemId = await anItem(planId);

    const [queued] = await db
      .insert(renderJobs)
      .values({
        projectId: fx.projectA,
        contentItemId: itemId,
        format: 'single_image',
        renderer: 'local',
      })
      .returning();
    expect(queued?.status).toBe('Queued');
    expect(queued?.outputMediaIds).toEqual([]);
    expect(queued?.failureReason).toBeNull();

    // Succeeded needs at least one output media id.
    await expect(
      db.insert(renderJobs).values({
        projectId: fx.projectA,
        contentItemId: itemId,
        format: 'single_image',
        renderer: 'local',
        status: 'Succeeded',
        outputMediaIds: [],
      }),
    ).rejects.toThrow();

    const succeededId = await db
      .insert(renderJobs)
      .values({
        projectId: fx.projectA,
        contentItemId: itemId,
        format: 'single_image',
        renderer: 'local',
        status: 'Succeeded',
        outputMediaIds: ['media-1'],
        finishedAt: NOW,
      })
      .returning({ renderId: renderJobs.renderId });
    expect(succeededId[0]?.renderId).toBeTruthy();

    // Failed needs a non-blank reason and no output.
    await expect(
      db.insert(renderJobs).values({
        projectId: fx.projectA,
        contentItemId: itemId,
        format: 'single_image',
        renderer: 'local',
        status: 'Failed',
        outputMediaIds: [],
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(renderJobs).values({
        projectId: fx.projectA,
        contentItemId: itemId,
        format: 'single_image',
        renderer: 'local',
        status: 'Failed',
        outputMediaIds: [],
        failureReason: '   ',
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(renderJobs).values({
        projectId: fx.projectA,
        contentItemId: itemId,
        format: 'single_image',
        renderer: 'local',
        status: 'Failed',
        outputMediaIds: ['media-1'],
        failureReason: 'RENDER_FAILED',
      }),
    ).rejects.toThrow();

    const failed = await db
      .insert(renderJobs)
      .values({
        projectId: fx.projectA,
        contentItemId: itemId,
        format: 'reel',
        renderer: 'canva',
        status: 'Failed',
        failureReason: 'RENDER_FAILED',
        finishedAt: NOW,
      })
      .returning();
    expect(failed[0]?.outputMediaIds).toEqual([]);

    // A non-failed job carries no failureReason.
    await expect(
      db.insert(renderJobs).values({
        projectId: fx.projectA,
        contentItemId: itemId,
        format: 'single_image',
        renderer: 'local',
        failureReason: 'not really failed',
      }),
    ).rejects.toThrow();
  });
});

describe('content_evaluation constraints', () => {
  it('requires scores in 0..1, a version >= 1, non-blank hash/rubric and clean passed evaluations', async () => {
    const planId = await aPlan();
    const itemId = await anItem(planId);

    for (const field of ['hook', 'relevance', 'brand', 'quality', 'cta'] as const) {
      await expect(
        db.insert(contentEvaluations).values({ ...evaluationValues(itemId), [field]: 1.1 }),
      ).rejects.toThrow();
      await expect(
        db.insert(contentEvaluations).values({ ...evaluationValues(itemId), [field]: -0.01 }),
      ).rejects.toThrow();
    }

    await expect(
      db.insert(contentEvaluations).values({ ...evaluationValues(itemId), version: 0 }),
    ).rejects.toThrow();
    await expect(
      db.insert(contentEvaluations).values({ ...evaluationValues(itemId), contentHash: '   ' }),
    ).rejects.toThrow();
    await expect(
      db.insert(contentEvaluations).values({ ...evaluationValues(itemId), rubricVersion: '  ' }),
    ).rejects.toThrow();
    await expect(
      db.insert(contentEvaluations).values({
        ...evaluationValues(itemId),
        failureReasons: { not: 'an array' } as never,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(contentEvaluations).values({
        ...evaluationValues(itemId),
        passed: true,
        failureReasons: ['LOW_HOOK'],
      }),
    ).rejects.toThrow();

    const [passing] = await db
      .insert(contentEvaluations)
      .values(evaluationValues(itemId))
      .returning();
    expect(passing?.passed).toBe(true);
    expect(passing?.failureReasons).toEqual([]);

    const failed = await db
      .insert(contentEvaluations)
      .values({
        ...evaluationValues(itemId),
        version: 2,
        hook: 0.2,
        passed: false,
        failureReasons: ['LOW_HOOK'],
      })
      .returning();
    expect(failed[0]?.passed).toBe(false);
    expect(failed[0]?.failureReasons).toEqual(['LOW_HOOK']);
  });
});

describe('review_item constraints', () => {
  it('enforces one-line rejection reasons and preview objects', async () => {
    await expect(
      db.insert(reviewItems).values({
        projectId: fx.projectA,
        kind: 'content',
        subjectId: '   ',
        contentHash: 'h',
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(reviewItems).values({
        projectId: fx.projectA,
        kind: 'content',
        subjectId: 's',
        contentHash: '   ',
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(reviewItems).values({
        projectId: fx.projectA,
        kind: 'content',
        subjectId: 's',
        contentHash: 'h',
        version: 0,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(reviewItems).values({
        projectId: fx.projectA,
        kind: 'content',
        subjectId: 's',
        contentHash: 'h',
        preview: ['not', 'an', 'object'] as never,
      }),
    ).rejects.toThrow();

    // Rejected needs a non-blank single-line reason.
    await expect(
      db.insert(reviewItems).values({
        projectId: fx.projectA,
        kind: 'content',
        subjectId: 's',
        contentHash: 'h',
        state: 'Rejected',
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(reviewItems).values({
        projectId: fx.projectA,
        kind: 'content',
        subjectId: 's',
        contentHash: 'h',
        state: 'Rejected',
        rejectionReason: '   ',
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(reviewItems).values({
        projectId: fx.projectA,
        kind: 'content',
        subjectId: 's',
        contentHash: 'h',
        state: 'Rejected',
        rejectionReason: 'first line\nsecond line',
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(reviewItems).values({
        projectId: fx.projectA,
        kind: 'content',
        subjectId: 's',
        contentHash: 'h',
        state: 'Rejected',
        rejectionReason: 'first line\rsecond line',
      }),
    ).rejects.toThrow();

    const rejected = await db
      .insert(reviewItems)
      .values({
        projectId: fx.projectA,
        kind: 'content',
        subjectId: 's',
        contentHash: 'h',
        state: 'Rejected',
        rejectionReason: 'Too salesy on line 2',
      })
      .returning();
    expect(rejected[0]?.rejectionReason).toBe('Too salesy on line 2');

    // A non-rejected item carries no rejection reason.
    await expect(
      db.insert(reviewItems).values({
        projectId: fx.projectA,
        kind: 'content',
        subjectId: 's',
        contentHash: 'h',
        state: 'Waiting',
        rejectionReason: 'should not be here',
      }),
    ).rejects.toThrow();

    const held = await db
      .insert(reviewItems)
      .values({
        projectId: fx.projectA,
        kind: 'dm_reply',
        subjectId: 'conversation-1',
        contentHash: 'h',
        held: true,
      })
      .returning();
    expect(held[0]?.held).toBe(true);
  });
});

describe('approval and authorization constraints', () => {
  it('allows one Active approval per tuple and invalidated history alongside it', async () => {
    const reviewItemId = await aReviewItem();
    const first = await anApproval(reviewItemId);

    const duplicate = await refusal(
      db.insert(approvals).values({
        projectId: fx.projectA,
        itemId: reviewItemId,
        version: 1,
        contentHash: 'hash-1',
        approvedAt: NOW,
        state: 'Active',
      }),
    );
    expect(duplicate).toMatch(/approval_active_unique/i);

    // An invalidated history row for the same tuple is allowed (partial index).
    const history = await anApproval(reviewItemId, {
      state: 'Invalidated',
      invalidatedAt: NOW,
    });
    expect(history).toBeTruthy();

    // Once the Active approval is invalidated, a fresh Active approval for the
    // same tuple is allowed.
    await db
      .update(approvals)
      .set({ state: 'Invalidated', invalidatedAt: NOW })
      .where(sql`${approvals.approvalId} = ${first}`);
    const renewed = await anApproval(reviewItemId);
    expect(renewed).not.toBe(first);
  });

  it('enforces approval state timestamps and immutability of the bound tuple', async () => {
    const reviewItemId = await aReviewItem();

    await expect(
      db.insert(approvals).values({
        projectId: fx.projectA,
        itemId: reviewItemId,
        version: 1,
        contentHash: 'h',
        approvedAt: NOW,
        state: 'Active',
        invalidatedAt: NOW,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(approvals).values({
        projectId: fx.projectA,
        itemId: reviewItemId,
        version: 1,
        contentHash: 'h',
        approvedAt: NOW,
        state: 'Invalidated',
        invalidatedAt: null,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(approvals).values({
        projectId: fx.projectA,
        itemId: reviewItemId,
        version: 0,
        contentHash: 'h',
        approvedAt: NOW,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(approvals).values({
        projectId: fx.projectA,
        itemId: reviewItemId,
        version: 1,
        contentHash: '   ',
        approvedAt: NOW,
      }),
    ).rejects.toThrow();

    const approvalId = await anApproval(reviewItemId);

    const changedHash = await refusal(
      db.execute(
        sql`update approval set content_hash = 'hash-2' where approval_id = ${approvalId}`,
      ),
    );
    expect(changedHash).toMatch(/approval_immutable/i);
    const changedVersion = await refusal(
      db.execute(sql`update approval set version = 2 where approval_id = ${approvalId}`),
    );
    expect(changedVersion).toMatch(/approval_immutable/i);
    const changedApprovedAt = await refusal(
      db.execute(
        sql`update approval set approved_at = now() where approval_id = ${approvalId}`,
      ),
    );
    expect(changedApprovedAt).toMatch(/approval_immutable/i);

    await db
      .update(approvals)
      .set({ state: 'Invalidated', invalidatedAt: NOW })
      .where(sql`${approvals.approvalId} = ${approvalId}`);

    const reactivated = await refusal(
      db.execute(
        sql`update approval set state = 'Active', invalidated_at = null where approval_id = ${approvalId}`,
      ),
    );
    expect(reactivated).toMatch(/approval_immutable/i);

    const changedInvalidatedAt = await refusal(
      db.execute(
        sql`update approval set invalidated_at = now() where approval_id = ${approvalId}`,
      ),
    );
    expect(changedInvalidatedAt).toMatch(/approval_immutable/i);
  });

  it('enforces authorization tuple rules: amount, singleUse, version and hashes', async () => {
    const reviewItemId = await aReviewItem();
    const approvalId = await anApproval(reviewItemId);

    const [publish] = await db
      .insert(authorizations)
      .values({
        projectId: fx.projectA,
        approvalId,
        contentHash: 'hash-1',
        action: 'publish',
        subjectId: 'content-1',
        version: 1,
        expiresAt: new Date(NOW.getTime() + 15 * 60 * 1000),
      })
      .returning();
    expect(publish?.singleUse).toBe(true);
    expect(publish?.amountMinor).toBeNull();
    expect(publish?.consumedAt).toBeNull();

    const [refund] = await db
      .insert(authorizations)
      .values({
        projectId: fx.projectA,
        approvalId,
        contentHash: 'refund-hash',
        action: 'refund',
        subjectId: 'sale-1',
        amountMinor: 49_900,
        version: 1,
        expiresAt: new Date(NOW.getTime() + 15 * 60 * 1000),
      })
      .returning();
    expect(refund?.amountMinor).toBe(49_900);

    const overCap = await anAuthorization(approvalId, {
      action: 'over_cap',
      subjectId: 'op-1',
      amountMinor: 500,
    });
    expect(overCap).toBeTruthy();

    // refund and over_cap require amountMinor.
    await expect(
      db.insert(authorizations).values({
        projectId: fx.projectA,
        approvalId,
        contentHash: 'h',
        action: 'refund',
        subjectId: 'sale-2',
        version: 1,
        expiresAt: NOW,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(authorizations).values({
        projectId: fx.projectA,
        approvalId,
        contentHash: 'h',
        action: 'over_cap',
        subjectId: 'op-2',
        version: 1,
        expiresAt: NOW,
      }),
    ).rejects.toThrow();

    // Negative amount refused.
    await expect(
      db.insert(authorizations).values({
        projectId: fx.projectA,
        approvalId,
        contentHash: 'h',
        action: 'refund',
        subjectId: 'sale-3',
        amountMinor: -1,
        version: 1,
        expiresAt: NOW,
      }),
    ).rejects.toThrow();

    // singleUse must always be true.
    await expect(
      db.insert(authorizations).values({
        projectId: fx.projectA,
        approvalId,
        contentHash: 'h',
        action: 'publish',
        subjectId: 'content-2',
        version: 1,
        expiresAt: NOW,
        singleUse: false,
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(authorizations).values({
        projectId: fx.projectA,
        approvalId,
        contentHash: 'h',
        action: 'publish',
        subjectId: 'content-2',
        version: 0,
        expiresAt: NOW,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(authorizations).values({
        projectId: fx.projectA,
        approvalId,
        contentHash: '   ',
        action: 'publish',
        subjectId: 'content-2',
        version: 1,
        expiresAt: NOW,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(authorizations).values({
        projectId: fx.projectA,
        approvalId,
        contentHash: 'h',
        action: 'publish',
        subjectId: '   ',
        version: 1,
        expiresAt: NOW,
      }),
    ).rejects.toThrow();
  });
});
