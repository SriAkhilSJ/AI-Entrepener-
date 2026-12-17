/**
 * The u3-brain repository (functional-design/entities.md, W1, NFR13.4, NFR13.7).
 *
 * Provenance is the core of this module:
 *   - `createReport` starts a Running report with provider/model null,
 *     contributors [], missingSections [] and failureReason null;
 *   - `recordSearchCall` adds the call's provider/model to `contributors` in
 *     first-use order (incrementing that pair's search count) and sets the
 *     report-level provider/model only from the first successful call. Later
 *     calls never overwrite it — the database BEFORE UPDATE trigger refuses any
 *     change or clear once set, and `setReportProvider` refuses an overwrite at
 *     the repository boundary too;
 *   - `finishReport` writes Complete or Incomplete; an Incomplete report must
 *     carry at least one missing section and a non-blank failure reason, while
 *     a Complete report has [] and null.
 */

import { and, desc, eq } from 'drizzle-orm';

import { transaction, type Db, type Tx } from '../db/client';
import { researchReports, type ResearchReportRow } from '../db/u3-schema';
import { scope } from '../db/tenancy';

type Handle = Db | Tx;

/* -------------------------------------------------------------------------- *
 * Public shapes.
 * -------------------------------------------------------------------------- */

export const RESEARCH_SECTIONS = ['problems', 'demand', 'competitors', 'trends', 'gaps'] as const;
export type ResearchSection = (typeof RESEARCH_SECTIONS)[number];

export type ReportStatus = 'Running' | 'Complete' | 'Incomplete' | 'StrategyReady';

export type Contributor = {
  provider: string;
  model: string;
  searches: number;
};

export type ResearchReport = {
  reportId: string;
  projectId: string;
  niche: string;
  status: ReportStatus;
  provider: string | null;
  model: string | null;
  contributors: Contributor[];
  problems: unknown[];
  demand: unknown[];
  competitors: unknown[];
  trends: unknown[];
  gaps: unknown[];
  missingSections: ResearchSection[];
  failureReason: string | null;
  createdAt: string;
};

export type ReportSections = {
  problems: unknown[];
  demand: unknown[];
  competitors: unknown[];
  trends: unknown[];
  gaps: unknown[];
};

/* -------------------------------------------------------------------------- *
 * Refusals.
 * -------------------------------------------------------------------------- */

export type BrainErrorCode =
  | 'NOT_FOUND'
  | 'INVALID_INPUT'
  | 'INVALID_STATUS'
  | 'PROVIDER_IMMUTABLE';

export class BrainError extends Error {
  readonly code: BrainErrorCode;
  readonly retryable = false;
  readonly field?: string;

  constructor(code: BrainErrorCode, message?: string, details: { field?: string } = {}) {
    super(message ?? code);
    this.name = 'BrainError';
    this.code = code;
    this.field = details.field;
  }
}

/* -------------------------------------------------------------------------- *
 * Row mapping.
 * -------------------------------------------------------------------------- */

function copyArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? ([...value] as T[]) : [];
}

function reportFromRow(row: ResearchReportRow): ResearchReport {
  return {
    reportId: row.reportId,
    projectId: row.projectId,
    niche: row.niche,
    status: row.status,
    provider: row.provider,
    model: row.model,
    contributors: copyArray<Contributor>(row.contributors),
    problems: copyArray<unknown>(row.problems),
    demand: copyArray<unknown>(row.demand),
    competitors: copyArray<unknown>(row.competitors),
    trends: copyArray<unknown>(row.trends),
    gaps: copyArray<unknown>(row.gaps),
    missingSections: copyArray<ResearchSection>(row.missingSections),
    failureReason: row.failureReason,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

function requireNonBlank(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new BrainError('INVALID_INPUT', `${field} is required.`, { field });
  }
  return value.trim();
}

function validateSections(sections: Partial<ReportSections>): Partial<ReportSections> {
  const out: Partial<ReportSections> = {};
  for (const section of RESEARCH_SECTIONS) {
    const value = sections[section];
    if (value === undefined) continue;
    if (!Array.isArray(value)) {
      throw new BrainError('INVALID_INPUT', `${section} must be an array.`, { field: section });
    }
    out[section] = [...value];
  }
  return out;
}

function validateMissingSections(value: unknown): ResearchSection[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new BrainError(
      'INVALID_INPUT',
      'An Incomplete report needs at least one missing section.',
      { field: 'missingSections' },
    );
  }
  const allowed = new Set<string>(RESEARCH_SECTIONS);
  const missing: ResearchSection[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || !allowed.has(entry)) {
      throw new BrainError('INVALID_INPUT', 'missingSections names an unknown section.', {
        field: 'missingSections',
      });
    }
    if (!missing.includes(entry as ResearchSection)) missing.push(entry as ResearchSection);
  }
  return missing;
}

/* -------------------------------------------------------------------------- *
 * Report creation and reads.
 * -------------------------------------------------------------------------- */

export type CreateReportInput = {
  niche: string;
  reportId?: string;
  createdAt?: Date;
};

export type RepoOptions = { now?: () => Date };

/** Inserts a Running report with null provider/model, empty contributors and clean provenance. */
export async function createReport(
  db: Handle,
  rawProjectId: string,
  input: CreateReportInput,
  options: RepoOptions = {},
): Promise<ResearchReport> {
  const projectId = scope(rawProjectId).projectId;
  const niche = requireNonBlank(input.niche, 'niche').slice(0, 400);
  const now = options.now ?? (() => new Date());
  const values: typeof researchReports.$inferInsert = {
    projectId,
    niche,
    status: 'Running',
    provider: null,
    model: null,
    contributors: [],
    problems: [],
    demand: [],
    competitors: [],
    trends: [],
    gaps: [],
    missingSections: [],
    failureReason: null,
    createdAt: input.createdAt ?? now(),
  };
  if (input.reportId !== undefined) {
    if (!isUuid(input.reportId)) {
      throw new BrainError('INVALID_INPUT', 'reportId must be a UUID.', { field: 'reportId' });
    }
    values.reportId = input.reportId;
  }

  const [row] = await db.insert(researchReports).values(values).returning();
  if (!row) throw new Error('the research report insert wrote no row');
  return reportFromRow(row);
}

/** Reads one report for a project; another project's report answers null. */
export async function getReport(
  db: Handle,
  rawProjectId: string,
  reportId: string,
): Promise<ResearchReport | null> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(reportId)) return null;
  const [row] = await db
    .select()
    .from(researchReports)
    .where(and(eq(researchReports.projectId, projectId), eq(researchReports.reportId, reportId)))
    .limit(1);
  return row ? reportFromRow(row) : null;
}

/** Reads one report or throws NOT_FOUND (including another project's report). */
export async function requireReport(
  db: Handle,
  rawProjectId: string,
  reportId: string,
): Promise<ResearchReport> {
  const report = await getReport(db, rawProjectId, reportId);
  if (!report) {
    throw new BrainError('NOT_FOUND', 'That research report was not found.');
  }
  return report;
}

/** Lists a project's reports, newest first. */
export async function listReports(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number } = {},
): Promise<ResearchReport[]> {
  const projectId = scope(rawProjectId).projectId;
  const limit = Math.min(200, Math.max(1, Math.trunc(options.limit ?? 50)));
  const rows = await db
    .select()
    .from(researchReports)
    .where(eq(researchReports.projectId, projectId))
    .orderBy(desc(researchReports.createdAt), desc(researchReports.reportId))
    .limit(limit);
  return rows.map((row) => reportFromRow(row));
}

/* -------------------------------------------------------------------------- *
 * Provenance writes.
 * -------------------------------------------------------------------------- */

export type SearchCallInput = {
  reportId: string;
  provider: string;
  model: string;
};

/**
 * Records one successful search call.
 *
 * Adds/increments `{provider, model, searches}` in `contributors` (first-use
 * order) and sets report.provider/model only when both are still null. A later
 * call served by a different pair adds that pair to `contributors` and leaves
 * the report-level pair untouched.
 */
export async function recordSearchCall(
  db: Handle,
  rawProjectId: string,
  input: SearchCallInput,
): Promise<ResearchReport> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(input.reportId)) {
    throw new BrainError('NOT_FOUND', 'That research report was not found.');
  }
  const provider = requireNonBlank(input.provider, 'provider');
  const model = requireNonBlank(input.model, 'model');

  return transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(researchReports)
      .where(
        and(
          eq(researchReports.projectId, projectId),
          eq(researchReports.reportId, input.reportId),
        ),
      )
      .for('update')
      .limit(1);
    if (!row) {
      throw new BrainError('NOT_FOUND', 'That research report was not found.');
    }
    if (row.status !== 'Running') {
      throw new BrainError('INVALID_STATUS', 'Only a Running report can record search calls.', {
        field: 'status',
      });
    }

    const contributors = copyArray<Contributor>(row.contributors).map((entry) => ({ ...entry }));
    const existing = contributors.findIndex(
      (entry) => entry.provider === provider && entry.model === model,
    );
    if (existing >= 0) {
      const entry = contributors[existing];
      if (entry) contributors[existing] = { ...entry, searches: entry.searches + 1 };
    } else {
      contributors.push({ provider, model, searches: 1 });
    }

    const firstCall = row.provider === null && row.model === null;
    const [updated] = await tx
      .update(researchReports)
      .set({
        contributors,
        ...(firstCall ? { provider, model } : {}),
      })
      .where(
        and(
          eq(researchReports.projectId, projectId),
          eq(researchReports.reportId, input.reportId),
        ),
      )
      .returning();
    if (!updated) throw new Error('the research report update wrote no row');
    return reportFromRow(updated);
  }, db);
}

export type ProviderPair = {
  provider: string | null;
  model: string | null;
};

/**
 * Attempts to set the report-level provider/model pair.
 *
 * The first null-to-pair set is allowed. Any later attempt to change or clear
 * the pair is refused by the repository (PROVIDER_IMMUTABLE), matching the
 * database trigger. Setting the same pair again is idempotent.
 */
export async function setReportProvider(
  db: Handle,
  rawProjectId: string,
  reportId: string,
  pair: ProviderPair,
): Promise<ResearchReport> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(reportId)) {
    throw new BrainError('NOT_FOUND', 'That research report was not found.');
  }
  const bothNull = pair.provider === null && pair.model === null;
  const bothSet = pair.provider !== null && pair.model !== null;
  if (!bothNull && !bothSet) {
    throw new BrainError('INVALID_INPUT', 'provider and model must be both null or both set.', {
      field: 'provider',
    });
  }
  if (bothSet) {
    requireNonBlank(pair.provider, 'provider');
    requireNonBlank(pair.model, 'model');
  }

  return transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(researchReports)
      .where(and(eq(researchReports.projectId, projectId), eq(researchReports.reportId, reportId)))
      .for('update')
      .limit(1);
    if (!row) {
      throw new BrainError('NOT_FOUND', 'That research report was not found.');
    }
    if (row.provider !== null || row.model !== null) {
      if (row.provider === pair.provider && row.model === pair.model) {
        return reportFromRow(row);
      }
      throw new BrainError(
        'PROVIDER_IMMUTABLE',
        'A report provider and model are set once by the first successful search call and can never be changed or cleared.',
      );
    }
    if (bothNull) {
      return reportFromRow(row);
    }
    const [updated] = await tx
      .update(researchReports)
      .set({ provider: pair.provider, model: pair.model })
      .where(and(eq(researchReports.projectId, projectId), eq(researchReports.reportId, reportId)))
      .returning();
    if (!updated) throw new Error('the research report update wrote no row');
    return reportFromRow(updated);
  }, db);
}

/* -------------------------------------------------------------------------- *
 * Finishing a report.
 * -------------------------------------------------------------------------- */

export type FinishReportInput =
  | {
      status: 'Complete';
      sections: ReportSections;
    }
  | {
      status: 'Incomplete';
      sections?: Partial<ReportSections>;
      missingSections: ResearchSection[];
      failureReason: string;
    };

/**
 * Writes Complete or Incomplete.
 *
 * Complete requires all five sections to be non-empty and stores
 * missingSections [] and failureReason null. Incomplete requires at least one
 * missing section and a non-blank failureReason. provider/model are never
 * touched here.
 */
export async function finishReport(
  db: Handle,
  rawProjectId: string,
  reportId: string,
  input: FinishReportInput,
): Promise<ResearchReport> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(reportId)) {
    throw new BrainError('NOT_FOUND', 'That research report was not found.');
  }

  if (input.status === 'Complete') {
    const sections = validateSections(input.sections);
    for (const section of RESEARCH_SECTIONS) {
      const value = sections[section];
      if (!value || value.length === 0) {
        throw new BrainError(
          'INVALID_INPUT',
          `A Complete report needs a sourced claim in ${section}.`,
          { field: section },
        );
      }
    }
    return transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(researchReports)
        .where(
          and(
            eq(researchReports.projectId, projectId),
            eq(researchReports.reportId, reportId),
          ),
        )
        .for('update')
        .limit(1);
      if (!row) throw new BrainError('NOT_FOUND', 'That research report was not found.');
      if (row.status !== 'Running') {
        throw new BrainError('INVALID_STATUS', 'Only a Running report can be finished.', {
          field: 'status',
        });
      }
      const [updated] = await tx
        .update(researchReports)
        .set({
          status: 'Complete',
          problems: sections.problems,
          demand: sections.demand,
          competitors: sections.competitors,
          trends: sections.trends,
          gaps: sections.gaps,
          missingSections: [],
          failureReason: null,
        })
        .where(
          and(
            eq(researchReports.projectId, projectId),
            eq(researchReports.reportId, reportId),
          ),
        )
        .returning();
      if (!updated) throw new Error('the research report update wrote no row');
      return reportFromRow(updated);
    }, db);
  }

  const missingSections = validateMissingSections(input.missingSections);
  if (typeof input.failureReason !== 'string' || input.failureReason.trim() === '') {
    throw new BrainError('INVALID_INPUT', 'An Incomplete report needs a failure reason.', {
      field: 'failureReason',
    });
  }
  const sections = input.sections === undefined ? {} : validateSections(input.sections);

  return transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(researchReports)
      .where(
        and(eq(researchReports.projectId, projectId), eq(researchReports.reportId, reportId)),
      )
      .for('update')
      .limit(1);
    if (!row) throw new BrainError('NOT_FOUND', 'That research report was not found.');
    if (row.status !== 'Running') {
      throw new BrainError('INVALID_STATUS', 'Only a Running report can be finished.', {
        field: 'status',
      });
    }
    const [updated] = await tx
      .update(researchReports)
      .set({
        status: 'Incomplete',
        ...(sections.problems !== undefined ? { problems: sections.problems } : {}),
        ...(sections.demand !== undefined ? { demand: sections.demand } : {}),
        ...(sections.competitors !== undefined ? { competitors: sections.competitors } : {}),
        ...(sections.trends !== undefined ? { trends: sections.trends } : {}),
        ...(sections.gaps !== undefined ? { gaps: sections.gaps } : {}),
        missingSections,
        failureReason: input.failureReason,
      })
      .where(
        and(eq(researchReports.projectId, projectId), eq(researchReports.reportId, reportId)),
      )
      .returning();
    if (!updated) throw new Error('the research report update wrote no row');
    return reportFromRow(updated);
  }, db);
}
