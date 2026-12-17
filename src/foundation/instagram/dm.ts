/**
 * U5 DM service: 24-hour window, approved replies with fresh single-use
 * authorization, local dedupe, reconciliation by provider-returned fields and
 * no automatic resend for uncertain outcomes (ManualReview).
 */

import { and, eq } from 'drizzle-orm';
import { appendAudit } from '../audit/writer';
import { transaction, type Db, type Tx } from '../db/client';
import type { AuditActor } from '../db/schema';
import { reviewItems } from '../db/u4-schema';
import {
  conversations,
  dmMessages,
  type ConversationOutcome,
  type ConversationRow,
  type DmMessageRow,
  type DmState,
} from '../db/u5-schema';
import { scope } from '../db/tenancy';
import { enqueue, JobError, type Job } from '../jobs/store';
import { runNext, type RunnerOptions, type RunResult } from '../jobs/runner';
import { authorize, consumeAuthorization, type Authorization } from '../content/approvalGate';
import { ContentError } from '../content/contentRepo';
import { dmContentHash } from '../../shared/contracts/v1';
import { createHash } from 'node:crypto';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import {
  InstagramClientError,
  dmOperationMarker,
  type RecentMessageItem,
} from './client';
import { requireConnected, revokeForTokenFailure } from './connection';
import { InstagramError } from './errors';
import {
  asDate,
  asRecord,
  findDmMessageByTuple,
  getConversation,
  getDmMessage,
  iso,
  requireSha256,
  requireUuid,
  sqlErrorCode,
} from './repo';
import { resolveInstagramDeps, type ResolvedInstagramRuntime } from './runtime';

type Handle = Db | Tx;

const RECONCILIATION_WINDOW_MS = 10 * 60 * 1000;
const MAX_CURSOR_PAGES = 20;
export const DM_WINDOW_MS = 24 * 60 * 60 * 1000;

export type DmOptions = {
  now?: () => Date;
  logger?: Logger;
  actor?: AuditActor;
};

export type StartDmReplyInput = {
  projectId: string;
  ownerId: string;
  reviewItemId: string;
  approvalId: string;
  contentHash: string;
  version: number;
  conversationId: string;
  text?: string;
  to?: string;
};

export type DmWithJob = {
  message: DmMessageRow;
  job: Job | null;
  created: boolean;
};

export type DmJobPayload = {
  messageId: string;
  approvalId: string;
  ownerId: string;
  reviewItemId: string;
  conversationId: string;
  version: number;
  contentHash: string;
  to: string;
};

export function dmRecoveryInstructions(row: DmMessageRow): string {
  if (row.state !== 'ManualReview') return '';
  return [
    'Check the Instagram DM conversation around the send window.',
    'If the message exists, confirm it with its provider message id; it will be recorded as Sent without calling Instagram again.',
    'If it does not exist, you may explicitly request one new attempt (if fewer than 3 attempts have been used); this consumes a fresh single-use authorization.',
    'Unresolved outcomes are never resent automatically.',
  ].join(' ');
}

function safeMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== '') return error.message.trim().slice(0, 500);
  return 'Operation failed.';
}

function payloadOf(input: DmJobPayload): Record<string, unknown> {
  return { ...input };
}

function parseDmPayload(payload: Record<string, unknown>): DmJobPayload {
  const {
    messageId,
    approvalId,
    ownerId,
    reviewItemId,
    conversationId,
    version,
    contentHash,
    to,
  } = payload;
  if (
    typeof messageId !== 'string' ||
    typeof approvalId !== 'string' ||
    typeof ownerId !== 'string' ||
    typeof reviewItemId !== 'string' ||
    typeof conversationId !== 'string' ||
    typeof version !== 'number' ||
    !Number.isInteger(version) ||
    typeof contentHash !== 'string' ||
    typeof to !== 'string' ||
    to.trim() === ''
  ) {
    throw new JobError('INVALID_PAYLOAD', 'Malformed instagram_dm payload.');
  }
  return { messageId, approvalId, ownerId, reviewItemId, conversationId, version, contentHash, to };
}

function factId(preimage: string): string {
  return createHash('sha256').update(preimage).digest('hex');
}

async function emitDmMessageFact(
  deps: ResolvedInstagramRuntime,
  row: DmMessageRow,
  occurredAt: string,
): Promise<void> {
  await deps.metricsPort.recordFact({
    factId: factId(`fact:ig-dm-msg:v1:${row.messageId}`),
    projectId: scope(row.projectId).projectId,
    kind: 'dm',
    occurredAt,
    payload: {
      messageId: row.messageId,
      conversationId: row.conversationId,
      direction: row.direction,
      state: row.state,
    },
  });
}

async function emitConversationOutcomeFact(
  deps: ResolvedInstagramRuntime,
  row: ConversationRow,
): Promise<void> {
  await deps.metricsPort.recordFact({
    factId: factId(`fact:ig-dm-outcome:v1:${row.conversationId}:${row.outcome}`),
    projectId: scope(row.projectId).projectId,
    kind: 'dm',
    occurredAt: iso(row.updatedAt) ?? new Date().toISOString(),
    payload: {
      conversationId: row.conversationId,
      qualified: row.qualified,
      outcome: row.outcome,
      ...(row.outcomeNote && row.outcomeNote.trim() !== ''
        ? { outcomeNote: row.outcomeNote.trim().slice(0, 200) }
        : {}),
    },
  });
}

async function updateDm(
  db: Handle,
  row: DmMessageRow,
  patch: Partial<typeof dmMessages.$inferInsert>,
  options: { whereState?: DmState } = {},
): Promise<DmMessageRow | null> {
  const conditions = [
    eq(dmMessages.projectId, row.projectId),
    eq(dmMessages.messageId, row.messageId),
  ];
  if (options.whereState) conditions.push(eq(dmMessages.state, options.whereState));
  const [updated] = await db
    .update(dmMessages)
    .set(patch)
    .where(and(...conditions))
    .returning();
  return updated ?? null;
}

async function loadReviewAndText(
  tx: Handle,
  projectId: string,
  input: {
    reviewItemId: string;
    version: number;
    contentHash: string;
    text?: string;
    to?: string;
  },
  conversation: ConversationRow,
): Promise<{
  text: string;
  to: string;
  hash: string;
  version: number;
  reviewItem: typeof reviewItems.$inferSelect;
}> {
  const [review] = await tx
    .select()
    .from(reviewItems)
    .where(
      and(eq(reviewItems.projectId, projectId), eq(reviewItems.itemId, input.reviewItemId)),
    )
    .limit(1);
  if (!review || review.kind !== 'dm_reply') {
    throw new InstagramError('NOT_FOUND', 'That approved DM reply was not found.', {
      field: 'reviewItemId',
    });
  }
  const preview = asRecord(review.preview);
  const text =
    typeof input.text === 'string' && input.text.trim() !== ''
      ? input.text
      : typeof preview.text === 'string'
        ? preview.text
        : '';
  const to =
    typeof input.to === 'string' && input.to.trim() !== ''
      ? input.to.trim()
      : typeof preview.to === 'string' && preview.to.trim() !== ''
        ? preview.to.trim()
        : conversation.participantRef;
  if (text.trim() === '' || to.trim() === '') {
    throw new InstagramError('INVALID_INPUT', 'A DM reply needs recipient and text.', {
      field: 'text',
    });
  }
  const hash = dmContentHash({ to, text });
  if (
    input.version !== review.version ||
    input.contentHash !== review.contentHash ||
    hash !== review.contentHash
  ) {
    throw new InstagramError('APPROVAL_STALE', 'The DM reply request does not match the approved response.');
  }
  return { text, to, hash, version: review.version, reviewItem: review };
}

export async function startDmReply(
  db: Db,
  input: StartDmReplyInput,
  options: DmOptions = {},
): Promise<DmWithJob> {
  const projectId = scope(input.projectId).projectId;
  const now = options.now ?? (() => new Date());
  const at = now();
  const logger = options.logger ?? sharedLogger;
  const actor = options.actor ?? 'owner';
  if (typeof input.ownerId !== 'string' || input.ownerId.trim() === '') {
    throw new InstagramError('INVALID_INPUT', 'ownerId is required.', { field: 'ownerId' });
  }
  requireUuid(input.reviewItemId, 'reviewItemId');
  requireUuid(input.approvalId, 'approvalId');
  requireUuid(input.conversationId, 'conversationId');
  requireConnected(db, projectId);

  const conversation = await getConversation(db, projectId, input.conversationId);
  if (!conversation) {
    throw new InstagramError('NOT_FOUND', 'That conversation was not found.', {
      field: 'conversationId',
    });
  }
  if (conversation.state === 'Closed' || at.getTime() >= conversation.windowExpiresAt.getTime()) {
    throw new InstagramError('WINDOW_EXPIRED', 'The 24-hour messaging window is not open.', {
      field: 'conversationId',
    });
  }
  const resolved = await loadReviewAndText(
    db,
    projectId,
    {
      reviewItemId: input.reviewItemId,
      version: input.version,
      contentHash: input.contentHash,
      ...(input.text === undefined ? {} : { text: input.text }),
      ...(input.to === undefined ? {} : { to: input.to }),
    },
    conversation,
  );

  const existing = await findDmMessageByTuple(db, projectId, {
    reviewItemId: input.reviewItemId,
    contentHash: resolved.hash,
  });
  if (existing) {
    return { message: existing, job: null, created: false };
  }

  const operationRef = `dm-${input.reviewItemId}-${resolved.hash.slice(0, 12)}`;
  const marker = dmOperationMarker(projectId, operationRef);
  const result = await transaction(async (tx) => {
    const [row] = await tx
      .insert(dmMessages)
      .values({
        projectId,
        conversationId: conversation.conversationId,
        direction: 'outbound',
        providerMessageId: null,
        text: resolved.text,
        operationRef,
        operationMarker: marker,
        reviewItemId: input.reviewItemId,
        contentHash: resolved.hash,
        state: 'Pending',
        attempt: 1,
        createdAt: at,
        updatedAt: at,
      })
      .returning();
    if (!row) throw new Error('dm insert wrote no row');
    const job = await enqueue(
      tx,
      projectId,
      {
        kind: 'instagram_dm',
        payload: payloadOf({
          messageId: row.messageId,
          approvalId: input.approvalId,
          ownerId: input.ownerId,
          reviewItemId: input.reviewItemId,
          conversationId: conversation.conversationId,
          version: resolved.version,
          contentHash: resolved.hash,
          to: resolved.to,
        }),
      },
      { now },
    );
    await appendAudit(tx as unknown as Db, {
      projectId,
      actor,
      action: 'instagram.dm_queued',
      subjectKind: 'instagram_dm_message',
      subjectId: row.messageId,
      details: {
        messageId: row.messageId,
        conversationId: conversation.conversationId,
        reviewItemId: input.reviewItemId,
        contentHash: resolved.hash,
        operationRef,
      },
      occurredAt: at,
    });
    return { message: row, job, created: true };
  });

  logger.info('instagram.dm', {
    projectId,
    conversationId: conversation.conversationId,
    messageId: result.message.messageId,
    direction: 'outbound',
    state: result.message.state,
    attempt: 1,
  });
  return result;
}

function messageMatches(
  row: DmMessageRow,
  conversation: ConversationRow,
  item: RecentMessageItem,
  since: Date,
  until: Date,
): boolean {
  const at = new Date(item.createdAt);
  if (Number.isNaN(at.getTime()) || at < since || at > until) return false;
  if (item.text !== row.text) return false;
  if (item.conversationRef !== conversation.participantRef) return false;
  if (item.toRef !== conversation.participantRef) return false;
  return true;
}

export type DmReconcileOutcome = 'Sent' | 'Reconciling' | 'ManualReview';

export async function reconcileDmMessage(
  db: Db,
  row: DmMessageRow,
  deps: ResolvedInstagramRuntime,
  options: DmOptions = {},
): Promise<{ message: DmMessageRow; outcome: DmReconcileOutcome }> {
  const now = options.now ?? deps.now;
  const at = now();
  const logger = options.logger ?? deps.logger;
  const actor = options.actor ?? 'system';
  const projectId = scope(row.projectId).projectId;
  const conversation = await getConversation(db, projectId, row.conversationId);
  if (!conversation) {
    throw new InstagramError('NOT_FOUND', 'Conversation not found for DM reconciliation.');
  }
  const since = new Date(at.getTime() - RECONCILIATION_WINDOW_MS);
  const until = at;
  const items: RecentMessageItem[] = [];
  try {
    let cursor: string | undefined;
    let finished = false;
    for (let page = 0; page < MAX_CURSOR_PAGES; page += 1) {
      const result = await deps.client.listRecentMessages(
        projectId,
        conversation.participantRef,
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
      (await updateDm(
        db,
        row,
        {
          state: 'Reconciling',
          failureCode: 'RECONCILIATION_UNAVAILABLE',
          failureReason: 'Recent message listing is unavailable, incomplete, or limited to the 20 most recent messages; no resend was attempted.',
          updatedAt: at,
        },
        { whereState: row.state },
      )) ?? { ...row, state: 'Reconciling' as const };
    logger.warn('instagram.dm', {
      projectId,
      conversationId: row.conversationId,
      messageId: row.messageId,
      direction: 'outbound',
      state: updated.state,
      failureCode: 'RECONCILIATION_UNAVAILABLE',
    });
    return { message: updated, outcome: 'Reconciling' };
  }

  const exact = items.filter((item) => messageMatches(row, conversation, item, since, until));
  const unclaimed: RecentMessageItem[] = [];
  let claimed = false;
  for (const item of exact) {
    const [other] = await db
      .select()
      .from(dmMessages)
      .where(
        and(
          eq(dmMessages.projectId, projectId),
          eq(dmMessages.providerMessageId, item.providerMessageId),
        ),
      )
      .limit(2);
    if (other && other.messageId !== row.messageId) claimed = true;
    else unclaimed.push(item);
  }

  if (claimed || unclaimed.length > 1) {
    const updated =
      (await updateDm(
        db,
        row,
        {
          state: 'ManualReview',
          failureCode: 'RECONCILIATION_AMBIGUOUS',
          failureReason: 'Multiple matching messages or a provider message id already claimed; no resend was attempted.',
          updatedAt: at,
        },
        { whereState: row.state },
      )) ?? { ...row, state: 'ManualReview' as const };
    await appendAudit(db, {
      projectId,
      actor,
      action: 'instagram.dm_manual_review',
      subjectKind: 'instagram_dm_message',
      subjectId: row.messageId,
      details: { code: 'RECONCILIATION_AMBIGUOUS', attempt: row.attempt },
      occurredAt: at,
    });
    logger.warn('instagram.dm', {
      projectId,
      conversationId: row.conversationId,
      messageId: row.messageId,
      direction: 'outbound',
      state: updated.state,
      failureCode: 'RECONCILIATION_AMBIGUOUS',
    });
    return { message: updated, outcome: 'ManualReview' };
  }

  if (unclaimed.length === 0) {
    const updated =
      (await updateDm(
        db,
        row,
        {
          state: 'ManualReview',
          failureCode: 'OUTCOME_UNKNOWN',
          failureReason: 'No matching provider message was found after a complete listing; absence is not proof the message was not sent. No resend was attempted.',
          updatedAt: at,
        },
        { whereState: row.state },
      )) ?? { ...row, state: 'ManualReview' as const };
    await appendAudit(db, {
      projectId,
      actor,
      action: 'instagram.dm_manual_review',
      subjectKind: 'instagram_dm_message',
      subjectId: row.messageId,
      details: { code: 'OUTCOME_UNKNOWN', attempt: row.attempt },
      occurredAt: at,
    });
    logger.warn('instagram.dm', {
      projectId,
      conversationId: row.conversationId,
      messageId: row.messageId,
      direction: 'outbound',
      state: updated.state,
      failureCode: 'OUTCOME_UNKNOWN',
    });
    return { message: updated, outcome: 'ManualReview' };
  }

  const match = unclaimed[0]!;
  try {
    const updated =
      (await updateDm(
        db,
        row,
        {
          state: 'Sent',
          providerMessageId: match.providerMessageId,
          sentAt: at,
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
      action: 'instagram.dm_reconciled',
      subjectKind: 'instagram_dm_message',
      subjectId: row.messageId,
      details: { providerMessageId: match.providerMessageId },
      occurredAt: at,
    });
    await emitDmMessageFact(deps, updated, iso(updated.sentAt) ?? at.toISOString());
    logger.info('instagram.dm', {
      projectId,
      conversationId: row.conversationId,
      messageId: row.messageId,
      direction: 'outbound',
      state: updated.state,
      attempt: row.attempt,
      reconciled: true,
    });
    return { message: updated, outcome: 'Sent' };
  } catch (error) {
    if (sqlErrorCode(error) === '23505') {
      const updated =
        (await updateDm(
          db,
          row,
          {
            state: 'ManualReview',
            failureCode: 'RECONCILIATION_AMBIGUOUS',
            failureReason: 'Provider message id was already claimed; no resend was attempted.',
            updatedAt: at,
          },
          { whereState: row.state },
        )) ?? row;
      return { message: updated, outcome: 'ManualReview' };
    }
    throw error;
  }
}

export async function executeDmJob(
  db: Db,
  job: Job,
  deps: ResolvedInstagramRuntime,
  options: DmOptions = {},
): Promise<{ messageId: string; outcome: DmState }> {
  const payload = parseDmPayload(job.payload);
  const projectId = scope(job.projectId).projectId;
  const now = options.now ?? deps.now;
  const at = now();
  const logger = options.logger ?? deps.logger;
  const actor = options.actor ?? 'worker';
  requireConnected(db, projectId);

  const message = await getDmMessage(db, projectId, payload.messageId);
  if (!message) throw new JobError('NOT_FOUND', 'DM message was not found.');
  if (message.state === 'Sent') return { messageId: message.messageId, outcome: 'Sent' };
  if (message.state !== 'Pending') {
    return { messageId: message.messageId, outcome: message.state };
  }
  if (
    message.conversationId !== payload.conversationId ||
    message.contentHash !== payload.contentHash ||
    message.reviewItemId !== payload.reviewItemId
  ) {
    throw new InstagramError('APPROVAL_STALE', 'Job does not match the DM message.');
  }

  const conversation = await getConversation(db, projectId, message.conversationId);
  if (!conversation) {
    throw new InstagramError('NOT_FOUND', 'Conversation was not found.');
  }
  if (
    conversation.state === 'Closed' ||
    conversation.state === 'WindowExpired' ||
    at.getTime() >= conversation.windowExpiresAt.getTime()
  ) {
    const updated =
      (await updateDm(
        db,
        message,
        {
          state: 'Failed',
          failureCode: 'WINDOW_EXPIRED',
          failureReason: 'The 24-hour messaging window is not open at send time.',
          updatedAt: at,
        },
        { whereState: 'Pending' },
      )) ?? message;
    if (conversation.state !== 'Closed' && conversation.state !== 'WindowExpired') {
      await db
        .update(conversations)
        .set({ state: 'WindowExpired', updatedAt: at })
        .where(
          and(
            eq(conversations.projectId, projectId),
            eq(conversations.conversationId, conversation.conversationId),
          ),
        );
    }
    await appendAudit(db, {
      projectId,
      actor,
      action: 'instagram.dm_refused',
      subjectKind: 'instagram_dm_message',
      subjectId: message.messageId,
      details: { code: 'WINDOW_EXPIRED', attempt: message.attempt },
      occurredAt: at,
    });
    logger.warn('instagram.dm', {
      projectId,
      conversationId: message.conversationId,
      messageId: message.messageId,
      direction: 'outbound',
      state: updated.state,
      failureCode: 'WINDOW_EXPIRED',
    });
    return { messageId: message.messageId, outcome: 'Failed' };
  }

  let authorization: Authorization;
  try {
    authorization = await authorize(
      db,
      payload.ownerId,
      {
        projectId,
        approvalId: payload.approvalId,
        contentHash: message.contentHash ?? payload.contentHash,
        action: 'reply',
        subjectId: conversation.conversationId,
      },
      { now, logger, actor: 'owner' },
    );
    await consumeAuthorization(
      db,
      payload.ownerId,
      authorization.authorizationId,
      {
        projectId,
        approvalId: payload.approvalId,
        contentHash: payload.contentHash,
        action: 'reply',
        subjectId: conversation.conversationId,
        version: payload.version,
      },
      { now, logger, actor: 'owner' },
    );
  } catch (error) {
    const code = error instanceof ContentError ? error.code : 'APPROVAL_REFUSED';
    const updated =
      (await updateDm(
        db,
        message,
        {
          state: 'Failed',
          failureCode: code,
          failureReason: safeMessage(error),
          updatedAt: at,
        },
        { whereState: 'Pending' },
      )) ?? message;
    await appendAudit(db, {
      projectId,
      actor,
      action: 'instagram.dm_failed',
      subjectKind: 'instagram_dm_message',
      subjectId: message.messageId,
      details: { code, attempt: message.attempt },
      occurredAt: at,
    });
    logger.warn('instagram.dm', {
      projectId,
      conversationId: message.conversationId,
      messageId: message.messageId,
      direction: 'outbound',
      state: updated.state,
      attempt: message.attempt,
      failureCode: code,
    });
    return { messageId: message.messageId, outcome: 'Failed' };
  }

  try {
    const result = await deps.client.sendDm(
      projectId,
      payload.to,
      message.text,
      authorization,
      message.operationRef ?? message.messageId,
    );
    const updated =
      (await updateDm(
        db,
        message,
        {
          state: 'Sent',
          providerMessageId: result.messageId,
          sentAt: at,
          failureCode: null,
          failureReason: null,
          nextAttemptAt: null,
          updatedAt: at,
        },
        { whereState: 'Pending' },
      )) ?? message;
    await appendAudit(db, {
      projectId,
      actor,
      action: 'instagram.dm_sent',
      subjectKind: 'instagram_dm_message',
      subjectId: message.messageId,
      details: {
        providerMessageId: result.messageId,
        operationRef: message.operationRef,
        attempt: message.attempt,
      },
      occurredAt: at,
    });
    await emitDmMessageFact(deps, updated, at.toISOString());
    logger.info('instagram.dm', {
      projectId,
      conversationId: message.conversationId,
      messageId: message.messageId,
      direction: 'outbound',
      state: updated.state,
      attempt: message.attempt,
      windowState: conversation.state,
    });
    return { messageId: message.messageId, outcome: 'Sent' };
  } catch (error) {
    if (error instanceof InstagramClientError && error.code === 'RATE_LIMITED') {
      const retryAfterSeconds =
        typeof error.retryAfterSeconds === 'number' && error.retryAfterSeconds > 0
          ? error.retryAfterSeconds
          : 60;
      const updated =
        (await updateDm(
          db,
          message,
          {
            state: 'RateLimited',
            failureCode: 'RATE_LIMITED',
            failureReason: 'Instagram rate limited the DM send.',
            nextAttemptAt: new Date(at.getTime() + retryAfterSeconds * 1000),
            updatedAt: at,
          },
          { whereState: 'Pending' },
        )) ?? message;
      await appendAudit(db, {
        projectId,
        actor,
        action: 'instagram.dm_rate_limited',
        subjectKind: 'instagram_dm_message',
        subjectId: message.messageId,
        details: { retryAfterSeconds, attempt: message.attempt },
        occurredAt: at,
      });
      logger.warn('instagram.dm', {
        projectId,
        conversationId: message.conversationId,
        messageId: message.messageId,
        direction: 'outbound',
        state: updated.state,
        failureCode: 'RATE_LIMITED',
        retryAfterSeconds,
      });
      return { messageId: message.messageId, outcome: 'RateLimited' };
    }
    if (error instanceof InstagramClientError && error.code === 'TOKEN_REVOKED') {
      const updated =
        (await updateDm(
          db,
          message,
          {
            state: 'BlockedReconnect',
            failureCode: 'TOKEN_REVOKED',
            failureReason: 'Instagram token is invalid or revoked. Reconnect the account.',
            updatedAt: at,
          },
          { whereState: 'Pending' },
        )) ?? message;
      await revokeForTokenFailure(db, projectId, at);
      await appendAudit(db, {
        projectId,
        actor,
        action: 'instagram.dm_blocked',
        subjectKind: 'instagram_dm_message',
        subjectId: message.messageId,
        details: { code: 'TOKEN_REVOKED', attempt: message.attempt },
        occurredAt: at,
      });
      logger.warn('instagram.dm', {
        projectId,
        conversationId: message.conversationId,
        messageId: message.messageId,
        direction: 'outbound',
        state: updated.state,
        failureCode: 'TOKEN_REVOKED',
      });
      return { messageId: message.messageId, outcome: 'BlockedReconnect' };
    }
    if (error instanceof InstagramClientError && error.code === 'PROVIDER_ERROR') {
      const updated =
        (await updateDm(
          db,
          message,
          {
            state: 'Failed',
            failureCode: 'PROVIDER_ERROR',
            failureReason: 'Instagram refused the DM send.',
            updatedAt: at,
          },
          { whereState: 'Pending' },
        )) ?? message;
      await appendAudit(db, {
        projectId,
        actor,
        action: 'instagram.dm_failed',
        subjectKind: 'instagram_dm_message',
        subjectId: message.messageId,
        details: { code: 'PROVIDER_ERROR', attempt: message.attempt },
        occurredAt: at,
      });
      logger.warn('instagram.dm', {
        projectId,
        conversationId: message.conversationId,
        messageId: message.messageId,
        direction: 'outbound',
        state: updated.state,
        failureCode: 'PROVIDER_ERROR',
      });
      return { messageId: message.messageId, outcome: 'Failed' };
    }
    // Uncertain outcome: reconcile, never resend.
    const reconciling =
      (await updateDm(
        db,
        message,
        {
          state: 'Reconciling',
          failureCode: 'UNKNOWN_OUTCOME',
          failureReason: 'DM send outcome is uncertain; reconciling through recent messages.',
          updatedAt: at,
        },
        { whereState: 'Pending' },
      )) ?? message;
    const reconciled = await reconcileDmMessage(db, reconciling, deps, { now, logger, actor });
    return { messageId: message.messageId, outcome: reconciled.message.state };
  }
}

export async function runNextDmJob(
  db: Db,
  options: RunnerOptions = {},
): Promise<RunResult<{ messageId: string; outcome: DmState }> | null> {
  return runNext(
    db,
    async (job) => {
      const deps = resolveInstagramDeps(db);
      return executeDmJob(db, job, deps);
    },
    { ...options, kind: options.kind ?? 'instagram_dm' },
  );
}

async function resolveDmResolution(
  db: Db,
  input: {
    projectId: string;
    messageId: string;
    ownerId: string;
    approvalId: string;
    version?: number;
    to?: string;
    path: 'manual_review' | 'rate_limit' | 'failed' | 'blocked_reconnect';
  },
  options: DmOptions = {},
): Promise<{ message: DmMessageRow; job: Job }> {
  const projectId = scope(input.projectId).projectId;
  const now = options.now ?? (() => new Date());
  const at = now();
  const logger = options.logger ?? sharedLogger;
  const actor = options.actor ?? 'owner';
  requireUuid(input.messageId, 'messageId');
  requireUuid(input.approvalId, 'approvalId');
  requireConnected(db, projectId);

  return transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(dmMessages)
      .where(
        and(eq(dmMessages.projectId, projectId), eq(dmMessages.messageId, input.messageId)),
      )
      .for('update')
      .limit(1);
    if (!locked) {
      throw new InstagramError('NOT_FOUND', 'That DM message was not found.', {
        field: 'messageId',
      });
    }
    if (locked.direction !== 'outbound') {
      throw new InstagramError('INVALID_STATE', 'Only outbound DM messages can be retried.', {
        field: 'direction',
      });
    }
    const attempt = locked.attempt ?? 1;
    if (attempt >= 3) {
      throw new InstagramError('INVALID_STATE', 'This message has used all 3 attempts; start a new approved reply cycle.', {
        field: 'attempt',
      });
    }
    const expectedState: DmState =
      input.path === 'manual_review'
        ? 'ManualReview'
        : input.path === 'rate_limit'
          ? 'RateLimited'
          : input.path === 'blocked_reconnect'
            ? 'BlockedReconnect'
            : 'Failed';
    if (locked.state !== expectedState) {
      const code =
        input.path === 'manual_review'
          ? 'MANUAL_REVIEW_ALREADY_RESOLVED'
          : 'INVALID_STATE';
      throw new InstagramError(code, 'The message is not in a state that allows this action.', {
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
      ['APPROVAL_STALE', 'APPROVAL_NOT_ACTIVE', 'APPROVAL_SCOPE_MISMATCH', 'PROJECT_PAUSED', 'WINDOW_EXPIRED'].includes(
        locked.failureCode ?? '',
      )
    ) {
      throw new InstagramError('INVALID_STATE', 'This failure is not retryable; request a new approved reply.', {
        field: 'failureCode',
      });
    }
    const conversation = await tx
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.projectId, projectId),
          eq(conversations.conversationId, locked.conversationId),
        ),
      )
      .limit(1);
    const conv = conversation[0];
    if (!conv) throw new InstagramError('NOT_FOUND', 'Conversation was not found.');
    const [review] = await tx
      .select()
      .from(reviewItems)
      .where(
        and(
          eq(reviewItems.projectId, projectId),
          eq(reviewItems.itemId, locked.reviewItemId ?? ''),
        ),
      )
      .limit(1);
    if (!review) throw new InstagramError('NOT_FOUND', 'The review item for this message was not found.');
    const preview = asRecord(review.preview);
    const to =
      typeof input.to === 'string' && input.to.trim() !== ''
        ? input.to.trim()
        : typeof preview.to === 'string' && preview.to.trim() !== ''
          ? preview.to.trim()
          : conv.participantRef;
    const version = input.version ?? review.version;

    const [updated] = await tx
      .update(dmMessages)
      .set({
        state: 'Pending',
        attempt: attempt + 1,
        failureCode: null,
        failureReason: null,
        nextAttemptAt: null,
        updatedAt: at,
      })
      .where(
        and(
          eq(dmMessages.projectId, projectId),
          eq(dmMessages.messageId, locked.messageId),
          eq(dmMessages.state, expectedState),
          eq(dmMessages.attempt, locked.attempt ?? 1),
        ),
      )
      .returning();
    if (!updated) {
      throw new InstagramError(
        input.path === 'manual_review' ? 'MANUAL_REVIEW_ALREADY_RESOLVED' : 'INVALID_STATE',
        'Another request already claimed this message action.',
      );
    }
    const job = await enqueue(
      tx,
      projectId,
      {
        kind: 'instagram_dm',
        payload: payloadOf({
          messageId: updated.messageId,
          approvalId: input.approvalId,
          ownerId: input.ownerId,
          reviewItemId: locked.reviewItemId ?? '',
          conversationId: updated.conversationId,
          version,
          contentHash: updated.contentHash ?? '',
          to,
        }),
      },
      { now },
    );
    await appendAudit(tx as unknown as Db, {
      projectId,
      actor,
      action:
        input.path === 'manual_review'
          ? 'instagram.dm_manual_attempt'
          : 'instagram.dm_retry_queued',
      subjectKind: 'instagram_dm_message',
      subjectId: updated.messageId,
      details: {
        fromState: expectedState,
        path: input.path,
        attempt: updated.attempt,
        operationRef: updated.operationRef,
      },
      occurredAt: at,
    });
    logger.info('instagram.dm', {
      projectId,
      conversationId: updated.conversationId,
      messageId: updated.messageId,
      direction: 'outbound',
      state: updated.state,
      attempt: updated.attempt,
      resolution: input.path,
    });
    return { message: updated, job };
  });
}

export async function resolveManualReviewNewAttemptDm(
  db: Db,
  input: {
    projectId: string;
    messageId: string;
    ownerId: string;
    approvalId: string;
    version?: number;
    to?: string;
  },
  options: DmOptions = {},
): Promise<{ message: DmMessageRow; job: Job }> {
  return resolveDmResolution(db, { ...input, path: 'manual_review' }, options);
}

export async function retryDmMessage(
  db: Db,
  input: {
    projectId: string;
    messageId: string;
    ownerId: string;
    approvalId: string;
    version?: number;
    to?: string;
    path?: 'rate_limit' | 'failed' | 'blocked_reconnect';
  },
  options: DmOptions = {},
): Promise<{ message: DmMessageRow; job: Job }> {
  const message = await getDmMessage(db, input.projectId, input.messageId);
  if (!message) {
    throw new InstagramError('NOT_FOUND', 'That DM message was not found.', { field: 'messageId' });
  }
  const path =
    input.path ??
    (message.state === 'RateLimited'
      ? 'rate_limit'
      : message.state === 'BlockedReconnect'
        ? 'blocked_reconnect'
        : 'failed');
  return resolveDmResolution(db, { ...input, path }, options);
}

export async function confirmManualReviewSent(
  db: Db,
  input: {
    projectId: string;
    messageId: string;
    providerMessageId: string;
    sentAt?: string;
  },
  options: DmOptions = {},
): Promise<DmMessageRow> {
  const projectId = scope(input.projectId).projectId;
  const now = options.now ?? (() => new Date());
  const at = now();
  const actor = options.actor ?? 'owner';
  const providerMessageId = input.providerMessageId?.trim() ?? '';
  if (providerMessageId === '') {
    throw new InstagramError('INVALID_INPUT', 'providerMessageId is required.', {
      field: 'providerMessageId',
    });
  }
  try {
    return await transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(dmMessages)
        .where(
          and(eq(dmMessages.projectId, projectId), eq(dmMessages.messageId, input.messageId)),
        )
        .for('update')
        .limit(1);
      if (!locked) {
        throw new InstagramError('NOT_FOUND', 'That DM message was not found.', { field: 'messageId' });
      }
      if (locked.state !== 'ManualReview') {
        throw new InstagramError('MANUAL_REVIEW_ALREADY_RESOLVED', 'This message is no longer awaiting manual review.');
      }
      const [updated] = await tx
        .update(dmMessages)
        .set({
          state: 'Sent',
          providerMessageId,
          sentAt: input.sentAt ? asDate(input.sentAt) : at,
          failureCode: null,
          failureReason: null,
          nextAttemptAt: null,
          updatedAt: at,
        })
        .where(
          and(
            eq(dmMessages.projectId, projectId),
            eq(dmMessages.messageId, locked.messageId),
            eq(dmMessages.state, 'ManualReview'),
          ),
        )
        .returning();
      if (!updated) {
        throw new InstagramError('MANUAL_REVIEW_ALREADY_RESOLVED', 'Another request already resolved this message.');
      }
      await appendAudit(tx as unknown as Db, {
        projectId,
        actor,
        action: 'instagram.dm_manual_confirmed',
        subjectKind: 'instagram_dm_message',
        subjectId: updated.messageId,
        details: { providerMessageId, operationRef: updated.operationRef },
        occurredAt: at,
      });
      const deps = resolveInstagramDeps(db);
      await emitDmMessageFact(deps, updated, iso(updated.sentAt) ?? at.toISOString());
      return updated;
    });
  } catch (error) {
    if (sqlErrorCode(error) === '23505') {
      throw new InstagramError('INVALID_INPUT', 'That provider message id is already claimed by another message.', {
        field: 'providerMessageId',
      });
    }
    throw error;
  }
}

export async function closeConversation(
  db: Db,
  input: { projectId: string; conversationId: string },
  options: DmOptions = {},
): Promise<ConversationRow> {
  const projectId = scope(input.projectId).projectId;
  const now = options.now ?? (() => new Date());
  const at = now();
  const actor = options.actor ?? 'owner';
  requireUuid(input.conversationId, 'conversationId');
  const conversation = await getConversation(db, projectId, input.conversationId);
  if (!conversation) {
    throw new InstagramError('NOT_FOUND', 'That conversation was not found.', {
      field: 'conversationId',
    });
  }
  if (conversation.state === 'Closed') return conversation;
  const [updated] = await db
    .update(conversations)
    .set({ state: 'Closed', updatedAt: at })
    .where(
      and(
        eq(conversations.projectId, projectId),
        eq(conversations.conversationId, input.conversationId),
      ),
    )
    .returning();
  const row = updated ?? conversation;
  await appendAudit(db, {
    projectId,
    actor,
    action: 'instagram.conversation_closed',
    subjectKind: 'instagram_conversation',
    subjectId: row.conversationId,
    details: { fromState: conversation.state },
    occurredAt: at,
  });
  return row;
}

export async function recordInboundDm(
  tx: Handle,
  projectId: string,
  input: {
    providerMessageId: string;
    participantRef: string;
    text: string;
    at: Date;
  },
): Promise<{ conversation: ConversationRow; message: DmMessageRow | null }> {
  const windowExpiresAt = new Date(input.at.getTime() + DM_WINDOW_MS);
  const [existingConversation] = await tx
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.projectId, projectId),
        eq(conversations.participantRef, input.participantRef),
      ),
    )
    .limit(1);
  if (existingConversation) {
    // Claim the inbound message first. A replayed provider message id must not
    // extend or reopen the conversation window.
    const [insertedMessage] = await tx
      .insert(dmMessages)
      .values({
        projectId,
        conversationId: existingConversation.conversationId,
        direction: 'inbound',
        providerMessageId: input.providerMessageId,
        text: input.text,
        state: 'Received',
        createdAt: input.at,
        updatedAt: input.at,
      })
      .onConflictDoNothing({
        target: [dmMessages.projectId, dmMessages.providerMessageId],
      })
      .returning();
    if (!insertedMessage) {
      return { conversation: existingConversation, message: null };
    }
    const [updated] = await tx
      .update(conversations)
      .set({
        state: 'Open',
        lastInboundAt: input.at,
        windowExpiresAt,
        updatedAt: input.at,
      })
      .where(
        and(
          eq(conversations.projectId, projectId),
          eq(conversations.conversationId, existingConversation.conversationId),
        ),
      )
      .returning();
    return { conversation: updated ?? existingConversation, message: insertedMessage };
  }
  const [inserted] = await tx
    .insert(conversations)
    .values({
      projectId,
      participantRef: input.participantRef,
      state: 'Open',
      lastInboundAt: input.at,
      windowExpiresAt,
      qualified: false,
      outcome: 'None',
      createdAt: input.at,
      updatedAt: input.at,
    })
    .returning();
  if (!inserted) throw new Error('conversation insert wrote no row');
  const [insertedMessage] = await tx
    .insert(dmMessages)
    .values({
      projectId,
      conversationId: inserted.conversationId,
      direction: 'inbound',
      providerMessageId: input.providerMessageId,
      text: input.text,
      state: 'Received',
      createdAt: input.at,
      updatedAt: input.at,
    })
    .onConflictDoNothing({
      target: [dmMessages.projectId, dmMessages.providerMessageId],
    })
    .returning();
  if (!insertedMessage) {
    // A conflicting provider message id on a brand-new conversation cannot claim
    // a window: remove the unused conversation row and report no new message.
    await tx
      .delete(conversations)
      .where(
        and(
          eq(conversations.projectId, projectId),
          eq(conversations.conversationId, inserted.conversationId),
        ),
      );
    return { conversation: inserted, message: null };
  }
  return { conversation: inserted, message: insertedMessage };
}

export async function recordConversationOutcome(
  db: Db,
  input: {
    projectId: string;
    conversationId: string;
    qualified: boolean;
    outcome: ConversationOutcome;
    outcomeNote?: string;
  },
  options: DmOptions = {},
): Promise<ConversationRow> {
  const projectId = scope(input.projectId).projectId;
  const now = options.now ?? (() => new Date());
  const at = now();
  const conversation = await getConversation(db, projectId, input.conversationId);
  if (!conversation) {
    throw new InstagramError('NOT_FOUND', 'That conversation was not found.', {
      field: 'conversationId',
    });
  }
  const [updated] = await db
    .update(conversations)
    .set({
      qualified: input.qualified,
      outcome: input.outcome,
      outcomeNote: input.outcomeNote?.trim() ? input.outcomeNote.trim().slice(0, 500) : null,
      updatedAt: at,
    })
    .where(
      and(
        eq(conversations.projectId, projectId),
        eq(conversations.conversationId, input.conversationId),
      ),
    )
    .returning();
  const row = updated ?? conversation;
  const deps = resolveInstagramDeps(db);
  await emitConversationOutcomeFact(deps, row);
  await appendAudit(db, {
    projectId,
    actor: options.actor ?? 'owner',
    action: 'instagram.conversation_outcome',
    subjectKind: 'instagram_conversation',
    subjectId: row.conversationId,
    details: { qualified: row.qualified, outcome: row.outcome },
    occurredAt: at,
  });
  return row;
}

export const __dmInternals = {
  parseDmPayload,
  loadReviewAndText,
  messageMatches,
  requireSha256,
};
