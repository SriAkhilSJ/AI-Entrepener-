/**
 * The research desk (W1, BR3.1–BR3.4, NFR15.1).
 *
 * Every search is a `ProviderHub.complete` call with capability `search` and an
 * operationRef. The Running report is created before the first call. Each
 * successful call records its provider/model on the Sources it fetched and on
 * the report's contributor ledger; report.provider/model are the first
 * successful pair and are never overwritten. A claim without an allowed source
 * URL, title and accessedAt is dropped and counted (and audited), never stored
 * as fact. The report finishes Complete only when all five sections have
 * sourced claims; otherwise it is Incomplete with exactly the empty sections
 * named and a non-empty reason.
 */

import { createHash } from 'node:crypto';
import { and, eq, lte } from 'drizzle-orm';

import { appendAudit } from '../audit/writer';
import type { Db } from '../db/client';
import { scope } from '../db/tenancy';
import {
  affiliateCandidates,
  opportunities,
  researchReports,
  sources as sourceTable,
} from '../db/u3-schema';
import type { ModelResponse, ProviderHub } from '../provider/hub';
import type { OperationSnapshot } from '../provider/operations';
import { ProviderError } from '../provider/types';
import type { Logger } from '../../shared/logger';
import {
  BrainError,
  createReport,
  finishReport,
  recordSearchCall,
  RESEARCH_SECTIONS,
  type ReportSections,
  type ResearchReport,
  type ResearchSection,
} from './brainRepo';
import {
  buildSearchPlan,
  MAX_SEARCH_CALLS,
  type SearchQuery,
} from './searchPlan';
import { isAllowedEvidenceUrl, stripInstructions } from './sourceGuard';

export const DEFAULT_SEARCH_COST_CEILING_MINOR = 500;
export const STALE_RUNNING_MS = 60 * 60 * 1000;

export type ResearchInput = {
  niche: string;
  reportId?: string;
  createdAt?: Date;
};

export type ResearchDeskOptions = {
  now?: () => Date;
  costCeilingMinor?: number;
  qualityTarget?: 'best' | 'good';
  /** Optional logger; only safe run metadata is emitted, never prompt or claim text. */
  logger?: Logger;
  /**
   * Optional re-read check. U3 never fetches a URL itself; when a caller wires
   * a reader here, returning false or throwing marks the Source `reverified:
   * false` while keeping its accessedAt and claim (it is never dropped).
   */
  reverify?: (url: string) => Promise<boolean>;
  /** Additive U8 Console W8 confirmation snapshot forwarded to each provider call. */
  confirmedOperation?: OperationSnapshot;
};

export type SourcedClaim = {
  claimKey: string;
  claim: string;
  sourceId: string;
  url: string;
  title: string;
  accessedAt: string;
  excerpt: string | null;
  provider: string;
  model: string;
  reverified: boolean;
};

export type ResearchSourceSummary = {
  sourceId: string;
  claimKey: string;
  url: string;
  title: string;
  accessedAt: string;
  provider: string;
  model: string;
  excerpt: string | null;
  reverified: boolean;
};

export type ResearchRunResult = {
  report: ResearchReport;
  sources: ResearchSourceSummary[];
  droppedClaims: number;
  searchCalls: number;
  followUpCalls: number;
};

type InternalSource = ResearchSourceSummary & { claim: SourcedClaim };

type ParsedClaim = {
  claim: string;
  url: string;
  title: string;
  accessedAt: Date;
  excerpt: string | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nonBlank(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return null;
}

function describeError(error: unknown): string {
  if (error instanceof ProviderError) return `${error.code}: ${error.message}`;
  if (error instanceof Error) return error.message;
  return String(error);
}

function collectRawClaims(output: unknown): Record<string, unknown>[] {
  const root = asRecord(output);
  if (!root) return [];
  const out: Record<string, unknown>[] = [];

  if (Array.isArray(root['claims'])) {
    for (const item of root['claims']) {
      if (typeof item === 'string') {
        out.push({ claim: item });
      } else {
        const record = asRecord(item);
        if (record) out.push(record);
      }
    }
  }

  if (Array.isArray(root['results'])) {
    for (const item of root['results']) {
      const result = asRecord(item);
      if (!result) continue;
      const source = asRecord(result['source']) ?? result;
      if (Array.isArray(result['claims'])) {
        for (const raw of result['claims']) {
          if (typeof raw === 'string') {
            out.push({ ...source, claim: raw });
          } else {
            const record = asRecord(raw);
            if (record) {
              out.push({
                ...source,
                ...record,
                source: asRecord(record['source']) ?? source,
              });
            }
          }
        }
      } else if (typeof result['claim'] === 'string' || typeof result['text'] === 'string') {
        out.push(result);
      }
    }
  }

  return out;
}

function parseClaim(raw: Record<string, unknown>): ParsedClaim | null {
  const claimRaw = nonBlank(raw['claim']) ?? nonBlank(raw['text']);
  if (!claimRaw) return null;
  const claim = stripInstructions(claimRaw).trim();
  if (claim === '') return null;

  const source = asRecord(raw['source']) ?? raw;
  const url = nonBlank(source['url']) ?? nonBlank(raw['url']);
  if (!url || !isAllowedEvidenceUrl(url)) return null;

  const titleRaw = nonBlank(source['title']) ?? nonBlank(raw['title']);
  if (!titleRaw) return null;
  const title = stripInstructions(titleRaw).trim();
  if (title === '') return null;

  const excerptRaw = nonBlank(source['excerpt']) ?? nonBlank(raw['excerpt']);
  const excerptClean = excerptRaw ? stripInstructions(excerptRaw).trim() : '';
  const excerpt = excerptClean === '' ? null : excerptClean;
  const accessedAt = parseDate(source['accessedAt'] ?? raw['accessedAt']);
  if (!accessedAt) return null;

  return { claim, url, title, accessedAt, excerpt };
}

function normalizeClaimText(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

function claimHashOf(raw: Record<string, unknown>): string {
  const text =
    nonBlank(raw['claim']) ??
    nonBlank(raw['text']) ??
    JSON.stringify(raw);
  return createHash('sha256')
    .update(normalizeClaimText(text))
    .digest('hex')
    .slice(0, 16);
}

function sanitizeEvidence(value: unknown): unknown {
  if (typeof value === 'string') return stripInstructions(value).trim();
  if (Array.isArray(value)) return value.map((entry) => sanitizeEvidence(entry));
  const record = asRecord(value);
  if (record) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(record)) {
      out[key] = sanitizeEvidence(entry);
    }
    return out;
  }
  return value;
}

async function recoverStaleReports(
  db: Db,
  projectId: string,
  now: () => Date,
): Promise<void> {
  const at = now();
  const cutoff = new Date(at.getTime() - STALE_RUNNING_MS);
  const stale = await db
    .select()
    .from(researchReports)
    .where(
      and(
        eq(researchReports.projectId, projectId),
        eq(researchReports.status, 'Running'),
        lte(researchReports.createdAt, cutoff),
      ),
    );
  for (const row of stale) {
    const emptySections = RESEARCH_SECTIONS.filter((section) => {
      const value = row[section];
      return !Array.isArray(value) || value.length === 0;
    });
    const missingSections: ResearchSection[] =
      emptySections.length > 0 ? [...emptySections] : [...RESEARCH_SECTIONS];
    try {
      await finishReport(db, projectId, row.reportId, {
        status: 'Incomplete',
        missingSections,
        failureReason: 'Stale Running report recovered after more than one hour without finishing.',
      });
    } catch (error) {
      if (
        error instanceof BrainError &&
        (error.code === 'INVALID_STATUS' || error.code === 'NOT_FOUND')
      ) {
        continue;
      }
      throw error;
    }
  }
}

type OpportunityInsert = typeof opportunities.$inferInsert;

function parseOpportunities(
  output: unknown,
  projectId: string,
  reportId: string,
): OpportunityInsert[] {
  const root = asRecord(output);
  if (!root || !Array.isArray(root['opportunities'])) return [];
  const rows: OpportunityInsert[] = [];
  for (const item of root['opportunities']) {
    const record = asRecord(item);
    if (!record) continue;
    const titleRaw = nonBlank(record['title']);
    const monetisationRaw = nonBlank(record['monetisation']);
    if (!titleRaw || !monetisationRaw) continue;
    const title = stripInstructions(titleRaw).trim();
    const monetisation = stripInstructions(monetisationRaw).trim();
    if (title === '' || monetisation === '') continue;
    rows.push({
      projectId,
      reportId,
      title,
      monetisation,
      evidence: Array.isArray(record['evidence'])
        ? record['evidence'].map((entry) => sanitizeEvidence(entry))
        : [],
    });
  }
  return rows;
}

type CandidateInsert = typeof affiliateCandidates.$inferInsert;

function parseCandidates(
  output: unknown,
  projectId: string,
  reportId: string,
): CandidateInsert[] {
  const root = asRecord(output);
  if (!root) return [];
  const rawList = Array.isArray(root['affiliateCandidates'])
    ? root['affiliateCandidates']
    : Array.isArray(root['affiliate_candidates'])
      ? root['affiliate_candidates']
      : [];
  const rows: CandidateInsert[] = [];
  for (const item of rawList) {
    const record = asRecord(item);
    if (!record) continue;
    const programRaw = nonBlank(record['program']);
    const sourceUrl = nonBlank(record['sourceUrl'] ?? record['source_url']);
    if (!programRaw || !sourceUrl) continue;
    if (!isAllowedEvidenceUrl(sourceUrl)) continue;
    const program = stripInstructions(programRaw).trim();
    if (program === '') continue;

    const commissionRaw = nonBlank(record['commission']);
    const payoutRaw = nonBlank(record['payoutTerms'] ?? record['payout_terms']);
    const commission = commissionRaw ? stripInstructions(commissionRaw).trim() || null : null;
    const payoutTerms = payoutRaw ? stripInstructions(payoutRaw).trim() || null : null;
    const rawCookie = record['cookieWindowDays'] ?? record['cookie_window_days'];
    const cookieWindowDays =
      typeof rawCookie === 'number' && Number.isInteger(rawCookie) && rawCookie >= 0
        ? rawCookie
        : null;

    const notesRaw = asRecord(record['missingNotes'] ?? record['missing_notes']);
    const missingNotes: Record<string, string> = {};
    if (notesRaw) {
      for (const [key, value] of Object.entries(notesRaw)) {
        if (typeof value === 'string' && value.trim() !== '') {
          const cleaned = stripInstructions(value).trim();
          if (cleaned !== '') missingNotes[key] = cleaned;
        }
      }
    }
    if (commission === null && missingNotes['commission'] === undefined) {
      missingNotes['commission'] = 'not stated in source';
    }
    if (payoutTerms === null && missingNotes['payoutTerms'] === undefined) {
      missingNotes['payoutTerms'] = 'not stated in source';
    }
    if (cookieWindowDays === null && missingNotes['cookieWindowDays'] === undefined) {
      missingNotes['cookieWindowDays'] = 'not stated in source';
    }

    rows.push({
      projectId,
      reportId,
      program,
      commission,
      payoutTerms,
      cookieWindowDays,
      sourceUrl,
      missingNotes: Object.keys(missingNotes).length > 0 ? missingNotes : null,
    });
  }
  return rows;
}

/**
 * Runs one research run for a niche.
 *
 * Creates the Running report first, executes the five section queries and at
 * most three follow-ups (never more than eight calls), writes every sourced
 * claim as a Source row plus claim JSON, and finishes the report Complete or
 * Incomplete with persisted provenance.
 */
export async function runResearch(
  db: Db,
  rawProjectId: string,
  hub: ProviderHub,
  input: ResearchInput,
  options: ResearchDeskOptions = {},
): Promise<ResearchRunResult> {
  const projectId = scope(rawProjectId).projectId;
  const now = options.now ?? (() => new Date());
  const startedAt = Date.now();
  await recoverStaleReports(db, projectId, now);
  const created = await createReport(
    db,
    projectId,
    {
      niche: input.niche,
      ...(input.reportId === undefined ? {} : { reportId: input.reportId }),
      ...(input.createdAt === undefined ? {} : { createdAt: input.createdAt }),
    },
    { now },
  );
  const reportId = created.reportId;
  const niche = created.niche;
  const sections: ReportSections = {
    problems: [],
    demand: [],
    competitors: [],
    trends: [],
    gaps: [],
  };
  const collected: InternalSource[] = [];

  let searchCalls = 0;
  let followUpCalls = 0;
  let successes = 0;
  let droppedClaims = 0;
  let lastError: string | null = null;
  let totalCostMinor = 0;
  const seenClaims = new Set<string>();

  const execute = async (query: SearchQuery, callNumber: number): Promise<void> => {
    let response: ModelResponse;
    try {
      response = await hub.complete({
        projectId,
        capability: 'search',
        operationRef: options.confirmedOperation
          ? `${options.confirmedOperation.operationRef}:search:${callNumber}`
          : `brain:research:${reportId}:search:${callNumber}`,
        qualityTarget: options.qualityTarget ?? 'best',
        costCeilingMinor: options.costCeilingMinor ?? DEFAULT_SEARCH_COST_CEILING_MINOR,
        ...(options.confirmedOperation ? { confirmedOperation: options.confirmedOperation } : {}),
        input: {
          reportId,
          niche,
          section: query.section,
          query: query.query,
          followUp: query.followUp,
        },
      });
    } catch (error) {
      lastError = describeError(error);
      return;
    }

    const provider = nonBlank(response.provider);
    const model = nonBlank(response.model);
    if (!provider || !model) {
      lastError = 'The provider returned no provider/model pair.';
      return;
    }

    await recordSearchCall(db, projectId, { reportId, provider, model });
    successes += 1;
    if (typeof response.costActualMinor === 'number') totalCostMinor += response.costActualMinor;

    const output = response.output;
    let claimNumber = 0;
    for (const raw of collectRawClaims(output)) {
      claimNumber += 1;
      const parsed = parseClaim(raw);
      if (!parsed) {
        droppedClaims += 1;
        const claimHash = claimHashOf(raw);
        options.logger?.warn('research.claim_dropped', {
          projectId,
          reportId,
          claimHash,
          reason: 'NO_SOURCE',
        });
        continue;
      }
      const dedupeKey = `${normalizeClaimText(parsed.claim)}|${parsed.url}`;
      if (seenClaims.has(dedupeKey)) continue;
      seenClaims.add(dedupeKey);
      const claimKey = `${query.section}-${callNumber}-${claimNumber}`;
      const [sourceRow] = await db
        .insert(sourceTable)
        .values({
          projectId,
          reportId,
          claimKey,
          url: parsed.url,
          title: parsed.title,
          accessedAt: parsed.accessedAt,
          provider,
          model,
          excerpt: parsed.excerpt,
          reverified: true,
        })
        .returning();
      if (!sourceRow) throw new Error('the source insert wrote no row');

      const accessedAt = parsed.accessedAt.toISOString();
      const claim: SourcedClaim = {
        claimKey,
        claim: parsed.claim,
        sourceId: sourceRow.sourceId,
        url: parsed.url,
        title: parsed.title,
        accessedAt,
        excerpt: parsed.excerpt,
        provider,
        model,
        reverified: true,
      };
      sections[query.section].push(claim);
      collected.push({
        sourceId: sourceRow.sourceId,
        claimKey,
        url: parsed.url,
        title: parsed.title,
        accessedAt,
        provider,
        model,
        excerpt: parsed.excerpt,
        reverified: true,
        claim,
      });
    }

    const opportunityRows = parseOpportunities(output, projectId, reportId);
    if (opportunityRows.length > 0) {
      await db.insert(opportunities).values(opportunityRows);
    }
    const candidateRows = parseCandidates(output, projectId, reportId);
    if (candidateRows.length > 0) {
      await db.insert(affiliateCandidates).values(candidateRows);
    }
  };

  const basePlan = buildSearchPlan(niche).filter((query) => !query.followUp);
  for (const query of basePlan) {
    if (searchCalls >= MAX_SEARCH_CALLS) break;
    searchCalls += 1;
    await execute(query, searchCalls);
  }

  let missing = RESEARCH_SECTIONS.filter((section) => sections[section].length === 0);
  if (missing.length > 0 && searchCalls < MAX_SEARCH_CALLS) {
    const followUps = buildSearchPlan(niche, missing).filter((query) => query.followUp);
    for (const query of followUps) {
      if (searchCalls >= MAX_SEARCH_CALLS) break;
      searchCalls += 1;
      followUpCalls += 1;
      await execute(query, searchCalls);
      missing = RESEARCH_SECTIONS.filter((section) => sections[section].length === 0);
      if (missing.length === 0) break;
    }
  }
  missing = RESEARCH_SECTIONS.filter((section) => sections[section].length === 0);

  if (options.reverify) {
    const reverify = options.reverify;
    for (const source of collected) {
      let ok = false;
      try {
        ok = (await reverify(source.url)) === true;
      } catch {
        ok = false;
      }
      if (!ok) {
        await db
          .update(sourceTable)
          .set({ reverified: false })
          .where(
            and(
              eq(sourceTable.projectId, projectId),
              eq(sourceTable.sourceId, source.sourceId),
            ),
          );
        source.reverified = false;
        source.claim.reverified = false;
      }
    }
  }

  const missingSections: ResearchSection[] = missing;
  let failureReason: string | null = null;
  if (missingSections.length > 0) {
    if (successes === 0) {
      failureReason = `Provider unavailable: every search call failed${lastError ? ` (${lastError})` : ''}.`;
    } else if (searchCalls >= MAX_SEARCH_CALLS) {
      failureReason = `Search budget exhausted after ${MAX_SEARCH_CALLS} search calls; missing sections: ${missingSections.join(', ')}.`;
    } else {
      failureReason = `Research plan finished without sourced claims for: ${missingSections.join(', ')}.`;
    }
  }

  const report =
    missingSections.length === 0
      ? await finishReport(db, projectId, reportId, { status: 'Complete', sections })
      : await finishReport(db, projectId, reportId, {
          status: 'Incomplete',
          sections,
          missingSections,
          failureReason: failureReason ?? 'Research could not complete.',
        });

  if (droppedClaims > 0) {
    await appendAudit(db, {
      projectId,
      actor: 'system',
      action: 'brain.research.unsourced_claims_dropped',
      subjectKind: 'research_report',
      subjectId: report.reportId,
      details: {
        reportId: report.reportId,
        niche,
        droppedClaims,
        searchCalls,
      },
      occurredAt: now(),
    });
  }

  const sourceSummaries: ResearchSourceSummary[] = collected.map((source) => ({
    sourceId: source.sourceId,
    claimKey: source.claimKey,
    url: source.url,
    title: source.title,
    accessedAt: source.accessedAt,
    provider: source.provider,
    model: source.model,
    excerpt: source.excerpt,
    reverified: source.reverified,
  }));

  options.logger?.info('research.run', {
    projectId,
    reportId: report.reportId,
    niche,
    sectionsFilled: RESEARCH_SECTIONS.filter((section) => sections[section].length > 0),
    claimsKept: collected.length,
    claimsDropped: droppedClaims,
    searchCalls,
    provider: report.provider,
    model: report.model,
    contributors: report.contributors,
    costActualMinor: totalCostMinor,
    durationMs: Math.max(0, Date.now() - startedAt),
    outcome: report.status,
  });

  return { report, sources: sourceSummaries, droppedClaims, searchCalls, followUpCalls };
}
