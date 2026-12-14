/**
 * Strategy and creative brief maker (W2, BR3.4, BR3.5, C8).
 *
 * From a Complete report and its fetched sources, one reasoning hub call
 * proposes at least two alternatives with trade-offs. The chosen strategy and
 * its C8-shaped creative brief are stored, and the report moves to
 * StrategyReady. The brief always names its strategyId, and model-invented
 * source URLs are never stored: the strategy's sources come only from the
 * report's fetched Source rows.
 */

import { and, desc, eq } from 'drizzle-orm';

import type { Db } from '../db/client';
import { transaction } from '../db/client';
import {
  creativeBriefs,
  researchReports,
  sources as sourceTable,
  strategies,
  type CreativeBriefRow,
  type StrategyRow,
} from '../db/u3-schema';
import { scope } from '../db/tenancy';
import type { ProviderHub } from '../provider/hub';
import { BrainError, requireReport, type ResearchReport } from './brainRepo';
import { isAllowedEvidenceUrl } from './sourceGuard';

export const DEFAULT_REASONING_COST_CEILING_MINOR = 1000;

export type StrategyMakerOptions = {
  now?: () => Date;
  costCeilingMinor?: number;
  qualityTarget?: 'best' | 'good';
};

export type StrategyOffer = {
  kind: 'affiliate' | 'own_product' | 'content';
  proposition: string;
};

export type StrategyAlternative = {
  title: string;
  summary: string;
  tradeoff: string;
};

export type StrategySource = {
  url: string;
  title: string;
  accessedAt: string;
};

export type StrategyOutput = {
  strategyId: string;
  projectId: string;
  reportId: string;
  niche: string;
  audience: string;
  offer: StrategyOffer;
  angle: string;
  alternatives: StrategyAlternative[];
  sources: StrategySource[];
  createdAt: string;
};

export type CreativeBriefFormatValue = 'single_image' | 'carousel' | 'reel';

export type CreativeBriefOutput = {
  briefId: string;
  strategyId: string;
  projectId: string;
  format: CreativeBriefFormatValue;
  objective: string;
  keyMessage: string;
  callToAction: string;
  mustInclude: string[];
  mustAvoid: string[];
};

export type StrategyResult = {
  report: ResearchReport;
  strategy: StrategyOutput;
  brief: CreativeBriefOutput;
  provider: string;
  model: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nonBlank(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry === 'string' && entry.trim() !== '') out.push(entry.trim());
  }
  return out;
}

function offerFromRow(row: StrategyRow): StrategyOffer {
  return { kind: row.offer.kind, proposition: row.offer.proposition };
}

function strategyOutput(row: StrategyRow): StrategyOutput {
  return {
    strategyId: row.strategyId,
    projectId: row.projectId,
    reportId: row.reportId,
    niche: row.niche,
    audience: row.audience,
    offer: offerFromRow(row),
    angle: row.angle,
    alternatives: Array.isArray(row.alternatives) ? row.alternatives.map((entry) => ({ ...entry })) : [],
    sources: Array.isArray(row.sources) ? row.sources.map((entry) => ({ ...entry })) : [],
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

/** Reads the project's latest strategy, or null when none exists yet. */
export async function latestStrategy(
  db: Db,
  rawProjectId: string,
): Promise<StrategyOutput | null> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await db
    .select()
    .from(strategies)
    .where(eq(strategies.projectId, projectId))
    .orderBy(desc(strategies.createdAt), desc(strategies.strategyId))
    .limit(1);
  return row ? strategyOutput(row) : null;
}

function briefOutput(row: CreativeBriefRow): CreativeBriefOutput {
  return {
    briefId: row.briefId,
    strategyId: row.strategyId,
    projectId: row.projectId,
    format: row.format,
    objective: row.objective,
    keyMessage: row.keyMessage,
    callToAction: row.callToAction,
    mustInclude: stringArray(row.mustInclude),
    mustAvoid: stringArray(row.mustAvoid),
  };
}

/**
 * Creates the strategy and creative brief for one Complete report, then marks
 * the report StrategyReady.
 */
export async function createStrategy(
  db: Db,
  rawProjectId: string,
  hub: ProviderHub,
  reportId: string,
  options: StrategyMakerOptions = {},
): Promise<StrategyResult> {
  const projectId = scope(rawProjectId).projectId;
  const now = options.now ?? (() => new Date());
  const report = await requireReport(db, projectId, reportId);
  if (report.status !== 'Complete') {
    throw new BrainError(
      'INVALID_STATUS',
      'A strategy can only be created from a Complete research report.',
      { field: 'status' },
    );
  }

  const fetchedSources = await db
    .select()
    .from(sourceTable)
    .where(and(eq(sourceTable.projectId, projectId), eq(sourceTable.reportId, reportId)));

  const strategySources: StrategySource[] = [];
  const seenUrls = new Set<string>();
  const ordered = [...fetchedSources].sort((a, b) => a.claimKey.localeCompare(b.claimKey));
  for (const row of ordered) {
    if (!isAllowedEvidenceUrl(row.url)) continue;
    if (seenUrls.has(row.url)) continue;
    seenUrls.add(row.url);
    strategySources.push({
      url: row.url,
      title: row.title,
      accessedAt: new Date(row.accessedAt).toISOString(),
    });
  }
  if (strategySources.length === 0) {
    throw new BrainError('INVALID_INPUT', 'A strategy needs at least one fetched source.', {
      field: 'sources',
    });
  }

  const response = await hub.complete({
    projectId,
    capability: 'reasoning',
    operationRef: `brain:strategy:${reportId}:reasoning`,
    qualityTarget: options.qualityTarget ?? 'best',
    costCeilingMinor: options.costCeilingMinor ?? DEFAULT_REASONING_COST_CEILING_MINOR,
    input: {
      reportId,
      niche: report.niche,
      report: {
        problems: report.problems,
        demand: report.demand,
        competitors: report.competitors,
        trends: report.trends,
        gaps: report.gaps,
      },
      sources: strategySources,
    },
  });

  const provider = nonBlank(response.provider);
  const model = nonBlank(response.model);
  if (!provider || !model) {
    throw new BrainError('INVALID_INPUT', 'The reasoning hub returned no provider/model pair.');
  }

  const output = asRecord(response.output);
  if (!output) {
    throw new BrainError('INVALID_INPUT', 'The reasoning hub returned no strategy.');
  }

  const rawAlternatives = output['alternatives'];
  if (!Array.isArray(rawAlternatives) || rawAlternatives.length < 2) {
    throw new BrainError('INVALID_INPUT', 'A strategy needs at least two alternatives with trade-offs.', {
      field: 'alternatives',
    });
  }
  const alternatives: StrategyAlternative[] = rawAlternatives.map((item) => {
    const record = asRecord(item);
    const title = nonBlank(record?.['title']);
    const summary = nonBlank(record?.['summary']);
    const tradeoff = nonBlank(record?.['tradeoff']);
    if (!title || !summary || !tradeoff) {
      throw new BrainError(
        'INVALID_INPUT',
        'Each alternative needs a title, summary and trade-off.',
        { field: 'alternatives' },
      );
    }
    return { title, summary, tradeoff };
  });

  const offerRecord = asRecord(output['offer']);
  const offerKind = offerRecord?.['kind'];
  if (offerKind !== 'affiliate' && offerKind !== 'own_product' && offerKind !== 'content') {
    throw new BrainError('INVALID_INPUT', 'offer.kind must be affiliate, own_product or content.', {
      field: 'offer',
    });
  }
  const proposition = nonBlank(offerRecord?.['proposition']);
  if (!proposition) {
    throw new BrainError('INVALID_INPUT', 'offer.proposition is required.', { field: 'offer' });
  }
  const offer: StrategyOffer = { kind: offerKind, proposition };

  const audience = nonBlank(output['audience']);
  if (!audience) {
    throw new BrainError('INVALID_INPUT', 'audience is required.', { field: 'audience' });
  }
  const angle = nonBlank(output['angle']);
  if (!angle) {
    throw new BrainError('INVALID_INPUT', 'angle is required.', { field: 'angle' });
  }
  const niche = nonBlank(output['niche']) ?? report.niche;

  const briefRecord = asRecord(output['brief']);
  let format: CreativeBriefFormatValue = 'single_image';
  if (briefRecord?.['format'] !== undefined) {
    const rawFormat = briefRecord['format'];
    if (rawFormat !== 'single_image' && rawFormat !== 'carousel' && rawFormat !== 'reel') {
      throw new BrainError('INVALID_INPUT', 'brief.format must be single_image, carousel or reel.', {
        field: 'brief',
      });
    }
    format = rawFormat;
  }
  const objective =
    nonBlank(briefRecord?.['objective']) ?? `Promote the strategy for "${niche}" to ${audience}.`;
  const keyMessage = nonBlank(briefRecord?.['keyMessage']) ?? proposition;
  const callToAction = nonBlank(briefRecord?.['callToAction']) ?? `Learn more about ${niche}.`;
  const mustInclude = stringArray(briefRecord?.['mustInclude'] ?? briefRecord?.['must_include']);
  const mustAvoid = stringArray(briefRecord?.['mustAvoid'] ?? briefRecord?.['must_avoid']);

  const created = await transaction(async (tx) => {
    const [reportRow] = await tx
      .select()
      .from(researchReports)
      .where(and(eq(researchReports.projectId, projectId), eq(researchReports.reportId, reportId)))
      .for('update')
      .limit(1);
    if (!reportRow) {
      throw new BrainError('NOT_FOUND', 'That research report was not found.');
    }
    if (reportRow.status !== 'Complete') {
      throw new BrainError(
        'INVALID_STATUS',
        'A strategy can only be created from a Complete research report.',
        { field: 'status' },
      );
    }

    const [strategyRow] = await tx
      .insert(strategies)
      .values({
        projectId,
        reportId,
        niche,
        audience,
        offer,
        angle,
        alternatives,
        sources: strategySources,
        createdAt: now(),
      })
      .returning();
    if (!strategyRow) throw new Error('the strategy insert wrote no row');

    const [briefRow] = await tx
      .insert(creativeBriefs)
      .values({
        strategyId: strategyRow.strategyId,
        projectId,
        format,
        objective,
        keyMessage,
        callToAction,
        mustInclude,
        mustAvoid,
      })
      .returning();
    if (!briefRow) throw new Error('the creative brief insert wrote no row');

    const [updatedReport] = await tx
      .update(researchReports)
      .set({ status: 'StrategyReady' })
      .where(and(eq(researchReports.projectId, projectId), eq(researchReports.reportId, reportId)))
      .returning();
    if (!updatedReport) throw new Error('the research report update wrote no row');

    return { strategyRow, briefRow };
  }, db);

  const updatedReport = await requireReport(db, projectId, reportId);
  return {
    report: updatedReport,
    strategy: strategyOutput(created.strategyRow),
    brief: briefOutput(created.briefRow),
    provider,
    model,
  };
}
