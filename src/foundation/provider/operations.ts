/**
 * U2 additive operations ports for U8 Console (W8 quality-first confirmation).
 *
 * Owns only U2 tables (`operation_confirmation`, `over_cap_authorization`,
 * `provider_config`, `quality_evaluation`, `job`, and the ledger through its
 * typed functions). No U8 imports, no retired modules, no provider calls here.
 */

import { createHash, randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';

import { appendAudit } from '../audit/writer';
import { checkRateLimit } from '../auth/rate-limit';
import { transaction, type Db } from '../db/client';
import { lifecycleStates } from '../db/schema';
import {
  jobs,
  operationConfirmations,
  overCapAuthorizations,
  providerConfigs,
  qualityEvaluations,
  type Capability,
  type OperationConfirmationRow,
} from '../db/u2-schema';
import { enqueue } from '../jobs/store';
import { readCaps, reserve, type CapView } from '../ledger/ledger';
import { requireOwnedProject } from '../project/repo';
import { reservationExpiresAt } from './capability';
import { choose } from './selection';
import { ProviderError } from './types';

export type OperationKind = 'run' | 'research' | 'render';
export const OPERATION_KINDS: readonly OperationKind[] = ['run', 'research', 'render'];
export type OperationCapability = 'reasoning' | 'search' | 'render';
export const OPERATION_CONFIRMATION_TTL_MS = 15 * 60 * 1000;
export const RUN_RATE_LIMIT_WINDOW_MS = 60_000;

export type QualityEvaluationSnapshot = {
  score: number;
  basis: string;
  evaluatedAt: string;
};

export type OperationSnapshot = {
  projectId: string;
  operationRef: string;
  kind: OperationKind;
  targetId?: string;
  capability: OperationCapability;
  provider: string;
  model: string;
  estimateMinor: number;
  expectedBenefit: string;
  qualityEvaluation: QualityEvaluationSnapshot;
  overCapAuthorizationId?: string;
};

export type OverCapMatch = {
  authorizationId: string;
  operationRef: string;
  amountMinor: number;
  capKind: 'portfolio_lifetime' | 'project_daily';
  expiresAt: string | null;
};

export type OperationPreview = {
  operationRef: string;
  kind: OperationKind;
  targetId?: string;
  provider: string;
  model: string;
  capability: OperationCapability;
  estimatedCostMinor: number;
  expectedBenefit: string;
  qualityEvaluation: QualityEvaluationSnapshot;
  withinCap: boolean;
  capImpact: {
    cap: 'portfolio_lifetime' | 'project_daily' | null;
    remainingMinor: number;
    portfolioRemainingMinor: number;
    projectDailyRemainingMinor: number;
  };
  overCapRequired: boolean;
  overCapAuthorization?: OverCapMatch;
};

export type OperationConfirmation = {
  authorizationRef: string;
  operationRef: string;
  kind: OperationKind;
  targetId?: string;
  capability: OperationCapability;
  provider: string;
  model: string;
  estimateMinor: number;
  expectedBenefit: string;
  qualityEvaluation: QualityEvaluationSnapshot;
  overCapAuthorizationId?: string;
  expiresAt: string;
  snapshot: OperationSnapshot;
  snapshotFingerprint: string;
};

export type ConsumedOperationConfirmation = {
  authorizationRef: string;
  operationRef: string;
  kind: OperationKind;
  targetId?: string;
  estimateMinor: number;
  snapshot: OperationSnapshot;
  snapshotFingerprint: string;
  overCapAuthorizationId?: string;
};

export type OperationErrorCode =
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'PROJECT_PAUSED'
  | 'CAP_REACHED'
  | 'OVER_CAP_NOT_AUTHORIZED'
  | 'ESTIMATE_STALE'
  | 'CONFIRMATION_INVALID'
  | 'CONFIRMATION_CONSUMED'
  | 'CONFIRMATION_EXPIRED'
  | 'CONFIRMATION_STALE'
  | 'RUN_IN_FLIGHT'
  | 'RATE_LIMITED'
  | 'NO_PROVIDER_CONFIGURED'
  | 'PROVIDER_NOT_CONFIGURED'
  | 'QUALITY_EVALUATION_REQUIRED'
  | 'QUALITY_BELOW_TARGET'
  | 'PROVIDER_UNAVAILABLE';

const PLAIN: Record<OperationErrorCode, string> = {
  INVALID_INPUT: 'That input is not valid. Check the fields and try again.',
  NOT_FOUND: 'That project was not found.',
  PROJECT_PAUSED: 'The project is paused. Resume it before running.',
  CAP_REACHED: 'A spending cap is reached. Wait for the reset, authorize one operation, or raise the cap.',
  OVER_CAP_NOT_AUTHORIZED: 'That one-operation authorization is not valid for this operation and amount.',
  ESTIMATE_STALE: 'The estimate changed. Review the updated preview before confirming.',
  CONFIRMATION_INVALID: 'That confirmation is not valid for this operation.',
  CONFIRMATION_CONSUMED: 'That confirmation was already used. Confirm the operation again.',
  CONFIRMATION_EXPIRED: 'That confirmation expired. Review the preview and confirm again.',
  CONFIRMATION_STALE: 'The provider, model, quality or estimate changed. Review the updated preview before confirming.',
  RUN_IN_FLIGHT: 'A manual run is already queued or running for this project.',
  RATE_LIMITED: 'Manual runs are limited to one per minute. Try again shortly.',
  NO_PROVIDER_CONFIGURED: 'No provider is configured for this operation.',
  PROVIDER_NOT_CONFIGURED: 'That provider is not configured for this capability.',
  QUALITY_EVALUATION_REQUIRED: 'That provider has no fresh quality evaluation. Evaluate it before switching.',
  QUALITY_BELOW_TARGET: 'That provider does not meet the quality target. The current provider stays in place.',
  PROVIDER_UNAVAILABLE: 'The provider preview could not be prepared. Try again in a moment.',
};

export class OperationError extends Error {
  readonly code: OperationErrorCode;
  readonly retryable = false;
  readonly field?: string;

  constructor(code: OperationErrorCode, message?: string, options: { field?: string } = {}) {
    super(message ?? PLAIN[code]);
    this.name = 'OperationError';
    this.code = code;
    this.field = options.field;
  }
}

export function capabilityForKind(kind: OperationKind): OperationCapability {
  if (kind === 'run') return 'reasoning';
  if (kind === 'research') return 'search';
  return 'render';
}

export function expectedBenefitFor(kind: OperationKind): string {
  if (kind === 'run') return 'Produces one fresh set of drafts for your next posting cycle.';
  if (kind === 'research') return 'Researches the niche with sourced claims for your strategy.';
  return 'Renders the selected content so it can be submitted for approval.';
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) out[key] = canonicalize(entry);
    }
    return out;
  }
  return value;
}

export function snapshotFingerprint(snapshot: OperationSnapshot): string {
  const canonical = {
    capability: snapshot.capability,
    estimateMinor: snapshot.estimateMinor,
    expectedBenefit: snapshot.expectedBenefit,
    kind: snapshot.kind,
    model: snapshot.model,
    operationRef: snapshot.operationRef,
    overCapAuthorizationId: snapshot.overCapAuthorizationId ?? null,
    projectId: snapshot.projectId,
    provider: snapshot.provider,
    qualityEvaluation: {
      basis: snapshot.qualityEvaluation.basis,
      evaluatedAt: snapshot.qualityEvaluation.evaluatedAt,
      score: snapshot.qualityEvaluation.score,
    },
    targetId: snapshot.targetId ?? null,
  };
  return createHash('sha256').update(JSON.stringify(canonicalize(canonical))).digest('hex');
}

function requireKind(raw: unknown): OperationKind {
  if (typeof raw !== 'string' || !(OPERATION_KINDS as readonly string[]).includes(raw)) {
    throw new OperationError('INVALID_INPUT', 'kind must be run, research or render.', { field: 'kind' });
  }
  return raw as OperationKind;
}

function requireOperationRef(raw: unknown, field = 'operationRef'): string {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new OperationError('INVALID_INPUT', `${field} is required.`, { field });
  }
  const trimmed = raw.trim();
  if (trimmed.length > 200) {
    throw new OperationError('INVALID_INPUT', `${field} must be 200 characters or fewer.`, { field });
  }
  return trimmed;
}

function optionalTarget(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') {
    throw new OperationError('INVALID_INPUT', 'targetId must be a string.', { field: 'targetId' });
  }
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  if (trimmed.length > 200) {
    throw new OperationError('INVALID_INPUT', 'targetId must be 200 characters or fewer.', {
      field: 'targetId',
    });
  }
  return trimmed;
}

function requireEstimate(raw: unknown, min = 0): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min) {
    throw new OperationError(
      'INVALID_INPUT',
      `estimateMinor must be an integer of at least ${min}.`,
      { field: 'estimateMinor' },
    );
  }
  return raw;
}

/* -------------------------------------------------------------------------- *
 * Over-cap matching helpers.
 * -------------------------------------------------------------------------- */

type OverCapRow = typeof overCapAuthorizations.$inferSelect;

function overCapIsUsable(row: OverCapRow | undefined, at: Date): row is OverCapRow {
  if (!row) return false;
  if (row.consumedAt !== null) return false;
  if (row.expiresAt !== null && row.expiresAt.getTime() <= at.getTime()) return false;
  return true;
}

async function findMatchingOverCap(
  db: Db,
  projectId: string,
  operationRef: string,
  amountMinor: number,
  at: Date,
): Promise<OverCapMatch | undefined> {
  const [row] = await db
    .select()
    .from(overCapAuthorizations)
    .where(
      and(
        eq(overCapAuthorizations.projectId, projectId),
        eq(overCapAuthorizations.operationRef, operationRef),
        eq(overCapAuthorizations.amountMinor, amountMinor),
      ),
    )
    .limit(1);
  if (!overCapIsUsable(row, at)) return undefined;
  return {
    authorizationId: row!.authorizationId,
    operationRef: row!.operationRef,
    amountMinor: row!.amountMinor,
    capKind: row!.capKind,
    expiresAt: row!.expiresAt ? row!.expiresAt.toISOString() : null,
  };
}

async function requireBoundOverCap(
  db: Db,
  projectId: string,
  authorizationId: string,
  operationRef: string,
  amountMinor: number,
  at: Date,
): Promise<void> {
  const [row] = await db
    .select()
    .from(overCapAuthorizations)
    .where(eq(overCapAuthorizations.authorizationId, authorizationId))
    .limit(1);
  if (
    !row ||
    row.projectId !== projectId ||
    row.operationRef !== operationRef ||
    row.amountMinor !== amountMinor ||
    !overCapIsUsable(row, at)
  ) {
    throw new OperationError('OVER_CAP_NOT_AUTHORIZED');
  }
}

/* -------------------------------------------------------------------------- *
 * Preview.
 * -------------------------------------------------------------------------- */

export async function previewOperation(
  db: Db,
  ownerId: string,
  rawProjectId: string,
  input: { kind: string; targetId?: string | null; operationRef?: string | null },
  options: { now?: () => Date } = {},
): Promise<OperationPreview> {
  const projectId = await requireOwnedProject(db, ownerId, rawProjectId);
  const kind = requireKind(input.kind);
  const targetId = optionalTarget(input.targetId);
  const operationRef =
    input.operationRef === undefined || input.operationRef === null || input.operationRef === ''
      ? `console:${kind}:${randomUUID()}`
      : requireOperationRef(input.operationRef);
  const capability = capabilityForKind(kind);
  const now = options.now ?? (() => new Date());
  const at = now();

  const caps = await readCaps(db, projectId, { now });
  const ceilingMinor = Math.max(
    caps.portfolio.limitMinor,
    caps.projectDaily.limitMinor,
    10_000_000,
  );
  let selection;
  try {
    selection = await choose(db, {
      projectId,
      capability: capability as Capability,
      costCeilingMinor: ceilingMinor,
      qualityTarget: 'best',
      now: at,
    });
  } catch (error) {
    if (error instanceof ProviderError) {
      if (error.code === 'NO_PROVIDER_CONFIGURED') {
        throw new OperationError(
          'NO_PROVIDER_CONFIGURED',
          `No provider is configured for ${capability}.`,
        );
      }
      if (error.code === 'QUALITY_BELOW_TARGET' || error.code === 'QUALITY_OVERRIDE_REQUIRED') {
        throw new OperationError('QUALITY_BELOW_TARGET', error.message);
      }
      throw new OperationError('PROVIDER_UNAVAILABLE', error.message);
    }
    throw error;
  }

  const estimateMinor = selection.estimateMinor;
  const portfolioRemainingMinor = Math.max(
    0,
    caps.portfolio.limitMinor - caps.portfolio.spentMinor - caps.portfolio.reservedMinor,
  );
  const projectDailyRemainingMinor = Math.max(
    0,
    caps.projectDaily.limitMinor - caps.projectDaily.spentMinor - caps.projectDaily.reservedMinor,
  );
  const withinPortfolio = estimateMinor <= portfolioRemainingMinor;
  const withinDaily = estimateMinor <= projectDailyRemainingMinor;
  const withinCap = withinPortfolio && withinDaily;
  const overCapAuthorization = await findMatchingOverCap(
    db,
    projectId,
    operationRef,
    estimateMinor,
    at,
  );

  return {
    operationRef,
    kind,
    ...(targetId === undefined ? {} : { targetId }),
    provider: selection.provider,
    model: selection.model,
    capability,
    estimatedCostMinor: estimateMinor,
    expectedBenefit: expectedBenefitFor(kind),
    qualityEvaluation: selection.qualityEvidence,
    withinCap,
    capImpact: {
      cap: withinCap ? null : !withinPortfolio ? 'portfolio_lifetime' : 'project_daily',
      remainingMinor: withinPortfolio ? portfolioRemainingMinor : projectDailyRemainingMinor,
      portfolioRemainingMinor,
      projectDailyRemainingMinor,
    },
    overCapRequired: !withinCap,
    ...(overCapAuthorization ? { overCapAuthorization } : {}),
  };
}

/* -------------------------------------------------------------------------- *
 * Confirm.
 * -------------------------------------------------------------------------- */

function snapshotFromPreview(
  projectId: string,
  preview: OperationPreview,
  overCapAuthorizationId: string | undefined,
): OperationSnapshot {
  return {
    projectId,
    operationRef: preview.operationRef,
    kind: preview.kind,
    ...(preview.targetId === undefined ? {} : { targetId: preview.targetId }),
    capability: preview.capability,
    provider: preview.provider,
    model: preview.model,
    estimateMinor: preview.estimatedCostMinor,
    expectedBenefit: preview.expectedBenefit,
    qualityEvaluation: {
      score: preview.qualityEvaluation.score,
      basis: preview.qualityEvaluation.basis,
      evaluatedAt: preview.qualityEvaluation.evaluatedAt,
    },
    ...(overCapAuthorizationId === undefined ? {} : { overCapAuthorizationId }),
  };
}

function snapshotFromRow(row: OperationConfirmationRow): OperationSnapshot {
  const quality = row.qualityEvaluation as Partial<QualityEvaluationSnapshot>;
  return {
    projectId: row.projectId,
    operationRef: row.operationRef,
    kind: row.kind as OperationKind,
    ...(row.targetId ? { targetId: row.targetId } : {}),
    capability: row.capability as OperationCapability,
    provider: row.provider,
    model: row.model,
    estimateMinor: row.estimateMinor,
    expectedBenefit: row.expectedBenefit,
    qualityEvaluation: {
      score: typeof quality.score === 'number' ? quality.score : 0,
      basis: typeof quality.basis === 'string' ? quality.basis : '',
      evaluatedAt: typeof quality.evaluatedAt === 'string' ? quality.evaluatedAt : '',
    },
    ...(row.overCapAuthorizationId ? { overCapAuthorizationId: row.overCapAuthorizationId } : {}),
  };
}

export async function confirmOperation(
  db: Db,
  ownerId: string,
  rawProjectId: string,
  input: {
    operationRef: string;
    kind: string;
    targetId?: string | null;
    estimateMinor: number;
    note: string;
    overCapAuthorizationId?: string | null;
  },
  options: { now?: () => Date } = {},
): Promise<OperationConfirmation> {
  const projectId = await requireOwnedProject(db, ownerId, rawProjectId);
  const operationRef = requireOperationRef(input.operationRef);
  const kind = requireKind(input.kind);
  const targetId = optionalTarget(input.targetId);
  const estimateMinor = requireEstimate(input.estimateMinor, 0);
  if (typeof input.note !== 'string' || input.note.trim() === '') {
    throw new OperationError('INVALID_INPUT', 'A note is required.', { field: 'note' });
  }
  const note = input.note.trim();
  if (note.length > 500) {
    throw new OperationError('INVALID_INPUT', 'note must be 500 characters or fewer.', {
      field: 'note',
    });
  }
  let overCapAuthorizationId: string | undefined;
  if (input.overCapAuthorizationId !== undefined && input.overCapAuthorizationId !== null) {
    if (typeof input.overCapAuthorizationId !== 'string' || input.overCapAuthorizationId.trim() === '') {
      throw new OperationError('INVALID_INPUT', 'overCapAuthorizationId must be a non-empty string.', {
        field: 'overCapAuthorizationId',
      });
    }
    overCapAuthorizationId = input.overCapAuthorizationId.trim();
  }

  const now = options.now ?? (() => new Date());
  const at = now();
  const preview = await previewOperation(
    db,
    ownerId,
    projectId,
    { kind, targetId, operationRef },
    { now },
  );
  if (preview.estimatedCostMinor !== estimateMinor) {
    throw new OperationError('ESTIMATE_STALE');
  }
  if (!preview.withinCap) {
    if (!overCapAuthorizationId) {
      throw new OperationError('CAP_REACHED');
    }
    await requireBoundOverCap(
      db,
      projectId,
      overCapAuthorizationId,
      operationRef,
      estimateMinor,
      at,
    );
  } else if (overCapAuthorizationId) {
    await requireBoundOverCap(
      db,
      projectId,
      overCapAuthorizationId,
      operationRef,
      estimateMinor,
      at,
    );
  }

  const snapshot = snapshotFromPreview(projectId, preview, overCapAuthorizationId);
  const fingerprint = snapshotFingerprint(snapshot);
  const authorizationRef = randomUUID();
  const expiresAt = new Date(at.getTime() + OPERATION_CONFIRMATION_TTL_MS);

  await transaction(async (tx) => {
    await tx.insert(operationConfirmations).values({
      authorizationRef,
      projectId,
      operationRef,
      kind,
      targetId: targetId ?? null,
      capability: preview.capability,
      provider: preview.provider,
      model: preview.model,
      estimateMinor,
      qualityEvaluation: snapshot.qualityEvaluation as unknown as Record<string, unknown>,
      expectedBenefit: preview.expectedBenefit,
      snapshotFingerprint: fingerprint,
      overCapAuthorizationId: overCapAuthorizationId ?? null,
      note,
      issuedAt: at,
      expiresAt,
      consumedAt: null,
    });
    await appendAudit(tx, {
      projectId,
      actor: 'owner',
      action: 'OPERATION_CONFIRMED',
      subjectKind: 'operation_confirmation',
      subjectId: authorizationRef,
      details: {
        authorizationRef,
        operationRef,
        kind,
        capability: preview.capability,
        provider: preview.provider,
        model: preview.model,
        estimateMinor,
        snapshotFingerprint: fingerprint,
        ...(overCapAuthorizationId ? { overCapAuthorizationId } : {}),
      },
      occurredAt: at,
    });
  }, db);

  return {
    authorizationRef,
    operationRef,
    kind,
    ...(targetId === undefined ? {} : { targetId }),
    capability: preview.capability,
    provider: preview.provider,
    model: preview.model,
    estimateMinor,
    expectedBenefit: preview.expectedBenefit,
    qualityEvaluation: snapshot.qualityEvaluation,
    ...(overCapAuthorizationId ? { overCapAuthorizationId } : {}),
    expiresAt: expiresAt.toISOString(),
    snapshot,
    snapshotFingerprint: fingerprint,
  };
}

/* -------------------------------------------------------------------------- *
 * Validate / consume confirmation.
 * -------------------------------------------------------------------------- */

type LockedConfirmation = {
  row: OperationConfirmationRow;
  snapshot: OperationSnapshot;
  preview: OperationPreview;
};

async function lockAndValidateConfirmation(
  tx: Db,
  ownerId: string,
  projectId: string,
  input: {
    authorizationRef: string;
    operationRef: string;
    kind: OperationKind;
    targetId?: string;
    estimateMinor: number;
    overCapAuthorizationId?: string;
  },
  at: Date,
): Promise<LockedConfirmation> {
  const [row] = await tx
    .select()
    .from(operationConfirmations)
    .where(eq(operationConfirmations.authorizationRef, input.authorizationRef))
    .for('update')
    .limit(1);
  if (!row || row.projectId !== projectId) {
    throw new OperationError('CONFIRMATION_INVALID');
  }
  if (
    row.operationRef !== input.operationRef ||
    row.kind !== input.kind ||
    row.estimateMinor !== input.estimateMinor ||
    (input.targetId !== undefined && (row.targetId ?? undefined) !== input.targetId)
  ) {
    throw new OperationError('CONFIRMATION_INVALID');
  }
  if (row.consumedAt !== null) {
    throw new OperationError('CONFIRMATION_CONSUMED');
  }
  if (row.expiresAt.getTime() <= at.getTime()) {
    throw new OperationError('CONFIRMATION_EXPIRED');
  }
  if (
    input.overCapAuthorizationId !== undefined &&
    (row.overCapAuthorizationId ?? undefined) !== input.overCapAuthorizationId
  ) {
    throw new OperationError('CONFIRMATION_INVALID');
  }

  const preview = await previewOperation(
    tx,
    ownerId,
    projectId,
    {
      kind: row.kind,
      ...(row.targetId ? { targetId: row.targetId } : {}),
      operationRef: row.operationRef,
    },
    { now: () => at },
  );

  let currentOvercapId: string | undefined;
  if (row.overCapAuthorizationId) {
    if (
      !preview.overCapAuthorization ||
      preview.overCapAuthorization.authorizationId !== row.overCapAuthorizationId
    ) {
      throw new OperationError('CONFIRMATION_STALE');
    }
    await requireBoundOverCap(
      tx,
      projectId,
      row.overCapAuthorizationId,
      row.operationRef,
      row.estimateMinor,
      at,
    );
    currentOvercapId = row.overCapAuthorizationId;
  }

  const current = {
    projectId: row.projectId,
    operationRef: row.operationRef,
    kind: row.kind,
    ...(row.targetId ? { targetId: row.targetId } : {}),
    capability: row.capability,
    provider: preview.provider,
    model: preview.model,
    estimateMinor: preview.estimatedCostMinor,
    expectedBenefit: preview.expectedBenefit,
    qualityEvaluation: {
      score: preview.qualityEvaluation.score,
      basis: preview.qualityEvaluation.basis,
      evaluatedAt: preview.qualityEvaluation.evaluatedAt,
    },
    ...(currentOvercapId ? { overCapAuthorizationId: currentOvercapId } : {}),
  } as OperationSnapshot;

  const stored = snapshotFromRow(row);
  const currentFp = snapshotFingerprint(current);
  const sameQuality =
    JSON.stringify(canonicalize(stored.qualityEvaluation)) ===
    JSON.stringify(canonicalize(current.qualityEvaluation));
  const same =
    stored.projectId === current.projectId &&
    stored.operationRef === current.operationRef &&
    stored.kind === current.kind &&
    (stored.targetId ?? undefined) === (current.targetId ?? undefined) &&
    stored.capability === current.capability &&
    stored.provider === current.provider &&
    stored.model === current.model &&
    stored.estimateMinor === current.estimateMinor &&
    stored.expectedBenefit === current.expectedBenefit &&
    (stored.overCapAuthorizationId ?? undefined) ===
      (current.overCapAuthorizationId ?? undefined) &&
    sameQuality &&
    row.snapshotFingerprint === currentFp;
  if (!same) {
    throw new OperationError('CONFIRMATION_STALE');
  }

  return { row, snapshot: stored, preview };
}

export async function consumeOperationConfirmation(
  db: Db,
  ownerId: string,
  rawProjectId: string,
  input: {
    authorizationRef: string;
    operationRef: string;
    kind: string;
    targetId?: string | null;
    estimateMinor: number;
    overCapAuthorizationId?: string | null;
  },
  options: { now?: () => Date } = {},
): Promise<ConsumedOperationConfirmation> {
  const projectId = await requireOwnedProject(db, ownerId, rawProjectId);
  if (typeof input.authorizationRef !== 'string' || input.authorizationRef.trim() === '') {
    throw new OperationError('INVALID_INPUT', 'authorizationRef is required.', {
      field: 'authorizationRef',
    });
  }
  const authorizationRef = input.authorizationRef.trim();
  const operationRef = requireOperationRef(input.operationRef);
  const kind = requireKind(input.kind);
  const targetId = optionalTarget(input.targetId);
  const estimateMinor = requireEstimate(input.estimateMinor, 0);
  const overCapAuthorizationId =
    input.overCapAuthorizationId === undefined || input.overCapAuthorizationId === null
      ? undefined
      : String(input.overCapAuthorizationId).trim();
  const now = options.now ?? (() => new Date());
  const at = now();

  return transaction(async (tx) => {
    const handle = tx as unknown as Db;
    const locked = await lockAndValidateConfirmation(
      handle,
      ownerId,
      projectId,
      {
        authorizationRef,
        operationRef,
        kind,
        ...(targetId === undefined ? {} : { targetId }),
        estimateMinor,
        ...(overCapAuthorizationId ? { overCapAuthorizationId } : {}),
      },
      at,
    );
    const updated = await tx
      .update(operationConfirmations)
      .set({ consumedAt: at })
      .where(
        and(
          eq(operationConfirmations.authorizationRef, authorizationRef),
          sql`${operationConfirmations.consumedAt} IS NULL`,
        ),
      )
      .returning({ authorizationRef: operationConfirmations.authorizationRef });
    if (updated.length !== 1) throw new OperationError('CONFIRMATION_CONSUMED');
    return {
      authorizationRef,
      operationRef: locked.row.operationRef,
      kind: locked.row.kind as OperationKind,
      ...(locked.row.targetId ? { targetId: locked.row.targetId } : {}),
      estimateMinor: locked.row.estimateMinor,
      snapshot: locked.snapshot,
      snapshotFingerprint: locked.row.snapshotFingerprint,
      ...(locked.row.overCapAuthorizationId
        ? { overCapAuthorizationId: locked.row.overCapAuthorizationId }
        : {}),
    };
  }, db);
}

/* -------------------------------------------------------------------------- *
 * runNow — manual-only run gated by a consumed W8 confirmation.
 * -------------------------------------------------------------------------- */

export async function runNow(
  db: Db,
  ownerId: string,
  rawProjectId: string,
  input: { operationRef: string; estimateMinor: number; authorizationRef: string },
  options: { now?: () => Date } = {},
): Promise<{ jobId: string; started: true; reservationId: string }> {
  const projectId = await requireOwnedProject(db, ownerId, rawProjectId);
  const operationRef = requireOperationRef(input.operationRef);
  const estimateMinor = requireEstimate(input.estimateMinor, 0);
  if (typeof input.authorizationRef !== 'string' || input.authorizationRef.trim() === '') {
    throw new OperationError('INVALID_INPUT', 'authorizationRef is required.', {
      field: 'authorizationRef',
    });
  }
  const authorizationRef = input.authorizationRef.trim();
  const now = options.now ?? (() => new Date());
  const at = now();

  return transaction(async (tx) => {
    const handle = tx as unknown as Db;
    await requireOwnedProject(handle, ownerId, projectId);
    const [lifecycle] = await tx
      .select({ state: lifecycleStates.state })
      .from(lifecycleStates)
      .where(eq(lifecycleStates.projectId, projectId))
      .limit(1);
    if (lifecycle?.state === 'Paused') {
      throw new OperationError('PROJECT_PAUSED');
    }
    const active = await tx
      .select({ jobId: jobs.jobId })
      .from(jobs)
      .where(
        and(
          eq(jobs.projectId, projectId),
          eq(jobs.kind, 'run.manual'),
          inArray(jobs.status, ['queued', 'running']),
        ),
      )
      .limit(1);
    if (active.length > 0) {
      throw new OperationError('RUN_IN_FLIGHT');
    }
    const rate = await checkRateLimit(handle, {
      bucket: `run:manual:${projectId}`,
      now: at,
      max: 1,
      windowMs: RUN_RATE_LIMIT_WINDOW_MS,
    });
    if (!rate.ok) {
      throw new OperationError('RATE_LIMITED');
    }

    const locked = await lockAndValidateConfirmation(
      handle,
      ownerId,
      projectId,
      {
        authorizationRef,
        operationRef,
        kind: 'run',
        estimateMinor,
      },
      at,
    );
    const snapshot = locked.snapshot;
    const expiresAt = reservationExpiresAt(snapshot.capability as Capability, at);
    const reservation = await reserve(
      handle,
      projectId,
      snapshot.estimateMinor,
      snapshot.operationRef,
      expiresAt,
      {
        capability: snapshot.capability as Capability,
        ceilingMinor: snapshot.estimateMinor,
        now: () => at,
        ...(snapshot.overCapAuthorizationId
          ? {
              authorizationId: snapshot.overCapAuthorizationId,
              requireAuthorization: true,
            }
          : {}),
      },
    );
    const consumed = await tx
      .update(operationConfirmations)
      .set({ consumedAt: at })
      .where(
        and(
          eq(operationConfirmations.authorizationRef, authorizationRef),
          sql`${operationConfirmations.consumedAt} IS NULL`,
        ),
      )
      .returning({ authorizationRef: operationConfirmations.authorizationRef });
    if (consumed.length !== 1) throw new OperationError('CONFIRMATION_CONSUMED');

    const job = await enqueue(
      tx,
      projectId,
      {
        kind: 'run.manual',
        payload: {
          operationRef: snapshot.operationRef,
          estimateMinor: snapshot.estimateMinor,
          snapshot,
          snapshotFingerprint: locked.row.snapshotFingerprint,
          reservationId: reservation.reservationId,
        },
      },
      { now: () => at },
    );
    await appendAudit(tx, {
      projectId,
      actor: 'owner',
      action: 'run.started',
      subjectKind: 'job',
      subjectId: job.jobId,
      details: {
        jobId: job.jobId,
        operationRef: snapshot.operationRef,
        snapshotFingerprint: locked.row.snapshotFingerprint,
        reservationId: reservation.reservationId,
      },
      occurredAt: at,
    });
    return {
      jobId: job.jobId,
      started: true as const,
      reservationId: reservation.reservationId,
    };
  }, db);
}

/* -------------------------------------------------------------------------- *
 * Provider controls and switch.
 * -------------------------------------------------------------------------- */

type NormalizedEntry = {
  provider: string;
  model: string;
  estimateMinor: number;
  supportsHardLimit: boolean;
};

function normalizeEntry(raw: unknown): NormalizedEntry | null {
  if (typeof raw === 'string' && raw.trim() !== '') {
    return { provider: raw, model: raw, estimateMinor: 0, supportsHardLimit: true };
  }
  if (raw !== null && typeof raw === 'object') {
    const record = raw as Record<string, unknown>;
    const name = record['provider'] ?? record['name'] ?? record['id'];
    if (typeof name !== 'string' || name.trim() === '') return null;
    const est = record['estimateMinor'] ?? record['estimate'] ?? record['costMinor'] ?? 0;
    return {
      provider: name,
      model: typeof record['model'] === 'string' && record['model'].trim() !== '' ? record['model'] : name,
      estimateMinor: typeof est === 'number' && Number.isFinite(est) && est >= 0 ? Math.trunc(est) : 0,
      supportsHardLimit: record['supportsHardLimit'] !== false,
    };
  }
  return null;
}

export type ProviderControlGroup = {
  capability: Capability;
  current: NormalizedEntry | null;
  entries: NormalizedEntry[];
  evaluations: Array<{
    provider: string;
    score: number;
    basis: string;
    evaluatedAt: string;
    expiresAt: string;
    fresh: boolean;
  }>;
};

export type ProviderControls = {
  projectId: string;
  groups: ProviderControlGroup[];
};

const QUALITY_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

async function readProviderControlsFrom(db: Db, projectId: string, at: Date): Promise<ProviderControls> {
  const configs = await db
    .select()
    .from(providerConfigs)
    .where(eq(providerConfigs.projectId, projectId));
  const evaluations = await db
    .select()
    .from(qualityEvaluations)
    .orderBy(desc(qualityEvaluations.evaluatedAt), desc(qualityEvaluations.evaluationId));
  const latestByCapabilityProvider = new Map<string, (typeof evaluations)[number]>();
  for (const row of evaluations) {
    const key = `${row.capability}:${row.provider}`;
    if (!latestByCapabilityProvider.has(key)) latestByCapabilityProvider.set(key, row);
  }
  const groups: ProviderControlGroup[] = configs
    .slice()
    .sort((a, b) => String(a.capability).localeCompare(String(b.capability)))
    .map((config) => {
      const entries = (Array.isArray(config.providers) ? config.providers : [])
        .map(normalizeEntry)
        .filter((entry): entry is NormalizedEntry => entry !== null);
      const evals = entries.map((entry) => {
        const row = latestByCapabilityProvider.get(`${config.capability}:${entry.provider}`);
        if (!row) {
          return {
            provider: entry.provider,
            score: 0,
            basis: 'no evaluation',
            evaluatedAt: '',
            expiresAt: '',
            fresh: false,
          };
        }
        const fresh =
          row.expiresAt.getTime() > at.getTime() &&
          at.getTime() - row.evaluatedAt.getTime() <= QUALITY_MAX_AGE_MS;
        return {
          provider: entry.provider,
          score: row.score,
          basis: row.basis,
          evaluatedAt: row.evaluatedAt.toISOString(),
          expiresAt: row.expiresAt.toISOString(),
          fresh,
        };
      });
      return {
        capability: config.capability,
        current: entries[0] ?? null,
        entries,
        evaluations: evals,
      };
    });
  return { projectId, groups };
}

export async function readProviderControls(
  db: Db,
  ownerId: string,
  rawProjectId: string,
  options: { now?: () => Date } = {},
): Promise<ProviderControls> {
  const projectId = await requireOwnedProject(db, ownerId, rawProjectId);
  const now = options.now ?? (() => new Date());
  return readProviderControlsFrom(db, projectId, now());
}

export async function switchProvider(
  db: Db,
  ownerId: string,
  rawProjectId: string,
  input: { capability: string; provider: string; note?: string | null },
  options: { now?: () => Date } = {},
): Promise<ProviderControls> {
  const projectId = await requireOwnedProject(db, ownerId, rawProjectId);
  const capability = input.capability as Capability;
  if (typeof input.capability !== 'string' || input.capability.trim() === '') {
    throw new OperationError('INVALID_INPUT', 'capability is required.', { field: 'capability' });
  }
  if (typeof input.provider !== 'string' || input.provider.trim() === '') {
    throw new OperationError('INVALID_INPUT', 'provider is required.', { field: 'provider' });
  }
  const provider = input.provider.trim();
  const now = options.now ?? (() => new Date());
  const at = now();

  const [config] = await db
    .select()
    .from(providerConfigs)
    .where(
      and(
        eq(providerConfigs.projectId, projectId),
        eq(providerConfigs.capability, capability),
      ),
    )
    .limit(1);
  if (!config || !Array.isArray(config.providers) || config.providers.length === 0) {
    throw new OperationError('NO_PROVIDER_CONFIGURED');
  }
  const entries = config.providers.map(normalizeEntry);
  const index = entries.findIndex((entry) => entry?.provider === provider);
  if (index < 0) {
    throw new OperationError('PROVIDER_NOT_CONFIGURED');
  }
  const current = entries[0]!;
  if (index === 0) {
    return readProviderControlsFrom(db, projectId, at);
  }

  const evalRows = await db
    .select()
    .from(qualityEvaluations)
    .where(
      and(eq(qualityEvaluations.capability, capability), eq(qualityEvaluations.provider, provider)),
    )
    .orderBy(desc(qualityEvaluations.evaluatedAt), desc(qualityEvaluations.evaluationId))
    .limit(1);
  const selectedEval = evalRows[0];
  const fresh =
    selectedEval &&
    selectedEval.expiresAt.getTime() > at.getTime() &&
    at.getTime() - selectedEval.evaluatedAt.getTime() <= QUALITY_MAX_AGE_MS;
  if (!selectedEval || !fresh) {
    throw new OperationError('QUALITY_EVALUATION_REQUIRED');
  }

  let bestScore = selectedEval.score;
  for (const entry of entries) {
    if (!entry || entry.provider === provider) continue;
    const rows = await db
      .select()
      .from(qualityEvaluations)
      .where(
        and(
          eq(qualityEvaluations.capability, capability),
          eq(qualityEvaluations.provider, entry.provider),
        ),
      )
      .orderBy(desc(qualityEvaluations.evaluatedAt), desc(qualityEvaluations.evaluationId))
      .limit(1);
    const row = rows[0];
    if (
      row &&
      row.expiresAt.getTime() > at.getTime() &&
      at.getTime() - row.evaluatedAt.getTime() <= QUALITY_MAX_AGE_MS &&
      row.score > bestScore
    ) {
      bestScore = row.score;
    }
  }
  if (selectedEval.score < bestScore) {
    throw new OperationError('QUALITY_BELOW_TARGET');
  }

  const reordered = [
    config.providers[index],
    ...config.providers.filter((_, i) => i !== index),
  ];
  await transaction(async (tx) => {
    await tx
      .update(providerConfigs)
      .set({ providers: reordered })
      .where(
        and(
          eq(providerConfigs.projectId, projectId),
          eq(providerConfigs.capability, capability),
        ),
      );
    await appendAudit(tx, {
      projectId,
      actor: 'owner',
      action: 'PROVIDER_SWITCHED',
      subjectKind: 'provider_config',
      subjectId: capability,
      details: {
        capability,
        from: current.provider,
        to: provider,
        score: selectedEval.score,
      },
      occurredAt: at,
    });
  }, db);
  return readProviderControlsFrom(db, projectId, at);
}

export type { CapView };
