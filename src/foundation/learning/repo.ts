/**
 * The u7-learning repository over the seven `learning_*` tables.
 *
 * Every read and write is project-scoped through `scope(projectId)`. A record
 * that belongs to another project is `NOT_FOUND`. There is no delete operation
 * for facts, playbook entries, evidence, analyses, plan changes or experiments:
 * history is preserved forever. Facts and playbook evidence are append-only.
 * Mutating state rows is state-conditional so a terminal row cannot be
 * overwritten.
 *
 * Cross-unit access happens only through typed ports in other modules:
 * U1 audit via `appendLearningAudit`, U3/U4/U1 in the domain services. This
 * module touches only `learning_*` tables.
 */

import { and, asc, eq, gt, or, sql } from 'drizzle-orm';

import { appendAudit, type AuditEntryInput } from '../audit/writer';
import type { Db, Tx } from '../db/client';
import type { AuditActor } from '../db/schema';
import { scope } from '../db/tenancy';
import {
  learningExperiments,
  learningMetricDaily,
  learningMetricFacts,
  learningPlanChanges,
  learningPlaybookEntries,
  learningPlaybookEvidence,
  learningWeeklyAnalyses,
  type LearningAnalysisState,
  type LearningConfidence,
  type LearningEvidenceOutcome,
  type LearningExperimentRow,
  type LearningExperimentState,
  type LearningFactKind,
  type LearningGate,
  type LearningMetricDailyRow,
  type LearningMetricFactRow,
  type LearningPatternKind,
  type LearningPlanChangeRow,
  type LearningPlanEvidence,
  type LearningPlanScope,
  type LearningPlanState,
  type LearningPlaybookEntryRow,
  type LearningPlaybookEvidenceRow,
  type LearningPlaybookState,
  type LearningWeeklyAnalysisRow,
} from '../db/u7-schema';
import { LearningError } from './errors';

type Handle = Db | Tx;

export const MAX_PAGE_LIMIT = 50;
export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_SAFE_COUNTER = 9007199254740991;

/* -------------------------------------------------------------------------- *
 * Public shapes.
 * -------------------------------------------------------------------------- */

export type PlaybookEvidenceView = {
  evidenceId: string;
  analysisId: string | null;
  experimentId: string | null;
  planChangeId: string | null;
  decisionId: string | null;
  observed: string;
  expected: string;
  outcome: LearningEvidenceOutcome | null;
  recordedAt: string;
};

export type PlaybookEntryView = {
  entryId: string;
  projectId: string;
  patternKey: string;
  kind: LearningPatternKind;
  gate: LearningGate | null;
  pattern: string;
  evidence: PlaybookEvidenceView[];
  confidence: LearningConfidence;
  state: LearningPlaybookState;
  retiredAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type WeeklyAnalysisView = {
  analysisId: string;
  projectId: string;
  weekKey: string;
  windowStart: string;
  windowEnd: string;
  state: LearningAnalysisState;
  weakestGate: LearningGate | null;
  gateNumbers: Record<string, unknown>;
  patternSummary: string | null;
  proposedPlanChangeId: string | null;
  experimentId: string | null;
  ownerInputRequired: boolean;
  ownerQuestion: string | null;
  ownerAnswer: string | null;
  answeredAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PlanChangeView = {
  planChangeId: string;
  projectId: string;
  scope: LearningPlanScope;
  decisionId: string;
  current: string;
  proposed: string;
  evidence: LearningPlanEvidence;
  attempt: number;
  state: LearningPlanState;
  reviewItemId: string;
  approvalId: string | null;
  contentHash: string;
  version: number;
  appliedAt: string | null;
  evaluatedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ExperimentView = {
  experimentId: string;
  projectId: string;
  planChangeId: string;
  analysisId: string;
  hypothesis: string;
  gate: LearningGate;
  baselineValue: number;
  targetValue: number;
  status: LearningExperimentState;
  startedAt: string | null;
  evaluatedAt: string | null;
  resultValue: number | null;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Page<T> = { items: T[]; nextCursor: string | null };

/* -------------------------------------------------------------------------- *
 * Row mapping.
 * -------------------------------------------------------------------------- */

function iso(date: Date): string {
  return date.toISOString();
}

function optionalIso(date: Date | null): string | null {
  return date === null ? null : iso(date);
}

export function metricFactFromRow(row: LearningMetricFactRow): {
  projectId: string;
  factId: string;
  kind: LearningFactKind;
  occurredAt: string;
  payload: Record<string, unknown>;
  recordedAt: string;
} {
  return {
    projectId: row.projectId,
    factId: row.factId,
    kind: row.kind,
    occurredAt: iso(row.occurredAt),
    payload: row.payload ?? {},
    recordedAt: iso(row.recordedAt),
  };
}

export function playbookEvidenceFromRow(row: LearningPlaybookEvidenceRow): PlaybookEvidenceView {
  return {
    evidenceId: row.evidenceId,
    analysisId: row.analysisId,
    experimentId: row.experimentId,
    planChangeId: row.planChangeId,
    decisionId: row.decisionId,
    observed: row.observed,
    expected: row.expected,
    outcome: row.outcome,
    recordedAt: iso(row.recordedAt),
  };
}

export function playbookEntryFromRow(
  row: LearningPlaybookEntryRow,
  evidence: LearningPlaybookEvidenceRow[] = [],
): PlaybookEntryView {
  return {
    entryId: row.entryId,
    projectId: row.projectId,
    patternKey: row.patternKey,
    kind: row.kind,
    gate: row.gate,
    pattern: row.pattern,
    evidence: evidence.map(playbookEvidenceFromRow),
    confidence: row.confidence,
    state: row.state,
    retiredAt: optionalIso(row.retiredAt),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export function weeklyAnalysisFromRow(row: LearningWeeklyAnalysisRow): WeeklyAnalysisView {
  return {
    analysisId: row.analysisId,
    projectId: row.projectId,
    weekKey: row.weekKey,
    windowStart: iso(row.windowStart),
    windowEnd: iso(row.windowEnd),
    state: row.state,
    weakestGate: row.weakestGate,
    gateNumbers: row.gateNumbers ?? {},
    patternSummary: row.patternSummary,
    proposedPlanChangeId: row.proposedPlanChangeId,
    experimentId: row.experimentId,
    ownerInputRequired: row.ownerInputRequired,
    ownerQuestion: row.ownerQuestion,
    ownerAnswer: row.ownerAnswer,
    answeredAt: optionalIso(row.answeredAt),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export function planChangeFromRow(row: LearningPlanChangeRow): PlanChangeView {
  return {
    planChangeId: row.planChangeId,
    projectId: row.projectId,
    scope: row.scope,
    decisionId: row.decisionId,
    current: row.current,
    proposed: row.proposed,
    evidence: row.evidence,
    attempt: row.attempt,
    state: row.state,
    reviewItemId: row.reviewItemId,
    approvalId: row.approvalId,
    contentHash: row.contentHash,
    version: row.version,
    appliedAt: optionalIso(row.appliedAt),
    evaluatedAt: optionalIso(row.evaluatedAt),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export function experimentFromRow(row: LearningExperimentRow): ExperimentView {
  return {
    experimentId: row.experimentId,
    projectId: row.projectId,
    planChangeId: row.planChangeId,
    analysisId: row.analysisId,
    hypothesis: row.hypothesis,
    gate: row.gate,
    baselineValue: row.baselineValue,
    targetValue: row.targetValue,
    status: row.status,
    startedAt: optionalIso(row.startedAt),
    evaluatedAt: optionalIso(row.evaluatedAt),
    resultValue: row.resultValue,
    failureReason: row.failureReason,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

/* -------------------------------------------------------------------------- *
 * Audit.
 * -------------------------------------------------------------------------- */

export type LearningAuditInput = {
  projectId: string | null;
  actor: AuditActor;
  action: string;
  subjectKind: string;
  subjectId: string;
  details?: Record<string, unknown>;
  occurredAt: Date;
};

/** Appends one U1 C2 audit entry in the exact shape; `reasonCode` lives in details. */
export async function appendLearningAudit(handle: Handle, entry: LearningAuditInput): Promise<string> {
  const input: AuditEntryInput = {
    projectId: entry.projectId === null ? null : scope(entry.projectId).projectId,
    actor: entry.actor,
    action: entry.action,
    subjectKind: entry.subjectKind,
    subjectId: entry.subjectId,
    details: entry.details,
    occurredAt: entry.occurredAt,
  };
  return appendAudit(handle as Db, input);
}

/* -------------------------------------------------------------------------- *
 * Keyset cursor helpers.
 * -------------------------------------------------------------------------- */

function encodeCursor(primaryIso: string, id: string): string {
  return Buffer.from(JSON.stringify({ at: primaryIso, id }), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { at: Date; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('shape');
    }
    const record = parsed as Record<string, unknown>;
    const rawAt = record['at'];
    const id = record['id'];
    if (typeof rawAt !== 'string' || typeof id !== 'string' || id.trim() === '') {
      throw new Error('shape');
    }
    const at = new Date(rawAt);
    if (Number.isNaN(at.getTime())) throw new Error('date');
    return { at, id };
  } catch {
    throw new LearningError('INVALID_INPUT', 'cursor is not valid.', { field: 'cursor' });
  }
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_PAGE_LIMIT;
  return Math.min(MAX_PAGE_LIMIT, Math.max(1, Math.trunc(limit)));
}

/* -------------------------------------------------------------------------- *
 * MetricFact / MetricDailyRollup.
 * -------------------------------------------------------------------------- */

export async function getMetricFact(
  db: Handle,
  rawProjectId: string,
  factId: string,
): Promise<LearningMetricFactRow | null> {
  const guard = scope(rawProjectId);
  const [row] = await db
    .select()
    .from(learningMetricFacts)
    .where(and(guard.where(learningMetricFacts), eq(learningMetricFacts.factId, factId)))
    .limit(1);
  return row ?? null;
}

export async function listMetricFacts(
  db: Handle,
  rawProjectId: string,
  options: { cursor?: string; limit?: number } = {},
): Promise<Page<LearningMetricFactRow>> {
  const guard = scope(rawProjectId);
  const limit = clampLimit(options.limit);
  const cursor = options.cursor === undefined ? null : decodeCursor(options.cursor);
  const cursorWhere =
    cursor === null
      ? undefined
      : or(
          gt(learningMetricFacts.occurredAt, cursor.at),
          and(
            eq(learningMetricFacts.occurredAt, cursor.at),
            gt(learningMetricFacts.factId, cursor.id),
          ),
        );
  const where = cursorWhere === undefined ? guard.where(learningMetricFacts) : and(guard.where(learningMetricFacts), cursorWhere);
  const rows = await db
    .select()
    .from(learningMetricFacts)
    .where(where)
    .orderBy(asc(learningMetricFacts.occurredAt), asc(learningMetricFacts.factId))
    .limit(limit + 1);
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];
  return {
    items,
    nextCursor:
      hasMore && last !== undefined ? encodeCursor(iso(last.occurredAt), last.factId) : null,
  };
}

export async function listMetricFactsInRange(
  db: Handle,
  rawProjectId: string,
  start: Date,
  end: Date,
): Promise<LearningMetricFactRow[]> {
  const guard = scope(rawProjectId);
  return db
    .select()
    .from(learningMetricFacts)
    .where(
      and(
        guard.where(learningMetricFacts),
        sql`${learningMetricFacts.occurredAt} >= ${start.toISOString()}`,
        sql`${learningMetricFacts.occurredAt} < ${end.toISOString()}`,
      ),
    )
    .orderBy(asc(learningMetricFacts.occurredAt), asc(learningMetricFacts.factId));
}

export async function insertMetricFactIfAbsent(
  tx: Handle,
  input: {
    projectId: string;
    factId: string;
    kind: LearningFactKind;
    occurredAt: Date;
    payload: Record<string, unknown>;
    recordedAt: Date;
  },
): Promise<boolean> {
  const projectId = scope(input.projectId).projectId;
  const inserted = await tx
    .insert(learningMetricFacts)
    .values({
      projectId,
      factId: input.factId,
      kind: input.kind,
      occurredAt: input.occurredAt,
      payload: input.payload,
      recordedAt: input.recordedAt,
    })
    .onConflictDoNothing({ target: [learningMetricFacts.projectId, learningMetricFacts.factId] })
    .returning({ factId: learningMetricFacts.factId });
  return inserted.length > 0;
}

export async function incrementMetricDaily(
  tx: Handle,
  input: {
    projectId: string;
    date: string;
    kind: LearningFactKind;
    amountMinor: number;
    updatedAt: Date;
  },
): Promise<LearningMetricDailyRow> {
  const projectId = scope(input.projectId).projectId;
  const rows = await tx
    .insert(learningMetricDaily)
    .values({
      projectId,
      date: input.date,
      kind: input.kind,
      count: 1,
      amountMinor: input.amountMinor,
      updatedAt: input.updatedAt,
    })
    .onConflictDoUpdate({
      target: [learningMetricDaily.projectId, learningMetricDaily.date, learningMetricDaily.kind],
      set: {
        count: sql`${learningMetricDaily.count} + 1`,
        amountMinor: sql`${learningMetricDaily.amountMinor} + excluded.amount_minor`,
        updatedAt: input.updatedAt,
      },
      setWhere: sql`${learningMetricDaily.count} < ${MAX_SAFE_COUNTER} AND ${learningMetricDaily.amountMinor} + excluded.amount_minor <= ${MAX_SAFE_COUNTER}`,
    })
    .returning();
  const row = rows[0];
  if (!row) {
    throw new LearningError('INVALID_INPUT', 'The metric rollup would overflow its safe integer bound.');
  }
  return row;
}

export async function listMetricDaily(
  db: Handle,
  rawProjectId: string,
  options: { fromDate?: string; toDate?: string } = {},
): Promise<LearningMetricDailyRow[]> {
  const guard = scope(rawProjectId);
  const filters = [guard.where(learningMetricDaily)];
  if (options.fromDate !== undefined) {
    filters.push(sql`${learningMetricDaily.date} >= ${options.fromDate}`);
  }
  if (options.toDate !== undefined) {
    filters.push(sql`${learningMetricDaily.date} <= ${options.toDate}`);
  }
  return db
    .select()
    .from(learningMetricDaily)
    .where(and(...filters))
    .orderBy(asc(learningMetricDaily.date), asc(learningMetricDaily.kind));
}

export async function upsertMetricDailySnapshot(
  tx: Handle,
  input: {
    projectId: string;
    date: string;
    kind: LearningFactKind;
    count: number;
    amountMinor: number;
    updatedAt: Date;
  },
): Promise<void> {
  const projectId = scope(input.projectId).projectId;
  await tx
    .insert(learningMetricDaily)
    .values({
      projectId,
      date: input.date,
      kind: input.kind,
      count: input.count,
      amountMinor: input.amountMinor,
      updatedAt: input.updatedAt,
    })
    .onConflictDoUpdate({
      target: [learningMetricDaily.projectId, learningMetricDaily.date, learningMetricDaily.kind],
      set: {
        count: input.count,
        amountMinor: input.amountMinor,
        updatedAt: input.updatedAt,
      },
    });
}

/* -------------------------------------------------------------------------- *
 * Playbook entries and immutable evidence rows.
 * -------------------------------------------------------------------------- */

export async function getPlaybookEntry(
  db: Handle,
  rawProjectId: string,
  entryId: string,
): Promise<LearningPlaybookEntryRow | null> {
  const guard = scope(rawProjectId);
  if (!UUID.test(entryId)) return null;
  const [row] = await db
    .select()
    .from(learningPlaybookEntries)
    .where(and(guard.where(learningPlaybookEntries), eq(learningPlaybookEntries.entryId, entryId)))
    .limit(1);
  return row ?? null;
}

export async function getPlaybookEntryByPatternKey(
  db: Handle,
  rawProjectId: string,
  patternKey: string,
): Promise<LearningPlaybookEntryRow | null> {
  const guard = scope(rawProjectId);
  const [row] = await db
    .select()
    .from(learningPlaybookEntries)
    .where(
      and(
        guard.where(learningPlaybookEntries),
        eq(learningPlaybookEntries.patternKey, patternKey),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function listPlaybookEvidence(
  db: Handle,
  rawProjectId: string,
  entryId: string,
): Promise<PlaybookEvidenceView[]> {
  const guard = scope(rawProjectId);
  const rows = await db
    .select()
    .from(learningPlaybookEvidence)
    .where(
      and(
        guard.where(learningPlaybookEvidence),
        eq(learningPlaybookEvidence.playbookEntryId, entryId),
      ),
    )
    .orderBy(
      asc(learningPlaybookEvidence.recordedAt),
      asc(learningPlaybookEvidence.evidenceId),
    );
  return rows.map(playbookEvidenceFromRow);
}

export async function assemblePlaybookEntry(
  db: Handle,
  rawProjectId: string,
  row: LearningPlaybookEntryRow,
): Promise<PlaybookEntryView> {
  const evidenceRows = await listPlaybookEvidence(db, rawProjectId, row.entryId);
  return {
    entryId: row.entryId,
    projectId: row.projectId,
    patternKey: row.patternKey,
    kind: row.kind,
    gate: row.gate,
    pattern: row.pattern,
    evidence: evidenceRows,
    confidence: row.confidence,
    state: row.state,
    retiredAt: optionalIso(row.retiredAt),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export async function getPlaybookEntryView(
  db: Handle,
  rawProjectId: string,
  entryId: string,
): Promise<PlaybookEntryView | null> {
  const row = await getPlaybookEntry(db, rawProjectId, entryId);
  if (!row) return null;
  return assemblePlaybookEntry(db, rawProjectId, row);
}

export async function listPlaybookEntries(
  db: Handle,
  rawProjectId: string,
  options: { cursor?: string; limit?: number; state?: LearningPlaybookState } = {},
): Promise<Page<PlaybookEntryView>> {
  const guard = scope(rawProjectId);
  const limit = clampLimit(options.limit);
  const cursor = options.cursor === undefined ? null : decodeCursor(options.cursor);
  const filters = [guard.where(learningPlaybookEntries)];
  if (options.state !== undefined) {
    filters.push(eq(learningPlaybookEntries.state, options.state));
  }
  if (cursor !== null) {
    filters.push(
      or(
        gt(learningPlaybookEntries.createdAt, cursor.at),
        and(
          eq(learningPlaybookEntries.createdAt, cursor.at),
          gt(learningPlaybookEntries.entryId, cursor.id),
        ),
      )!,
    );
  }
  const rows = await db
    .select()
    .from(learningPlaybookEntries)
    .where(and(...filters))
    .orderBy(asc(learningPlaybookEntries.createdAt), asc(learningPlaybookEntries.entryId))
    .limit(limit + 1);
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const items = await Promise.all(
    pageRows.map((row) => assemblePlaybookEntry(db, rawProjectId, row)),
  );
  const last = pageRows[pageRows.length - 1];
  return {
    items,
    nextCursor:
      hasMore && last !== undefined ? encodeCursor(iso(last.createdAt), last.entryId) : null,
  };
}

export async function insertPlaybookEntry(
  tx: Handle,
  input: {
    projectId: string;
    patternKey: string;
    kind: LearningPatternKind;
    gate: LearningGate | null;
    pattern: string;
    confidence: LearningConfidence;
    state?: LearningPlaybookState;
    now: Date;
  },
): Promise<LearningPlaybookEntryRow> {
  const projectId = scope(input.projectId).projectId;
  const [row] = await tx
    .insert(learningPlaybookEntries)
    .values({
      projectId,
      patternKey: input.patternKey,
      kind: input.kind,
      gate: input.gate,
      pattern: input.pattern,
      confidence: input.confidence,
      state: input.state ?? 'Active',
      retiredAt: null,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .returning();
  if (!row) throw new Error('the playbook entry insert wrote no row');
  return row;
}

export async function insertPlaybookEvidenceRow(
  tx: Handle,
  input: {
    projectId: string;
    playbookEntryId: string;
    analysisId?: string | null;
    experimentId?: string | null;
    planChangeId?: string | null;
    decisionId?: string | null;
    observed: string;
    expected: string;
    outcome?: LearningEvidenceOutcome | null;
    recordedAt: Date;
  },
): Promise<LearningPlaybookEvidenceRow> {
  const projectId = scope(input.projectId).projectId;
  const entry = await getPlaybookEntry(tx, projectId, input.playbookEntryId);
  if (!entry) throw new LearningError('NOT_FOUND', 'That playbook entry was not found.');
  const [row] = await tx
    .insert(learningPlaybookEvidence)
    .values({
      projectId,
      playbookEntryId: input.playbookEntryId,
      analysisId: input.analysisId ?? null,
      experimentId: input.experimentId ?? null,
      planChangeId: input.planChangeId ?? null,
      decisionId: input.decisionId ?? null,
      observed: input.observed,
      expected: input.expected,
      outcome: input.outcome ?? null,
      recordedAt: input.recordedAt,
    })
    .returning();
  if (!row) throw new Error('the playbook evidence insert wrote no row');
  return row;
}

export async function updatePlaybookEntryConfidence(
  tx: Handle,
  rawProjectId: string,
  entryId: string,
  confidence: LearningConfidence,
  now: Date,
): Promise<LearningPlaybookEntryRow> {
  const guard = scope(rawProjectId);
  const current = await getPlaybookEntry(tx, guard.projectId, entryId);
  if (!current) throw new LearningError('NOT_FOUND', 'That playbook entry was not found.');
  if (current.state !== 'Active') {
    throw new LearningError(
      'INVALID_STATE_TRANSITION',
      'A retired playbook entry cannot be updated.',
    );
  }
  const [row] = await tx
    .update(learningPlaybookEntries)
    .set({ confidence, updatedAt: now })
    .where(
      and(
        guard.where(learningPlaybookEntries),
        eq(learningPlaybookEntries.entryId, entryId),
        eq(learningPlaybookEntries.state, 'Active'),
      ),
    )
    .returning();
  if (!row) {
    throw new LearningError('INVALID_STATE_TRANSITION', 'A retired playbook entry cannot be updated.');
  }
  return row;
}

export async function retirePlaybookEntryRow(
  tx: Handle,
  rawProjectId: string,
  entryId: string,
  now: Date,
): Promise<LearningPlaybookEntryRow> {
  const guard = scope(rawProjectId);
  const current = await getPlaybookEntry(tx, guard.projectId, entryId);
  if (!current) throw new LearningError('NOT_FOUND', 'That playbook entry was not found.');
  if (current.state === 'Retired') return current;
  const [row] = await tx
    .update(learningPlaybookEntries)
    .set({ state: 'Retired', retiredAt: now, updatedAt: now })
    .where(
      and(
        guard.where(learningPlaybookEntries),
        eq(learningPlaybookEntries.entryId, entryId),
        eq(learningPlaybookEntries.state, 'Active'),
      ),
    )
    .returning();
  if (!row) throw new LearningError('INVALID_STATE_TRANSITION', 'The playbook entry could not be retired.');
  return row;
}

/* -------------------------------------------------------------------------- *
 * WeeklyAnalysis.
 * -------------------------------------------------------------------------- */

export async function getWeeklyAnalysis(
  db: Handle,
  rawProjectId: string,
  analysisId: string,
): Promise<WeeklyAnalysisView | null> {
  const guard = scope(rawProjectId);
  if (!UUID.test(analysisId)) return null;
  const [row] = await db
    .select()
    .from(learningWeeklyAnalyses)
    .where(
      and(guard.where(learningWeeklyAnalyses), eq(learningWeeklyAnalyses.analysisId, analysisId)),
    )
    .limit(1);
  return row ? weeklyAnalysisFromRow(row) : null;
}

export async function getWeeklyAnalysisRow(
  db: Handle,
  rawProjectId: string,
  analysisId: string,
): Promise<LearningWeeklyAnalysisRow | null> {
  const guard = scope(rawProjectId);
  if (!UUID.test(analysisId)) return null;
  const [row] = await db
    .select()
    .from(learningWeeklyAnalyses)
    .where(
      and(guard.where(learningWeeklyAnalyses), eq(learningWeeklyAnalyses.analysisId, analysisId)),
    )
    .limit(1);
  return row ?? null;
}

export async function getWeeklyAnalysisByWeek(
  db: Handle,
  rawProjectId: string,
  weekKey: string,
): Promise<WeeklyAnalysisView | null> {
  const guard = scope(rawProjectId);
  const [row] = await db
    .select()
    .from(learningWeeklyAnalyses)
    .where(
      and(guard.where(learningWeeklyAnalyses), eq(learningWeeklyAnalyses.weekKey, weekKey)),
    )
    .limit(1);
  return row ? weeklyAnalysisFromRow(row) : null;
}

export async function getWeeklyAnalysisByProposedPlan(
  db: Handle,
  rawProjectId: string,
  planChangeId: string,
): Promise<WeeklyAnalysisView | null> {
  const guard = scope(rawProjectId);
  const [row] = await db
    .select()
    .from(learningWeeklyAnalyses)
    .where(
      and(
        guard.where(learningWeeklyAnalyses),
        eq(learningWeeklyAnalyses.proposedPlanChangeId, planChangeId),
      ),
    )
    .limit(1);
  return row ? weeklyAnalysisFromRow(row) : null;
}

export async function listWeeklyAnalyses(
  db: Handle,
  rawProjectId: string,
  options: { cursor?: string; limit?: number } = {},
): Promise<Page<WeeklyAnalysisView>> {
  const guard = scope(rawProjectId);
  const limit = clampLimit(options.limit);
  const cursor = options.cursor === undefined ? null : decodeCursor(options.cursor);
  const filters = [guard.where(learningWeeklyAnalyses)];
  if (cursor !== null) {
    filters.push(
      or(
        gt(learningWeeklyAnalyses.createdAt, cursor.at),
        and(
          eq(learningWeeklyAnalyses.createdAt, cursor.at),
          gt(learningWeeklyAnalyses.analysisId, cursor.id),
        ),
      )!,
    );
  }
  const rows = await db
    .select()
    .from(learningWeeklyAnalyses)
    .where(and(...filters))
    .orderBy(asc(learningWeeklyAnalyses.createdAt), asc(learningWeeklyAnalyses.analysisId))
    .limit(limit + 1);
  const hasMore = rows.length > limit;
  const items = (hasMore ? rows.slice(0, limit) : rows).map(weeklyAnalysisFromRow);
  const last = rows[Math.min(rows.length, limit) - 1];
  return {
    items,
    nextCursor:
      hasMore && last !== undefined ? encodeCursor(iso(last.createdAt), last.analysisId) : null,
  };
}

export async function insertWeeklyAnalysis(
  tx: Handle,
  input: {
    projectId: string;
    weekKey: string;
    windowStart: Date;
    windowEnd: Date;
    state: LearningAnalysisState;
    weakestGate?: LearningGate | null;
    gateNumbers?: Record<string, unknown>;
    patternSummary?: string | null;
    proposedPlanChangeId?: string | null;
    experimentId?: string | null;
    ownerInputRequired?: boolean;
    ownerQuestion?: string | null;
    now: Date;
  },
): Promise<WeeklyAnalysisView> {
  const projectId = scope(input.projectId).projectId;
  const [row] = await tx
    .insert(learningWeeklyAnalyses)
    .values({
      projectId,
      weekKey: input.weekKey,
      windowStart: input.windowStart,
      windowEnd: input.windowEnd,
      state: input.state,
      weakestGate: input.weakestGate ?? null,
      gateNumbers: input.gateNumbers ?? {},
      patternSummary: input.patternSummary ?? null,
      proposedPlanChangeId: input.proposedPlanChangeId ?? null,
      experimentId: input.experimentId ?? null,
      ownerInputRequired: input.ownerInputRequired ?? false,
      ownerQuestion: input.ownerQuestion ?? null,
      ownerAnswer: null,
      answeredAt: null,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .returning();
  if (!row) throw new Error('the weekly analysis insert wrote no row');
  return weeklyAnalysisFromRow(row);
}

/** Provenance insert that is safe inside a transaction: conflict returns null without aborting. */
export async function insertWeeklyAnalysisIfAbsent(
  tx: Handle,
  input: {
    projectId: string;
    weekKey: string;
    windowStart: Date;
    windowEnd: Date;
    state: LearningAnalysisState;
    weakestGate?: LearningGate | null;
    gateNumbers?: Record<string, unknown>;
    patternSummary?: string | null;
    proposedPlanChangeId?: string | null;
    experimentId?: string | null;
    ownerInputRequired?: boolean;
    ownerQuestion?: string | null;
    now: Date;
  },
): Promise<WeeklyAnalysisView | null> {
  const projectId = scope(input.projectId).projectId;
  const [row] = await tx
    .insert(learningWeeklyAnalyses)
    .values({
      projectId,
      weekKey: input.weekKey,
      windowStart: input.windowStart,
      windowEnd: input.windowEnd,
      state: input.state,
      weakestGate: input.weakestGate ?? null,
      gateNumbers: input.gateNumbers ?? {},
      patternSummary: input.patternSummary ?? null,
      proposedPlanChangeId: input.proposedPlanChangeId ?? null,
      experimentId: input.experimentId ?? null,
      ownerInputRequired: input.ownerInputRequired ?? false,
      ownerQuestion: input.ownerQuestion ?? null,
      ownerAnswer: null,
      answeredAt: null,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .onConflictDoNothing({
      target: [learningWeeklyAnalyses.projectId, learningWeeklyAnalyses.weekKey],
    })
    .returning();
  return row ? weeklyAnalysisFromRow(row) : null;
}

export type WeeklyAnalysisPatch = {
  state?: LearningAnalysisState;
  weakestGate?: LearningGate | null;
  gateNumbers?: Record<string, unknown>;
  patternSummary?: string | null;
  proposedPlanChangeId?: string | null;
  experimentId?: string | null;
  ownerInputRequired?: boolean;
  ownerQuestion?: string | null;
  ownerAnswer?: string | null;
  answeredAt?: Date | null;
};

export async function updateWeeklyAnalysis(
  tx: Handle,
  rawProjectId: string,
  analysisId: string,
  patch: WeeklyAnalysisPatch,
  now: Date,
): Promise<WeeklyAnalysisView> {
  const guard = scope(rawProjectId);
  const current = await getWeeklyAnalysisRow(tx, guard.projectId, analysisId);
  if (!current) throw new LearningError('NOT_FOUND', 'That weekly analysis was not found.');
  if (current.state === 'NotEnoughData' && patch.state !== undefined && patch.state !== 'NotEnoughData') {
    throw new LearningError(
      'INVALID_STATE_TRANSITION',
      'A NotEnoughData analysis is stored unchanged.',
    );
  }
  const [row] = await tx
    .update(learningWeeklyAnalyses)
    .set({
      ...(patch.state !== undefined ? { state: patch.state } : {}),
      ...(patch.weakestGate !== undefined ? { weakestGate: patch.weakestGate } : {}),
      ...(patch.gateNumbers !== undefined ? { gateNumbers: patch.gateNumbers } : {}),
      ...(patch.patternSummary !== undefined ? { patternSummary: patch.patternSummary } : {}),
      ...(patch.proposedPlanChangeId !== undefined
        ? { proposedPlanChangeId: patch.proposedPlanChangeId }
        : {}),
      ...(patch.experimentId !== undefined ? { experimentId: patch.experimentId } : {}),
      ...(patch.ownerInputRequired !== undefined
        ? { ownerInputRequired: patch.ownerInputRequired }
        : {}),
      ...(patch.ownerQuestion !== undefined ? { ownerQuestion: patch.ownerQuestion } : {}),
      ...(patch.ownerAnswer !== undefined ? { ownerAnswer: patch.ownerAnswer } : {}),
      ...(patch.answeredAt !== undefined ? { answeredAt: patch.answeredAt } : {}),
      updatedAt: now,
    })
    .where(
      and(
        guard.where(learningWeeklyAnalyses),
        eq(learningWeeklyAnalyses.analysisId, analysisId),
      ),
    )
    .returning();
  if (!row) throw new LearningError('NOT_FOUND', 'That weekly analysis was not found.');
  return weeklyAnalysisFromRow(row);
}

/* -------------------------------------------------------------------------- *
 * PlanChange.
 * -------------------------------------------------------------------------- */

export async function getPlanChange(
  db: Handle,
  rawProjectId: string,
  planChangeId: string,
): Promise<PlanChangeView | null> {
  const guard = scope(rawProjectId);
  if (!UUID.test(planChangeId)) return null;
  const [row] = await db
    .select()
    .from(learningPlanChanges)
    .where(
      and(guard.where(learningPlanChanges), eq(learningPlanChanges.planChangeId, planChangeId)),
    )
    .limit(1);
  return row ? planChangeFromRow(row) : null;
}

export async function getPlanChangeRow(
  db: Handle,
  rawProjectId: string,
  planChangeId: string,
): Promise<LearningPlanChangeRow | null> {
  const guard = scope(rawProjectId);
  if (!UUID.test(planChangeId)) return null;
  const [row] = await db
    .select()
    .from(learningPlanChanges)
    .where(
      and(guard.where(learningPlanChanges), eq(learningPlanChanges.planChangeId, planChangeId)),
    )
    .limit(1);
  return row ?? null;
}

export async function listPlanChanges(
  db: Handle,
  rawProjectId: string,
  options: { cursor?: string; limit?: number } = {},
): Promise<Page<PlanChangeView>> {
  const guard = scope(rawProjectId);
  const limit = clampLimit(options.limit);
  const cursor = options.cursor === undefined ? null : decodeCursor(options.cursor);
  const filters = [guard.where(learningPlanChanges)];
  if (cursor !== null) {
    filters.push(
      or(
        gt(learningPlanChanges.createdAt, cursor.at),
        and(
          eq(learningPlanChanges.createdAt, cursor.at),
          gt(learningPlanChanges.planChangeId, cursor.id),
        ),
      )!,
    );
  }
  const rows = await db
    .select()
    .from(learningPlanChanges)
    .where(and(...filters))
    .orderBy(asc(learningPlanChanges.createdAt), asc(learningPlanChanges.planChangeId))
    .limit(limit + 1);
  const hasMore = rows.length > limit;
  const items = (hasMore ? rows.slice(0, limit) : rows).map(planChangeFromRow);
  const last = rows[Math.min(rows.length, limit) - 1];
  return {
    items,
    nextCursor:
      hasMore && last !== undefined ? encodeCursor(iso(last.createdAt), last.planChangeId) : null,
  };
}

export async function listPlanChangeHistory(
  db: Handle,
  rawProjectId: string,
): Promise<PlanChangeView[]> {
  const guard = scope(rawProjectId);
  const rows = await db
    .select()
    .from(learningPlanChanges)
    .where(guard.where(learningPlanChanges))
    .orderBy(asc(learningPlanChanges.createdAt), asc(learningPlanChanges.planChangeId));
  return rows.map(planChangeFromRow);
}

export async function getActivePlanChange(
  db: Handle,
  rawProjectId: string,
): Promise<PlanChangeView | null> {
  const guard = scope(rawProjectId);
  const [row] = await db
    .select()
    .from(learningPlanChanges)
    .where(
      and(
        guard.where(learningPlanChanges),
        sql`${learningPlanChanges.state} IN ('Proposed', 'Approved', 'Applied')`,
      ),
    )
    .limit(1);
  return row ? planChangeFromRow(row) : null;
}

export async function getAttemptOnePlanChangeForDecision(
  db: Handle,
  rawProjectId: string,
  decisionId: string,
): Promise<PlanChangeView | null> {
  const guard = scope(rawProjectId);
  if (!UUID.test(decisionId)) return null;
  const [row] = await db
    .select()
    .from(learningPlanChanges)
    .where(
      and(
        guard.where(learningPlanChanges),
        eq(learningPlanChanges.decisionId, decisionId),
        eq(learningPlanChanges.attempt, 1),
      ),
    )
    .limit(1);
  return row ? planChangeFromRow(row) : null;
}

export async function listPlanChangeDecisionIds(
  db: Handle,
  rawProjectId: string,
): Promise<Set<string>> {
  const guard = scope(rawProjectId);
  const rows = await db
    .select({ decisionId: learningPlanChanges.decisionId })
    .from(learningPlanChanges)
    .where(and(guard.where(learningPlanChanges), eq(learningPlanChanges.attempt, 1)));
  return new Set(rows.map((row) => row.decisionId));
}

export async function listPlanChangesByState(
  db: Handle,
  rawProjectId: string,
  state: LearningPlanState,
): Promise<PlanChangeView[]> {
  const guard = scope(rawProjectId);
  const rows = await db
    .select()
    .from(learningPlanChanges)
    .where(and(guard.where(learningPlanChanges), eq(learningPlanChanges.state, state)))
    .orderBy(asc(learningPlanChanges.createdAt), asc(learningPlanChanges.planChangeId));
  return rows.map(planChangeFromRow);
}

export async function insertPlanChange(
  tx: Handle,
  input: {
    planChangeId?: string;
    projectId: string;
    scope: LearningPlanScope;
    decisionId: string;
    current: string;
    proposed: string;
    evidence: LearningPlanEvidence;
    attempt: number;
    state: LearningPlanState;
    reviewItemId: string;
    approvalId?: string | null;
    contentHash: string;
    version: number;
    now: Date;
  },
): Promise<PlanChangeView> {
  const projectId = scope(input.projectId).projectId;
  const [row] = await tx
    .insert(learningPlanChanges)
    .values({
      ...(input.planChangeId ? { planChangeId: input.planChangeId } : {}),
      projectId,
      scope: input.scope,
      decisionId: input.decisionId,
      current: input.current,
      proposed: input.proposed,
      evidence: input.evidence,
      attempt: input.attempt,
      state: input.state,
      reviewItemId: input.reviewItemId,
      approvalId: input.approvalId ?? null,
      contentHash: input.contentHash,
      version: input.version,
      appliedAt: null,
      evaluatedAt: null,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .returning();
  if (!row) throw new Error('the plan change insert wrote no row');
  return planChangeFromRow(row);
}

export type PlanChangePatch = {
  state?: LearningPlanState;
  approvalId?: string | null;
  appliedAt?: Date | null;
  evaluatedAt?: Date | null;
};

const TERMINAL_PLAN_STATES: readonly LearningPlanState[] = [
  'Succeeded',
  'Failed',
  'Inconclusive',
  'Rejected',
  'Superseded',
];

export async function updatePlanChange(
  tx: Handle,
  rawProjectId: string,
  planChangeId: string,
  patch: PlanChangePatch,
  now: Date,
  options: { allowedFrom?: readonly LearningPlanState[] } = {},
): Promise<PlanChangeView> {
  const guard = scope(rawProjectId);
  const current = await getPlanChangeRow(tx, guard.projectId, planChangeId);
  if (!current) throw new LearningError('NOT_FOUND', 'That plan change was not found.');
  if (TERMINAL_PLAN_STATES.includes(current.state)) {
    throw new LearningError(
      'INVALID_STATE_TRANSITION',
      'A terminal plan change can never change state.',
    );
  }
  if (options.allowedFrom !== undefined && !options.allowedFrom.includes(current.state)) {
    throw new LearningError(
      'INVALID_STATE_TRANSITION',
      `A plan change in state ${current.state} cannot move to ${patch.state ?? current.state}.`,
    );
  }
  const [row] = await tx
    .update(learningPlanChanges)
    .set({
      ...(patch.state !== undefined ? { state: patch.state } : {}),
      ...(patch.approvalId !== undefined ? { approvalId: patch.approvalId } : {}),
      ...(patch.appliedAt !== undefined ? { appliedAt: patch.appliedAt } : {}),
      ...(patch.evaluatedAt !== undefined ? { evaluatedAt: patch.evaluatedAt } : {}),
      updatedAt: now,
    })
    .where(
      and(guard.where(learningPlanChanges), eq(learningPlanChanges.planChangeId, planChangeId)),
    )
    .returning();
  if (!row) throw new LearningError('NOT_FOUND', 'That plan change was not found.');
  return planChangeFromRow(row);
}

/* -------------------------------------------------------------------------- *
 * Experiment.
 * -------------------------------------------------------------------------- */

export async function getExperiment(
  db: Handle,
  rawProjectId: string,
  experimentId: string,
): Promise<ExperimentView | null> {
  const guard = scope(rawProjectId);
  if (!UUID.test(experimentId)) return null;
  const [row] = await db
    .select()
    .from(learningExperiments)
    .where(
      and(guard.where(learningExperiments), eq(learningExperiments.experimentId, experimentId)),
    )
    .limit(1);
  return row ? experimentFromRow(row) : null;
}

export async function getExperimentRow(
  db: Handle,
  rawProjectId: string,
  experimentId: string,
): Promise<LearningExperimentRow | null> {
  const guard = scope(rawProjectId);
  if (!UUID.test(experimentId)) return null;
  const [row] = await db
    .select()
    .from(learningExperiments)
    .where(
      and(guard.where(learningExperiments), eq(learningExperiments.experimentId, experimentId)),
    )
    .limit(1);
  return row ?? null;
}

export async function getExperimentByPlanChange(
  db: Handle,
  rawProjectId: string,
  planChangeId: string,
): Promise<ExperimentView | null> {
  const guard = scope(rawProjectId);
  if (!UUID.test(planChangeId)) return null;
  const [row] = await db
    .select()
    .from(learningExperiments)
    .where(
      and(
        guard.where(learningExperiments),
        eq(learningExperiments.planChangeId, planChangeId),
      ),
    )
    .limit(1);
  return row ? experimentFromRow(row) : null;
}

export async function listExperiments(
  db: Handle,
  rawProjectId: string,
  options: { cursor?: string; limit?: number } = {},
): Promise<Page<ExperimentView>> {
  const guard = scope(rawProjectId);
  const limit = clampLimit(options.limit);
  const cursor = options.cursor === undefined ? null : decodeCursor(options.cursor);
  const filters = [guard.where(learningExperiments)];
  if (cursor !== null) {
    filters.push(
      or(
        gt(learningExperiments.createdAt, cursor.at),
        and(
          eq(learningExperiments.createdAt, cursor.at),
          gt(learningExperiments.experimentId, cursor.id),
        ),
      )!,
    );
  }
  const rows = await db
    .select()
    .from(learningExperiments)
    .where(and(...filters))
    .orderBy(asc(learningExperiments.createdAt), asc(learningExperiments.experimentId))
    .limit(limit + 1);
  const hasMore = rows.length > limit;
  const items = (hasMore ? rows.slice(0, limit) : rows).map(experimentFromRow);
  const last = rows[Math.min(rows.length, limit) - 1];
  return {
    items,
    nextCursor:
      hasMore && last !== undefined ? encodeCursor(iso(last.createdAt), last.experimentId) : null,
  };
}

export async function listExperimentsByStatus(
  db: Handle,
  rawProjectId: string,
  status: LearningExperimentState,
): Promise<ExperimentView[]> {
  const guard = scope(rawProjectId);
  const rows = await db
    .select()
    .from(learningExperiments)
    .where(and(guard.where(learningExperiments), eq(learningExperiments.status, status)))
    .orderBy(asc(learningExperiments.createdAt), asc(learningExperiments.experimentId));
  return rows.map(experimentFromRow);
}

export async function insertExperiment(
  tx: Handle,
  input: {
    projectId: string;
    planChangeId: string;
    analysisId: string;
    hypothesis: string;
    gate: LearningGate;
    baselineValue: number;
    targetValue: number;
    status: LearningExperimentState;
    startedAt?: Date | null;
    now: Date;
  },
): Promise<ExperimentView> {
  const projectId = scope(input.projectId).projectId;
  const [row] = await tx
    .insert(learningExperiments)
    .values({
      projectId,
      planChangeId: input.planChangeId,
      analysisId: input.analysisId,
      hypothesis: input.hypothesis,
      gate: input.gate,
      baselineValue: input.baselineValue,
      targetValue: input.targetValue,
      status: input.status,
      startedAt: input.startedAt ?? null,
      evaluatedAt: null,
      resultValue: null,
      failureReason: null,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .returning();
  if (!row) throw new Error('the experiment insert wrote no row');
  return experimentFromRow(row);
}

export type ExperimentPatch = {
  status?: LearningExperimentState;
  startedAt?: Date | null;
  evaluatedAt?: Date | null;
  resultValue?: number | null;
  failureReason?: string | null;
};

const TERMINAL_EXPERIMENT_STATES: readonly LearningExperimentState[] = [
  'Succeeded',
  'Failed',
  'Inconclusive',
];

export async function updateExperiment(
  tx: Handle,
  rawProjectId: string,
  experimentId: string,
  patch: ExperimentPatch,
  now: Date,
  options: { allowedFrom?: readonly LearningExperimentState[] } = {},
): Promise<ExperimentView> {
  const guard = scope(rawProjectId);
  const current = await getExperimentRow(tx, guard.projectId, experimentId);
  if (!current) throw new LearningError('NOT_FOUND', 'That experiment was not found.');
  if (TERMINAL_EXPERIMENT_STATES.includes(current.status)) {
    throw new LearningError(
      'INVALID_STATE_TRANSITION',
      'A terminal experiment can never change state.',
    );
  }
  if (options.allowedFrom !== undefined && !options.allowedFrom.includes(current.status)) {
    throw new LearningError(
      'INVALID_STATE_TRANSITION',
      `An experiment in state ${current.status} cannot move to ${patch.status ?? current.status}.`,
    );
  }
  const [row] = await tx
    .update(learningExperiments)
    .set({
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.startedAt !== undefined ? { startedAt: patch.startedAt } : {}),
      ...(patch.evaluatedAt !== undefined ? { evaluatedAt: patch.evaluatedAt } : {}),
      ...(patch.resultValue !== undefined ? { resultValue: patch.resultValue } : {}),
      ...(patch.failureReason !== undefined ? { failureReason: patch.failureReason } : {}),
      updatedAt: now,
    })
    .where(
      and(guard.where(learningExperiments), eq(learningExperiments.experimentId, experimentId)),
    )
    .returning();
  if (!row) throw new LearningError('NOT_FOUND', 'That experiment was not found.');
  return experimentFromRow(row);
}

/* -------------------------------------------------------------------------- *
 * Ops summary queries.
 * -------------------------------------------------------------------------- */

export async function countPlaybookByState(
  db: Handle,
  rawProjectId: string,
): Promise<{ active: number; retired: number }> {
  const guard = scope(rawProjectId);
  const rows = await db
    .select({ state: learningPlaybookEntries.state, count: sql<number>`count(*)::int` })
    .from(learningPlaybookEntries)
    .where(guard.where(learningPlaybookEntries))
    .groupBy(learningPlaybookEntries.state);
  let active = 0;
  let retired = 0;
  for (const row of rows) {
    if (row.state === 'Active') active = Number(row.count);
    else if (row.state === 'Retired') retired = Number(row.count);
  }
  return { active, retired };
}

export async function latestWeeklyAnalysis(
  db: Handle,
  rawProjectId: string,
): Promise<WeeklyAnalysisView | null> {
  const guard = scope(rawProjectId);
  const [row] = await db
    .select()
    .from(learningWeeklyAnalyses)
    .where(guard.where(learningWeeklyAnalyses))
    .orderBy(asc(learningWeeklyAnalyses.createdAt), asc(learningWeeklyAnalyses.analysisId))
    .limit(1000);
  if (!row) return null;
  const rows = await db
    .select()
    .from(learningWeeklyAnalyses)
    .where(guard.where(learningWeeklyAnalyses))
    .orderBy(asc(learningWeeklyAnalyses.createdAt), asc(learningWeeklyAnalyses.analysisId));
  const last = rows[rows.length - 1];
  return last ? weeklyAnalysisFromRow(last) : null;
}

export async function latestPlanChange(
  db: Handle,
  rawProjectId: string,
): Promise<PlanChangeView | null> {
  const guard = scope(rawProjectId);
  const rows = await db
    .select()
    .from(learningPlanChanges)
    .where(guard.where(learningPlanChanges))
    .orderBy(asc(learningPlanChanges.createdAt), asc(learningPlanChanges.planChangeId));
  const last = rows[rows.length - 1];
  return last ? planChangeFromRow(last) : null;
}

export async function latestOwnerAnswerAt(
  db: Handle,
  rawProjectId: string,
): Promise<Date | null> {
  const guard = scope(rawProjectId);
  const rows = await db
    .select({ answeredAt: learningWeeklyAnalyses.answeredAt })
    .from(learningWeeklyAnalyses)
    .where(guard.where(learningWeeklyAnalyses));
  let latest: Date | null = null;
  for (const row of rows) {
    if (row.answeredAt && (latest === null || row.answeredAt.getTime() > latest.getTime())) {
      latest = row.answeredAt;
    }
  }
  return latest;
}

export async function latestWeeklyAnalysisRow(
  db: Handle,
  rawProjectId: string,
): Promise<LearningWeeklyAnalysisRow | null> {
  const guard = scope(rawProjectId);
  const rows = await db
    .select()
    .from(learningWeeklyAnalyses)
    .where(guard.where(learningWeeklyAnalyses))
    .orderBy(asc(learningWeeklyAnalyses.createdAt), asc(learningWeeklyAnalyses.analysisId));
  return rows[rows.length - 1] ?? null;
}

/** Latest analysis with state Ready, skipping NotEnoughData provenance hazards. */
export async function latestReadyWeeklyAnalysisRow(
  db: Handle,
  rawProjectId: string,
): Promise<LearningWeeklyAnalysisRow | null> {
  const guard = scope(rawProjectId);
  const rows = await db
    .select()
    .from(learningWeeklyAnalyses)
    .where(guard.where(learningWeeklyAnalyses))
    .orderBy(asc(learningWeeklyAnalyses.createdAt), asc(learningWeeklyAnalyses.analysisId));
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (rows[index]!.state === 'Ready') return rows[index]!;
  }
  return null;
}

/** Most recent unanswered three-failure owner question for a project, if any. */
export async function getOpenOwnerQuestion(
  db: Handle,
  rawProjectId: string,
): Promise<WeeklyAnalysisView | null> {
  const guard = scope(rawProjectId);
  const rows = await db
    .select()
    .from(learningWeeklyAnalyses)
    .where(guard.where(learningWeeklyAnalyses))
    .orderBy(asc(learningWeeklyAnalyses.createdAt), asc(learningWeeklyAnalyses.analysisId));
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]!;
    if (row.ownerInputRequired && row.ownerAnswer === null) {
      return weeklyAnalysisFromRow(row);
    }
  }
  return null;
}

/** Clears carried-forward open-question flags on earlier rows after the owner answers. */
export async function clearOpenOwnerQuestions(
  tx: Handle,
  rawProjectId: string,
  now: Date,
): Promise<void> {
  const guard = scope(rawProjectId);
  await tx
    .update(learningWeeklyAnalyses)
    .set({ ownerInputRequired: false, updatedAt: now })
    .where(
      and(
        guard.where(learningWeeklyAnalyses),
        eq(learningWeeklyAnalyses.ownerInputRequired, true),
      ),
    );
}

/** Project ids already having any weekly analysis for this weekKey (tick selection). */
export async function listAnalyzedProjectIdsForWeek(
  db: Handle,
  weekKey: string,
): Promise<string[]> {
  const rows = await db
    .select({ projectId: learningWeeklyAnalyses.projectId })
    .from(learningWeeklyAnalyses)
    .where(eq(learningWeeklyAnalyses.weekKey, weekKey));
  return [...new Set(rows.map((row) => row.projectId))];
}

export async function countRunningExperiments(
  db: Handle,
  rawProjectId: string,
): Promise<number> {
  const guard = scope(rawProjectId);
  const rows = await db
    .select({ experimentId: learningExperiments.experimentId })
    .from(learningExperiments)
    .where(and(guard.where(learningExperiments), eq(learningExperiments.status, 'Running')));
  return rows.length;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
