/**
 * Owner-only U5 Instagram routes (C14 owner session + same-origin writes).
 * All operations are project-scoped and owner-checked; ManualReview exposes
 * owner recovery instructions and explicit resolution actions.
 */

import { z } from 'zod';
import { readJson, jsonResponse, failureResponse } from '@/foundation/auth/request';
import { scope } from '@/foundation/db/tenancy';
import { requireOwnedProject } from '@/foundation/project/repo';
import { ContentError } from '@/foundation/content/contentRepo';
import { ProviderError } from '@/foundation/provider/types';
import { guard, refusalFor } from '../projects/shared';
import {
  closeConversation,
  confirmManualReviewSent,
  dmRecoveryInstructions,
  recordConversationOutcome,
  resolveManualReviewNewAttemptDm,
  retryDmMessage,
  startDmReply,
} from '@/foundation/instagram/dm';
import {
  confirmManualReviewPublished,
  publicationRecoveryInstructions,
  resolveManualReviewNewAttempt,
  retryPublication,
  startPublication,
} from '@/foundation/instagram/publication';
import { startInsightPull } from '@/foundation/instagram/insights';
import { connectionBanner, connectInstagramAccount, reconnectInstagramAccount } from '@/foundation/instagram/connection';
import { setCommentState } from '@/foundation/instagram/comments';
import {
  getDmMessage,
  getPublication,
  listComments,
  listConversations,
  listDmMessages,
  listInsightSnapshots,
  listPublications,
} from '@/foundation/instagram/repo';
import { InstagramError } from '@/foundation/instagram/errors';
import { resolveInstagramDeps } from '@/foundation/instagram/runtime';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const projectId = z.string().min(1);
const uuid = z.string().min(1);

const connectSchema = z
  .object({
    action: z.literal('connect'),
    projectId,
    providerAccountId: z.string().min(1),
    username: z.string().min(1),
  })
  .strict();
const reconnectSchema = z.object({ action: z.literal('reconnect'), projectId }).strict();
const publishSchema = z
  .object({
    action: z.literal('publish'),
    projectId,
    reviewItemId: uuid,
    approvalId: uuid,
    contentHash: z.string().min(1),
    version: z.number().int().min(1),
  })
  .strict();
const retryPublicationSchema = z
  .object({
    action: z.literal('retry_publication'),
    projectId,
    publicationId: uuid,
    approvalId: uuid,
    path: z.enum(['rate_limit', 'failed', 'blocked_reconnect']).optional(),
  })
  .strict();
const manualPublicationSchema = z
  .object({
    action: z.literal('manual_review_new_attempt'),
    projectId,
    publicationId: uuid,
    approvalId: uuid,
  })
  .strict();
const confirmPublishedSchema = z
  .object({
    action: z.literal('confirm_published'),
    projectId,
    publicationId: uuid,
    platformPostId: z.string().min(1),
    permalink: z.string().optional(),
  })
  .strict();
const sendDmSchema = z
  .object({
    action: z.literal('send_dm'),
    projectId,
    reviewItemId: uuid,
    approvalId: uuid,
    contentHash: z.string().min(1),
    version: z.number().int().min(1),
    conversationId: uuid,
    text: z.string().optional(),
    to: z.string().optional(),
  })
  .strict();
const retryDmSchema = z
  .object({
    action: z.literal('retry_dm'),
    projectId,
    messageId: uuid,
    approvalId: uuid,
    version: z.number().int().min(1).optional(),
    to: z.string().optional(),
    path: z.enum(['rate_limit', 'failed', 'blocked_reconnect']).optional(),
  })
  .strict();
const manualDmSchema = z
  .object({
    action: z.literal('manual_review_dm_new_attempt'),
    projectId,
    messageId: uuid,
    approvalId: uuid,
    version: z.number().int().min(1).optional(),
    to: z.string().optional(),
  })
  .strict();
const confirmSentSchema = z
  .object({
    action: z.literal('confirm_sent'),
    projectId,
    messageId: uuid,
    providerMessageId: z.string().min(1),
  })
  .strict();
const insightPullSchema = z
  .object({
    action: z.literal('start_insight_pull'),
    projectId,
    since: z.string().min(1),
  })
  .strict();
const closeConversationSchema = z
  .object({ action: z.literal('close_conversation'), projectId, conversationId: uuid })
  .strict();
const outcomeSchema = z
  .object({
    action: z.literal('record_outcome'),
    projectId,
    conversationId: uuid,
    qualified: z.boolean(),
    outcome: z.enum(['None', 'Qualified', 'NotQualified', 'LinkShared', 'Purchased', 'Declined']),
    outcomeNote: z.string().optional(),
  })
  .strict();
const commentStateSchema = z
  .object({
    action: z.literal('set_comment_state'),
    projectId,
    commentId: uuid,
    state: z.enum(['Reviewed', 'Replied', 'Ignored']),
  })
  .strict();

const postSchema = z.discriminatedUnion('action', [
  connectSchema,
  reconnectSchema,
  publishSchema,
  retryPublicationSchema,
  manualPublicationSchema,
  confirmPublishedSchema,
  sendDmSchema,
  retryDmSchema,
  manualDmSchema,
  confirmSentSchema,
  insightPullSchema,
  closeConversationSchema,
  outcomeSchema,
  commentStateSchema,
]);

const STATUS_BY_CODE: Record<string, number> = {
  NOT_FOUND: 404,
  INVALID_INPUT: 400,
  INVALID_STATE: 409,
  MISSING_PROJECT_SCOPE: 400,
  APPROVAL_STALE: 409,
  APPROVAL_NOT_ACTIVE: 409,
  APPROVAL_SCOPE_MISMATCH: 409,
  PROJECT_PAUSED: 409,
  AUTHORIZATION_CONSUMED: 409,
  AUTHORIZATION_EXPIRED: 409,
  CONNECTION_REQUIRED: 409,
  ACCOUNT_ALREADY_BOUND: 409,
  TOKEN_REVOKED: 409,
  WINDOW_EXPIRED: 409,
  RATE_LIMITED: 429,
  RECONCILIATION_UNAVAILABLE: 409,
  RECONCILIATION_AMBIGUOUS: 409,
  OUTCOME_UNKNOWN: 409,
  PLATFORM_POST_ALREADY_CLAIMED: 409,
  MANUAL_REVIEW_ALREADY_RESOLVED: 409,
  BAD_SIGNATURE: 401,
  UNKNOWN_ACCOUNT: 404,
  NOT_CONNECTED: 409,
};

function instagramRefusal(error: unknown, event: string): Response {
  if (error instanceof InstagramError) {
    return failureResponse(
      { code: error.code, message: error.message, retryable: error.retryable },
      STATUS_BY_CODE[error.code] ?? 400,
    );
  }
  if (error instanceof ContentError) {
    return failureResponse(
      { code: error.code, message: error.message, retryable: error.retryable },
      STATUS_BY_CODE[error.code] ?? 409,
    );
  }
  if (error instanceof ProviderError) {
    return failureResponse(
      { code: error.code, message: error.message, retryable: error.retryable },
      error.code === 'PROVIDER_UNAVAILABLE' ? 503 : 400,
    );
  }
  return refusalFor(error, event);
}

export async function GET(request: Request): Promise<Response> {
  const access = await guard(request);
  if (!access.ok) return access.response;
  try {
    const url = new URL(request.url);
    const rawProjectId = url.searchParams.get('projectId') ?? '';
    const ownedId = await requireOwnedProject(access.db, access.owner.ownerId, rawProjectId);
    const projectId = scope(ownedId).projectId;
    const banner = await connectionBanner(access.db, projectId);
    const publications = await listPublications(access.db, projectId, { limit: 50 });
    const dmMessages = await listDmMessages(access.db, projectId, { limit: 50 });
    const comments = await listComments(access.db, projectId, { limit: 50 });
    const conversations = await listConversations(access.db, projectId);
    const insights = await listInsightSnapshots(access.db, projectId, { limit: 50 });
    return jsonResponse({
      ok: true,
      projectId,
      connection: banner,
      publications: publications.items.map((row) => ({
        ...row,
        recoveryInstructions: publicationRecoveryInstructions(row),
      })),
      publicationsNextCursor: publications.nextCursor,
      dmMessages: dmMessages.map((row) => ({
        ...row,
        recoveryInstructions: dmRecoveryInstructions(row),
      })),
      comments,
      conversations,
      insights,
    });
  } catch (error) {
    return instagramRefusal(error, 'instagram.get_failed');
  }
}

export async function POST(request: Request): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;

  const parsedBody = await readJson(request);
  if (!parsedBody.ok) return failureResponse(parsedBody.error, 400);
  const parsed = postSchema.safeParse(parsedBody.value);
  if (!parsed.success) {
    return failureResponse(
      {
        code: 'INVALID_INPUT',
        message: 'The Instagram request is not valid.',
        retryable: false,
      },
      400,
    );
  }
  const body = parsed.data;
  try {
    const ownedId = await requireOwnedProject(access.db, access.owner.ownerId, body.projectId);
    const projectId = scope(ownedId).projectId;
    const ownerId = access.owner.ownerId;
    const deps = resolveInstagramDeps(access.db);
    const options = { now: deps.now, logger: deps.logger };

    switch (body.action) {
      case 'connect': {
        const connection = await connectInstagramAccount(access.db, {
          projectId,
          providerAccountId: body.providerAccountId,
          username: body.username,
          now: deps.now(),
        });
        return jsonResponse({ ok: true, connection });
      }
      case 'reconnect': {
        const connection = await reconnectInstagramAccount(access.db, {
          projectId,
          now: deps.now(),
        });
        return jsonResponse({ ok: true, connection });
      }
      case 'publish': {
        const result = await startPublication(
          access.db,
          {
            projectId,
            ownerId,
            reviewItemId: body.reviewItemId,
            approvalId: body.approvalId,
            contentHash: body.contentHash,
            version: body.version,
          },
          options,
        );
        return jsonResponse(
          { ok: true, publication: result.publication, jobId: result.job?.jobId ?? null, created: result.created },
          result.created ? 202 : 200,
        );
      }
      case 'retry_publication': {
        const result = await retryPublication(
          access.db,
          {
            projectId,
            publicationId: body.publicationId,
            ownerId,
            approvalId: body.approvalId,
            ...(body.path === undefined ? {} : { path: body.path }),
          },
          options,
        );
        return jsonResponse({ ok: true, publication: result.publication, jobId: result.job?.jobId ?? null });
      }
      case 'manual_review_new_attempt': {
        const result = await resolveManualReviewNewAttempt(
          access.db,
          { projectId, publicationId: body.publicationId, ownerId, approvalId: body.approvalId },
          options,
        );
        return jsonResponse({ ok: true, publication: result.publication, jobId: result.job?.jobId ?? null });
      }
      case 'confirm_published': {
        const publication = await confirmManualReviewPublished(
          access.db,
          {
            projectId,
            publicationId: body.publicationId,
            platformPostId: body.platformPostId,
            ...(body.permalink === undefined ? {} : { permalink: body.permalink }),
          },
          options,
        );
        return jsonResponse({ ok: true, publication });
      }
      case 'send_dm': {
        const result = await startDmReply(
          access.db,
          {
            projectId,
            ownerId,
            reviewItemId: body.reviewItemId,
            approvalId: body.approvalId,
            contentHash: body.contentHash,
            version: body.version,
            conversationId: body.conversationId,
            ...(body.text === undefined ? {} : { text: body.text }),
            ...(body.to === undefined ? {} : { to: body.to }),
          },
          options,
        );
        return jsonResponse(
          { ok: true, message: result.message, jobId: result.job?.jobId ?? null, created: result.created },
          result.created ? 202 : 200,
        );
      }
      case 'retry_dm': {
        const result = await retryDmMessage(
          access.db,
          {
            projectId,
            messageId: body.messageId,
            ownerId,
            approvalId: body.approvalId,
            ...(body.version === undefined ? {} : { version: body.version }),
            ...(body.to === undefined ? {} : { to: body.to }),
            ...(body.path === undefined ? {} : { path: body.path }),
          },
          options,
        );
        return jsonResponse({ ok: true, message: result.message, jobId: result.job?.jobId ?? null });
      }
      case 'manual_review_dm_new_attempt': {
        const result = await resolveManualReviewNewAttemptDm(
          access.db,
          {
            projectId,
            messageId: body.messageId,
            ownerId,
            approvalId: body.approvalId,
            ...(body.version === undefined ? {} : { version: body.version }),
            ...(body.to === undefined ? {} : { to: body.to }),
          },
          options,
        );
        return jsonResponse({ ok: true, message: result.message, jobId: result.job?.jobId ?? null });
      }
      case 'confirm_sent': {
        const message = await confirmManualReviewSent(
          access.db,
          {
            projectId,
            messageId: body.messageId,
            providerMessageId: body.providerMessageId,
          },
          options,
        );
        return jsonResponse({ ok: true, message });
      }
      case 'start_insight_pull': {
        const result = await startInsightPull(
          access.db,
          { projectId, since: body.since },
          { now: deps.now, logger: deps.logger, actor: 'owner' },
        );
        return jsonResponse({ ok: true, jobId: result.job.jobId }, 202);
      }
      case 'close_conversation': {
        const conversation = await closeConversation(
          access.db,
          { projectId, conversationId: body.conversationId },
          options,
        );
        return jsonResponse({ ok: true, conversation });
      }
      case 'record_outcome': {
        const conversation = await recordConversationOutcome(
          access.db,
          {
            projectId,
            conversationId: body.conversationId,
            qualified: body.qualified,
            outcome: body.outcome,
            ...(body.outcomeNote === undefined ? {} : { outcomeNote: body.outcomeNote }),
          },
          options,
        );
        return jsonResponse({ ok: true, conversation });
      }
      case 'set_comment_state': {
        const comment = await setCommentState(
          access.db,
          { projectId, commentId: body.commentId, state: body.state },
          { now: deps.now },
        );
        return jsonResponse({ ok: true, comment });
      }
    }
  } catch (error) {
    return instagramRefusal(error, 'instagram.post_failed');
  }
}

export { getDmMessage, getPublication };
