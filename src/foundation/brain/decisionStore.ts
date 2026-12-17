/**
 * The decision-record store (W4, BR3.8–BR3.10, entities.md).
 *
 * A DecisionRecord holds objective, hypothesis, evidence and expected before
 * actual/evaluation. It carries at most one proposedChange, shaped exactly so
 * U7 can build a PlanChange without guessing; attaching it moves Open ->
 * Proposed, recording an outcome moves Open/Proposed -> Decided and withdraws
 * a proposal moves Proposed -> Withdrawn. Expected is immutable and a set
 * proposedChange is never replaced or cleared — the database trigger refuses
 * both at the boundary and this repository refuses them first.
 *
 * A niche change is stored only as a proposal in proposedChange (with
 * isNicheChange true); U3 never writes the Project niche and never writes a
 * PlanChange.
 */

import { desc, eq, and } from 'drizzle-orm';

import type { Db } from '../db/client';
import { scope } from '../db/tenancy';
import {
  decisionRecords,
  strategies,
  type DecisionRecordRow,
  type DecisionRecordState,
  type ProposedChange,
} from '../db/u3-schema';
import { BrainError } from './brainRepo';

export const DECISION_STATES: readonly DecisionRecordState[] = [
  'Open',
  'Proposed',
  'Decided',
  'Withdrawn',
];

const SCOPES = ['offer', 'format', 'angle', 'niche'] as const;
const PROPOSED_CHANGE_KEYS = new Set([
  'scope',
  'isNicheChange',
  'current',
  'proposed',
  'evidence',
]);
const EVIDENCE_KEYS = new Set(['decisionId', 'observed', 'expected']);

export type DecisionRecord = {
  decisionId: string;
  projectId: string;
  strategyId: string;
  state: DecisionRecordState;
  provider: string | null;
  model: string | null;
  objective: string;
  hypothesis: string;
  evidence: unknown[];
  expected: string;
  actual: string | null;
  evaluation: string | null;
  next: string | null;
  proposedChange: ProposedChange | null;
  createdAt: string;
};

export type DecisionStoreOptions = { now?: () => Date };

export type CreateDecisionInput = {
  decisionId?: string;
  strategyId: string;
  state?: DecisionRecordState;
  provider?: string | null;
  model?: string | null;
  objective: string;
  hypothesis: string;
  evidence?: unknown[];
  expected: string;
  actual?: string | null;
  evaluation?: string | null;
  next?: string | null;
  proposedChange?: ProposedChange | null;
  createdAt?: Date;
};

export type OutcomeInput = {
  actual: string;
  evaluation: string;
  next?: string | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function requireNonBlank(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new BrainError('INVALID_INPUT', `${field} is required.`, { field });
  }
  return value.trim();
}

function optionalText(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.trim() === '') {
    throw new BrainError('INVALID_INPUT', `${field} must be a non-blank string when provided.`, {
      field,
    });
  }
  return value.trim();
}

function normalizePair(
  rawProvider: unknown,
  rawModel: unknown,
): { provider: string | null; model: string | null } {
  const provider =
    rawProvider === undefined || rawProvider === null
      ? null
      : requireNonBlank(rawProvider, 'provider');
  const model =
    rawModel === undefined || rawModel === null ? null : requireNonBlank(rawModel, 'model');
  if ((provider === null) !== (model === null)) {
    throw new BrainError('INVALID_INPUT', 'provider and model must be both null or both set.', {
      field: 'provider',
    });
  }
  return { provider, model };
}

/** Validates the exact proposedChange shape and its niche invariant. */
export function validateProposedChange(value: unknown): ProposedChange {
  const record = asRecord(value);
  if (!record) {
    throw new BrainError('INVALID_INPUT', 'proposedChange must be an object.', {
      field: 'proposedChange',
    });
  }
  for (const key of Object.keys(record)) {
    if (!PROPOSED_CHANGE_KEYS.has(key)) {
      throw new BrainError('INVALID_INPUT', `proposedChange has an unknown field: ${key}.`, {
        field: 'proposedChange',
      });
    }
  }
  const scope = record['scope'];
  if (typeof scope !== 'string' || !(SCOPES as readonly string[]).includes(scope)) {
    throw new BrainError(
      'INVALID_INPUT',
      'proposedChange.scope must be offer, format, angle or niche.',
      { field: 'proposedChange.scope' },
    );
  }
  const isNicheChange = record['isNicheChange'];
  if (typeof isNicheChange !== 'boolean') {
    throw new BrainError('INVALID_INPUT', 'proposedChange.isNicheChange must be a boolean.', {
      field: 'proposedChange.isNicheChange',
    });
  }
  if (isNicheChange !== (scope === 'niche')) {
    throw new BrainError(
      'INVALID_INPUT',
      'proposedChange.isNicheChange is true exactly when scope is niche.',
      { field: 'proposedChange.isNicheChange' },
    );
  }
  const current = requireNonBlank(record['current'], 'proposedChange.current');
  const proposed = requireNonBlank(record['proposed'], 'proposedChange.proposed');
  const evidence = asRecord(record['evidence']);
  if (!evidence) {
    throw new BrainError('INVALID_INPUT', 'proposedChange.evidence must be an object.', {
      field: 'proposedChange.evidence',
    });
  }
  for (const key of Object.keys(evidence)) {
    if (!EVIDENCE_KEYS.has(key)) {
      throw new BrainError(
        'INVALID_INPUT',
        `proposedChange.evidence has an unknown field: ${key}.`,
        { field: 'proposedChange.evidence' },
      );
    }
  }
  return {
    scope: scope as ProposedChange['scope'],
    isNicheChange,
    current,
    proposed,
    evidence: {
      decisionId: requireNonBlank(evidence['decisionId'], 'proposedChange.evidence.decisionId'),
      observed: requireNonBlank(evidence['observed'], 'proposedChange.evidence.observed'),
      expected: requireNonBlank(evidence['expected'], 'proposedChange.evidence.expected'),
    },
  };
}

function copyArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? ([...value] as T[]) : [];
}

function copyProposedChange(value: unknown): ProposedChange | null {
  const record = asRecord(value);
  if (!record) return null;
  const evidence = asRecord(record['evidence']);
  if (!evidence) return null;
  return {
    scope: record['scope'] as ProposedChange['scope'],
    isNicheChange: record['isNicheChange'] === true,
    current: typeof record['current'] === 'string' ? record['current'] : '',
    proposed: typeof record['proposed'] === 'string' ? record['proposed'] : '',
    evidence: {
      decisionId: typeof evidence['decisionId'] === 'string' ? evidence['decisionId'] : '',
      observed: typeof evidence['observed'] === 'string' ? evidence['observed'] : '',
      expected: typeof evidence['expected'] === 'string' ? evidence['expected'] : '',
    },
  };
}

function decisionFromRow(row: DecisionRecordRow): DecisionRecord {
  return {
    decisionId: row.decisionId,
    projectId: row.projectId,
    strategyId: row.strategyId,
    state: row.state,
    provider: row.provider,
    model: row.model,
    objective: row.objective,
    hypothesis: row.hypothesis,
    evidence: copyArray<unknown>(row.evidence),
    expected: row.expected,
    actual: row.actual,
    evaluation: row.evaluation,
    next: row.next,
    proposedChange: copyProposedChange(row.proposedChange),
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** Creates a decision record; a supplied proposedChange defaults state to Proposed. */
export async function createDecision(
  db: Db,
  rawProjectId: string,
  input: CreateDecisionInput,
  options: DecisionStoreOptions = {},
): Promise<DecisionRecord> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(input.strategyId)) {
    throw new BrainError('NOT_FOUND', 'That strategy was not found.');
  }
  const [strategy] = await db
    .select({ strategyId: strategies.strategyId })
    .from(strategies)
    .where(and(eq(strategies.projectId, projectId), eq(strategies.strategyId, input.strategyId)))
    .limit(1);
  if (!strategy) {
    throw new BrainError('NOT_FOUND', 'That strategy was not found.');
  }

  const objective = requireNonBlank(input.objective, 'objective');
  const hypothesis = requireNonBlank(input.hypothesis, 'hypothesis');
  const expected = requireNonBlank(input.expected, 'expected');
  const evidence = input.evidence === undefined ? [] : input.evidence;
  if (!Array.isArray(evidence)) {
    throw new BrainError('INVALID_INPUT', 'evidence must be an array.', { field: 'evidence' });
  }
  const pair = normalizePair(input.provider, input.model);
  const actual = optionalText(input.actual, 'actual');
  const evaluation = optionalText(input.evaluation, 'evaluation');
  const next = optionalText(input.next, 'next');

  const proposedChange =
    input.proposedChange === undefined || input.proposedChange === null
      ? null
      : validateProposedChange(input.proposedChange);

  let state: DecisionRecordState;
  if (input.state === undefined) {
    state = proposedChange ? 'Proposed' : 'Open';
  } else {
    if (!DECISION_STATES.includes(input.state)) {
      throw new BrainError('INVALID_INPUT', 'state is not one of the four decision states.', {
        field: 'state',
      });
    }
    state = input.state;
  }
  if (state !== 'Open' && state !== 'Proposed') {
    throw new BrainError(
      'INVALID_INPUT',
      'A decision is created Open or Proposed; reach Decided or Withdrawn through their transitions.',
      { field: 'state' },
    );
  }
  if (state === 'Proposed' && !proposedChange) {
    throw new BrainError('INVALID_INPUT', 'A Proposed decision needs a proposedChange.', {
      field: 'proposedChange',
    });
  }
  if (state === 'Open' && proposedChange) {
    throw new BrainError('INVALID_INPUT', 'A decision with a proposedChange is Proposed.', {
      field: 'state',
    });
  }

  const values: typeof decisionRecords.$inferInsert = {
    projectId,
    strategyId: input.strategyId,
    state,
    provider: pair.provider,
    model: pair.model,
    objective,
    hypothesis,
    evidence: [...evidence],
    expected,
    actual,
    evaluation,
    next,
    proposedChange,
    createdAt: input.createdAt ?? (options.now ?? (() => new Date()))(),
  };
  if (input.decisionId !== undefined) {
    if (!isUuid(input.decisionId)) {
      throw new BrainError('INVALID_INPUT', 'decisionId must be a UUID.', { field: 'decisionId' });
    }
    values.decisionId = input.decisionId;
  }

  const [row] = await db.insert(decisionRecords).values(values).returning();
  if (!row) throw new Error('the decision record insert wrote no row');
  return decisionFromRow(row);
}

export async function getDecision(
  db: Db,
  rawProjectId: string,
  decisionId: string,
): Promise<DecisionRecord | null> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(decisionId)) return null;
  const [row] = await db
    .select()
    .from(decisionRecords)
    .where(
      and(eq(decisionRecords.projectId, projectId), eq(decisionRecords.decisionId, decisionId)),
    )
    .limit(1);
  return row ? decisionFromRow(row) : null;
}

export async function requireDecision(
  db: Db,
  rawProjectId: string,
  decisionId: string,
): Promise<DecisionRecord> {
  const record = await getDecision(db, rawProjectId, decisionId);
  if (!record) throw new BrainError('NOT_FOUND', 'That decision record was not found.');
  return record;
}

export async function listDecisions(
  db: Db,
  rawProjectId: string,
  options: { limit?: number } = {},
): Promise<DecisionRecord[]> {
  const projectId = scope(rawProjectId).projectId;
  const limit = Math.min(200, Math.max(1, Math.trunc(options.limit ?? 50)));
  const rows = await db
    .select()
    .from(decisionRecords)
    .where(eq(decisionRecords.projectId, projectId))
    .orderBy(desc(decisionRecords.createdAt), desc(decisionRecords.decisionId))
    .limit(limit);
  return rows.map(decisionFromRow);
}

/**
 * Attaches the one proposed change: only on an Open record with no proposal
 * yet, moving it to Proposed. A niche proposal is stored as a proposal only.
 */
export async function attachProposedChange(
  db: Db,
  rawProjectId: string,
  decisionId: string,
  rawProposedChange: unknown,
): Promise<DecisionRecord> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(decisionId)) {
    throw new BrainError('NOT_FOUND', 'That decision record was not found.');
  }
  const proposedChange = validateProposedChange(rawProposedChange);

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(decisionRecords)
      .where(
        and(eq(decisionRecords.projectId, projectId), eq(decisionRecords.decisionId, decisionId)),
      )
      .for('update')
      .limit(1);
    if (!row) throw new BrainError('NOT_FOUND', 'That decision record was not found.');
    if (row.proposedChange !== null) {
      throw new BrainError(
        'INVALID_STATUS',
        'A decision record holds at most one proposed change; a second proposal is refused.',
        { field: 'proposedChange' },
      );
    }
    if (row.state !== 'Open') {
      throw new BrainError('INVALID_STATUS', 'Only an Open decision can take a proposed change.', {
        field: 'state',
      });
    }
    const [updated] = await tx
      .update(decisionRecords)
      .set({ proposedChange, state: 'Proposed' })
      .where(
        and(eq(decisionRecords.projectId, projectId), eq(decisionRecords.decisionId, decisionId)),
      )
      .returning();
    if (!updated) throw new Error('the decision record update wrote no row');
    return decisionFromRow(updated);
  });
}

/** Records actual and evaluation, moving Open/Proposed to Decided. Expected is untouched. */
export async function recordDecisionOutcome(
  db: Db,
  rawProjectId: string,
  decisionId: string,
  input: OutcomeInput,
): Promise<DecisionRecord> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(decisionId)) {
    throw new BrainError('NOT_FOUND', 'That decision record was not found.');
  }
  const actual = requireNonBlank(input.actual, 'actual');
  const evaluation = requireNonBlank(input.evaluation, 'evaluation');
  const next = optionalText(input.next, 'next');

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(decisionRecords)
      .where(
        and(eq(decisionRecords.projectId, projectId), eq(decisionRecords.decisionId, decisionId)),
      )
      .for('update')
      .limit(1);
    if (!row) throw new BrainError('NOT_FOUND', 'That decision record was not found.');
    if (row.state === 'Withdrawn' || row.state === 'Decided') {
      throw new BrainError('INVALID_STATUS', 'That decision is already closed.', {
        field: 'state',
      });
    }
    const [updated] = await tx
      .update(decisionRecords)
      .set({
        actual,
        evaluation,
        ...(next === null ? {} : { next }),
        state: 'Decided',
      })
      .where(
        and(eq(decisionRecords.projectId, projectId), eq(decisionRecords.decisionId, decisionId)),
      )
      .returning();
    if (!updated) throw new Error('the decision record update wrote no row');
    return decisionFromRow(updated);
  });
}

/** Abandons a proposal: only Proposed -> Withdrawn; the proposal stays recorded. */
export async function withdrawDecision(
  db: Db,
  rawProjectId: string,
  decisionId: string,
): Promise<DecisionRecord> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(decisionId)) {
    throw new BrainError('NOT_FOUND', 'That decision record was not found.');
  }
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(decisionRecords)
      .where(
        and(eq(decisionRecords.projectId, projectId), eq(decisionRecords.decisionId, decisionId)),
      )
      .for('update')
      .limit(1);
    if (!row) throw new BrainError('NOT_FOUND', 'That decision record was not found.');
    if (row.state !== 'Proposed') {
      throw new BrainError('INVALID_STATUS', 'Only a Proposed decision can be withdrawn.', {
        field: 'state',
      });
    }
    const [updated] = await tx
      .update(decisionRecords)
      .set({ state: 'Withdrawn' })
      .where(
        and(eq(decisionRecords.projectId, projectId), eq(decisionRecords.decisionId, decisionId)),
      )
      .returning();
    if (!updated) throw new Error('the decision record update wrote no row');
    return decisionFromRow(updated);
  });
}
