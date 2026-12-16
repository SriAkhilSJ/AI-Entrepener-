/**
 * The playbook store (BR7.5, NFR37.8): bounded pattern rows with append-only
 * immutable evidence rows and deterministic S/N/net confidence. Retired entries
 * and all their evidence are kept forever; there is no delete path.
 */

import type { Db, Tx } from '../db/client';
import type {
  LearningEvidenceOutcome,
  LearningGate,
  LearningPatternKind,
} from '../db/u7-schema';
import {
  appendLearningAudit,
  assemblePlaybookEntry,
  getPlaybookEntry as getPlaybookEntryRow,
  getPlaybookEntryByPatternKey,
  insertPlaybookEntry,
  insertPlaybookEvidenceRow,
  listPlaybookEntries as listPlaybookEntryRows,
  listPlaybookEvidence,
  retirePlaybookEntryRow,
  updatePlaybookEntryConfidence,
  type Page,
  type PlaybookEntryView,
  type PlaybookEvidenceView,
} from './repo';
import { LearningError } from './errors';
import { confidenceFromEvidence, weakGatePatternKind } from './domain';
import { resolveLearningRuntime } from './runtime';
import { scope } from '../db/tenancy';

type Handle = Db | Tx;

export type PlaybookEvidenceInput = {
  analysisId?: string | null;
  experimentId?: string | null;
  planChangeId?: string | null;
  decisionId?: string | null;
  observed: string;
  expected: string;
  outcome?: LearningEvidenceOutcome | null;
};

function requireNonBlank(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new LearningError('INVALID_INPUT', `${field} is required.`, { field });
  }
  return value.trim();
}

function normalizeEvidence(input: PlaybookEvidenceInput): {
  analysisId: string | null;
  experimentId: string | null;
  planChangeId: string | null;
  decisionId: string | null;
  observed: string;
  expected: string;
  outcome: LearningEvidenceOutcome | null;
} {
  const outcome = input.outcome ?? null;
  if (
    outcome !== null &&
    outcome !== 'improved' &&
    outcome !== 'worse' &&
    outcome !== 'neutral'
  ) {
    throw new LearningError('INVALID_INPUT', 'outcome is not a known evidence outcome.', {
      field: 'outcome',
    });
  }
  return {
    analysisId: input.analysisId ?? null,
    experimentId: input.experimentId ?? null,
    planChangeId: input.planChangeId ?? null,
    decisionId: input.decisionId ?? null,
    observed: requireNonBlank(input.observed, 'observed'),
    expected: requireNonBlank(input.expected, 'expected'),
    outcome,
  };
}

function logPlaybook(
  db: Handle,
  fields: {
    projectId: string;
    entryId: string;
    patternKey: string;
    state: 'Active' | 'Retired';
    confidence: 'low' | 'medium' | 'high';
  },
): void {
  resolveLearningRuntime(db as Db).logger.info('learning.playbook', fields);
}

async function auditPlaybook(
  tx: Handle,
  fields: {
    projectId: string;
    entryId: string;
    patternKey: string;
    state: 'Active' | 'Retired';
    confidence: 'low' | 'medium' | 'high';
    reason?: string;
  },
  now: Date,
): Promise<void> {
  await appendLearningAudit(tx, {
    projectId: fields.projectId,
    actor: 'system',
    action: 'learning.playbook',
    subjectKind: 'learning_playbook',
    subjectId: fields.entryId,
    details: {
      entryId: fields.entryId,
      patternKey: fields.patternKey,
      state: fields.state,
      confidence: fields.confidence,
      ...(fields.reason !== undefined ? { reason: fields.reason } : {}),
    },
    occurredAt: now,
  });
}

async function recomputeConfidence(
  tx: Handle,
  projectId: string,
  entryId: string,
  now: Date,
): Promise<PlaybookEntryView> {
  const row = await getPlaybookEntryRow(tx, projectId, entryId);
  if (!row) throw new LearningError('NOT_FOUND', 'That playbook entry was not found.');
  const evidenceRows = await listPlaybookEvidence(tx, projectId, entryId);
  const confidence = confidenceFromEvidence(
    evidenceRows.map((item) => ({ outcome: item.outcome })),
  );
  let updated = row;
  if (row.confidence !== confidence) {
    updated = await updatePlaybookEntryConfidence(tx, projectId, entryId, confidence, now);
  }
  const evidence = await listPlaybookEvidence(tx, projectId, entryId);
  return {
    entryId: updated.entryId,
    projectId: updated.projectId,
    patternKey: updated.patternKey,
    kind: updated.kind,
    gate: updated.gate,
    pattern: updated.pattern,
    evidence,
    confidence: updated.confidence,
    state: updated.state,
    retiredAt: updated.retiredAt === null ? null : updated.retiredAt.toISOString(),
    createdAt: updated.createdAt.toISOString(),
    updatedAt: updated.updatedAt.toISOString(),
  };
}

export async function appendPlaybookEvidence(
  tx: Handle,
  input: {
    projectId: string;
    entryId: string;
    evidence: PlaybookEvidenceInput;
    now: Date;
  },
): Promise<PlaybookEntryView> {
  const projectId = scope(input.projectId).projectId;
  const entry = await getPlaybookEntryRow(tx, projectId, input.entryId);
  if (!entry) throw new LearningError('NOT_FOUND', 'That playbook entry was not found.');
  if (entry.state === 'Retired') {
    throw new LearningError(
      'INVALID_STATE_TRANSITION',
      'A retired playbook entry cannot take new evidence.',
    );
  }
  const evidence = normalizeEvidence(input.evidence);
  const inserted = await insertPlaybookEvidenceRow(tx, {
    projectId,
    playbookEntryId: input.entryId,
    analysisId: evidence.analysisId,
    experimentId: evidence.experimentId,
    planChangeId: evidence.planChangeId,
    decisionId: evidence.decisionId,
    observed: evidence.observed,
    expected: evidence.expected,
    outcome: evidence.outcome,
    recordedAt: input.now,
  });
  const updated = await recomputeConfidence(tx, projectId, input.entryId, input.now);
  void inserted;
  await auditPlaybook(
    tx,
    {
      projectId,
      entryId: updated.entryId,
      patternKey: updated.patternKey,
      state: updated.state,
      confidence: updated.confidence,
      reason: 'evidence_appended',
    },
    input.now,
  );
  logPlaybook(tx, {
    projectId,
    entryId: updated.entryId,
    patternKey: updated.patternKey,
    state: updated.state,
    confidence: updated.confidence,
  });
  return updated;
}

export async function upsertPatternEntry(
  tx: Handle,
  input: {
    projectId: string;
    patternKey: string;
    kind: LearningPatternKind;
    gate: LearningGate | null;
    pattern: string;
    evidence?: PlaybookEvidenceInput;
    now: Date;
  },
): Promise<PlaybookEntryView> {
  const projectId = scope(input.projectId).projectId;
  const patternKey = requireNonBlank(input.patternKey, 'patternKey');
  const pattern = requireNonBlank(input.pattern, 'pattern');
  const existing = await getPlaybookEntryByPatternKey(tx, projectId, patternKey);
  if (existing) {
    if (existing.state === 'Retired') {
      return assemblePlaybookEntry(tx, projectId, existing);
    }
    if (input.evidence !== undefined) {
      return appendPlaybookEvidence(tx, {
        projectId,
        entryId: existing.entryId,
        evidence: input.evidence,
        now: input.now,
      });
    }
    return assemblePlaybookEntry(tx, projectId, existing);
  }
  const created = await insertPlaybookEntry(tx, {
    projectId,
    patternKey,
    kind: input.kind,
    gate: input.gate,
    pattern,
    confidence: 'low',
    state: 'Active',
    now: input.now,
  });
  if (input.evidence !== undefined) {
    return appendPlaybookEvidence(tx, {
      projectId,
      entryId: created.entryId,
      evidence: input.evidence,
      now: input.now,
    });
  }
  const view = await assemblePlaybookEntry(tx, projectId, created);
  await auditPlaybook(
    tx,
    {
      projectId,
      entryId: view.entryId,
      patternKey: view.patternKey,
      state: view.state,
      confidence: view.confidence,
    },
    input.now,
  );
  logPlaybook(tx, {
    projectId,
    entryId: view.entryId,
    patternKey: view.patternKey,
    state: view.state,
    confidence: view.confidence,
  });
  return view;
}

export async function ensureWeakGatePattern(
  tx: Handle,
  input: {
    projectId: string;
    gate: LearningGate;
    patternKey: string;
    analysisId?: string | null;
    decisionId?: string | null;
    observed: string;
    expected: string;
    now: Date;
  },
): Promise<PlaybookEntryView> {
  const pattern = `Weakest gate is ${input.gate}; focus one change on improving it.`;
  return upsertPatternEntry(tx, {
    projectId: input.projectId,
    patternKey: input.patternKey,
    kind: weakGatePatternKind(),
    gate: input.gate,
    pattern,
    evidence: {
      analysisId: input.analysisId ?? null,
      decisionId: input.decisionId ?? null,
      observed: input.observed,
      expected: input.expected,
      outcome: null,
    },
    now: input.now,
  });
}

export async function getPlaybookEntry(
  db: Handle,
  rawProjectId: string,
  entryId: string,
): Promise<PlaybookEntryView | null> {
  const projectId = scope(rawProjectId).projectId;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entryId)) {
    return null;
  }
  const row = await getPlaybookEntryRow(db, projectId, entryId);
  if (!row) return null;
  return assemblePlaybookEntry(db, projectId, row);
}

export async function listPlaybookEntries(
  db: Handle,
  rawProjectId: string,
  options: { cursor?: string; limit?: number; state?: 'Active' | 'Retired' } = {},
): Promise<Page<PlaybookEntryView>> {
  return listPlaybookEntryRows(db, rawProjectId, options);
}

export async function retirePlaybookEntry(
  db: Db,
  rawProjectId: string,
  entryId: string,
  now: Date,
): Promise<{ entry: PlaybookEntryView; changed: boolean }> {
  const projectId = scope(rawProjectId).projectId;
  const outcome = await db.transaction(async (tx) => {
    const existing = await getPlaybookEntryRow(tx, projectId, entryId);
    if (!existing) throw new LearningError('NOT_FOUND', 'That playbook entry was not found.');
    if (existing.state === 'Retired') {
      return { entry: await assemblePlaybookEntry(tx, projectId, existing), changed: false };
    }
    const row = await retirePlaybookEntryRow(tx, projectId, entryId, now);
    const view = await assemblePlaybookEntry(tx, projectId, row);
    await auditPlaybook(
      tx,
      {
        projectId,
        entryId: view.entryId,
        patternKey: view.patternKey,
        state: view.state,
        confidence: view.confidence,
        reason: 'retired',
      },
      now,
    );
    logPlaybook(tx, {
      projectId,
      entryId: view.entryId,
      patternKey: view.patternKey,
      state: view.state,
      confidence: view.confidence,
    });
    return { entry: view, changed: true };
  });
  return outcome;
}

export type { PlaybookEvidenceView };
