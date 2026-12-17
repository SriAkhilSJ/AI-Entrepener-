/**
 * U5 publication service: Pending intent -> Publishing -> Published, with
 * reconciliation through C10 listRecentMedia. Uncertain outcomes never
 * auto-resend; absence is not proof and enters owner-visible ManualReview.
 */

import { and, eq, ne } from 'drizzle-orm';
import { appendAudit } from '../audit/writer';
import { transaction, type Db, type Tx } from '../db/client';
import type { AuditActor } from '../db/schema';
import { contentItems, reviewItems, approvals } from '../db/u4-schema';
import {
  publications,
  type PublicationRow,
  type PublicationState,
} from '../db/u5-schema';
import { scope } from '../db/tenancy';
import { enqueue, JobError, type Job } from '../jobs/store';
import { runNext, type RunnerOptions, type RunResult } from '../jobs/runner';
import { authorize, consumeAuthorization } from '../content/approvalGate';
import { ContentError } from '../content/contentRepo';
import {
  formatToPublishKind,
  publishContentHash,
  type PublishInput,
} from '../../shared/contracts/v1';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import {
  InstagramClientError,
  publicationOperationMarker,
  type InstagramClient,
} from './client';
import { requireConnected, revokeForTokenFailure } from './connection';
import { InstagramError } from './errors';
import {
  asDate,
  findPublicationByPlatformPostId,
  findPublicationByTuple,
  getPublication,
  iso,
  requireUuid,
  sqlErrorCode,
} from './repo';
import { resolveInstagramDeps, type ResolvedInstagramRuntime } from './runtime';

type Handle = Db | Tx;

const RECONCILIATION_WINDOW_MS = 10 * 60 * 1000;
const MAX_CURSOR_PAGES = 20;

export type StartPublicationInput = {
  projectId: string;
  ownerId: string;
  reviewItemId: string;
  approvalId: string;
  contentHash: string;
  version: number;
};

export type StartPublicationResult = {
  publication: PublicationRow;
  job: Job | null;
  created: boolean;
};

export type PublicationWithJob = {
  publication: PublicationRow;
  job: Job | null;
};

export type InstagramOptions = {
  now?: () => Date;
  logger?: Logger;
  actor?: AuditActor;
};

export function publicationRecoveryInstructions(row: PublicationRow): string {
  if (row.state !== 'ManualReview') return '';
  return [
    'Check the Instagram account for this post around the publish window.',
    'If the post exists, confirm it with its Instagram post id and permalink; it will be recorded as Published without calling Instagram again.',
    'If it does not exist, you may explicitly request one new attempt (if fewer than 3 attempts have been used); this consumes a fresh single-use authorization.',
    'Unresolved outcomes are never resent automatically.',
  ].join(' ');
}

function safeMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== '') return error.message.trim().slice(0, 500);
  return 'Operation failed.';
}

function jobPayload(input: {
  publicationId: string;
  approvalId: string;
  ownerId: string;
  reviewItemId: string;
  subjectId: string;
  version: number;
  contentHash: string;
}): Record<string, unknown> {
  return { ...input };
}

function parseJobPayload(payload: Record<string, unknown>): {
  publicationId: string;
  approvalId: string;
  ownerId: string;
  reviewItemId: string;
  subjectId: string;
  version: number;
  contentHash: string;
} {
  const {
    publicationId,
    approvalId,
    ownerId,
    reviewItemId,
    subjectId,
    version,
    contentHash,
  } = payload;
  if (
    typeof publicationId !== 'string' ||
    typeof approvalId !== 'string' ||
    typeof ownerId !== 'string' ||
    typeof reviewItemId !== 'string' ||
    typeof subjectId !== 'string' ||
    typeof version !== 'number' ||
    !Number.isInteger(version) ||
    typeof contentHash !== 'string'
  ) {
    throw new JobError('INVALID_PAYLOAD', 'Malformed instagram_publish payload.');
  }
  return { publicationId, approvalId, ownerId, reviewItemId, subjectId, version, contentHash };
}

async function canonicalPublishFromU4(
  db: Handle,
  projectId: string,
  reviewItemId: string,
): Promise<{
  payload: PublishInput;
  hash: string;
  version: number;
  subjectId: string;
  reviewItem: typeof reviewItems.$inferSelect;
}> {
  const [reviewRow] = await db
    .select()
    .from(reviewItems)
    .where(and(eq(reviewItems.projectId, projectId), eq(reviewItems.itemId, reviewItemId)))
    .limit(1);
  if (!reviewRow || reviewRow.kind !== 'content') {
    throw new InstagramError('NOT_FOUND', 'That approved content review item was not found.', {
      field: 'reviewItemId',
    });
  }
  const [item] = await db
    .select()
    .from(contentItems)
    .where(
      and(
        eq(contentItems.projectId, projectId),
        eq(contentItems.contentItemId, reviewRow.subjectId),
      ),
    )
    .limit(1);
  if (!item) {
    throw new InstagramError('NOT_FOUND', 'The content item for this review was not found.', {
      field: 'contentItemId',
    });
  }
  if (item.version !== reviewRow.version || item.contentHash !== reviewRow.contentHash) {
    throw new InstagramError('APPROVAL_STALE', 'The content item changed after this review version.');
  }
  const kind = formatToPublishKind[item.format];
  const mapped: PublishInput = {
    kind,
    caption: item.caption,
    media: [...item.media]
      .sort((a, b) => a.order - b.order)
      .map((m) => ({
        mediaId: m.mediaId,
        order: m.order,
        ...(m.altText === undefined ? {} : { altText: m.altText }),
      })),
    ...(item.firstComment === null || item.firstComment === undefined
      ? {}
      : { firstComment: item.firstComment }),
    ...(item.locationId === null || item.locationId === undefined
      ? {}
      : { locationId: item.locationId }),
  };
  const hash = publishContentHash(mapped);
  if (hash !== reviewRow.contentHash) {
    throw new InstagramError('APPROVAL_STALE', 'The canonical publish payload does not match the approved content hash.');
  }
  return {
    payload: mapped,
    hash,
    version: reviewRow.version,
    subjectId: item.contentItemId,
    reviewItem: reviewRow,
  };
}

export async function startPublication(
  db: Db,
  input: StartPublicationInput,
  options: InstagramOptions = {},
): Promise<StartPublicationResult> {
  const projectId = scope(input.projectId).projectId;
  const now = options.now ?? (() => new Date());
  const at = now();
  const actor = options.actor ?? 'owner';
  if (typeof input.ownerId !== 'string' || input.ownerId.trim() === '') {
    throw new InstagramError('INVALID_INPUT', 'ownerId is required.', { field: 'ownerId' });
  }
  requireUuid(input.reviewItemId, 'reviewItemId');
  requireUuid(input.approvalId, 'approvalId');
  requireConnected(db, projectId);

  const canonical = await canonicalPublishFromU4(db, projectId, input.reviewItemId);
  if (input.version !== canonical.version || input.contentHash !== canonical.hash) {
    throw new InstagramError('APPROVAL_STALE', 'The publish request does not match the current approved content.');
  }

  const existing = await findPublicationByTuple(db, projectId, {
    reviewItemId: input.reviewItemId,
    version: canonical.version,
    contentHash: canonical.hash,
  });
  if (existing) {
    return { publication: existing, job: null, created: false };
  }

  const operationRef = `pub-${input.reviewItemId}-v${canonical.version}-${canonical.hash.slice(0, 12)}`;
  const marker = publicationOperationMarker(projectId, operationRef);
  const result: StartPublicationResult = await transaction(async (tx) => {
    const [row] = await tx
      .insert(publications)
      .values({
        projectId,
        operationRef,
        reviewItemId: input.reviewItemId,
        version: canonical.version,
        contentHash: canonical.hash,
        kind: canonical.payload.kind,
        payload: canonical.payload,
        operationMarker: marker,
        state: 'Pending',
        attempt: 1,
        createdAt: at,
        updatedAt: at,
      })
      .returning();
    if (!row) throw new Error('publication insert wrote no row');
    const job = await enqueue(
      tx,
      projectId,
      {
        kind: 'instagram_publish',
        payload: jobPayload({
          publicationId: row.publicationId,
          approvalId: input.approvalId,
          ownerId: input.ownerId,
          reviewItemId: input.reviewItemId,
          subjectId: canonical.subjectId,
          version: canonical.version,
          contentHash: canonical.hash,
        }),
      },
      { now },
    );
    await appendAudit(tx as unknown as Db, {
      projectId,
      actor,
      action: 'instagram.publication_queued',
      subjectKind: 'instagram_publication',
      subjectId: row.publicationId,
      details: {
        publicationId: row.publicationId,
        reviewItemId: input.reviewItemId,
        version: canonical.version,
        contentHash: canonical.hash,
        operationRef,
      },
      occurredAt: at,
    });
    return { publication: row, job, created: true };
  });

  (options.logger ?? sharedLogger).info('instagram.publish', {
    projectId,
    publicationId: result.publication.publicationId,
    operationRef,
    reviewItemId: input.reviewItemId,
    kind: result.publication.kind,
    state: result.publication.state,
    attempt: 1,
  });
  return result;
}

async function updatePublication(
  db: Handle,
  row: PublicationRow,
  patch: Partial<typeof publications.$inferInsert>,
  options: { whereState?: PublicationState } = {},
): Promise<PublicationRow | null> {
  const conditions = [
    eq(publications.projectId, row.projectId),
    eq(publications.publicationId, row.publicationId),
  ];
  if (options.whereState) conditions.push(eq(publications.state, options.whereState));
  const [updated] = await db
    .update(publications)
    .set(patch)
    .where(and(...conditions))
    .returning();
  return updated ?? null;
}

function mediaMatches(
  pub: PublicationRow,
  item: {
    providerMediaId: string;
    caption: string | null;
    mediaType: 'IMAGE' | 'CAROUSEL_ALBUM' | 'VIDEO';
    mediaProductType?: string | null;
    permalink: string | null;
    timestamp: string;
  },
  since: Date,
  until: Date,
): boolean {
  const at = new Date(item.timestamp);
  if (Number.isNaN(at.getTime()) || at < since || at > until) return false;
  if (item.caption !== pub.payload.caption) return false;
  if (pub.kind === 'image') return item.mediaType === 'IMAGE';
  if (pub.kind === 'carousel') return item.mediaType === 'CAROUSEL_ALBUM';
  return (
    item.mediaType === 'VIDEO' &&
    (item.mediaProductType === null ||
      item.mediaProductType === undefined ||
      item.mediaProductType === 'REELS')
  );
}

export type ReconcileOutcome =
  | 'Published'
  | 'Reconciling'
  | 'ManualReview';

export async function reconcilePublication(
  db: Db,
  row: PublicationRow,
  deps: ResolvedInstagramRuntime,
  options: InstagramOptions = {},
): Promise<{ publication: PublicationRow; outcome: ReconcileOutcome }> {
  const now = options.now ?? deps.now;
  const at = now();
  const logger = options.logger ?? deps.logger;
  const actor = options.actor ?? 'system';
  const projectId = scope(row.projectId).projectId;
  const since = new Date(at.getTime() - RECONCILIATION_WINDOW_MS);
  const until = at;

  const items: Array<{
    providerMediaId: string;
    caption: string | null;
    mediaType: 'IMAGE' | 'CAROUSEL_ALBUM' | 'VIDEO';
    mediaProductType?: string | null;
    permalink: string | null;
    timestamp: string;
  }> = [];
  try {
    let cursor: string | undefined;
    let finished = false;
    for (let page = 0; page < MAX_CURSOR_PAGES; page += 1) {
      const result = await deps.client.listRecentMedia(
        projectId,
        since.toISOString(),
        until.toISOString(),
        cursor,
      );
      items.push(...result.items);
      if (result.nextCursor) {
        cursor = result.nextCursor;
        if (page === MAX_CURSOR_PAGES - 1) {
          throw new InstagramClientError('RECONCILIATION_UNAVAILABLE');
        }
        continue;
      }
      if (!result.complete) {
        throw new InstagramClientError('RECONCILIATION_UNAVAILABLE');
      }
      finished = true;
      break;
    }
    if (!finished) throw new InstagramClientError('RECONCILIATION_UNAVAILABLE');
  } catch {
    const updated =
      (await updatePublication(
        db,
        row,
        {
          state: 'Reconciling',
          failureCode: 'RECONCILIATION_UNAVAILABLE',
          failureReason: 'Recent media listing is unavailable or incomplete; no resend was attempted.',
          updatedAt: at,
        },
        { whereState: row.state },
      )) ?? { ...row, state: 'Reconciling' as const };
    logger.warn('instagram.publish', {
      projectId,
      publicationId: row.publicationId,
      operationRef: row.operationRef,
      state: updated.state,
      attempt: row.attempt,
      failureCode: 'RECONCILIATION_UNAVAILABLE',
    });
    return { publication: updated, outcome: 'Reconciling' };
  }

  const exact = items.filter((item) => mediaMatches(row, item, since, until));
  const unclaimed: typeof exact = [];
  let claimed = false;
  for (const item of exact) {
    const other = await findPublicationByPlatformPostId(
      db,
      projectId,
      item.providerMediaId,
      row.publicationId,
    );
    if (other && other.publicationId !== row.publicationId) claimed = true;
    else unclaimed.push(item);
  }

  if (claimed || unclaimed.length > 1) {
    const updated =
      (await updatePublication(
        db,
        row,
        {
          state: 'ManualReview',
          failureCode: 'RECONCILIATION_AMBIGUOUS',
          failureReason:
            'Multiple matching posts or a provider post id already claimed by another publication; no resend was attempted.',
          updatedAt: at,
        },
        { whereState: row.state },
      )) ?? { ...row, state: 'ManualReview' as const };
    await appendAudit(db, {
      projectId,
      actor,
      action: 'instagram.publication_manual_review',
      subjectKind: 'instagram_publication',
      subjectId: row.publicationId,
      details: { code: 'RECONCILIATION_AMBIGUOUS', attempt: row.attempt },
      occurredAt: at,
    });
    logger.warn('instagram.publish', {
      projectId,
      publicationId: row.publicationId,
      operationRef: row.operationRef,
      state: updated.state,
      failureCode: 'RECONCILIATION_AMBIGUOUS',
    });
    return { publication: updated, outcome: 'ManualReview' };
  }

  if (unclaimed.length === 0) {
    const updated =
      (await updatePublication(
        db,
        row,
        {
          state: 'ManualReview',
          failureCode: 'OUTCOME_UNKNOWN',
          failureReason:
            'No matching provider post was found after a complete listing; absence is not proof the post was not accepted. No resend was attempted.',
          updatedAt: at,
        },
        { whereState: row.state },
      )) ?? { ...row, state: 'ManualReview' as const };
    await appendAudit(db, {
      projectId,
      actor,
      action: 'instagram.publication_manual_review',
      subjectKind: 'instagram_publication',
      subjectId: row.publicationId,
      details: { code: 'OUTCOME_UNKNOWN', attempt: row.attempt },
      occurredAt: at,
    });
    logger.warn('instagram.publish', {
      projectId,
      publicationId: row.publicationId,
      operationRef: row.operationRef,
      state: updated.state,
      failureCode: 'OUTCOME_UNKNOWN',
    });
    return { publication: updated, outcome: 'ManualReview' };
  }

  const match = unclaimed[0]!;
  try {
    const updated =
      (await updatePublication(
        db,
        row,
        {
          state: 'Published',
          platformPostId: match.providerMediaId,
          permalink: match.permalink ?? `https://www.instagram.com/p/${match.providerMediaId}/`,
          publishedAt: at,
          failureCode: null,
          failureReason: null,
          nextAttemptAt: null,
          updatedAt: at,
        },
        { whereState: row.state },
      )) ?? row;
    await appendAudit(db, {
      projectId,
      actor,
      action: 'instagram.publication_reconciled',
      subjectKind: 'instagram_publication',
      subjectId: row.publicationId,
      details: { platformPostId: match.providerMediaId },
      occurredAt: at,
    });
    logger.info('instagram.publish', {
      projectId,
      publicationId: row.publicationId,
      operationRef: row.operationRef,
      state: updated.state,
      attempt: row.attempt,
      reconciled: true,
    });
    return { publication: updated, outcome: 'Published' };
  } catch (error) {
    if (sqlErrorCode(error) === '23505') {
      const updated =
        (await updatePublication(
          db,
          row,
          {
            state: 'ManualReview',
            failureCode: 'RECONCILIATION_AMBIGUOUS',
            failureReason: 'Provider post id was already claimed; no resend was attempted.',
            updatedAt: at,
          },
          { whereState: row.state },
        )) ?? row;
      return { publication: updated, outcome: 'ManualReview' };
    }
    throw error;
  }
}

export async function executePublishJob(
  db: Db,
  job: Job,
  deps: ResolvedInstagramRuntime,
  options: InstagramOptions = {},
): Promise<{ publicationId: string; outcome: PublicationState }> {
  const payload = parseJobPayload(job.payload);
  const projectId = scope(job.projectId).projectId;
  const now = options.now ?? deps.now;
  const at = now();
  const logger = options.logger ?? deps.logger;
  const actor = options.actor ?? 'worker';
  requireConnected(db, projectId);

  const publication = await getPublication(db, projectId, payload.publicationId);
  if (!publication) {
    throw new JobError('NOT_FOUND', 'Publication was not found.');
  }
  if (publication.state === 'Published') {
    return { publicationId: publication.publicationId, outcome: 'Published' };
  }
  if (publication.state !== 'Pending' && publication.state !== 'Publishing') {
    return { publicationId: publication.publicationId, outcome: publication.state };
  }
  if (
    publication.version !== payload.version ||
    publication.contentHash !== payload.contentHash ||
    publication.reviewItemId !== payload.reviewItemId
  ) {
    throw new InstagramError('APPROVAL_STALE', 'Job does not match the publication version.');
  }

  const claimed =
    publication.state === 'Pending'
      ? await updatePublication(
          db,
          publication,
          { state: 'Publishing', updatedAt: at },
          { whereState: 'Pending' },
        )
      : publication;
  if (!claimed) {
    const current = await getPublication(db, projectId, publication.publicationId);
    return {
      publicationId: publication.publicationId,
      outcome: current?.state ?? publication.state,
    };
  }

  let authorizationId: string;
  try {
    const auth = await authorize(
      db,
      payload.ownerId,
      {
        projectId,
        approvalId: payload.approvalId,
        contentHash: claimed.contentHash,
        action: 'publish',
        subjectId: payload.subjectId,
      },
      { now, logger, actor: 'owner' },
    );
    authorizationId = auth.authorizationId;
    await consumeAuthorization(
      db,
      payload.ownerId,
      auth.authorizationId,
      {
        projectId,
        approvalId: payload.approvalId,
        contentHash: claimed.contentHash,
        action: 'publish',
        subjectId: payload.subjectId,
        version: claimed.version,
      },
      { now, logger, actor: 'owner' },
    );
  } catch (error) {
    const code = error instanceof ContentError ? error.code : 'APPROVAL_REFUSED';
    const updated =
      (await updatePublication(
        db,
        claimed,
        {
          state: 'Failed',
          failureCode: code,
          failureReason: safeMessage(error),
          updatedAt: at,
        },
        { whereState: 'Publishing' },
      )) ?? claimed;
    await appendAudit(db, {
      projectId,
      actor,
      action: 'instagram.publication_failed',
      subjectKind: 'instagram_publication',
      subjectId: claimed.publicationId,
      details: { code, attempt: claimed.attempt },
      occurredAt: at,
    });
    logger.warn('instagram.publish', {
      projectId,
      publicationId: claimed.publicationId,
      operationRef: claimed.operationRef,
      state: updated.state,
      attempt: claimed.attempt,
      failureCode: code,
    });
    return { publicationId: claimed.publicationId, outcome: 'Failed' };
  }

  try {
    const result = await deps.client.publish(
      projectId,
      claimed.payload as PublishInput,
      {
        authorizationId,
        projectId,
        approvalId: payload.approvalId,
        contentHash: claimed.contentHash,
        action: 'publish',
        subjectId: payload.subjectId,
        amountMinor: null,
        version: claimed.version,
        expiresAt: new Date(at.getTime() + 15 * 60 * 1000).toISOString(),
        singleUse: true,
        consumedAt: at.toISOString(),
      },
      claimed.operationRef,
    );
    let updated: PublicationRow;
    try {
      updated =
        (await updatePublication(
          db,
          claimed,
          {
            state: 'Published',
            platformPostId: result.publicationId,
            permalink: result.permalink,
            publishedAt: at,
            failureCode: null,
            failureReason: null,
            nextAttemptAt: null,
            updatedAt: at,
          },
          { whereState: 'Publishing' },
        )) ?? claimed;
    } catch (error) {
      if (sqlErrorCode(error) === '23505') {
        const conflict =
          (await updatePublication(
            db,
            claimed,
            {
              state: 'ManualReview',
              failureCode: 'RECONCILIATION_AMBIGUOUS',
              failureReason:
                'Provider returned a post id already claimed by another publication; no resend was attempted.',
              updatedAt: at,
            },
            { whereState: 'Publishing' },
          )) ?? { ...claimed, state: 'ManualReview' as const };
        await appendAudit(db, {
          projectId,
          actor,
          action: 'instagram.publication_manual_review',
          subjectKind: 'instagram_publication',
          subjectId: claimed.publicationId,
          details: { code: 'RECONCILIATION_AMBIGUOUS', attempt: claimed.attempt },
          occurredAt: at,
        });
        logger.warn('instagram.publish', {
          projectId,
          publicationId: claimed.publicationId,
          operationRef: claimed.operationRef,
          state: conflict.state,
          attempt: claimed.attempt,
          failureCode: 'RECONCILIATION_AMBIGUOUS',
        });
        return { publicationId: claimed.publicationId, outcome: 'ManualReview' };
      }
      throw error;
    }
    await appendAudit(db, {
      projectId,
      actor,
      action: 'instagram.published',
      subjectKind: 'instagram_publication',
      subjectId: claimed.publicationId,
      details: {
        platformPostId: result.publicationId,
        operationRef: claimed.operationRef,
        attempt: claimed.attempt,
      },
      occurredAt: at,
    });
    logger.info('instagram.publish', {
      projectId,
      publicationId: claimed.publicationId,
      operationRef: claimed.operationRef,
      state: updated.state,
      attempt: claimed.attempt,
      durationMs: 0,
    });
    return { publicationId: claimed.publicationId, outcome: 'Published' };
  } catch (error) {
    if (error instanceof InstagramClientError && error.code === 'RATE_LIMITED') {
      const retryAfterSeconds =
        typeof error.retryAfterSeconds === 'number' && error.retryAfterSeconds > 0
          ? error.retryAfterSeconds
          : 60;
      const updated =
        (await updatePublication(
          db,
          claimed,
          {
            state: 'RateLimited',
            failureCode: 'RATE_LIMITED',
            failureReason: 'Instagram rate limited the publish call.',
            nextAttemptAt: new Date(at.getTime() + retryAfterSeconds * 1000),
            updatedAt: at,
          },
          { whereState: 'Publishing' },
        )) ?? claimed;
      await appendAudit(db, {
        projectId,
        actor,
        action: 'instagram.publication_rate_limited',
        subjectKind: 'instagram_publication',
        subjectId: claimed.publicationId,
        details: { retryAfterSeconds, attempt: claimed.attempt },
        occurredAt: at,
      });
      logger.warn('instagram.publish', {
        projectId,
        publicationId: claimed.publicationId,
        operationRef: claimed.operationRef,
        state: updated.state,
        attempt: claimed.attempt,
        failureCode: 'RATE_LIMITED',
        retryAfterSeconds,
      });
      return { publicationId: claimed.publicationId, outcome: 'RateLimited' };
    }
    if (error instanceof InstagramClientError && error.code === 'TOKEN_REVOKED') {
      const updated =
        (await updatePublication(
          db,
          claimed,
          {
            state: 'BlockedReconnect',
            failureCode: 'TOKEN_REVOKED',
            failureReason: 'Instagram token is invalid or revoked. Reconnect the account.',
            updatedAt: at,
          },
          { whereState: 'Publishing' },
        )) ?? claimed;
      await revokeForTokenFailure(db, projectId, at);
      await appendAudit(db, {
        projectId,
        actor,
        action: 'instagram.publication_blocked',
        subjectKind: 'instagram_publication',
        subjectId: claimed.publicationId,
        details: { code: 'TOKEN_REVOKED', attempt: claimed.attempt },
        occurredAt: at,
      });
      logger.warn('instagram.publish', {
        projectId,
        publicationId: claimed.publicationId,
        operationRef: claimed.operationRef,
        state: updated.state,
        attempt: claimed.attempt,
        failureCode: 'TOKEN_REVOKED',
      });
      return { publicationId: claimed.publicationId, outcome: 'BlockedReconnect' };
    }
    if (error instanceof InstagramClientError && error.code === 'PROVIDER_ERROR') {
      const updated =
        (await updatePublication(
          db,
          claimed,
          {
            state: 'Failed',
            failureCode: 'PROVIDER_ERROR',
            failureReason: 'Instagram refused the publish request.',
            updatedAt: at,
          },
          { whereState: 'Publishing' },
        )) ?? claimed;
      await appendAudit(db, {
        projectId,
        actor,
        action: 'instagram.publication_failed',
        subjectKind: 'instagram_publication',
        subjectId: claimed.publicationId,
        details: { code: 'PROVIDER_ERROR', attempt: claimed.attempt },
        occurredAt: at,
      });
      logger.warn('instagram.publish', {
        projectId,
        publicationId: claimed.publicationId,
        operationRef: claimed.operationRef,
        state: updated.state,
        attempt: claimed.attempt,
        failureCode: 'PROVIDER_ERROR',
      });
      return { publicationId: claimed.publicationId, outcome: 'Failed' };
    }
    // Timeout/network/5xx/unknown: uncertain outcome -> reconcile, never resend.
    const reconciling =
      (await updatePublication(
        db,
        claimed,
        {
          state: 'Reconciling',
          failureCode: 'UNKNOWN_OUTCOME',
          failureReason: 'Publish outcome is uncertain; reconciling through recent media.',
          updatedAt: at,
        },
        { whereState: 'Publishing' },
      )) ?? claimed;
    const reconciled = await reconcilePublication(db, reconciling, deps, { now, logger, actor });
    return { publicationId: claimed.publicationId, outcome: reconciled.publication.state };
  }
}

export async function runNextPublishJob(
  db: Db,
  options: RunnerOptions = {},
): Promise<RunResult<{ publicationId: string; outcome: PublicationState }> | null> {
  return runNext(
    db,
    async (job) => {
      const deps = resolveInstagramDeps(db);
      return executePublishJob(db, job, deps);
    },
    { ...options, kind: options.kind ?? 'instagram_publish' },
  );
}

async function resolveManualReviewOrRetry(
  db: Db,
  input: {
    projectId: string;
    publicationId: string;
    ownerId: string;
    approvalId: string;
    path: 'manual_review' | 'rate_limit' | 'failed' | 'blocked_reconnect';
  },
  options: InstagramOptions = {},
): Promise<PublicationWithJob> {
  const projectId = scope(input.projectId).projectId;
  const now = options.now ?? (() => new Date());
  const at = now();
  const logger = options.logger ?? sharedLogger;
  const actor = options.actor ?? 'owner';
  requireUuid(input.publicationId, 'publicationId');
  requireUuid(input.approvalId, 'approvalId');
  requireConnected(db, projectId);

  return transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(publications)
      .where(
        and(
          eq(publications.projectId, projectId),
          eq(publications.publicationId, input.publicationId),
        ),
      )
      .for('update')
      .limit(1);
    if (!locked) {
      throw new InstagramError('NOT_FOUND', 'That publication was not found.', {
        field: 'publicationId',
      });
    }
    if (locked.attempt >= 3) {
      throw new InstagramError('INVALID_STATE', 'This publication has used all 3 attempts; start a new approved content cycle.', {
        field: 'attempt',
      });
    }
    const expectedState: PublicationState =
      input.path === 'manual_review'
        ? 'ManualReview'
        : input.path === 'rate_limit'
          ? 'RateLimited'
          : input.path === 'blocked_reconnect'
            ? 'BlockedReconnect'
            : 'Failed';
    if (locked.state !== expectedState) {
      const code =
        input.path === 'manual_review' && locked.state !== 'ManualReview'
          ? 'MANUAL_REVIEW_ALREADY_RESOLVED'
          : 'INVALID_STATE';
      throw new InstagramError(code, 'The publication is not in a state that allows this action.', {
        field: 'state',
      });
    }
    if (locked.state === 'RateLimited') {
      if (!locked.nextAttemptAt || at.getTime() < locked.nextAttemptAt.getTime()) {
        throw new InstagramError('RATE_LIMITED', 'The rate-limit delay has not passed yet.', {
          field: 'nextAttemptAt',
        });
      }
    }
    if (
      locked.state === 'Failed' &&
      ['APPROVAL_STALE', 'APPROVAL_NOT_ACTIVE', 'APPROVAL_SCOPE_MISMATCH', 'PROJECT_PAUSED', 'PLATFORM_POST_ALREADY_CLAIMED'].includes(
        locked.failureCode ?? '',
      )
    ) {
      throw new InstagramError('INVALID_STATE', 'This failure is not retryable; request a new approval cycle.', {
        field: 'failureCode',
      });
    }
    const [review] = await tx
      .select()
      .from(reviewItems)
      .where(
        and(
          eq(reviewItems.projectId, projectId),
          eq(reviewItems.itemId, locked.reviewItemId),
        ),
      )
      .limit(1);
    if (!review) {
      throw new InstagramError('NOT_FOUND', 'The review item for this publication was not found.');
    }
    const [updated] = await tx
      .update(publications)
      .set({
        state: 'Publishing',
        attempt: locked.attempt + 1,
        failureCode: null,
        failureReason: null,
        nextAttemptAt: null,
        updatedAt: at,
      })
      .where(
        and(
          eq(publications.projectId, projectId),
          eq(publications.publicationId, locked.publicationId),
          eq(publications.state, expectedState),
          eq(publications.attempt, locked.attempt),
        ),
      )
      .returning();
    if (!updated) {
      throw new InstagramError(
        input.path === 'manual_review' ? 'MANUAL_REVIEW_ALREADY_RESOLVED' : 'INVALID_STATE',
        'Another request already claimed this publication action.',
      );
    }
    const job = await enqueue(
      tx,
      projectId,
      {
        kind: 'instagram_publish',
        payload: jobPayload({
          publicationId: updated.publicationId,
          approvalId: input.approvalId,
          ownerId: input.ownerId,
          reviewItemId: updated.reviewItemId,
          subjectId: review.subjectId,
          version: updated.version,
          contentHash: updated.contentHash,
        }),
      },
      { now },
    );
    await appendAudit(tx as unknown as Db, {
      projectId,
      actor,
      action:
        input.path === 'manual_review'
          ? 'instagram.publication_manual_attempt'
          : 'instagram.publication_retry_queued',
      subjectKind: 'instagram_publication',
      subjectId: updated.publicationId,
      details: {
        fromState: expectedState,
        path: input.path,
        attempt: updated.attempt,
        operationRef: updated.operationRef,
      },
      occurredAt: at,
    });
    logger.info('instagram.publish', {
      projectId,
      publicationId: updated.publicationId,
      operationRef: updated.operationRef,
      state: updated.state,
      attempt: updated.attempt,
      resolution: input.path,
    });
    return { publication: updated, job };
  });
}

export async function resolveManualReviewNewAttempt(
  db: Db,
  input: { projectId: string; publicationId: string; ownerId: string; approvalId: string },
  options: InstagramOptions = {},
): Promise<PublicationWithJob> {
  return resolveManualReviewOrRetry(db, { ...input, path: 'manual_review' }, options);
}

export async function retryPublication(
  db: Db,
  input: {
    projectId: string;
    publicationId: string;
    ownerId: string;
    approvalId: string;
    path?: 'rate_limit' | 'failed' | 'blocked_reconnect';
  },
  options: InstagramOptions = {},
): Promise<PublicationWithJob> {
  const publication = await getPublication(db, input.projectId, input.publicationId);
  if (!publication) {
    throw new InstagramError('NOT_FOUND', 'That publication was not found.', {
      field: 'publicationId',
    });
  }
  const path =
    input.path ??
    (publication.state === 'RateLimited'
      ? 'rate_limit'
      : publication.state === 'BlockedReconnect'
        ? 'blocked_reconnect'
        : 'failed');
  return resolveManualReviewOrRetry(db, { ...input, path }, options);
}

export async function confirmManualReviewPublished(
  db: Db,
  input: {
    projectId: string;
    publicationId: string;
    platformPostId: string;
    permalink?: string;
  },
  options: InstagramOptions = {},
): Promise<PublicationRow> {
  const projectId = scope(input.projectId).projectId;
  const now = options.now ?? (() => new Date());
  const at = now();
  const actor = options.actor ?? 'owner';
  const platformPostId = input.platformPostId?.trim() ?? '';
  if (platformPostId === '') {
    throw new InstagramError('INVALID_INPUT', 'platformPostId is required.', {
      field: 'platformPostId',
    });
  }
  try {
    return await transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(publications)
        .where(
          and(
            eq(publications.projectId, projectId),
            eq(publications.publicationId, input.publicationId),
          ),
        )
        .for('update')
        .limit(1);
      if (!locked) {
        throw new InstagramError('NOT_FOUND', 'That publication was not found.', {
          field: 'publicationId',
        });
      }
      if (locked.state !== 'ManualReview') {
        throw new InstagramError('MANUAL_REVIEW_ALREADY_RESOLVED', 'This publication is no longer awaiting manual review.');
      }
      const [updated] = await tx
        .update(publications)
        .set({
          state: 'Published',
          platformPostId,
          permalink: input.permalink?.trim() || `https://www.instagram.com/p/${platformPostId}/`,
          publishedAt: at,
          failureCode: null,
          failureReason: null,
          nextAttemptAt: null,
          updatedAt: at,
        })
        .where(
          and(
            eq(publications.projectId, projectId),
            eq(publications.publicationId, locked.publicationId),
            eq(publications.state, 'ManualReview'),
          ),
        )
        .returning();
      if (!updated) {
        throw new InstagramError('MANUAL_REVIEW_ALREADY_RESOLVED', 'Another request already resolved this publication.');
      }
      await appendAudit(tx as unknown as Db, {
        projectId,
        actor,
        action: 'instagram.publication_manual_confirmed',
        subjectKind: 'instagram_publication',
        subjectId: updated.publicationId,
        details: { platformPostId, operationRef: updated.operationRef },
        occurredAt: at,
      });
      return updated;
    });
  } catch (error) {
    if (sqlErrorCode(error) === '23505') {
      throw new InstagramError('PLATFORM_POST_ALREADY_CLAIMED', 'That Instagram post id is already claimed by another publication.', {
        field: 'platformPostId',
      });
    }
    throw error;
  }
}

export function publicationIsManualReview(row: PublicationRow): boolean {
  return row.state === 'ManualReview';
}

export function publicationStateAt(row: PublicationRow): string {
  return row.state;
}

export const __publicationInternals = {
  mediaMatches,
  parseJobPayload,
  canonicalPublishFromU4,
  iso,
  asDate,
  ne,
};
