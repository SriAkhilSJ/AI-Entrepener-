/**
 * Ask the Brain (W3, BR3.4, BR3.6, BR3.7, NFR13.2/13.3).
 *
 * Reads at most the three newest reports, the latest strategy, and metrics
 * through C7 MetricsPort for a rolling seven-day range. One reasoning call
 * through ProviderHub drafts the answer; the deterministic grounding check
 * runs before anything is returned. A refused answer writes a
 * `brain.answer_refused` audit entry and no DecisionRecord. A returned answer
 * writes a DecisionRecord carrying the provider and model that answered.
 */

import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';

import type { Logger } from '../../shared/logger';
import { appendAudit } from '../audit/writer';
import type { Db } from '../db/client';
import { scope, type ProjectId } from '../db/tenancy';
import { sources as sourceTable } from '../db/u3-schema';
import type { ProviderHub } from '../provider/hub';
import { BrainError, listReports, type ResearchReport } from './brainRepo';
import {
  createDecision,
  type DecisionRecord,
} from './decisionStore';
import {
  checkGrounding,
  GROUNDING_REFUSAL_CODE,
  type GroundingMetrics,
  type GroundingSource,
} from './grounding';
import {
  unmeasuredMetricsPort,
  type MetricsPort,
  type MetricsRange,
  type MetricsView,
} from './metricsPort';
import { latestStrategy, type StrategyOutput } from './strategyMaker';

export const DEFAULT_ASK_COST_CEILING_MINOR = 1000;
export const METRICS_TIMEOUT_MS = 5000;
export const METRICS_WINDOW_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export type BrainAskInput = {
  question: string;
};

export type BrainAskDecisionOverrides = {
  objective?: string;
  hypothesis?: string;
  evidence?: unknown[];
  expected?: string;
};

export type BrainAskOptions = {
  metricsPort?: MetricsPort;
  now?: () => Date;
  costCeilingMinor?: number;
  qualityTarget?: 'best' | 'good';
  metricsTimeoutMs?: number;
  decision?: BrainAskDecisionOverrides;
  /** Optional logger; only safe metadata is emitted, never question or answer text. */
  logger?: Logger;
};

export type MetricsState = 'measured' | 'not_measured' | 'unavailable';

export type BrainAskResult = {
  ok: boolean;
  answer: string;
  refused: boolean;
  refusalCode: typeof GROUNDING_REFUSAL_CODE | null;
  reasons: string[];
  sources: GroundingSource[];
  provider: string;
  model: string;
  decision: DecisionRecord | null;
  metricsState: MetricsState;
  reportsRead: number;
  range: MetricsRange;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nonBlank(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function isMetricsView(value: unknown): value is MetricsView {
  const record = asRecord(value);
  if (!record) return false;
  return (
    typeof record['asOf'] === 'string' &&
    typeof record['measured'] === 'boolean' &&
    asRecord(record['totals']) !== null &&
    Array.isArray(record['daily'])
  );
}

async function readMetricsWithTimeout(
  port: MetricsPort,
  projectId: ProjectId,
  range: MetricsRange,
  timeoutMs: number,
): Promise<MetricsView> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      port.readMetrics(projectId, range),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('metrics read timed out')), timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function extractAnswer(output: unknown): string {
  if (typeof output === 'string') return output;
  const record = asRecord(output);
  if (!record) return '';
  const answer = record['answer'] ?? record['text'];
  return typeof answer === 'string' ? answer : '';
}

function reportForPrompt(report: ResearchReport) {
  return {
    reportId: report.reportId,
    niche: report.niche,
    status: report.status,
    provider: report.provider,
    model: report.model,
    contributors: report.contributors,
    problems: report.problems,
    demand: report.demand,
    competitors: report.competitors,
    trends: report.trends,
    gaps: report.gaps,
    missingSections: report.missingSections,
    failureReason: report.failureReason,
    createdAt: report.createdAt,
  };
}

function strategyForPrompt(strategy: StrategyOutput) {
  return {
    strategyId: strategy.strategyId,
    niche: strategy.niche,
    audience: strategy.audience,
    offer: strategy.offer,
    angle: strategy.angle,
    alternatives: strategy.alternatives,
    sources: strategy.sources,
    createdAt: strategy.createdAt,
  };
}

export async function askBrain(
  db: Db,
  rawProjectId: string,
  hub: ProviderHub,
  input: BrainAskInput,
  options: BrainAskOptions = {},
): Promise<BrainAskResult> {
  const projectId = scope(rawProjectId).projectId;
  const now = options.now ?? (() => new Date());
  const startedAt = Date.now();
  const question = nonBlank(input.question);
  if (!question) {
    throw new BrainError('INVALID_INPUT', 'question is required.', { field: 'question' });
  }

  // At most the three newest reports, latest first.
  const reports = await listReports(db, projectId, { limit: 3 });
  const strategy = await latestStrategy(db, projectId);
  if (!strategy) {
    throw new BrainError('NOT_FOUND', 'No strategy exists for this project yet.');
  }

  const at = now();
  const to = at.toISOString();
  const from = new Date(at.getTime() - METRICS_WINDOW_DAYS * DAY_MS).toISOString();
  const range: MetricsRange = { from, to };
  const port = options.metricsPort ?? unmeasuredMetricsPort(now);

  let metricsState: MetricsState;
  let metricsInput: GroundingMetrics;
  let metricsView: MetricsView | null = null;
  try {
    const view = await readMetricsWithTimeout(
      port,
      projectId,
      range,
      options.metricsTimeoutMs ?? METRICS_TIMEOUT_MS,
    );
    if (!isMetricsView(view)) {
      metricsState = 'unavailable';
      metricsInput = { error: new Error('metrics port returned an invalid view') };
    } else {
      metricsView = view;
      metricsState = view.measured ? 'measured' : 'not_measured';
      metricsInput = view;
    }
  } catch (error) {
    metricsState = 'unavailable';
    metricsView = null;
    metricsInput = error instanceof Error ? error : { error };
  }

  // Evidence sources come only from U3's Source table for the reports read,
  // plus the latest strategy's own C8 sources (which were derived from them).
  const reportIds = reports.map((report) => report.reportId);
  const sourceRows =
    reportIds.length === 0
      ? []
      : await db
          .select()
          .from(sourceTable)
          .where(
            and(eq(sourceTable.projectId, projectId), inArray(sourceTable.reportId, reportIds)),
          );
  const groundingSources: GroundingSource[] = [];
  const seenUrls = new Set<string>();
  for (const row of sourceRows) {
    if (seenUrls.has(row.url)) continue;
    seenUrls.add(row.url);
    groundingSources.push({
      sourceId: row.sourceId,
      url: row.url,
      title: row.title,
      accessedAt: new Date(row.accessedAt).toISOString(),
    });
  }
  for (let index = 0; index < strategy.sources.length; index += 1) {
    const source = strategy.sources[index];
    if (!source || seenUrls.has(source.url)) continue;
    seenUrls.add(source.url);
    groundingSources.push({
      sourceId: `strategy-source-${index + 1}`,
      url: source.url,
      title: source.title,
      accessedAt: source.accessedAt,
    });
  }

  const metricsForPrompt =
    metricsState === 'measured' && metricsView
      ? metricsView
      : {
          measured: false,
          ...(metricsState === 'unavailable' ? { unavailable: true } : {}),
        };

  const response = await hub.complete({
    projectId,
    capability: 'reasoning',
    operationRef: `brain:ask:${projectId}:${randomUUID()}`,
    qualityTarget: options.qualityTarget ?? 'best',
    costCeilingMinor: options.costCeilingMinor ?? DEFAULT_ASK_COST_CEILING_MINOR,
    input: {
      question,
      strategy: strategyForPrompt(strategy),
      reports: reports.map(reportForPrompt),
      sources: groundingSources,
      metrics: metricsForPrompt,
      range,
    },
  });

  const provider = nonBlank(response.provider);
  const model = nonBlank(response.model);
  if (!provider || !model) {
    throw new BrainError('INVALID_INPUT', 'The reasoning hub returned no provider/model pair.');
  }

  const draft = extractAnswer(response.output);
  const grounded = checkGrounding(draft, groundingSources, metricsInput);

  if (grounded.refused) {
    await appendAudit(db, {
      projectId,
      actor: 'system',
      action: 'brain.answer_refused',
      subjectKind: 'project',
      subjectId: projectId,
      details: {
        reasons: grounded.reasons,
        provider,
        model,
        reportsRead: reports.length,
      },
      occurredAt: at,
    });
    const refusedCost =
      typeof response.costActualMinor === 'number' ? response.costActualMinor : 0;
    options.logger?.warn('brain.answer_refused', {
      projectId,
      grounded: false,
      reasons: grounded.reasons,
      sourcesCited: 0,
      provider,
      model,
      durationMs: Math.max(0, Date.now() - startedAt),
      costActualMinor: refusedCost,
    });
    return {
      ok: false,
      answer: grounded.rewritten,
      refused: true,
      refusalCode: GROUNDING_REFUSAL_CODE,
      reasons: grounded.reasons,
      sources: groundingSources,
      provider,
      model,
      decision: null,
      metricsState,
      reportsRead: reports.length,
      range,
    };
  }

  const overrides = options.decision ?? {};
  const sourcesEvidence = groundingSources.map((source) => ({
    sourceId: source.sourceId,
    url: source.url,
    title: source.title,
    accessedAt: source.accessedAt,
  }));
  const decision = await createDecision(
    db,
    projectId,
    {
      strategyId: strategy.strategyId,
      state: 'Open',
      provider,
      model,
      objective: nonBlank(overrides.objective) ?? `Owner question: ${question}`,
      hypothesis:
        nonBlank(overrides.hypothesis) ??
        'Hypothesis: this answer follows from the recorded research and measured figures.',
      evidence: overrides.evidence ?? sourcesEvidence,
      expected:
        nonBlank(overrides.expected) ??
        'A grounded answer with sources and no unsourced figures.',
    },
    { now },
  );

  const answerCost =
    typeof response.costActualMinor === 'number' ? response.costActualMinor : 0;
  const citedText = grounded.rewritten.toLowerCase();
  const sourcesCited = groundingSources.filter((source) => {
    const url = source.url.toLowerCase();
    if (citedText.includes(url)) return true;
    for (const id of [source.sourceId, source.id]) {
      if (typeof id === 'string' && id.trim() !== '' && citedText.includes(id.toLowerCase())) {
        return true;
      }
    }
    return false;
  }).length;
  options.logger?.info('brain.answer', {
    projectId,
    grounded: true,
    sourcesCited,
    provider,
    model,
    durationMs: Math.max(0, Date.now() - startedAt),
    costActualMinor: answerCost,
  });

  return {
    ok: grounded.ok,
    answer: grounded.rewritten,
    refused: false,
    refusalCode: null,
    reasons: grounded.reasons,
    sources: groundingSources,
    provider,
    model,
    decision,
    metricsState,
    reportsRead: reports.length,
    range,
  };
}
