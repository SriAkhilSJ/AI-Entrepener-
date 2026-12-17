/**
 * The u3-brain data model (plan Step 1).
 *
 * What is asserted here is what Postgres itself refuses: an Incomplete report
 * without its missing sections or reason, a non-Incomplete report carrying
 * them, a section name outside the five, a provider/model pair set halfway,
 * and — through the BEFORE UPDATE trigger — a second write to provider/model
 * after the first successful search call. The trigger is also proved to allow
 * the first null-to-pair set and ordinary status updates afterwards.
 */

import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, NOW, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { projects } from '../../src/foundation/db/schema';
import {
  affiliateCandidates,
  creativeBriefs,
  decisionRecords,
  opportunities,
  researchReports,
  sources,
  strategies,
} from '../../src/foundation/db/u3-schema';
import { refusal } from '../fixtures/u1';

let db: Db;
let projectId: string;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  await freshDb(db);
  projectId = randomUUID();
  await db.insert(projects).values({
    projectId,
    ownerId: randomUUID(),
    name: 'Niche Notes',
    niche: 'Personal finance for salaried Indians',
    businessModel: 'content',
    autonomyMode: 'Assisted',
    createdAt: NOW,
    updatedAt: NOW,
  });
});

async function aReport(
  overrides: Partial<typeof researchReports.$inferInsert> = {},
): Promise<string> {
  const [row] = await db
    .insert(researchReports)
    .values({
      projectId,
      niche: 'Personal finance for salaried Indians',
      ...overrides,
    })
    .returning({ reportId: researchReports.reportId });
  if (!row) throw new Error('research_report insert returned no row');
  return row.reportId;
}

function strategyValues(reportId: string) {
  return {
    projectId,
    reportId,
    niche: 'Personal finance for salaried Indians',
    audience: 'Salaried Indians aged 25–35',
    offer: { kind: 'affiliate' as const, proposition: 'A budgeting toolkit for salaried Indians' },
    angle: 'Show the first salary-month budget on one page',
    alternatives: [
      { title: 'Own product', summary: 'Sell a budget kit', tradeoff: 'Needs manufacturing time' },
      { title: 'Content only', summary: 'Grow reach first', tradeoff: 'Slower to revenue' },
    ],
    sources: [
      { url: 'https://example.com/a', title: 'Example A', accessedAt: NOW.toISOString() },
    ],
  };
}

async function aStrategy(reportId: string): Promise<string> {
  const [row] = await db
    .insert(strategies)
    .values(strategyValues(reportId))
    .returning({ strategyId: strategies.strategyId });
  if (!row) throw new Error('strategy insert returned no row');
  return row.strategyId;
}

async function namedRows<T>(query: Promise<unknown>): Promise<T[]> {
  const result = (await query) as unknown as { rows: T[] };
  return result.rows;
}

describe('the tables and their shape', () => {
  it('creates the seven u3-brain tables', async () => {
    const rows = await namedRows<{ table_name: string }>(
      db.execute(
        sql`select table_name from information_schema.tables where table_schema = 'public'`,
      ),
    );
    const present = new Set(rows.map((row) => row.table_name));
    for (const table of [
      'research_report',
      'opportunity',
      'affiliate_candidate',
      'source',
      'strategy',
      'creative_brief',
      'decision_record',
    ]) {
      expect(present.has(table), `${table} is missing`).toBe(true);
    }
  });

  it('has every column the entities name', async () => {
    const rows = await namedRows<{ table_name: string; column_name: string }>(
      db.execute(
        sql`select table_name, column_name from information_schema.columns
            where table_schema = 'public'
              and table_name in ('research_report', 'opportunity', 'affiliate_candidate', 'source', 'strategy', 'creative_brief', 'decision_record')`,
      ),
    );
    const columns = new Map<string, Set<string>>();
    for (const row of rows) {
      const set = columns.get(row.table_name) ?? new Set<string>();
      set.add(row.column_name);
      columns.set(row.table_name, set);
    }

    const required: Record<string, string[]> = {
      research_report: [
        'report_id',
        'project_id',
        'niche',
        'status',
        'provider',
        'model',
        'contributors',
        'problems',
        'demand',
        'competitors',
        'trends',
        'gaps',
        'missing_sections',
        'failure_reason',
        'created_at',
      ],
      opportunity: ['opportunity_id', 'project_id', 'report_id', 'title', 'monetisation', 'evidence'],
      affiliate_candidate: [
        'candidate_id',
        'project_id',
        'report_id',
        'program',
        'commission',
        'payout_terms',
        'cookie_window_days',
        'source_url',
        'missing_notes',
      ],
      source: [
        'source_id',
        'project_id',
        'report_id',
        'claim_key',
        'url',
        'title',
        'accessed_at',
        'provider',
        'model',
        'excerpt',
        'reverified',
      ],
      strategy: [
        'strategy_id',
        'project_id',
        'report_id',
        'niche',
        'audience',
        'offer',
        'angle',
        'alternatives',
        'sources',
        'created_at',
      ],
      creative_brief: [
        'brief_id',
        'strategy_id',
        'project_id',
        'format',
        'objective',
        'key_message',
        'call_to_action',
        'must_include',
        'must_avoid',
      ],
      decision_record: [
        'decision_id',
        'project_id',
        'strategy_id',
        'state',
        'provider',
        'model',
        'objective',
        'hypothesis',
        'evidence',
        'expected',
        'actual',
        'evaluation',
        'next',
        'proposed_change',
        'created_at',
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
      'research_report_provider_pair_check',
      'research_report_missing_sections_valid_check',
      'research_report_incomplete_needs_missing_check',
      'research_report_non_incomplete_clean_check',
      'affiliate_candidate_cookie_window_days_check',
      'strategy_offer_shape_check',
      'strategy_alternatives_count_check',
      'strategy_sources_non_empty_check',
      'decision_record_provider_pair_check',
      'decision_record_proposed_change_shape_check',
    ]) {
      expect(present.has(name), `${name} is missing`).toBe(true);
    }
  });

  it('creates the indexes and unique keys on the declared query paths', async () => {
    const rows = await namedRows<{ indexname: string }>(
      db.execute(
        sql`select indexname from pg_indexes
            where schemaname = 'public'
              and tablename in ('research_report', 'opportunity', 'affiliate_candidate', 'source', 'strategy', 'creative_brief', 'decision_record')`,
      ),
    );
    const present = new Set(rows.map((row) => row.indexname));
    for (const name of [
      'research_report_project_created_idx',
      'opportunity_project_report_idx',
      'affiliate_candidate_project_report_idx',
      'source_project_report_idx',
      'strategy_project_report_idx',
      'strategy_project_created_idx',
      'strategy_report_unique',
      'creative_brief_project_strategy_idx',
      'creative_brief_strategy_unique',
      'decision_record_project_strategy_idx',
      'decision_record_project_created_idx',
    ]) {
      expect(present.has(name), `${name} is missing`).toBe(true);
    }
  });
});

describe('research_report provenance and status', () => {
  it('keeps provider and model null together or set together', async () => {
    await expect(
      db.insert(researchReports).values({ projectId, niche: 'n', provider: 'openai' }),
    ).rejects.toThrow();
    await expect(
      db.insert(researchReports).values({ projectId, niche: 'n', model: 'gpt-a' }),
    ).rejects.toThrow();

    const reportId = await aReport({ provider: 'openai', model: 'gpt-a' });
    const [row] = await db
      .select()
      .from(researchReports)
      .where(sql`${researchReports.reportId} = ${reportId}`);
    expect(row?.provider).toBe('openai');
    expect(row?.model).toBe('gpt-a');
  });

  it('refuses an Incomplete report with no missing sections or no reason', async () => {
    await expect(
      db.insert(researchReports).values({
        projectId,
        niche: 'n',
        status: 'Incomplete',
        missingSections: [],
        failureReason: 'provider unavailable',
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(researchReports).values({
        projectId,
        niche: 'n',
        status: 'Incomplete',
        missingSections: ['problems'],
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(researchReports).values({
        projectId,
        niche: 'n',
        status: 'Incomplete',
        missingSections: ['problems'],
        failureReason: '   ',
      }),
    ).rejects.toThrow();

    const reportId = await aReport({
      status: 'Incomplete',
      missingSections: ['problems', 'gaps'],
      failureReason: 'search budget exhausted',
    });
    const [row] = await db
      .select()
      .from(researchReports)
      .where(sql`${researchReports.reportId} = ${reportId}`);
    expect(row?.status).toBe('Incomplete');
    expect(row?.missingSections).toEqual(['problems', 'gaps']);
    expect(row?.failureReason).toBe('search budget exhausted');
  });

  it('refuses missing sections or a failure reason on Running, Complete and StrategyReady reports', async () => {
    for (const status of ['Running', 'Complete', 'StrategyReady'] as const) {
      await expect(
        db.insert(researchReports).values({
          projectId,
          niche: 'n',
          status,
          missingSections: ['problems'],
        }),
      ).rejects.toThrow();
      await expect(
        db.insert(researchReports).values({
          projectId,
          niche: 'n',
          status,
          failureReason: 'something failed',
        }),
      ).rejects.toThrow();
    }

    for (const status of ['Complete', 'StrategyReady'] as const) {
      const reportId = await aReport({ status });
      const [row] = await db
        .select()
        .from(researchReports)
        .where(sql`${researchReports.reportId} = ${reportId}`);
      expect(row?.missingSections).toEqual([]);
      expect(row?.failureReason).toBeNull();
    }
  });

  it('accepts only the five section names in missing_sections', async () => {
    const reportId = await aReport({
      status: 'Incomplete',
      missingSections: ['problems', 'demand', 'competitors', 'trends', 'gaps'],
      failureReason: 'provider unavailable',
    });
    const [row] = await db
      .select()
      .from(researchReports)
      .where(sql`${researchReports.reportId} = ${reportId}`);
    expect(row?.missingSections).toEqual([
      'problems',
      'demand',
      'competitors',
      'trends',
      'gaps',
    ]);

    const rejected = await refusal(
      db.execute(
        sql`insert into research_report (project_id, niche, status, missing_sections, failure_reason)
            values (${projectId}, 'n', 'Incomplete', '["pricing"]'::jsonb, 'provider unavailable')`,
      ),
    );
    expect(rejected).toMatch(/research_report_missing_sections_valid_check/i);

    await expect(
      db.execute(
        sql`insert into research_report (project_id, niche, status, missing_sections, failure_reason)
            values (${projectId}, 'n', 'Incomplete', '["problems","pricing"]'::jsonb, 'provider unavailable')`,
      ),
    ).rejects.toThrow();
  });

  it('allows the first null-to-pair set, then the trigger refuses changing or clearing it', async () => {
    const reportId = await aReport({ status: 'Running' });

    await db.execute(
      sql`update research_report set provider = 'openai', model = 'gpt-a' where report_id = ${reportId}`,
    );
    let [row] = await db
      .select()
      .from(researchReports)
      .where(sql`${researchReports.reportId} = ${reportId}`);
    expect(row?.provider).toBe('openai');
    expect(row?.model).toBe('gpt-a');

    const changed = await refusal(
      db.execute(
        sql`update research_report set provider = 'anthropic', model = 'claude-b' where report_id = ${reportId}`,
      ),
    );
    expect(changed).toMatch(/research_report_provider_set_once|set once/i);

    const cleared = await refusal(
      db.execute(
        sql`update research_report set provider = null, model = null where report_id = ${reportId}`,
      ),
    );
    expect(cleared).toMatch(/research_report_provider_set_once|set once/i);

    await expect(
      db.execute(sql`update research_report set model = null where report_id = ${reportId}`),
    ).rejects.toThrow();

    [row] = await db
      .select()
      .from(researchReports)
      .where(sql`${researchReports.reportId} = ${reportId}`);
    expect(row?.provider).toBe('openai');
    expect(row?.model).toBe('gpt-a');

    // The trigger guards only provider/model: a later status update still works.
    await db.execute(
      sql`update research_report set status = 'Complete' where report_id = ${reportId}`,
    );
    [row] = await db
      .select()
      .from(researchReports)
      .where(sql`${researchReports.reportId} = ${reportId}`);
    expect(row?.status).toBe('Complete');
    expect(row?.provider).toBe('openai');
    expect(row?.model).toBe('gpt-a');
  });
});

describe('relations and record shapes', () => {
  it('links research children to an existing report and stores affiliate terms as nullable with notes', async () => {
    await expect(
      db.insert(sources).values({
        projectId,
        reportId: randomUUID(),
        claimKey: 'demand-1',
        url: 'https://example.com/source',
        title: 'Example',
        accessedAt: NOW,
        provider: 'openai',
        model: 'gpt-a',
      }),
    ).rejects.toThrow();

    const reportId = await aReport({ status: 'Complete' });
    const [source] = await db
      .insert(sources)
      .values({
        projectId,
        reportId,
        claimKey: 'demand-1',
        url: 'https://example.com/source',
        title: 'Example',
        accessedAt: NOW,
        provider: 'openai',
        model: 'gpt-a',
      })
      .returning();
    expect(source?.provider).toBe('openai');
    expect(source?.model).toBe('gpt-a');
    expect(source?.reverified).toBe(true);

    await db.insert(opportunities).values({
      projectId,
      reportId,
      title: 'Opening',
      monetisation: 'affiliate',
      evidence: [{ sourceId: source?.sourceId }],
    });

    const [candidate] = await db
      .insert(affiliateCandidates)
      .values({
        projectId,
        reportId,
        program: 'Example Program',
        sourceUrl: 'https://example.com/program',
        missingNotes: { commission: 'not stated on the page' },
      })
      .returning();
    expect(candidate?.commission).toBeNull();
    expect(candidate?.payoutTerms).toBeNull();
    expect(candidate?.cookieWindowDays).toBeNull();
    expect(candidate?.missingNotes).toEqual({ commission: 'not stated on the page' });

    await expect(
      db.insert(affiliateCandidates).values({
        projectId,
        reportId,
        program: 'Bad window',
        sourceUrl: 'https://example.com/program',
        cookieWindowDays: -1,
      }),
    ).rejects.toThrow();
  });

  it('requires two alternatives and a source on strategy, and one strategy per report', async () => {
    const reportId = await aReport({ status: 'Complete' });

    await expect(
      db.insert(strategies).values({
        ...strategyValues(reportId),
        alternatives: [{ title: 'Only one', summary: 's', tradeoff: 't' }],
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(strategies).values({
        ...strategyValues(reportId),
        sources: [],
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(strategies).values({
        ...strategyValues(reportId),
        offer: { kind: 'own_product' as const, proposition: '' },
      }),
    ).rejects.toThrow();

    const strategyId = await aStrategy(reportId);
    await expect(db.insert(strategies).values(strategyValues(reportId))).rejects.toThrow();

    const [brief] = await db
      .insert(creativeBriefs)
      .values({
        strategyId,
        projectId,
        format: 'carousel',
        objective: 'Get saves',
        keyMessage: 'One page budget',
        callToAction: 'Save this',
        mustInclude: ['the template'],
        mustAvoid: ['guaranteed returns'],
      })
      .returning();
    expect(brief?.strategyId).toBe(strategyId);

    await expect(
      db.insert(creativeBriefs).values({
        strategyId,
        projectId,
        format: 'reel',
        objective: 'o',
        keyMessage: 'k',
        callToAction: 'c',
      }),
    ).rejects.toThrow();

    const reportTwo = await aReport({ status: 'Complete' });
    const strategyTwo = await aStrategy(reportTwo);
    await expect(
      db.execute(
        sql`insert into creative_brief (strategy_id, project_id, format, objective, key_message, call_to_action)
            values (${strategyTwo}, ${projectId}, 'story', 'o', 'k', 'c')`,
      ),
    ).rejects.toThrow();
  });

  it('stores a decision record with one shaped proposed change and its provider pair', async () => {
    const reportId = await aReport({ status: 'Complete' });
    const strategyId = await aStrategy(reportId);

    const [decision] = await db
      .insert(decisionRecords)
      .values({
        projectId,
        strategyId,
        objective: 'Raise saves',
        hypothesis: 'Hypothesis: a checklist format raises saves',
        expected: 'Saves rise within two weeks',
        provider: 'openai',
        model: 'gpt-a',
      })
      .returning();
    expect(decision?.state).toBe('Open');
    expect(decision?.proposedChange).toBeNull();

    await expect(
      db.insert(decisionRecords).values({
        projectId,
        strategyId,
        objective: 'o',
        hypothesis: 'h',
        expected: 'e',
        provider: 'openai',
      }),
    ).rejects.toThrow();

    const nicheChange = {
      scope: 'niche' as const,
      isNicheChange: true,
      current: 'Personal finance for salaried Indians',
      proposed: 'Freelance finance for designers',
      evidence: {
        decisionId: decision?.decisionId ?? randomUUID(),
        observed: 'low saves',
        expected: 'higher saves',
      },
    };
    const [nicheDecision] = await db
      .insert(decisionRecords)
      .values({
        projectId,
        strategyId,
        state: 'Proposed',
        objective: 'Try a narrower niche',
        hypothesis: 'Hypothesis: a narrower niche fits better',
        expected: 'More clicks',
        proposedChange: nicheChange,
      })
      .returning();
    expect(nicheDecision?.proposedChange?.isNicheChange).toBe(true);

    await expect(
      db.insert(decisionRecords).values({
        projectId,
        strategyId,
        objective: 'o',
        hypothesis: 'h',
        expected: 'e',
        proposedChange: { ...nicheChange, scope: 'niche', isNicheChange: false },
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(decisionRecords).values({
        projectId,
        strategyId,
        objective: 'o',
        hypothesis: 'h',
        expected: 'e',
        proposedChange: { ...nicheChange, scope: 'offer', isNicheChange: true },
      }),
    ).rejects.toThrow();

    await expect(
      db.execute(
        sql`insert into decision_record (project_id, strategy_id, state, objective, hypothesis, expected)
            values (${projectId}, ${strategyId}, 'Archived', 'o', 'h', 'e')`,
      ),
    ).rejects.toThrow();
  });
});
