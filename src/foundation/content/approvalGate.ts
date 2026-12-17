/**
 * ApprovalGate: single-use, tuple-bound authorizations (C9, BR4.7, BR4.12,
 * BR4.14, BR4.15, FR10.6).
 *
 * `authorize` issues a 15-minute Authorization bound to the exact tuple
 * (projectId, approvalId, contentHash, action, subjectId, version, amountMinor)
 * from an Approved ReviewItem with an Active Approval. `consumeAuthorization`
 * revalidates every field transactionally — tuple, Approval Active, ReviewItem
 * Approved same version/hash, ContentItem current version/hash, project not
 * Paused, consumedAt null and expiresAt future — before setting consumedAt once.
 *
 * Both transactions lock in the global order lifecycle_state FOR SHARE ->
 * content_item FOR UPDATE (when referenced) -> review_item FOR UPDATE ->
 * approval FOR UPDATE -> authorization FOR UPDATE (consume only). A deadlock
 * or serialization failure restarts from the non-locking read and re-runs every
 * lock and validation from scratch.
 *
 * U4 issues Authorizations only; it never sends a DM, publishes, charges or
 * refunds.
 */

import { and, asc, desc, eq, isNull } from 'drizzle-orm';

import { appendAudit } from '../audit/writer';
import { transaction, type Db, type Tx } from '../db/client';
import type { AuditActor } from '../db/schema';
import { lifecycleStates, projects } from '../db/schema';
import {
  approvals,
  authorizations,
  contentEvaluations,
  contentItems,
  reviewItems,
  type ApprovalRow,
  type AuthorizationRow,
  type ContentItemRow,
  type ReviewItemRow,
} from '../db/u4-schema';
import { scope } from '../db/tenancy';
import { refundContentHash, type AuthorityAction } from '../../shared/contracts/v1';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import { ContentError, runWithRetry } from './contentRepo';

type Handle = Db | Tx;

/* -------------------------------------------------------------------------- *
 * Public shapes.
 * -------------------------------------------------------------------------- */

export type AuthorityRequest = {
  projectId: string;
  approvalId: string;
  contentHash: string;
  action: AuthorityAction;
  subjectId: string;
  amountMinor?: number;
};

export type Authorization = {
  authorizationId: string;
  projectId: string;
  approvalId: string;
  contentHash: string;
  action: AuthorityAction;
  subjectId: string;
  amountMinor: number | null;
  version: number;
  expiresAt: string;
  singleUse: boolean;
  consumedAt: string | null;
};

export type ConsumeTuple = {
  projectId?: string;
  approvalId?: string;
  contentHash?: string;
  action?: AuthorityAction;
  subjectId?: string;
  version?: number;
  amountMinor?: number | null;
};

export type ApprovalGateOptions = {
  now?: () => Date;
  logger?: Logger;
  actor?: AuditActor;
};

export const AUTHORIZATION_TTL_MS = 15 * 60 * 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireContentEvaluationPassedForGate(
  tx: Handle,
  projectId: string,
  reviewRow: ReviewItemRow,
): Promise<void> {
  if (reviewRow.kind !== 'content') return;
  const [row] = await tx
    .select({ passed: contentEvaluations.passed })
    .from(contentEvaluations)
    .where(
      and(
        eq(contentEvaluations.projectId, projectId),
        eq(contentEvaluations.contentItemId, reviewRow.subjectId),
        eq(contentEvaluations.version, reviewRow.version),
        eq(contentEvaluations.contentHash, reviewRow.contentHash),
      ),
    )
    .orderBy(desc(contentEvaluations.createdAt), desc(contentEvaluations.evaluationId))
    .limit(1);
  if (!row) {
    throw new ContentError(
      'EVALUATION_REQUIRED',
      'The current content version needs a passed quality evaluation before authorization.',
      { field: 'evaluation' },
    );
  }
  if (!row.passed) {
    throw new ContentError(
      'EVALUATION_FAILED',
      'The current content version did not pass quality evaluation.',
      { field: 'evaluation' },
    );
  }
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

function iso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

function asDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function isAction(value: unknown): value is AuthorityAction {
  return (
    value === 'publish' ||
    value === 'sell' ||
    value === 'reply' ||
    value === 'refund' ||
    value === 'quality_override' ||
    value === 'over_cap'
  );
}

function authorizationFromRow(row: AuthorizationRow): Authorization {
  return {
    authorizationId: row.authorizationId,
    projectId: row.projectId,
    approvalId: row.approvalId,
    contentHash: row.contentHash,
    action: row.action,
    subjectId: row.subjectId,
    amountMinor: row.amountMinor,
    version: row.version,
    expiresAt: iso(row.expiresAt),
    singleUse: row.singleUse,
    consumedAt: row.consumedAt === null ? null : iso(row.consumedAt),
  };
}

async function logAuthRefusal(
  db: Handle,
  log: Logger,
  actor: AuditActor,
  at: Date,
  operation: 'authorize' | 'consume',
  error: unknown,
  fields: Record<string, unknown>,
  audit: { projectId?: string; subjectKind?: string; subjectId?: string },
): Promise<void> {
  if (!(error instanceof ContentError)) return;
  log.warn('review.authorization_refused', {
    operation,
    code: error.code,
    ...fields,
  });
  if (error.code === 'NOT_FOUND') return;
  const projectId = audit.projectId;
  if (typeof projectId !== 'string' || !isUuid(projectId)) return;
  const subjectKind = audit.subjectKind ?? 'project';
  const subjectId = audit.subjectId ?? projectId;
  try {
    await appendAudit(db, {
      projectId: scope(projectId).projectId,
      actor,
      action: 'review.authorization_refused',
      subjectKind,
      subjectId,
      details: { operation, code: error.code, ...fields },
      occurredAt: at,
    });
  } catch {
    // Refusal audit is best-effort; the refusal is already logged and thrown.
  }
}

/* -------------------------------------------------------------------------- *
 * Lock helpers (BR4.15 global order).
 * -------------------------------------------------------------------------- */

async function lockLifecycleShare(tx: Handle, projectId: string): Promise<string> {
  const [row] = await tx
    .select({ state: lifecycleStates.state })
    .from(lifecycleStates)
    .where(eq(lifecycleStates.projectId, projectId))
    .for('share')
    .limit(1);
  if (row) return row.state;
  const [project] = await tx
    .select({ projectId: projects.projectId })
    .from(projects)
    .where(eq(projects.projectId, projectId))
    .for('share')
    .limit(1);
  if (!project) {
    throw new ContentError('NOT_FOUND', 'That project was not found.', { field: 'projectId' });
  }
  return 'Not Started';
}

async function lockContentItemBySubject(
  tx: Handle,
  projectId: string,
  kind: ReviewItemRow['kind'],
  subjectId: string,
): Promise<ContentItemRow | null> {
  if (kind !== 'content') return null;
  if (!isUuid(subjectId)) return null;
  const [row] = await tx
    .select()
    .from(contentItems)
    .where(
      and(eq(contentItems.projectId, projectId), eq(contentItems.contentItemId, subjectId)),
    )
    .for('update')
    .limit(1);
  return row ?? null;
}

async function lockReviewItem(
  tx: Handle,
  projectId: string,
  itemId: string,
): Promise<ReviewItemRow | null> {
  const [row] = await tx
    .select()
    .from(reviewItems)
    .where(and(eq(reviewItems.projectId, projectId), eq(reviewItems.itemId, itemId)))
    .for('update')
    .limit(1);
  return row ?? null;
}

async function lockApproval(
  tx: Handle,
  projectId: string,
  approvalId: string,
): Promise<ApprovalRow | null> {
  const [row] = await tx
    .select()
    .from(approvals)
    .where(and(eq(approvals.projectId, projectId), eq(approvals.approvalId, approvalId)))
    .for('update')
    .limit(1);
  return row ?? null;
}

async function lockAuthorization(
  tx: Handle,
  projectId: string,
  authorizationId: string,
): Promise<AuthorizationRow | null> {
  const [row] = await tx
    .select()
    .from(authorizations)
    .where(
      and(
        eq(authorizations.projectId, projectId),
        eq(authorizations.authorizationId, authorizationId),
      ),
    )
    .for('update')
    .limit(1);
  return row ?? null;
}

async function requireProjectOwned(
  handle: Handle,
  ownerId: string,
  projectId: string,
): Promise<void> {
  if (typeof ownerId !== 'string' || ownerId.trim() === '') {
    throw new ContentError('NOT_FOUND', 'That project was not found.', { field: 'projectId' });
  }
  const [row] = await handle
    .select({ projectId: projects.projectId })
    .from(projects)
    .where(and(eq(projects.projectId, projectId), eq(projects.ownerId, ownerId.trim())))
    .limit(1);
  if (!row) {
    throw new ContentError('NOT_FOUND', 'That project was not found.', { field: 'projectId' });
  }
}

type AuthorizeResolution = {
  approval: ApprovalRow;
  reviewItem: ReviewItemRow;
};

async function resolveForAuthorize(
  db: Handle,
  ownerId: string,
  projectId: string,
  approvalId: string,
): Promise<AuthorizeResolution> {
  await requireProjectOwned(db, ownerId, projectId);
  if (!isUuid(approvalId)) {
    throw new ContentError('NOT_FOUND', 'That approval was not found.', { field: 'approvalId' });
  }
  const [approval] = await db
    .select()
    .from(approvals)
    .where(eq(approvals.approvalId, approvalId))
    .limit(1);
  if (!approval) {
    throw new ContentError('NOT_FOUND', 'That approval was not found.', { field: 'approvalId' });
  }
  // An approval belonging to another owner's project is not visible to this owner.
  const [ownerProject] = await db
    .select({ projectId: projects.projectId })
    .from(projects)
    .where(
      and(eq(projects.projectId, approval.projectId), eq(projects.ownerId, ownerId.trim())),
    )
    .limit(1);
  if (!ownerProject) {
    throw new ContentError('NOT_FOUND', 'That approval was not found.', { field: 'approvalId' });
  }
  if (approval.projectId !== projectId) {
    throw new ContentError(
      'APPROVAL_SCOPE_MISMATCH',
      'The approval belongs to a different project.',
      { field: 'projectId' },
    );
  }
  const [reviewItem] = await db
    .select()
    .from(reviewItems)
    .where(
      and(
        eq(reviewItems.projectId, approval.projectId),
        eq(reviewItems.itemId, approval.itemId),
      ),
    )
    .limit(1);
  if (!reviewItem) {
    throw new ContentError('NOT_FOUND', 'That review item was not found.', { field: 'itemId' });
  }
  return { approval, reviewItem };
}

/* -------------------------------------------------------------------------- *
 * authorize.
 * -------------------------------------------------------------------------- */

export async function authorize(
  db: Handle,
  ownerId: string,
  req: AuthorityRequest,
  options: ApprovalGateOptions = {},
): Promise<Authorization> {
  const log = options.logger ?? sharedLogger;
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'owner';
  let projectIdForLog = '';
  let approvalIdForLog = '';

  try {
    if (req === null || typeof req !== 'object') {
      throw new ContentError('INVALID_INPUT', 'An authority request is required.', {
        field: 'request',
      });
    }
    const projectId = scope(req.projectId).projectId;
    projectIdForLog = projectId;
    approvalIdForLog = typeof req.approvalId === 'string' ? req.approvalId : '';
    if (typeof req.contentHash !== 'string' || req.contentHash.trim() === '') {
      throw new ContentError('INVALID_INPUT', 'contentHash is required.', {
        field: 'contentHash',
      });
    }
    if (typeof req.subjectId !== 'string' || req.subjectId.trim() === '') {
      throw new ContentError('INVALID_INPUT', 'subjectId is required.', { field: 'subjectId' });
    }
    if (!isAction(req.action)) {
      throw new ContentError('APPROVAL_SCOPE_MISMATCH', 'Unknown authority action.', {
        field: 'action',
      });
    }
    if (
      req.amountMinor !== undefined &&
      (typeof req.amountMinor !== 'number' ||
        !Number.isInteger(req.amountMinor) ||
        req.amountMinor < 0)
    ) {
      throw new ContentError('INVALID_INPUT', 'amountMinor must be a non-negative integer.', {
        field: 'amountMinor',
      });
    }

    const outcome = await runWithRetry(async () => {
      const resolved = await resolveForAuthorize(
        db,
        ownerId,
        projectId,
        req.approvalId,
      );
      return transaction(async (tx) => {
        const lifecycle = await lockLifecycleShare(tx, projectId);
        const contentRow = await lockContentItemBySubject(
          tx,
          projectId,
          resolved.reviewItem.kind,
          resolved.reviewItem.subjectId,
        );
        const reviewRow = await lockReviewItem(tx, projectId, resolved.reviewItem.itemId);
        if (!reviewRow) {
          throw new ContentError('NOT_FOUND', 'That review item was not found.', {
            field: 'itemId',
          });
        }
        const approvalRow = await lockApproval(tx, projectId, resolved.approval.approvalId);
        if (!approvalRow) {
          throw new ContentError('NOT_FOUND', 'That approval was not found.', {
            field: 'approvalId',
          });
        }

        if (reviewRow.kind === 'content') {
          if (
            !contentRow ||
            contentRow.version !== reviewRow.version ||
            contentRow.contentHash !== reviewRow.contentHash
          ) {
            throw new ContentError(
              'APPROVAL_STALE',
              'The content item has changed since this review version was presented.',
            );
          }
        }
        if (lifecycle === 'Paused') {
          throw new ContentError(
            'PROJECT_PAUSED',
            'The project is paused; authorizations are refused until it is resumed.',
          );
        }
        if (reviewRow.state !== 'Approved' || approvalRow.state !== 'Active') {
          throw new ContentError(
            'APPROVAL_NOT_ACTIVE',
            'The review item or its approval is not active for authorization.',
          );
        }
        if (
          approvalRow.version !== reviewRow.version ||
          approvalRow.contentHash !== reviewRow.contentHash ||
          approvalRow.contentHash !== req.contentHash ||
          reviewRow.contentHash !== req.contentHash
        ) {
          throw new ContentError(
            'APPROVAL_STALE',
            'The presented contentHash or version does not match the approved item.',
          );
        }
        if (approvalRow.projectId !== projectId) {
          throw new ContentError(
            'APPROVAL_SCOPE_MISMATCH',
            'The approval belongs to a different project.',
            { field: 'projectId' },
          );
        }
        if (req.action !== 'publish' && req.action !== 'sell' && req.action !== 'reply' &&
            req.action !== 'refund' && req.action !== 'quality_override' &&
            req.action !== 'over_cap') {
          throw new ContentError('APPROVAL_SCOPE_MISMATCH', 'Unknown authority action.', {
            field: 'action',
          });
        }
        if (reviewRow.kind === 'content') {
          await requireContentEvaluationPassedForGate(tx, projectId, reviewRow);
        }
        if (req.subjectId !== reviewRow.subjectId) {
          throw new ContentError(
            'APPROVAL_SCOPE_MISMATCH',
            'The subject does not match the approved item.',
            { field: 'subjectId' },
          );
        }

        if (req.action === 'refund') {
          if (req.amountMinor === undefined) {
            throw new ContentError(
              'APPROVAL_SCOPE_MISMATCH',
              'A refund requires the exact amountMinor.',
              { field: 'amountMinor' },
            );
          }
          const preview = reviewRow.preview as Record<string, unknown>;
          const saleId =
            typeof preview['saleId'] === 'string' && preview['saleId'].trim() !== ''
              ? preview['saleId']
              : req.subjectId;
          const expected = refundContentHash(saleId, req.amountMinor);
          if (
            expected !== approvalRow.contentHash ||
            expected !== reviewRow.contentHash
          ) {
            throw new ContentError(
              'APPROVAL_SCOPE_MISMATCH',
              'The refund amount does not match the approved refund hash.',
              { field: 'amountMinor' },
            );
          }
        }
        if (req.action === 'over_cap') {
          if (req.amountMinor === undefined) {
            throw new ContentError(
              'APPROVAL_SCOPE_MISMATCH',
              'An over_cap authorization requires the exact amountMinor.',
              { field: 'amountMinor' },
            );
          }
          const preview = reviewRow.preview as Record<string, unknown>;
          const approvedAmount = preview['amountMinor'];
          if (
            typeof approvedAmount !== 'number' ||
            !Number.isInteger(approvedAmount) ||
            approvedAmount < 0 ||
            approvedAmount !== req.amountMinor
          ) {
            throw new ContentError(
              'APPROVAL_SCOPE_MISMATCH',
              'The over-cap amount must match the approved numeric amountMinor.',
              { field: 'amountMinor' },
            );
          }
        }

        const at = now();
        const expiresAt = new Date(at.getTime() + AUTHORIZATION_TTL_MS);
        const [inserted] = await tx
          .insert(authorizations)
          .values({
            projectId,
            approvalId: approvalRow.approvalId,
            contentHash: approvalRow.contentHash,
            action: req.action,
            subjectId: req.subjectId,
            amountMinor: req.amountMinor === undefined ? null : req.amountMinor,
            version: reviewRow.version,
            expiresAt,
            singleUse: true,
            consumedAt: null,
          })
          .returning();
        if (!inserted) throw new Error('the authorization insert wrote no row');

        await appendAudit(tx, {
          projectId,
          actor,
          action: 'review.authorization_issued',
          subjectKind: 'authorization',
          subjectId: inserted.authorizationId,
          details: {
            authorizationId: inserted.authorizationId,
            approvalId: inserted.approvalId,
            action: inserted.action,
            subjectId: inserted.subjectId,
            version: inserted.version,
            expiresAt: iso(inserted.expiresAt),
            ...(inserted.amountMinor === null ? {} : { amountMinor: inserted.amountMinor }),
          },
          occurredAt: at,
        });

        return authorizationFromRow(inserted);
      }, db);
    });

    log.info('review.authorization_issued', {
      projectId: outcome.projectId,
      authorizationId: outcome.authorizationId,
      approvalId: outcome.approvalId,
      action: outcome.action,
      subjectId: outcome.subjectId,
      version: outcome.version,
      expiresAt: outcome.expiresAt,
      ...(outcome.amountMinor === null ? {} : { amountMinor: outcome.amountMinor }),
      actor,
    });
    return outcome;
  } catch (error) {
    await logAuthRefusal(
      db,
      log,
      actor,
      now(),
      'authorize',
      error,
      {
        ...(projectIdForLog === '' ? {} : { projectId: projectIdForLog }),
        ...(approvalIdForLog === '' ? {} : { approvalId: approvalIdForLog }),
      },
      {
        ...(projectIdForLog === '' ? {} : { projectId: projectIdForLog }),
        ...(approvalIdForLog === ''
          ? { subjectKind: 'project' }
          : { subjectKind: 'approval', subjectId: approvalIdForLog }),
      },
    );
    throw error;
  }
}

/* -------------------------------------------------------------------------- *
 * consumeAuthorization.
 * -------------------------------------------------------------------------- */

type ConsumeResolution = {
  authorization: AuthorizationRow;
  approval: ApprovalRow;
  reviewItem: ReviewItemRow;
};

async function resolveForConsume(
  db: Handle,
  ownerId: string,
  authorizationId: string,
): Promise<ConsumeResolution> {
  if (!isUuid(authorizationId)) {
    throw new ContentError('NOT_FOUND', 'That authorization was not found.', {
      field: 'authorizationId',
    });
  }
  const [authorization] = await db
    .select()
    .from(authorizations)
    .where(eq(authorizations.authorizationId, authorizationId))
    .limit(1);
  if (!authorization) {
    throw new ContentError('NOT_FOUND', 'That authorization was not found.', {
      field: 'authorizationId',
    });
  }
  await requireProjectOwned(db, ownerId, authorization.projectId);

  const [approval] = await db
    .select()
    .from(approvals)
    .where(
      and(
        eq(approvals.projectId, authorization.projectId),
        eq(approvals.approvalId, authorization.approvalId),
      ),
    )
    .limit(1);
  if (!approval) {
    throw new ContentError('NOT_FOUND', 'That approval was not found.', { field: 'approvalId' });
  }
  const [reviewItem] = await db
    .select()
    .from(reviewItems)
    .where(
      and(
        eq(reviewItems.projectId, authorization.projectId),
        eq(reviewItems.itemId, approval.itemId),
      ),
    )
    .limit(1);
  if (!reviewItem) {
    throw new ContentError('NOT_FOUND', 'That review item was not found.', { field: 'itemId' });
  }
  return { authorization, approval, reviewItem };
}

function normalizeAmount(value: number | null | undefined): number | null {
  return value === undefined || value === null ? null : value;
}

function assertTupleMatches(
  auth: AuthorizationRow,
  tuple: ConsumeTuple,
): void {
  if (tuple === null || typeof tuple !== 'object') {
    throw new ContentError('APPROVAL_SCOPE_MISMATCH', 'An authorization tuple is required.');
  }
  if (tuple.projectId !== auth.projectId) {
    throw new ContentError('APPROVAL_SCOPE_MISMATCH', 'The authorization project does not match.', {
      field: 'projectId',
    });
  }
  if (tuple.approvalId !== auth.approvalId) {
    throw new ContentError('APPROVAL_SCOPE_MISMATCH', 'The authorization approval does not match.', {
      field: 'approvalId',
    });
  }
  if (tuple.contentHash !== auth.contentHash) {
    throw new ContentError('APPROVAL_SCOPE_MISMATCH', 'The authorization hash does not match.', {
      field: 'contentHash',
    });
  }
  if (tuple.action !== auth.action) {
    throw new ContentError('APPROVAL_SCOPE_MISMATCH', 'The authorization action does not match.', {
      field: 'action',
    });
  }
  if (tuple.subjectId !== auth.subjectId) {
    throw new ContentError('APPROVAL_SCOPE_MISMATCH', 'The authorization subject does not match.', {
      field: 'subjectId',
    });
  }
  if (tuple.version !== undefined && tuple.version !== auth.version) {
    throw new ContentError('APPROVAL_SCOPE_MISMATCH', 'The authorization version does not match.', {
      field: 'version',
    });
  }
  if (normalizeAmount(tuple.amountMinor) !== normalizeAmount(auth.amountMinor)) {
    throw new ContentError('APPROVAL_SCOPE_MISMATCH', 'The authorization amount does not match.', {
      field: 'amountMinor',
    });
  }
}

export async function consumeAuthorization(
  db: Handle,
  ownerId: string,
  authorizationId: string,
  tuple: ConsumeTuple,
  options: ApprovalGateOptions = {},
): Promise<Authorization> {
  const log = options.logger ?? sharedLogger;
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'worker';
  let projectIdForLog = '';
  let approvalIdForLog = '';

  try {
    const outcome = await runWithRetry(async () => {
      // The non-locking read is repeated on every retry attempt together with
      // the whole transaction and every validation below.
      const resolved = await resolveForConsume(db, ownerId, authorizationId);
      projectIdForLog = resolved.authorization.projectId;
      approvalIdForLog = resolved.approval.approvalId;
      return transaction(async (tx) => {
        const projectId = scope(resolved.authorization.projectId).projectId;
        const lifecycle = await lockLifecycleShare(tx, projectId);
        const contentRow = await lockContentItemBySubject(
          tx,
          projectId,
          resolved.reviewItem.kind,
          resolved.reviewItem.subjectId,
        );
        const reviewRow = await lockReviewItem(tx, projectId, resolved.approval.itemId);
        if (!reviewRow) {
          throw new ContentError('NOT_FOUND', 'That review item was not found.', {
            field: 'itemId',
          });
        }
        const approvalRow = await lockApproval(tx, projectId, resolved.approval.approvalId);
        if (!approvalRow) {
          throw new ContentError('NOT_FOUND', 'That approval was not found.', {
            field: 'approvalId',
          });
        }
        const authorizationRow = await lockAuthorization(tx, projectId, authorizationId);
        if (!authorizationRow) {
          throw new ContentError('NOT_FOUND', 'That authorization was not found.', {
            field: 'authorizationId',
          });
        }

        // Revalidate every condition after all locks are held.
        assertTupleMatches(authorizationRow, tuple);

        if (lifecycle === 'Paused') {
          throw new ContentError(
            'PROJECT_PAUSED',
            'The project is paused; authorizations cannot be consumed.',
          );
        }
        if (approvalRow.state !== 'Active') {
          throw new ContentError(
            'APPROVAL_NOT_ACTIVE',
            'The approval behind this authorization is no longer active.',
          );
        }
        if (reviewRow.state !== 'Approved') {
          throw new ContentError(
            'APPROVAL_NOT_ACTIVE',
            'The review item behind this authorization is no longer approved.',
          );
        }
        if (
          approvalRow.version !== authorizationRow.version ||
          approvalRow.contentHash !== authorizationRow.contentHash ||
          reviewRow.version !== authorizationRow.version ||
          reviewRow.contentHash !== authorizationRow.contentHash
        ) {
          throw new ContentError(
            'APPROVAL_STALE',
            'The approved version or contentHash has changed since this authorization was issued.',
          );
        }
        if (reviewRow.kind === 'content') {
          if (
            !contentRow ||
            contentRow.version !== reviewRow.version ||
            contentRow.contentHash !== reviewRow.contentHash ||
            contentRow.version !== authorizationRow.version ||
            contentRow.contentHash !== authorizationRow.contentHash
          ) {
            throw new ContentError(
              'APPROVAL_STALE',
              'The content item has changed since this authorization was issued.',
            );
          }
        }
        if (reviewRow.kind === 'content') {
          await requireContentEvaluationPassedForGate(tx, projectId, reviewRow);
        }
        if (reviewRow.subjectId !== authorizationRow.subjectId) {
          throw new ContentError(
            'APPROVAL_SCOPE_MISMATCH',
            'The authorization subject no longer matches the review item.',
          );
        }
        if (authorizationRow.consumedAt !== null) {
          throw new ContentError(
            'AUTHORIZATION_CONSUMED',
            'This authorization has already been consumed.',
          );
        }
        const at = now();
        if (asDate(authorizationRow.expiresAt).getTime() <= at.getTime()) {
          throw new ContentError(
            'AUTHORIZATION_EXPIRED',
            'This authorization has expired.',
          );
        }

        const [updated] = await tx
          .update(authorizations)
          .set({ consumedAt: at })
          .where(
            and(
              eq(authorizations.projectId, projectId),
              eq(authorizations.authorizationId, authorizationId),
              isNull(authorizations.consumedAt),
            ),
          )
          .returning();
        if (!updated) {
          throw new ContentError(
            'AUTHORIZATION_CONSUMED',
            'This authorization has already been consumed.',
          );
        }

        await appendAudit(tx, {
          projectId,
          actor,
          action: 'review.authorization_consumed',
          subjectKind: 'authorization',
          subjectId: authorizationId,
          details: {
            authorizationId,
            approvalId: updated.approvalId,
            action: updated.action,
            subjectId: updated.subjectId,
            version: updated.version,
            consumedAt: iso(at),
            ...(updated.amountMinor === null ? {} : { amountMinor: updated.amountMinor }),
          },
          occurredAt: at,
        });

        return authorizationFromRow(updated);
      }, db);
    });

    log.info('review.authorization_consumed', {
      projectId: outcome.projectId,
      authorizationId: outcome.authorizationId,
      approvalId: outcome.approvalId,
      action: outcome.action,
      subjectId: outcome.subjectId,
      consumedAt: outcome.consumedAt,
      ...(outcome.amountMinor === null ? {} : { amountMinor: outcome.amountMinor }),
      actor,
    });
    return outcome;
  } catch (error) {
    await logAuthRefusal(
      db,
      log,
      actor,
      now(),
      'consume',
      error,
      {
        ...(projectIdForLog === '' ? {} : { projectId: projectIdForLog }),
        ...(approvalIdForLog === '' ? {} : { approvalId: approvalIdForLog }),
        ...(typeof authorizationId === 'string' && authorizationId !== ''
          ? { authorizationId }
          : {}),
      },
      {
        ...(projectIdForLog === '' ? {} : { projectId: projectIdForLog }),
        subjectKind: 'authorization',
        ...(typeof authorizationId === 'string' && isUuid(authorizationId)
          ? { subjectId: authorizationId }
          : {}),
      },
    );
    throw error;
  }
}

/* -------------------------------------------------------------------------- *
 * Read helper.
 * -------------------------------------------------------------------------- */

export async function getAuthorization(
  db: Handle,
  rawProjectId: string,
  authorizationId: string,
): Promise<Authorization | null> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(authorizationId)) return null;
  const [row] = await db
    .select()
    .from(authorizations)
    .where(
      and(
        eq(authorizations.projectId, projectId),
        eq(authorizations.authorizationId, authorizationId),
      ),
    )
    .limit(1);
  return row ? authorizationFromRow(row) : null;
}

export async function listAuthorizationsForApproval(
  db: Handle,
  rawProjectId: string,
  approvalId: string,
): Promise<Authorization[]> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(approvalId)) return [];
  const rows = await db
    .select()
    .from(authorizations)
    .where(
      and(
        eq(authorizations.projectId, projectId),
        eq(authorizations.approvalId, approvalId),
      ),
    )
    .orderBy(asc(authorizations.authorizationId));
  return rows.map(authorizationFromRow);
}
