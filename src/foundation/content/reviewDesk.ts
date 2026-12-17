/**
 * ReviewDesk (C9, W1/W2, FR10.2, FR10.6, BR4.6–BR4.13, BR4.15).
 *
 * The owner's single cross-project approvals surface. Every decision runs in
 * one transaction that locks in the global order:
 *
 *   lifecycle_state FOR SHARE -> content_item FOR UPDATE (when referenced)
 *     -> review_item FOR UPDATE -> approval FOR UPDATE
 *
 * and then re-reads the locked rows and verifies the ContentItem current
 * version/contentHash against the ReviewItem. Every mutation appends one U1
 * audit entry in the same transaction. Logs carry ids, kinds, versions, hashes
 * and codes only — never caption, DM text, preview payloads or media bytes.
 */

import { and, asc, desc, eq, inArray, lt, ne, or, sql } from 'drizzle-orm';

import { appendAudit } from '../audit/writer';
import { transaction, type Db, type Tx } from '../db/client';
import type { AuditActor } from '../db/schema';
import { lifecycleStates, projects } from '../db/schema';
import {
  approvals,
  contentEvaluations,
  contentItems,
  reviewItems,
  type ApprovalRow,
  type ContentItemRow,
  type ReviewItemRow,
} from '../db/u4-schema';
import { scope, type ProjectId } from '../db/tenancy';
import {
  dmContentHash,
  publishContentHash,
  refundContentHash,
  reviewContentHash,
  type MediaRef,
  type ReviewKind,
} from '../../shared/contracts/v1';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import {
  ContentError,
  editItem,
  latestPassedEvaluation,
  runWithRetry,
  updateItemState,
  validateAffiliateDisclosure,
  type ContentItem,
  type EditItemPatch,
} from './contentRepo';
import { authorize as authorizeGate } from './approvalGate';

type Handle = Db | Tx;

/* -------------------------------------------------------------------------- *
 * Public shapes.
 * -------------------------------------------------------------------------- */

export type ReviewPreview = Record<string, unknown>;

export type ReviewItem = {
  itemId: string;
  projectId: string;
  kind: ReviewKind;
  subjectId: string;
  contentHash: string;
  version: number;
  state: 'Waiting' | 'Approved' | 'Rejected' | 'Superseded';
  preview: ReviewPreview;
  rejectionReason: string | null;
  held: boolean;
  createdAt: string;
  updatedAt: string;
};

export type Approval = {
  approvalId: string;
  projectId: string;
  itemId: string;
  version: number;
  contentHash: string;
  approvedAt: string;
  scheduledAt: string | null;
  state: 'Active' | 'Invalidated';
  invalidatedAt: string | null;
};

export type ApprovalQueueEntry = {
  itemId: string;
  projectId: string;
  projectName: string;
  project: { projectId: string; name: string };
  kind: ReviewKind;
  subjectId: string;
  version: number;
  contentHash: string;
  state: ReviewItem['state'];
  held: boolean;
  preview: ReviewPreview;
  ageMs: number;
  age: number;
  createdAt: string;
  updatedAt: string;
};

export type ApprovalQueuePage = {
  items: ApprovalQueueEntry[];
  nextCursor: string | null;
};

export type ReviewOptions = {
  now?: () => Date;
  logger?: Logger;
  actor?: AuditActor;
};

export type SubmitReviewItemInput = {
  kind: ReviewKind;
  subjectId: string;
  preview: ReviewPreview;
  version?: number;
};

export type ConsumeRefusalCode =
  | 'APPROVAL_STALE'
  | 'APPROVAL_SCOPE_MISMATCH'
  | 'APPROVAL_NOT_ACTIVE'
  | 'PROJECT_PAUSED'
  | 'AUTHORIZATION_CONSUMED'
  | 'AUTHORIZATION_EXPIRED';

export const PREVIEW_MAX_BYTES = 200 * 1024;
export const DEFAULT_QUEUE_LIMIT = 50;
export const MAX_QUEUE_LIMIT = 50;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const REVIEW_KINDS: readonly ReviewKind[] = [
  'content',
  'listing',
  'dm_reply',
  'plan_change',
  'niche_change',
  'quality_override',
  'refund',
];

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function iso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

function parseDateValue(value: Date | string | null | undefined, field: string): Date | null {
  if (value === undefined || value === null) return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new ContentError('INVALID_INPUT', `${field} must be a valid date.`, { field });
  }
  return date;
}

function nonBlank(value: unknown, field: string, maxLength?: number): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ContentError('INVALID_INPUT', `${field} is required.`, { field });
  }
  const trimmed = value.trim();
  if (maxLength !== undefined && trimmed.length > maxLength) {
    throw new ContentError('INVALID_INPUT', `${field} must be ${maxLength} characters or fewer.`, {
      field,
    });
  }
  return trimmed;
}

/* -------------------------------------------------------------------------- *
 * Row mapping.
 * -------------------------------------------------------------------------- */

function reviewItemFromRow(row: ReviewItemRow): ReviewItem {
  return {
    itemId: row.itemId,
    projectId: row.projectId,
    kind: row.kind,
    subjectId: row.subjectId,
    contentHash: row.contentHash,
    version: row.version,
    state: row.state,
    preview: isRecord(row.preview) ? { ...row.preview } : {},
    rejectionReason: row.rejectionReason,
    held: row.held,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

function approvalFromRow(row: ApprovalRow): Approval {
  return {
    approvalId: row.approvalId,
    projectId: row.projectId,
    itemId: row.itemId,
    version: row.version,
    contentHash: row.contentHash,
    approvedAt: iso(row.approvedAt),
    scheduledAt: row.scheduledAt === null ? null : iso(row.scheduledAt),
    state: row.state,
    invalidatedAt: row.invalidatedAt === null ? null : iso(row.invalidatedAt),
  };
}

/* -------------------------------------------------------------------------- *
 * Preview validation and canonical hashes.
 * -------------------------------------------------------------------------- */

function assertPreviewSize(preview: ReviewPreview): void {
  let serialized: string;
  try {
    serialized = JSON.stringify(preview);
  } catch {
    throw new ContentError('INVALID_INPUT', 'preview must be a JSON object.', { field: 'preview' });
  }
  if (serialized === undefined) {
    throw new ContentError('INVALID_INPUT', 'preview must be a JSON object.', { field: 'preview' });
  }
  const bytes = Buffer.byteLength(serialized, 'utf8');
  if (bytes > PREVIEW_MAX_BYTES) {
    throw new ContentError(
      'PREVIEW_TOO_LARGE',
      `The preview is ${bytes} bytes; the limit is ${PREVIEW_MAX_BYTES} bytes (200 KB).`,
      { field: 'preview' },
    );
  }
}

export function buildContentPreview(item: ContentItem | ContentItemRow): ReviewPreview {
  const media = Array.isArray(item.media) ? item.media : [];
  const preview: ReviewPreview = {
    format: item.format,
    caption: item.caption,
    disclosure: item.disclosure ?? null,
    media: media.map((entry) => ({
      mediaId: entry.mediaId,
      order: entry.order,
      ...(entry.altText === undefined ? {} : { altText: entry.altText }),
    })),
  };
  if (item.firstComment !== null && item.firstComment !== undefined) {
    preview['firstComment'] = item.firstComment;
  }
  if (item.linkUrl !== null && item.linkUrl !== undefined) {
    preview['linkUrl'] = item.linkUrl;
  }
  if (item.reelPlan !== null && item.reelPlan !== undefined) {
    preview['reelPlan'] = item.reelPlan;
  }
  if (item.isAffiliate === true) preview['isAffiliate'] = true;
  return preview;
}

function isRealishLink(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^(\/go\/|\/buy\/|https?:\/\/)/i.test(value.trim())
  );
}

export function validateContentItemPreview(item: ContentItem): ReviewPreview {
  const preview = buildContentPreview(item);
  const caption = preview['caption'];
  if (typeof caption !== 'string' || caption.trim() === '') {
    throw new ContentError('INVALID_INPUT', 'The content preview needs a caption.', {
      field: 'preview',
    });
  }
  validateAffiliateDisclosure(item.isAffiliate, item.disclosure, item.caption);

  const media = preview['media'];
  if (!Array.isArray(media) || media.length === 0) {
    throw new ContentError('INVALID_INPUT', 'The content preview needs its media.', {
      field: 'preview',
    });
  }
  for (const entry of media) {
    if (!isRecord(entry) || typeof entry['mediaId'] !== 'string' || entry['mediaId'].trim() === '') {
      throw new ContentError('INVALID_INPUT', 'The content preview has an incomplete media entry.', {
        field: 'preview',
      });
    }
  }
  if (item.format === 'single_image' && media.length !== 1) {
    throw new ContentError('INVALID_INPUT', 'A single_image preview needs one media entry.', {
      field: 'preview',
    });
  }
  if (item.format === 'carousel' && media.length < 2) {
    throw new ContentError('INVALID_INPUT', 'A carousel preview needs two or more media entries.', {
      field: 'preview',
    });
  }
  if (item.format === 'reel' && media.length < 1) {
    throw new ContentError('INVALID_INPUT', 'A reel preview needs a rendered video entry.', {
      field: 'preview',
    });
  }
  if (item.linkUrl !== null && item.linkUrl !== undefined) {
    if (!isRealishLink(item.linkUrl)) {
      throw new ContentError(
        'INVALID_INPUT',
        'The content preview link must be a real /go or /buy link.',
        { field: 'linkUrl' },
      );
    }
  }
  assertPreviewSize(preview);
  return preview;
}

function validateGenericPreview(kind: ReviewKind, preview: ReviewPreview): string {
  if (!isRecord(preview)) {
    throw new ContentError('INVALID_INPUT', 'preview must be an object.', { field: 'preview' });
  }
  assertPreviewSize(preview);

  if (kind === 'dm_reply') {
    nonBlank(preview['to'], 'preview.to', 200);
    nonBlank(preview['text'], 'preview.text', 5000);
    return dmContentHash({
      to: String(preview['to']),
      text: String(preview['text']),
    });
  }

  if (kind === 'refund') {
    const saleId = nonBlank(preview['saleId'], 'preview.saleId', 200);
    const amountMinor = preview['amountMinor'];
    if (
      typeof amountMinor !== 'number' ||
      !Number.isInteger(amountMinor) ||
      amountMinor < 0
    ) {
      throw new ContentError(
        'INVALID_INPUT',
        'A refund preview needs a non-negative integer amountMinor.',
        { field: 'preview.amountMinor' },
      );
    }
    return refundContentHash(saleId, amountMinor);
  }

  if (kind === 'listing') {
    nonBlank(preview['caption'], 'preview.caption', 2200);
    if (!Object.prototype.hasOwnProperty.call(preview, 'disclosure')) {
      throw new ContentError('INVALID_INPUT', 'A listing preview needs a disclosure field.', {
        field: 'preview.disclosure',
      });
    }
    const disclosure = preview['disclosure'];
    if (
      disclosure !== null &&
      (typeof disclosure !== 'string' || disclosure.trim() === '')
    ) {
      throw new ContentError(
        'INVALID_INPUT',
        'A listing preview disclosure must be null or a non-blank string.',
        { field: 'preview.disclosure' },
      );
    }
    if (preview['isAffiliate'] === true) {
      if (typeof disclosure !== 'string' || disclosure.trim() === '') {
        throw new ContentError(
          'INVALID_INPUT',
          'An affiliate listing preview needs its disclosure.',
          { field: 'preview.disclosure' },
        );
      }
      const line1 = String(preview['caption']).split(/\r?\n/)[0] ?? '';
      if (line1 !== disclosure) {
        throw new ContentError(
          'INVALID_INPUT',
          'An affiliate listing must carry its disclosure on caption line 1.',
          { field: 'preview.disclosure' },
        );
      }
    }
    const link = preview['linkUrl'] ?? preview['url'];
    if (!isRealishLink(link)) {
      throw new ContentError(
        'INVALID_INPUT',
        'A listing preview needs the real /go or /buy link.',
        { field: 'preview.linkUrl' },
      );
    }
    const price = preview['price'] ?? preview['priceMinor'];
    if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) {
      throw new ContentError('INVALID_INPUT', 'A listing preview needs a price.', {
        field: 'preview.price',
      });
    }
    const receives =
      preview['whatBuyerReceives'] ?? preview['body'] ?? preview['description'];
    if (typeof receives !== 'string' || receives.trim() === '') {
      throw new ContentError(
        'INVALID_INPUT',
        'A listing preview needs what the buyer receives.',
        { field: 'preview.whatBuyerReceives' },
      );
    }
    return reviewContentHash('listing', preview);
  }

  if (kind === 'plan_change' || kind === 'niche_change') {
    const proposed = preview['proposed'] ?? preview['proposal'];
    if (typeof proposed !== 'string' || proposed.trim() === '') {
      throw new ContentError(
        'INVALID_INPUT',
        'A plan or niche change preview needs the proposal.',
        { field: 'preview.proposed' },
      );
    }
    const evidence = preview['evidence'];
    const evidenceOk =
      (typeof evidence === 'string' && evidence.trim() !== '') ||
      (isRecord(evidence) &&
        typeof evidence['decisionId'] === 'string' &&
        evidence['decisionId'].trim() !== '' &&
        typeof evidence['observed'] === 'string' &&
        evidence['observed'].trim() !== '' &&
        typeof evidence['expected'] === 'string' &&
        evidence['expected'].trim() !== '');
    if (!evidenceOk) {
      throw new ContentError(
        'INVALID_INPUT',
        'A plan or niche change preview needs its evidence.',
        { field: 'preview.evidence' },
      );
    }
    return reviewContentHash(kind, preview);
  }

  if (kind === 'quality_override') {
    if (Object.keys(preview).length === 0) {
      throw new ContentError('INVALID_INPUT', 'A quality override preview needs its detail.', {
        field: 'preview',
      });
    }
    const amount = preview['amountMinor'];
    const needsAmount =
      Object.prototype.hasOwnProperty.call(preview, 'amountMinor') ||
      preview['action'] === 'over_cap' ||
      preview['scope'] === 'over_cap';
    if (needsAmount) {
      if (
        typeof amount !== 'number' ||
        !Number.isInteger(amount) ||
        amount < 0
      ) {
        throw new ContentError(
          'INVALID_INPUT',
          'An over_cap preview needs a non-negative integer amountMinor.',
          { field: 'preview.amountMinor' },
        );
      }
    }
    return reviewContentHash('quality_override', preview);
  }

  throw new ContentError('INVALID_INPUT', `Unsupported review kind ${String(kind)}.`, {
    field: 'kind',
  });
}

/* -------------------------------------------------------------------------- *
 * Lock helpers (BR4.15).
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

async function lockLifecycleUpdate(tx: Handle, projectId: string): Promise<string> {
  const [row] = await tx
    .select({ state: lifecycleStates.state })
    .from(lifecycleStates)
    .where(eq(lifecycleStates.projectId, projectId))
    .for('update')
    .limit(1);
  if (row) return row.state;
  const [project] = await tx
    .select({ projectId: projects.projectId })
    .from(projects)
    .where(eq(projects.projectId, projectId))
    .for('update')
    .limit(1);
  if (!project) {
    throw new ContentError('NOT_FOUND', 'That project was not found.', { field: 'projectId' });
  }
  return 'Not Started';
}

async function requireOwnedProject(
  handle: Handle,
  ownerId: string,
  projectId: string,
): Promise<{ projectId: string; name: string }> {
  if (typeof ownerId !== 'string' || ownerId.trim() === '') {
    throw new ContentError('NOT_FOUND', 'That project was not found.', { field: 'projectId' });
  }
  const [row] = await handle
    .select({ projectId: projects.projectId, name: projects.name })
    .from(projects)
    .where(and(eq(projects.projectId, projectId), eq(projects.ownerId, ownerId.trim())))
    .limit(1);
  if (!row) {
    throw new ContentError('NOT_FOUND', 'That project was not found.', { field: 'projectId' });
  }
  return row;
}

async function lockContentItemBySubject(
  tx: Handle,
  projectId: string,
  kind: ReviewKind,
  subjectId: string,
): Promise<ContentItemRow | null> {
  if (kind !== 'content') return null;
  if (!isUuid(subjectId)) {
    throw new ContentError('APPROVAL_STALE', 'The linked content item is not a valid id.');
  }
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

async function lockApprovalsForItem(
  tx: Handle,
  projectId: string,
  itemId: string,
): Promise<ApprovalRow[]> {
  return tx
    .select()
    .from(approvals)
    .where(and(eq(approvals.projectId, projectId), eq(approvals.itemId, itemId)))
    .orderBy(asc(approvals.approvalId))
    .for('update');
}

async function resolveReviewItem(
  handle: Handle,
  projectId: string,
  itemId: string,
): Promise<ReviewItemRow> {
  if (!isUuid(itemId)) {
    throw new ContentError('NOT_FOUND', 'That review item was not found.', { field: 'itemId' });
  }
  const [row] = await handle
    .select()
    .from(reviewItems)
    .where(and(eq(reviewItems.projectId, projectId), eq(reviewItems.itemId, itemId)))
    .limit(1);
  if (!row) {
    throw new ContentError('NOT_FOUND', 'That review item was not found.', { field: 'itemId' });
  }
  return row;
}

function assertContentMatchesReview(
  contentRow: ContentItemRow | null,
  reviewRow: ReviewItemRow,
): ContentItemRow | null {
  if (reviewRow.kind !== 'content') return null;
  if (!contentRow) {
    throw new ContentError(
      'APPROVAL_STALE',
      'The content item behind this review item no longer exists.',
    );
  }
  if (
    contentRow.version !== reviewRow.version ||
    contentRow.contentHash !== reviewRow.contentHash
  ) {
    throw new ContentError(
      'APPROVAL_STALE',
      'The content item has changed since this review version was presented.',
    );
  }
  return contentRow;
}

/**
 * BR4.4: an edited content version must pass a fresh evaluation for the exact
 * version/contentHash before it can be queued, approved, authorized or consumed.
 */
async function requireContentEvaluationPassed(
  tx: Handle,
  projectId: string,
  contentItemId: string,
  version: number,
  contentHash: string,
): Promise<void> {
  const [row] = await tx
    .select({ passed: contentEvaluations.passed })
    .from(contentEvaluations)
    .where(
      and(
        eq(contentEvaluations.projectId, projectId),
        eq(contentEvaluations.contentItemId, contentItemId),
        eq(contentEvaluations.version, version),
        eq(contentEvaluations.contentHash, contentHash),
      ),
    )
    .orderBy(desc(contentEvaluations.createdAt), desc(contentEvaluations.evaluationId))
    .limit(1);
  if (!row) {
    throw new ContentError(
      'EVALUATION_REQUIRED',
      'The current content version needs a passed quality evaluation before review.',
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

async function invalidateActiveApprovals(
  tx: Handle,
  projectId: string,
  itemId: string,
  at: Date,
): Promise<string[]> {
  const updated = await tx
    .update(approvals)
    .set({ state: 'Invalidated', invalidatedAt: at })
    .where(
      and(
        eq(approvals.projectId, projectId),
        eq(approvals.itemId, itemId),
        eq(approvals.state, 'Active'),
      ),
    )
    .returning({ approvalId: approvals.approvalId });
  return updated.map((row) => row.approvalId);
}

async function logRefusal(
  db: Handle,
  log: Logger,
  actor: AuditActor,
  at: Date,
  operation: string,
  error: unknown,
  fields: Record<string, unknown>,
): Promise<void> {
  if (!(error instanceof ContentError)) return;
  log.warn('review.refused', { operation, code: error.code, ...fields });
  if (error.code === 'NOT_FOUND') return;
  const rawProjectId = fields['projectId'];
  if (typeof rawProjectId !== 'string' || !isUuid(rawProjectId)) return;
  const itemId = typeof fields['itemId'] === 'string' ? fields['itemId'] : null;
  const contentItemId =
    typeof fields['contentItemId'] === 'string' ? fields['contentItemId'] : null;
  const subjectKind =
    itemId !== null ? 'review_item' : contentItemId !== null ? 'content_item' : 'project';
  const subjectId = itemId ?? contentItemId ?? rawProjectId;
  try {
    await appendAudit(db, {
      projectId: scope(rawProjectId).projectId,
      actor,
      action: 'review.refused',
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
 * Submit for review.
 * -------------------------------------------------------------------------- */

export async function submitForReview(
  db: Handle,
  rawProjectId: string,
  contentItemId: string,
  options: ReviewOptions = {},
): Promise<ReviewItem> {
  const projectId = scope(rawProjectId).projectId;
  const log = options.logger ?? sharedLogger;
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'owner';
  if (!isUuid(contentItemId)) {
    throw new ContentError('NOT_FOUND', 'That content item was not found in this project.', {
      field: 'contentItemId',
    });
  }

  try {
    const outcome = await runWithRetry(async () =>
      transaction(async (tx) => {
        const lifecycle = await lockLifecycleShare(tx, projectId);

        const [itemRow] = await tx
          .select()
          .from(contentItems)
          .where(
            and(
              eq(contentItems.projectId, projectId),
              eq(contentItems.contentItemId, contentItemId),
            ),
          )
          .for('update')
          .limit(1);
        if (!itemRow) {
          throw new ContentError('NOT_FOUND', 'That content item was not found in this project.', {
            field: 'contentItemId',
          });
        }

        const existingRows = await tx
          .select()
          .from(reviewItems)
          .where(
            and(
              eq(reviewItems.projectId, projectId),
              eq(reviewItems.kind, 'content'),
              eq(reviewItems.subjectId, contentItemId),
            ),
          )
          .orderBy(asc(reviewItems.itemId))
          .for('update');

        if (existingRows.length > 0) {
          const ids = existingRows.map((row) => row.itemId);
          await tx
            .select()
            .from(approvals)
            .where(and(eq(approvals.projectId, projectId), inArray(approvals.itemId, ids)))
            .orderBy(asc(approvals.approvalId))
            .for('update');
        }

        const [evaluationRow] = await tx
          .select()
          .from(contentEvaluations)
          .where(
            and(
              eq(contentEvaluations.projectId, projectId),
              eq(contentEvaluations.contentItemId, contentItemId),
              eq(contentEvaluations.version, itemRow.version),
              eq(contentEvaluations.contentHash, itemRow.contentHash),
            ),
          )
          .orderBy(desc(contentEvaluations.createdAt), desc(contentEvaluations.evaluationId))
          .limit(1);
        if (!evaluationRow) {
          throw new ContentError(
            'EVALUATION_REQUIRED',
            'The current content version needs a passed quality evaluation before review.',
            { field: 'evaluation' },
          );
        }
        if (!evaluationRow.passed) {
          throw new ContentError(
            'EVALUATION_FAILED',
            'The current content version did not pass quality evaluation.',
            { field: 'evaluation' },
          );
        }

        const item: ContentItem = {
          contentItemId: itemRow.contentItemId,
          projectId: itemRow.projectId,
          planId: itemRow.planId,
          briefId: itemRow.briefId,
          objective: itemRow.objective,
          format: itemRow.format,
          caption: itemRow.caption,
          firstComment: itemRow.firstComment,
          locationId: itemRow.locationId,
          isAffiliate: itemRow.isAffiliate,
          disclosure: itemRow.disclosure,
          media: Array.isArray(itemRow.media) ? itemRow.media : [],
          reelPlan:
            itemRow.reelPlan !== null && itemRow.reelPlan !== undefined
              ? (itemRow.reelPlan as unknown as ContentItem['reelPlan'])
              : null,
          linkUrl: itemRow.linkUrl,
          version: itemRow.version,
          contentHash: itemRow.contentHash,
          state: itemRow.state,
          createdAt: iso(itemRow.createdAt),
          updatedAt: iso(itemRow.updatedAt),
        };
        const preview = validateContentItemPreview(item);
        const at = now();
        const paused = lifecycle === 'Paused';
        const held = paused;

        let reviewRow: ReviewItemRow;
        const existing = existingRows[0] ?? null;
        if (existing) {
          await invalidateActiveApprovals(tx, projectId, existing.itemId, at);
          const [updated] = await tx
            .update(reviewItems)
            .set({
              version: item.version,
              contentHash: item.contentHash,
              state: 'Waiting',
              preview,
              rejectionReason: null,
              held,
              updatedAt: at,
            })
            .where(
              and(
                eq(reviewItems.projectId, projectId),
                eq(reviewItems.itemId, existing.itemId),
              ),
            )
            .returning();
          if (!updated) throw new Error('the review_item update wrote no row');
          reviewRow = updated;
        } else {
          const [inserted] = await tx
            .insert(reviewItems)
            .values({
              projectId,
              kind: 'content',
              subjectId: contentItemId,
              contentHash: item.contentHash,
              version: item.version,
              state: 'Waiting',
              preview,
              rejectionReason: null,
              held,
              createdAt: at,
              updatedAt: at,
            })
            .returning();
          if (!inserted) throw new Error('the review_item insert wrote no row');
          reviewRow = inserted;
        }

        await tx
          .update(contentItems)
          .set({ state: 'InReview', updatedAt: at })
          .where(
            and(
              eq(contentItems.projectId, projectId),
              eq(contentItems.contentItemId, contentItemId),
            ),
          );

        await appendAudit(tx, {
          projectId,
          actor,
          action: 'review.item_submitted',
          subjectKind: 'review_item',
          subjectId: reviewRow.itemId,
          details: {
            itemId: reviewRow.itemId,
            kind: 'content',
            subjectId: contentItemId,
            version: reviewRow.version,
            contentHash: reviewRow.contentHash,
            evaluationId: evaluationRow.evaluationId,
            held,
          },
          occurredAt: at,
        });

        return {
          reviewItem: reviewItemFromRow(reviewRow),
          evaluationId: evaluationRow.evaluationId,
        };
      }, db),
    );

    log.info('review.item_submitted', {
      projectId,
      itemId: outcome.reviewItem.itemId,
      kind: outcome.reviewItem.kind,
      version: outcome.reviewItem.version,
      contentHash: outcome.reviewItem.contentHash,
      evaluationId: outcome.evaluationId,
      actor,
    });
    return outcome.reviewItem;
  } catch (error) {
    await logRefusal(db, log, actor, now(), 'submit', error, { projectId, contentItemId });
    throw error;
  }
}

export async function submitReviewItem(
  db: Handle,
  rawProjectId: string,
  input: SubmitReviewItemInput,
  options: ReviewOptions = {},
): Promise<ReviewItem> {
  const projectId = scope(rawProjectId).projectId;
  const log = options.logger ?? sharedLogger;
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'owner';
  if (!REVIEW_KINDS.includes(input.kind)) {
    throw new ContentError('INVALID_INPUT', 'Unknown review kind.', { field: 'kind' });
  }
  if (input.kind === 'content') {
    throw new ContentError(
      'INVALID_INPUT',
      'Content review items are submitted through submitForReview.',
      { field: 'kind' },
    );
  }
  const subjectId = nonBlank(input.subjectId, 'subjectId', 200);
  if (!isRecord(input.preview)) {
    throw new ContentError('INVALID_INPUT', 'preview must be an object.', { field: 'preview' });
  }
  const preview: ReviewPreview = { ...input.preview };
  const contentHash = validateGenericPreview(input.kind, preview);
  const requestedVersion =
    input.version === undefined ? null : input.version;
  if (
    requestedVersion !== null &&
    (!Number.isInteger(requestedVersion) || requestedVersion < 1)
  ) {
    throw new ContentError('INVALID_INPUT', 'version must be an integer >= 1.', {
      field: 'version',
    });
  }

  try {
    const reviewRow = await runWithRetry(async () =>
      transaction(async (tx) => {
        const lifecycle = await lockLifecycleShare(tx, projectId);

        const existingRows = await tx
          .select()
          .from(reviewItems)
          .where(
            and(
              eq(reviewItems.projectId, projectId),
              eq(reviewItems.kind, input.kind),
              eq(reviewItems.subjectId, subjectId),
            ),
          )
          .orderBy(asc(reviewItems.itemId))
          .for('update');
        if (existingRows.length > 0) {
          const ids = existingRows.map((row) => row.itemId);
          await tx
            .select()
            .from(approvals)
            .where(and(eq(approvals.projectId, projectId), inArray(approvals.itemId, ids)))
            .orderBy(asc(approvals.approvalId))
            .for('update');
        }

        const at = now();
        const held = lifecycle === 'Paused';
        const existing = existingRows[0] ?? null;
        const version = requestedVersion ?? (existing ? existing.version + 1 : 1);
        let row: ReviewItemRow;
        if (existing) {
          await invalidateActiveApprovals(tx, projectId, existing.itemId, at);
          const [updated] = await tx
            .update(reviewItems)
            .set({
              version,
              contentHash,
              state: 'Waiting',
              preview,
              rejectionReason: null,
              held,
              updatedAt: at,
            })
            .where(
              and(
                eq(reviewItems.projectId, projectId),
                eq(reviewItems.itemId, existing.itemId),
              ),
            )
            .returning();
          if (!updated) throw new Error('the review_item update wrote no row');
          row = updated;
        } else {
          const [inserted] = await tx
            .insert(reviewItems)
            .values({
              projectId,
              kind: input.kind,
              subjectId,
              contentHash,
              version,
              state: 'Waiting',
              preview,
              rejectionReason: null,
              held,
              createdAt: at,
              updatedAt: at,
            })
            .returning();
          if (!inserted) throw new Error('the review_item insert wrote no row');
          row = inserted;
        }

        await appendAudit(tx, {
          projectId,
          actor,
          action: 'review.item_submitted',
          subjectKind: 'review_item',
          subjectId: row.itemId,
          details: {
            itemId: row.itemId,
            kind: row.kind,
            subjectId,
            version: row.version,
            contentHash: row.contentHash,
            held,
          },
          occurredAt: at,
        });
        return row;
      }, db),
    );

    log.info('review.item_submitted', {
      projectId,
      itemId: reviewRow.itemId,
      kind: reviewRow.kind,
      version: reviewRow.version,
      contentHash: reviewRow.contentHash,
      actor,
    });
    return reviewItemFromRow(reviewRow);
  } catch (error) {
    await logRefusal(db, log, actor, now(), 'submit', error, {
      projectId,
      kind: input.kind,
    });
    throw error;
  }
}

export const requestReviewItem = submitReviewItem;

/* -------------------------------------------------------------------------- *
 * Owner cross-project queue.
 * -------------------------------------------------------------------------- */

function encodeCursor(updatedAt: string, itemId: string): string {
  return Buffer.from(JSON.stringify({ updatedAt, itemId }), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { updatedAt: Date; itemId: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (!isRecord(parsed)) throw new Error('shape');
    const updatedAtRaw = parsed['updatedAt'];
    const itemId = parsed['itemId'];
    if (typeof updatedAtRaw !== 'string' || typeof itemId !== 'string' || !isUuid(itemId)) {
      throw new Error('shape');
    }
    const updatedAt = new Date(updatedAtRaw);
    if (Number.isNaN(updatedAt.getTime())) throw new Error('date');
    return { updatedAt, itemId };
  } catch {
    throw new ContentError('INVALID_INPUT', 'cursor is not valid.', { field: 'cursor' });
  }
}

export async function listApprovalQueue(
  db: Handle,
  ownerId: string,
  options: { cursor?: string; limit?: number; now?: () => Date } = {},
): Promise<ApprovalQueuePage> {
  if (typeof ownerId !== 'string' || ownerId.trim() === '') {
    throw new ContentError('INVALID_INPUT', 'ownerId is required.', { field: 'ownerId' });
  }
  const owner = ownerId.trim();
  const limit = Math.min(
    MAX_QUEUE_LIMIT,
    Math.max(1, Math.trunc(options.limit ?? DEFAULT_QUEUE_LIMIT)),
  );
  const now = options.now ?? (() => new Date());
  const cursor = options.cursor === undefined ? null : decodeCursor(options.cursor);

  // Same rule as approve/authorize/consume: the LATEST evaluation for the
  // current version/hash must have passed. A newer failed re-evaluation hides
  // the item even if an older passed evaluation exists.
  const latestEvaluationPassed = sql`EXISTS (
    SELECT 1 FROM "content_evaluation" AS "ce_latest"
    WHERE "ce_latest"."evaluation_id" = (
      SELECT "ce_pick"."evaluation_id" FROM "content_evaluation" AS "ce_pick"
      WHERE "ce_pick"."project_id" = ${reviewItems.projectId}
        AND "ce_pick"."content_item_id"::text = ${reviewItems.subjectId}
        AND "ce_pick"."version" = ${reviewItems.version}
        AND "ce_pick"."content_hash" = ${reviewItems.contentHash}
      ORDER BY "ce_pick"."created_at" DESC, "ce_pick"."evaluation_id" DESC
      LIMIT 1
    ) AND "ce_latest"."passed" = true
  )`;
  const queueCondition = and(
    eq(reviewItems.state, 'Waiting'),
    or(ne(reviewItems.kind, 'content'), latestEvaluationPassed),
  );
  const cursorCondition =
    cursor === null
      ? undefined
      : or(
          lt(reviewItems.updatedAt, cursor.updatedAt),
          and(
            eq(reviewItems.updatedAt, cursor.updatedAt),
            lt(reviewItems.itemId, cursor.itemId),
          ),
        );
  const where =
    cursorCondition === undefined
      ? and(eq(projects.ownerId, owner), queueCondition)
      : and(eq(projects.ownerId, owner), queueCondition, cursorCondition);

  const rows = await db
    .select({
      itemId: reviewItems.itemId,
      projectId: reviewItems.projectId,
      kind: reviewItems.kind,
      subjectId: reviewItems.subjectId,
      contentHash: reviewItems.contentHash,
      version: reviewItems.version,
      state: reviewItems.state,
      preview: reviewItems.preview,
      held: reviewItems.held,
      createdAt: reviewItems.createdAt,
      updatedAt: reviewItems.updatedAt,
      projectName: projects.name,
      lifecycleState: lifecycleStates.state,
    })
    .from(reviewItems)
    .innerJoin(projects, eq(projects.projectId, reviewItems.projectId))
    .leftJoin(lifecycleStates, eq(lifecycleStates.projectId, reviewItems.projectId))
    .where(where)
    .orderBy(desc(reviewItems.updatedAt), desc(reviewItems.itemId))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const at = now().getTime();
  const items: ApprovalQueueEntry[] = pageRows.map((row) => {
    const updatedAt = iso(row.updatedAt);
    const ageMs = Math.max(0, at - new Date(updatedAt).getTime());
    const held = row.held || row.lifecycleState === 'Paused';
    return {
      itemId: row.itemId,
      projectId: row.projectId,
      projectName: row.projectName,
      project: { projectId: row.projectId, name: row.projectName },
      kind: row.kind,
      subjectId: row.subjectId,
      version: row.version,
      contentHash: row.contentHash,
      state: row.state,
      held,
      preview: isRecord(row.preview) ? { ...row.preview } : {},
      ageMs,
      age: ageMs,
      createdAt: iso(row.createdAt),
      updatedAt,
    };
  });
  const last = items[items.length - 1];
  const nextCursor =
    hasMore && last !== undefined
      ? encodeCursor(last.updatedAt, last.itemId)
      : null;
  return { items, nextCursor };
}

/* -------------------------------------------------------------------------- *
 * Approve.
 * -------------------------------------------------------------------------- */

export async function approveItem(
  db: Handle,
  ownerId: string,
  rawProjectId: string,
  itemId: string,
  version: number,
  contentHash: string,
  scheduledAt?: Date | string | null,
  options: ReviewOptions = {},
): Promise<Approval> {
  const projectId = scope(rawProjectId).projectId;
  const log = options.logger ?? sharedLogger;
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'owner';
  if (!Number.isInteger(version) || version < 1) {
    throw new ContentError('INVALID_INPUT', 'version must be an integer >= 1.', {
      field: 'version',
    });
  }
  if (typeof contentHash !== 'string' || contentHash.trim() === '') {
    throw new ContentError('INVALID_INPUT', 'contentHash is required.', { field: 'contentHash' });
  }
  const scheduled = parseDateValue(scheduledAt, 'scheduledAt');

  try {
    const outcome = await runWithRetry(async () => {
      await resolveReviewItem(db, projectId, itemId);
      return transaction(async (tx) => {
        const lifecycle = await lockLifecycleShare(tx, projectId);
        await requireOwnedProject(tx, ownerId, projectId);
        const resolved = await resolveReviewItem(tx, projectId, itemId);
        const contentRow = await lockContentItemBySubject(
          tx,
          projectId,
          resolved.kind,
          resolved.subjectId,
        );
        const reviewRow = await lockReviewItem(tx, projectId, itemId);
        if (!reviewRow) {
          throw new ContentError('NOT_FOUND', 'That review item was not found.', {
            field: 'itemId',
          });
        }
        const approvalRows = await lockApprovalsForItem(tx, projectId, itemId);

        if (reviewRow.kind === 'content') {
          assertContentMatchesReview(contentRow, reviewRow);
        }
        if (lifecycle === 'Paused') {
          throw new ContentError(
            'PROJECT_PAUSED',
            'The project is paused; approvals are refused until it is resumed.',
          );
        }
        if (reviewRow.version !== version || reviewRow.contentHash !== contentHash) {
          throw new ContentError(
            'APPROVAL_STALE',
            'The presented version and contentHash do not match the current review item.',
          );
        }
        if (reviewRow.kind === 'content') {
          await requireContentEvaluationPassed(
            tx,
            projectId,
            reviewRow.subjectId,
            reviewRow.version,
            reviewRow.contentHash,
          );
        }
        if (reviewRow.state === 'Approved') {
          const active = approvalRows.find(
            (row) =>
              row.state === 'Active' &&
              row.version === reviewRow.version &&
              row.contentHash === reviewRow.contentHash,
          );
          if (active) {
            return {
              approval: approvalFromRow(active),
              kind: reviewRow.kind,
              version: reviewRow.version,
              contentHash: reviewRow.contentHash,
              replayed: true,
            };
          }
          throw new ContentError(
            'APPROVAL_STALE',
            'Only a Waiting review item can be approved.',
          );
        }
        if (reviewRow.state !== 'Waiting') {
          throw new ContentError(
            'APPROVAL_STALE',
            'Only a Waiting review item can be approved.',
          );
        }

        const at = now();
        const existingActive = approvalRows.find(
          (row) =>
            row.state === 'Active' &&
            row.version === reviewRow.version &&
            row.contentHash === reviewRow.contentHash,
        );
        let approvalRow: ApprovalRow;
        if (existingActive) {
          approvalRow = existingActive;
        } else {
          const [inserted] = await tx
            .insert(approvals)
            .values({
              projectId,
              itemId,
              version: reviewRow.version,
              contentHash: reviewRow.contentHash,
              approvedAt: at,
              scheduledAt: scheduled,
              state: 'Active',
              invalidatedAt: null,
            })
            .returning();
          if (!inserted) throw new Error('the approval insert wrote no row');
          approvalRow = inserted;
        }

        await tx
          .update(reviewItems)
          .set({ state: 'Approved', rejectionReason: null, held: false, updatedAt: at })
          .where(
            and(
              eq(reviewItems.projectId, projectId),
              eq(reviewItems.itemId, itemId),
            ),
          );
        if (reviewRow.kind === 'content') {
          await tx
            .update(contentItems)
            .set({ state: 'Approved', updatedAt: at })
            .where(
              and(
                eq(contentItems.projectId, projectId),
                eq(contentItems.contentItemId, reviewRow.subjectId),
              ),
            );
        }

        await appendAudit(tx, {
          projectId,
          actor,
          action: 'review.approved',
          subjectKind: 'review_item',
          subjectId: itemId,
          details: {
            approvalId: approvalRow.approvalId,
            itemId,
            kind: reviewRow.kind,
            version: reviewRow.version,
            contentHash: reviewRow.contentHash,
            scheduled: scheduled !== null,
          },
          occurredAt: at,
        });

        return {
          approval: approvalFromRow(approvalRow),
          kind: reviewRow.kind,
          version: reviewRow.version,
          contentHash: reviewRow.contentHash,
          replayed: false,
        };
      }, db);
    });

    log.info('review.approved', {
      projectId,
      itemId,
      kind: outcome.kind,
      version: outcome.version,
      contentHash: outcome.contentHash,
      approvalId: outcome.approval.approvalId,
      scheduled: outcome.approval.scheduledAt !== null,
      replayed: outcome.replayed,
      actor,
    });
    return outcome.approval;
  } catch (error) {
    await logRefusal(db, log, actor, now(), 'approve', error, { projectId, itemId });
    throw error;
  }
}

/* -------------------------------------------------------------------------- *
 * Edit a review item (version bump, hash recompute, invalidate approvals).
 * -------------------------------------------------------------------------- */

export type EditReviewItemPatch = {
  caption?: string;
  disclosure?: string | null;
  media?: MediaRef[];
  firstComment?: string | null;
  locationId?: string | null;
  linkUrl?: string | null;
  to?: string;
  text?: string;
  saleId?: string;
  amountMinor?: number;
  preview?: ReviewPreview;
  [key: string]: unknown;
};

const CONTENT_EDIT_KEYS = new Set([
  'caption',
  'disclosure',
  'media',
  'firstComment',
  'locationId',
  'linkUrl',
]);
const DM_EDIT_KEYS = new Set(['to', 'text', 'preview']);
const REFUND_EDIT_KEYS = new Set(['saleId', 'amountMinor', 'preview']);

function definedPatchEntries(patch: Record<string, unknown>): Array<[string, unknown]> {
  return Object.entries(patch).filter(([, value]) => value !== undefined);
}

export async function editReviewItem(
  db: Handle,
  ownerId: string,
  rawProjectId: string,
  itemId: string,
  patch: EditReviewItemPatch,
  options: ReviewOptions = {},
): Promise<ReviewItem> {
  const projectId = scope(rawProjectId).projectId;
  const log = options.logger ?? sharedLogger;
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'owner';

  if (!isRecord(patch)) {
    throw new ContentError('INVALID_INPUT', 'patch must be an object.', { field: 'patch' });
  }
  const entries = definedPatchEntries(patch);
  if (entries.length === 0) {
    throw new ContentError('INVALID_INPUT', 'An edit needs at least one field.', { field: 'patch' });
  }

  try {
    const outcome = await runWithRetry(async () => {
      await resolveReviewItem(db, projectId, itemId);
      return transaction(async (tx) => {
        const lifecycle = await lockLifecycleShare(tx, projectId);
        await requireOwnedProject(tx, ownerId, projectId);
        const resolved = await resolveReviewItem(tx, projectId, itemId);
        const contentRow = await lockContentItemBySubject(
          tx,
          projectId,
          resolved.kind,
          resolved.subjectId,
        );
        const reviewRow = await lockReviewItem(tx, projectId, itemId);
        if (!reviewRow) {
          throw new ContentError('NOT_FOUND', 'That review item was not found.', {
            field: 'itemId',
          });
        }
        await lockApprovalsForItem(tx, projectId, itemId);
        if (reviewRow.kind === 'content') {
          assertContentMatchesReview(contentRow, reviewRow);
        }

        const at = now();
        const previousVersion = reviewRow.version;
        let newVersion = previousVersion + 1;
        let newHash: string;
        let newPreview: ReviewPreview;
        let newSubjectId = reviewRow.subjectId;

        if (reviewRow.kind === 'content') {
          for (const key of Object.keys(patch)) {
            if (patch[key] === undefined) continue;
            if (!CONTENT_EDIT_KEYS.has(key)) {
              throw new ContentError(
                'INVALID_INPUT',
                `${key} cannot be edited on a content review item.`,
                { field: key },
              );
            }
          }
          const contentPatch: EditItemPatch = {};
          if (patch.caption !== undefined) contentPatch.caption = patch.caption;
          if (patch.disclosure !== undefined) contentPatch.disclosure = patch.disclosure;
          if (patch.media !== undefined) contentPatch.media = patch.media;
          if (patch.firstComment !== undefined) contentPatch.firstComment = patch.firstComment;
          if (patch.locationId !== undefined) contentPatch.locationId = patch.locationId;
          if (patch.linkUrl !== undefined) contentPatch.linkUrl = patch.linkUrl;
          const updated = await editItem(tx, projectId, reviewRow.subjectId, contentPatch, {
            now,
            actor,
            keepState: true,
            audit: false,
          });
          await updateItemState(tx, projectId, updated.contentItemId, 'InReview', {
            now,
            actor,
            audit: false,
          });
          newVersion = updated.version;
          newHash = updated.contentHash;
          newPreview = validateContentItemPreview(updated);
        } else if (reviewRow.kind === 'dm_reply') {
          for (const key of Object.keys(patch)) {
            if (patch[key] === undefined) continue;
            if (!DM_EDIT_KEYS.has(key)) {
              throw new ContentError(
                'INVALID_INPUT',
                `${key} cannot be edited on a dm_reply review item.`,
                { field: key },
              );
            }
          }
          const existingPreview = isRecord(reviewRow.preview) ? reviewRow.preview : {};
          const merged: ReviewPreview = { ...existingPreview };
          if (patch.preview !== undefined) {
            if (!isRecord(patch.preview)) {
              throw new ContentError('INVALID_INPUT', 'preview must be an object.', {
                field: 'preview',
              });
            }
            Object.assign(merged, patch.preview);
          }
          if (patch.to !== undefined) merged['to'] = patch.to;
          if (patch.text !== undefined) merged['text'] = patch.text;
          newPreview = merged;
          newHash = validateGenericPreview('dm_reply', newPreview);
        } else if (reviewRow.kind === 'refund') {
          for (const key of Object.keys(patch)) {
            if (patch[key] === undefined) continue;
            if (!REFUND_EDIT_KEYS.has(key)) {
              throw new ContentError(
                'INVALID_INPUT',
                `${key} cannot be edited on a refund review item.`,
                { field: key },
              );
            }
          }
          const existingPreview = isRecord(reviewRow.preview) ? reviewRow.preview : {};
          const merged: ReviewPreview = { ...existingPreview };
          if (patch.preview !== undefined) {
            if (!isRecord(patch.preview)) {
              throw new ContentError('INVALID_INPUT', 'preview must be an object.', {
                field: 'preview',
              });
            }
            Object.assign(merged, patch.preview);
          }
          if (patch.saleId !== undefined) merged['saleId'] = patch.saleId;
          if (patch.amountMinor !== undefined) merged['amountMinor'] = patch.amountMinor;
          newPreview = merged;
          newHash = validateGenericPreview('refund', newPreview);
          if (typeof newPreview['saleId'] === 'string') {
            newSubjectId = newPreview['saleId'];
          }
        } else {
          const existingPreview = isRecord(reviewRow.preview) ? reviewRow.preview : {};
          const merged: ReviewPreview = { ...existingPreview };
          if (patch.preview !== undefined) {
            if (!isRecord(patch.preview)) {
              throw new ContentError('INVALID_INPUT', 'preview must be an object.', {
                field: 'preview',
              });
            }
            Object.assign(merged, patch.preview);
          }
          for (const [key, value] of entries) {
            if (key === 'preview') continue;
            merged[key] = value;
          }
          newPreview = merged;
          newHash = validateGenericPreview(
            reviewRow.kind as Exclude<ReviewKind, 'content' | 'dm_reply' | 'refund'>,
            newPreview,
          );
        }

        const invalidated = await invalidateActiveApprovals(tx, projectId, itemId, at);
        const [updated] = await tx
          .update(reviewItems)
          .set({
            subjectId: newSubjectId,
            version: newVersion,
            contentHash: newHash,
            state: 'Waiting',
            preview: newPreview,
            rejectionReason: null,
            held: lifecycle === 'Paused',
            updatedAt: at,
          })
          .where(
            and(eq(reviewItems.projectId, projectId), eq(reviewItems.itemId, itemId)),
          )
          .returning();
        if (!updated) throw new Error('the review_item update wrote no row');

        await appendAudit(tx, {
          projectId,
          actor,
          action: 'review.edited',
          subjectKind: 'review_item',
          subjectId: itemId,
          details: {
            itemId,
            kind: reviewRow.kind,
            previousVersion,
            version: newVersion,
            contentHash: newHash,
            ...(invalidated.length > 0 ? { invalidatedApprovalIds: invalidated } : {}),
          },
          occurredAt: at,
        });

        return {
          reviewItem: reviewItemFromRow(updated),
          kind: reviewRow.kind,
          previousVersion,
          newVersion,
          newHash,
          invalidatedApprovalId: invalidated[0] ?? null,
        };
      }, db);
    });

    log.info('review.edited', {
      projectId,
      itemId,
      kind: outcome.kind,
      previousVersion: outcome.previousVersion,
      newVersion: outcome.newVersion,
      newContentHash: outcome.newHash,
      ...(outcome.invalidatedApprovalId === null
        ? {}
        : { invalidatedApprovalId: outcome.invalidatedApprovalId }),
      actor,
    });
    return outcome.reviewItem;
  } catch (error) {
    await logRefusal(db, log, actor, now(), 'edit', error, { projectId, itemId });
    throw error;
  }
}

/* -------------------------------------------------------------------------- *
 * Reject.
 * -------------------------------------------------------------------------- */

export async function rejectItem(
  db: Handle,
  ownerId: string,
  rawProjectId: string,
  itemId: string,
  version: number,
  contentHash: string,
  reason: string,
  options: ReviewOptions = {},
): Promise<ReviewItem> {
  const projectId = scope(rawProjectId).projectId;
  const log = options.logger ?? sharedLogger;
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'owner';
  if (!Number.isInteger(version) || version < 1) {
    throw new ContentError('INVALID_INPUT', 'version must be an integer >= 1.', {
      field: 'version',
    });
  }
  if (typeof contentHash !== 'string' || contentHash.trim() === '') {
    throw new ContentError('INVALID_INPUT', 'contentHash is required.', { field: 'contentHash' });
  }
  if (typeof reason !== 'string' || reason.trim() === '') {
    throw new ContentError('INVALID_INPUT', 'A rejection needs one line of reason.', {
      field: 'reason',
    });
  }
  if (/[\r\n]/.test(reason)) {
    throw new ContentError('INVALID_INPUT', 'The rejection reason must be one line.', {
      field: 'reason',
    });
  }
  const rejectionReason = reason.trim();

  try {
    const outcome = await runWithRetry(async () => {
      await resolveReviewItem(db, projectId, itemId);
      return transaction(async (tx) => {
        await lockLifecycleShare(tx, projectId);
        await requireOwnedProject(tx, ownerId, projectId);
        const resolved = await resolveReviewItem(tx, projectId, itemId);
        const contentRow = await lockContentItemBySubject(
          tx,
          projectId,
          resolved.kind,
          resolved.subjectId,
        );
        const reviewRow = await lockReviewItem(tx, projectId, itemId);
        if (!reviewRow) {
          throw new ContentError('NOT_FOUND', 'That review item was not found.', {
            field: 'itemId',
          });
        }
        await lockApprovalsForItem(tx, projectId, itemId);
        if (reviewRow.kind === 'content') {
          assertContentMatchesReview(contentRow, reviewRow);
        }
        if (reviewRow.version !== version || reviewRow.contentHash !== contentHash) {
          throw new ContentError(
            'APPROVAL_STALE',
            'The presented version and contentHash do not match the current review item.',
          );
        }
        if (reviewRow.state === 'Superseded') {
          throw new ContentError('APPROVAL_STALE', 'A superseded review item cannot be rejected.');
        }

        const at = now();
        await invalidateActiveApprovals(tx, projectId, itemId, at);
        const [updated] = await tx
          .update(reviewItems)
          .set({
            state: 'Rejected',
            rejectionReason,
            held: false,
            updatedAt: at,
          })
          .where(
            and(eq(reviewItems.projectId, projectId), eq(reviewItems.itemId, itemId)),
          )
          .returning();
        if (!updated) throw new Error('the review_item update wrote no row');

        if (reviewRow.kind === 'content' && contentRow) {
          await tx
            .update(contentItems)
            .set({ state: 'Rejected', updatedAt: at })
            .where(
              and(
                eq(contentItems.projectId, projectId),
                eq(contentItems.contentItemId, contentRow.contentItemId),
              ),
            );
        }

        await appendAudit(tx, {
          projectId,
          actor,
          action: 'review.rejected',
          subjectKind: 'review_item',
          subjectId: itemId,
          details: {
            itemId,
            kind: reviewRow.kind,
            version: reviewRow.version,
            contentHash: reviewRow.contentHash,
            reasonCode: 'OWNER_REJECTED',
            reasonLength: rejectionReason.length,
          },
          occurredAt: at,
        });

        return {
          reviewItem: reviewItemFromRow(updated),
          kind: reviewRow.kind,
          version: reviewRow.version,
          contentHash: reviewRow.contentHash,
          reasonLength: rejectionReason.length,
        };
      }, db);
    });

    log.info('review.rejected', {
      projectId,
      itemId,
      kind: outcome.kind,
      version: outcome.version,
      contentHash: outcome.contentHash,
      reasonCode: 'OWNER_REJECTED',
      reasonLength: outcome.reasonLength,
      actor,
    });
    return outcome.reviewItem;
  } catch (error) {
    await logRefusal(db, log, actor, now(), 'reject', error, { projectId, itemId });
    throw error;
  }
}

/* -------------------------------------------------------------------------- *
 * Pause / resume hooks (BR4.11).
 * -------------------------------------------------------------------------- */

export type PauseResult = { heldCount: number };
export type ResumeResult = {
  releasedCount: number;
  returnedToWaiting: number;
  invalidatedCount: number;
};

async function pauseInTransaction(
  tx: Handle,
  projectId: ProjectId,
  options: ReviewOptions,
): Promise<PauseResult> {
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'system';
  const items = await tx
    .select()
    .from(reviewItems)
    .where(eq(reviewItems.projectId, projectId))
    .orderBy(asc(reviewItems.itemId))
    .for('update');
  const approvalRows = await tx
    .select()
    .from(approvals)
    .where(eq(approvals.projectId, projectId))
    .orderBy(asc(approvals.approvalId))
    .for('update');

  const activeByItem = new Map<string, ApprovalRow>();
  for (const row of approvalRows) {
    if (row.state === 'Active') activeByItem.set(row.itemId, row);
  }

  const at = now();
  let heldCount = 0;
  for (const item of items) {
    let shouldHold = false;
    if (item.state === 'Waiting') shouldHold = true;
    if (item.state === 'Approved') {
      const active = activeByItem.get(item.itemId);
      if (active && active.scheduledAt === null) shouldHold = true;
    }
    if (shouldHold) {
      await tx
        .update(reviewItems)
        .set({ held: true, updatedAt: at })
        .where(
          and(
            eq(reviewItems.projectId, projectId),
            eq(reviewItems.itemId, item.itemId),
          ),
        );
      heldCount += 1;
    }
  }

  await appendAudit(tx, {
    projectId,
    actor,
    action: 'review.project_paused',
    subjectKind: 'project',
    subjectId: projectId,
    details: { heldCount },
    occurredAt: at,
  });
  return { heldCount };
}

async function resumeInTransaction(
  tx: Handle,
  projectId: ProjectId,
  options: ReviewOptions,
): Promise<ResumeResult> {
  const now = options.now ?? (() => new Date());
  const actor = options.actor ?? 'system';

  // Lock in the global order (BR4.15): content_item before review_item/approval.
  await tx
    .select({ contentItemId: contentItems.contentItemId })
    .from(contentItems)
    .where(eq(contentItems.projectId, projectId))
    .orderBy(asc(contentItems.contentItemId))
    .for('update');

  const items = await tx
    .select()
    .from(reviewItems)
    .where(eq(reviewItems.projectId, projectId))
    .orderBy(asc(reviewItems.itemId))
    .for('update');
  const approvalRows = await tx
    .select()
    .from(approvals)
    .where(eq(approvals.projectId, projectId))
    .orderBy(asc(approvals.approvalId))
    .for('update');

  const activeByItem = new Map<string, ApprovalRow>();
  for (const row of approvalRows) {
    if (row.state === 'Active') activeByItem.set(row.itemId, row);
  }

  const at = now();
  let releasedCount = 0;
  let returnedToWaiting = 0;
  let invalidatedCount = 0;

  for (const item of items) {
    if (!item.held) continue;
    const active = activeByItem.get(item.itemId);
    if (
      item.state === 'Approved' &&
      (active === undefined || active.scheduledAt === null)
    ) {
      await tx
        .update(reviewItems)
        .set({
          state: 'Waiting',
          held: false,
          rejectionReason: null,
          updatedAt: at,
        })
        .where(
          and(
            eq(reviewItems.projectId, projectId),
            eq(reviewItems.itemId, item.itemId),
          ),
        );
      const invalidated = await invalidateActiveApprovals(tx, projectId, item.itemId, at);
      invalidatedCount += invalidated.length;
      if (item.kind === 'content') {
        await tx
          .update(contentItems)
          .set({ state: 'InReview', updatedAt: at })
          .where(
            and(
              eq(contentItems.projectId, projectId),
              eq(contentItems.contentItemId, item.subjectId),
            ),
          );
      }
      returnedToWaiting += 1;
      releasedCount += 1;
    } else {
      await tx
        .update(reviewItems)
        .set({ held: false, updatedAt: at })
        .where(
          and(
            eq(reviewItems.projectId, projectId),
            eq(reviewItems.itemId, item.itemId),
          ),
        );
      releasedCount += 1;
    }
  }

  await appendAudit(tx, {
    projectId,
    actor,
    action: 'review.project_resumed',
    subjectKind: 'project',
    subjectId: projectId,
    details: { releasedCount, returnedToWaiting, invalidatedCount },
    occurredAt: at,
  });
  return { releasedCount, returnedToWaiting, invalidatedCount };
}

export async function onProjectPaused(
  db: Handle,
  rawProjectId: string,
  options: ReviewOptions = {},
): Promise<PauseResult> {
  const projectId = scope(rawProjectId).projectId;
  return runWithRetry(async () =>
    transaction(async (tx) => {
      await lockLifecycleUpdate(tx, projectId);
      return pauseInTransaction(tx, projectId, options);
    }, db),
  );
}

export async function onProjectResumed(
  db: Handle,
  rawProjectId: string,
  options: ReviewOptions = {},
): Promise<ResumeResult> {
  const projectId = scope(rawProjectId).projectId;
  return runWithRetry(async () =>
    transaction(async (tx) => {
      await lockLifecycleUpdate(tx, projectId);
      return resumeInTransaction(tx, projectId, options);
    }, db),
  );
}

/**
 * Atomic lifecycle hook for the U1 setLifecycle transaction: assumes the
 * lifecycle_state row is already locked by the caller. Pausing holds items;
 * every transition into Active clears holds and invalidates approved-but-
 * unscheduled items (including Paused -> Error -> Active), so no pre-pause
 * authorization can be consumed after resume.
 */
export async function applyLifecycleHooksInTransaction(
  tx: Handle,
  rawProjectId: string,
  transition: { from: string; to: string },
  options: ReviewOptions = {},
): Promise<{ paused?: PauseResult; resumed?: ResumeResult }> {
  const projectId = scope(rawProjectId).projectId;
  if (transition.to === 'Paused') {
    return { paused: await pauseInTransaction(tx, projectId, options) };
  }
  if (transition.to === 'Active') {
    return { resumed: await resumeInTransaction(tx, projectId, options) };
  }
  return {};
}

/* -------------------------------------------------------------------------- *
 * Read helpers.
 * -------------------------------------------------------------------------- */

export async function getReviewItem(
  db: Handle,
  rawProjectId: string,
  itemId: string,
): Promise<ReviewItem | null> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(itemId)) return null;
  const [row] = await db
    .select()
    .from(reviewItems)
    .where(and(eq(reviewItems.projectId, projectId), eq(reviewItems.itemId, itemId)))
    .limit(1);
  return row ? reviewItemFromRow(row) : null;
}

export async function listReviewItems(
  db: Handle,
  rawProjectId: string,
  options: { kind?: ReviewKind; state?: ReviewItem['state']; limit?: number } = {},
): Promise<ReviewItem[]> {
  const projectId = scope(rawProjectId).projectId;
  const limit = Math.min(200, Math.max(1, Math.trunc(options.limit ?? 50)));
  const filters = [eq(reviewItems.projectId, projectId)];
  if (options.kind !== undefined) filters.push(eq(reviewItems.kind, options.kind));
  if (options.state !== undefined) filters.push(eq(reviewItems.state, options.state));
  const rows = await db
    .select()
    .from(reviewItems)
    .where(and(...filters))
    .orderBy(desc(reviewItems.updatedAt), desc(reviewItems.itemId))
    .limit(limit);
  return rows.map(reviewItemFromRow);
}

export async function getApproval(
  db: Handle,
  rawProjectId: string,
  approvalId: string,
): Promise<Approval | null> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(approvalId)) return null;
  const [row] = await db
    .select()
    .from(approvals)
    .where(and(eq(approvals.projectId, projectId), eq(approvals.approvalId, approvalId)))
    .limit(1);
  return row ? approvalFromRow(row) : null;
}

/**
 * Additive C9 read accessor (recorded in the contract addendum before U7 code):
 * returns the Active Approval for `(projectId, itemId)` ordered by approvalId
 * ascending, or null. Read-only; writes nothing.
 */
export async function getApprovalForItem(
  db: Handle,
  rawProjectId: string,
  itemId: string,
): Promise<Approval | null> {
  const projectId = scope(rawProjectId).projectId;
  if (!isUuid(itemId)) return null;
  const [row] = await db
    .select()
    .from(approvals)
    .where(
      and(
        eq(approvals.projectId, projectId),
        eq(approvals.itemId, itemId),
        eq(approvals.state, 'Active'),
      ),
    )
    .orderBy(asc(approvals.approvalId))
    .limit(1);
  return row ? approvalFromRow(row) : null;
}

function refundContentHashFor(saleId: string, amountMinor: number): string {
  return refundContentHash(saleId, amountMinor);
}

export type AuthorizeRefundInput = {
  saleId: string;
  amountMinor: number;
  reason?: string | null;
};

export type AuthorizedRefund = {
  authorizationId: string;
  approvalId: string;
  reviewItemId: string;
  contentHash: string;
  amountMinor: number;
  saleId: string;
};

/**
 * Additive U8 Console C14/C9 chain: submit a refund review item, approve that
 * exact version/hash, then mint the single-use refund Authorization. A failure
 * at any step throws and mints no Authorization; no provider call is made.
 */
export async function authorizeRefund(
  db: Db,
  ownerId: string,
  rawProjectId: string,
  input: AuthorizeRefundInput,
  options: ReviewOptions = {},
): Promise<AuthorizedRefund> {
  const owned = await requireOwnedProject(db, ownerId, rawProjectId);
  const projectId = owned.projectId;
  if (typeof input.saleId !== 'string' || input.saleId.trim() === '') {
    throw new ContentError('INVALID_INPUT', 'saleId is required.', { field: 'saleId' });
  }
  const saleId = input.saleId.trim();
  if (saleId.length > 200) {
    throw new ContentError('INVALID_INPUT', 'saleId must be 200 characters or fewer.', {
      field: 'saleId',
    });
  }
  if (
    typeof input.amountMinor !== 'number' ||
    !Number.isInteger(input.amountMinor) ||
    input.amountMinor <= 0
  ) {
    throw new ContentError('INVALID_INPUT', 'amountMinor must be a positive integer.', {
      field: 'amountMinor',
    });
  }
  const amountMinor = input.amountMinor;
  if (input.reason !== undefined && input.reason !== null) {
    if (typeof input.reason !== 'string' || input.reason.trim() === '') {
      throw new ContentError('INVALID_INPUT', 'reason must not be blank when provided.', {
        field: 'reason',
      });
    }
    if (input.reason.trim().length > 500) {
      throw new ContentError('INVALID_INPUT', 'reason must be 500 characters or fewer.', {
        field: 'reason',
      });
    }
  }
  const nowFn = options.now ?? (() => new Date());
  const reviewOptions: ReviewOptions = {
    now: nowFn,
    actor: options.actor ?? 'owner',
    ...(options.logger ? { logger: options.logger } : {}),
  };
  const item = await submitReviewItem(
    db,
    projectId,
    { kind: 'refund', subjectId: saleId, preview: { saleId, amountMinor }, version: 1 },
    reviewOptions,
  );
  const expectedHash = refundContentHashFor(saleId, amountMinor);
  if (item.contentHash !== expectedHash) {
    throw new ContentError('APPROVAL_STALE', 'The refund preview hash did not match.');
  }
  const approval = await approveItem(
    db,
    ownerId,
    projectId,
    item.itemId,
    item.version,
    item.contentHash,
    null,
    reviewOptions,
  );
  const authorization = await authorizeGate(
    db,
    ownerId,
    {
      projectId,
      approvalId: approval.approvalId,
      contentHash: item.contentHash,
      action: 'refund',
      subjectId: saleId,
      amountMinor,
    },
    { now: nowFn, actor: options.actor ?? 'owner', ...(options.logger ? { logger: options.logger } : {}) },
  );
  return {
    authorizationId: authorization.authorizationId,
    approvalId: approval.approvalId,
    reviewItemId: item.itemId,
    contentHash: item.contentHash,
    amountMinor,
    saleId,
  };
}

export { latestPassedEvaluation, publishContentHash, validateAffiliateDisclosure };
