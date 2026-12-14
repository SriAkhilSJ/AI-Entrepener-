/**
 * The publish handler (u2-voice, functional-spec §2, BR1–BR5).
 *
 * It is handed an attempt — u1 has already checked readiness, run C11, begun the
 * attempt, consumed the schedule and re-checked. This unit never takes work and
 * never re-checks a rule. What it owns is the platform call and the truthful
 * report:
 *
 *   idempotence → the connection → the body and hashtags → the buy link →
 *   the image → write `pending` → one call → C2 → one activity line
 *
 * The order puts idempotence first on purpose: a repeated call for the same
 * attempt must not send a second image `HEAD`, let alone a second post (BR2.2).
 *
 * A failure is one plain sentence that goes both to u1 (as a non-retryable
 * failure, which u1 maps to `held`) and to the Publication row. A timeout after
 * the request was sent is the one case that reports nothing, because the post may
 * exist: u1 records `unknown` and the owner answers "did it post?" (BR2.3).
 */

import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../db/client';
import { comments, type PublicationRow } from '../../db/schema';
import { assertTokenEncryptionKey } from '../../shared/env';
import { logger } from '../../shared/logger';
import { failWith, ok, type Result } from '../../shared/result';
import { append } from '../chronicle/append';
import { approvedBodyFor, recordPublishResult } from '../queue/take';
import { hold } from '../queue/sweep';
import type { JobHandler, JobPayload } from '../clock/registry';
import { markNeedsReauthorisation, stateOf, tokenFor } from './connection';
import { assertFetchableImageUrl, createPlatformClient, imageUrlFor, type PlatformClient } from './platform/client';
import { reconcilePending } from './read';
import {
  findPublicationByAttempt,
  getAccountLink,
  insertPublication,
  markPublicationFailed,
  markPublicationPosted,
} from './store';

/** Everything a voice operation needs. Built once per invocation; tests pass their own. */
export type VoiceContext = {
  db: Db;
  now: Date;
  client: PlatformClient;
  /** The raw key material; only `platform/credentials` ever turns it into a cipher. */
  key: string;
  /** The public bucket's base URL; an item with no image never reads it. */
  imageBaseUrl: string;
};

/**
 * A missing `TOKEN_ENCRYPTION_KEY` stops the app in production with one sentence
 * naming the variable (security-design §5). Outside production it degrades to the
 * plain failure a card already knows how to show, so the queue still loads before
 * the owner has connected anything.
 */
function keyMaterial(): string {
  const configured = process.env.TOKEN_ENCRYPTION_KEY ?? '';
  if (configured.trim() === '' && process.env.NODE_ENV === 'production') return assertTokenEncryptionKey();
  return configured;
}

export function buildVoiceContext(
  db: Db,
  now: Date,
  overrides: Partial<Pick<VoiceContext, 'client' | 'key' | 'imageBaseUrl'>> = {},
): VoiceContext {
  return {
    db,
    now,
    client: overrides.client ?? createPlatformClient({}),
    key: overrides.key ?? keyMaterial(),
    imageBaseUrl: overrides.imageBaseUrl ?? process.env.R2_PUBLIC_BASE_URL ?? '',
  };
}

/**
 * The one seam a test uses to swap the platform for the stub. It is a setter
 * rather than an import-time branch so the production path has no test code in
 * it, and `resetVoiceContextFactory` puts the real builder back.
 */
let contextFactory: ((db: Db, now: Date) => VoiceContext) | null = null;

export function setVoiceContextFactory(factory: ((db: Db, now: Date) => VoiceContext) | null): void {
  contextFactory = factory;
}

export function voiceContextFor(db: Db, now: Date): VoiceContext {
  return contextFactory === null ? buildVoiceContext(db, now) : contextFactory(db, now);
}

/** The sentences the owner reads. One per refusal, written once, quoted in tests. */
export const VOICE_SENTENCES = {
  notConnected: "the Instagram connection isn't ready",
  unreachable: 'waiting for the Instagram connection',
  textChanged: 'the text changed after approval',
  captionChanged: 'the caption changed after approval',
  hashtagsOutside: "the hashtags weren't part of what you approved",
  buyLinkMissing: "the caption doesn't carry the buy link",
  imageUnreachable: "the image isn't reachable",
  commentGone: 'the comment this replies to is no longer here',
} as const;

const itemSchema = z
  .object({
    queueItemId: z.string().min(1),
    kind: z.enum(['post', 'reply', 'listing', 'link']),
    body: z.string(),
    hashtags: z.array(z.string()).default([]),
    imageRef: z.string().min(1).optional(),
    commentRef: z.string().min(1).optional(),
    decisionId: z.string().min(1),
    buyUrl: z.string().min(1).optional(),
    listing: z.object({ caption: z.string() }).passthrough().optional(),
  })
  .passthrough();

const payloadSchema = z.object({
  attemptId: z.string().min(1),
  item: itemSchema,
});

type PublishItem = z.infer<typeof itemSchema>;

/** The text that would actually go out: a listing's caption, everything else's body. */
export function sentTextOf(item: PublishItem): string {
  if (item.kind === 'listing') return item.listing?.caption ?? '';
  return item.body;
}

function excerpt(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 40 ? `${flat.slice(0, 40)}…` : flat;
}

async function reportStored(
  ctx: VoiceContext,
  publication: PublicationRow,
  item: PublishItem,
): Promise<Result<{ ok: boolean }>> {
  if (publication.state === 'posted') {
    await recordPublishResult(ctx.db, {
      queueItemId: item.queueItemId,
      attemptId: publication.attemptId,
      ok: true,
      ...(publication.platformPostId === null ? { platformPostId: 'owner-confirmed' } : { platformPostId: publication.platformPostId }),
      at: ctx.now,
    });
    return ok({ ok: true });
  }
  if (publication.state === 'failed') {
    await recordPublishResult(ctx.db, {
      queueItemId: item.queueItemId,
      attemptId: publication.attemptId,
      ok: false,
      failure: {
        code: 'PUBLISH_FAILED',
        message: publication.failureReason ?? 'Instagram refused this post.',
        retryable: false,
      },
      at: ctx.now,
    });
    return ok({ ok: true });
  }
  if (publication.state === 'unknown') {
    // Already answered as far as u1 is concerned; nothing new to report.
    logger.info('platform.publish.duplicate', { attemptId: publication.attemptId, state: publication.state });
    return ok({ ok: true });
  }
  // Still pending: the earlier call gave no answer. No second call is made, and
  // u1 is told nothing was resolved so the item becomes `unknown`, not retried.
  logger.warn('platform.publish.pending', { attemptId: publication.attemptId });
  return ok({ ok: false });
}

/**
 * A refusal before the platform is called: held with its sentence, one
 * Publication row (already `failed`), one activity line, one C2 report.
 *
 * The hold comes first because C6b is what writes the sentence onto the card and
 * clears the consumed schedule; C2 then closes the attempt and records the
 * decision, which is the audit trail. `recordPublishResult` leaves a held item
 * held — there is no transition from `held` for `publish_failed` — so the order
 * is safe as well as necessary.
 */
async function refuseBeforeCall(
  ctx: VoiceContext,
  input: { item: PublishItem; attemptId: string; sentence: string; code: string },
): Promise<Result<{ ok: boolean }>> {
  const link = await getAccountLink(ctx.db);
  const written = await insertPublication(ctx.db, {
    queueItemId: input.item.queueItemId,
    attemptId: input.attemptId,
    accountLinkId: link.ok && link.value !== null ? link.value.accountLinkId : null,
    kind: input.item.kind,
    state: 'failed',
    failureReason: input.sentence,
    attemptedAt: ctx.now,
  });
  if (!written.ok && written.error.code === 'PUBLICATION_EXISTS') {
    const existing = await findPublicationByAttempt(ctx.db, input.attemptId);
    if (existing.ok && existing.value !== null) return reportStored(ctx, existing.value, input.item);
  }

  await hold(ctx.db, { queueItemId: input.item.queueItemId, reason: input.sentence, at: ctx.now });
  await recordPublishResult(ctx.db, {
    queueItemId: input.item.queueItemId,
    attemptId: input.attemptId,
    ok: false,
    failure: { code: input.code, message: input.sentence, retryable: false },
    at: ctx.now,
  });
  logger.warn('platform.publish.failed', {
    attemptId: input.attemptId,
    kind: input.item.kind,
    code: input.code,
    message: input.sentence,
  });
  return ok({ ok: true });
}

/** The reply needs the platform's own comment id; `commentRef` is u1's row id. */
async function platformCommentIdFor(ctx: VoiceContext, commentRef: string | undefined): Promise<Result<string>> {
  if (commentRef === undefined) return failWith('INVALID_INPUT', VOICE_SENTENCES.commentGone);
  const [row] = await ctx.db
    .select({ platformCommentId: comments.platformCommentId })
    .from(comments)
    .where(eq(comments.commentId, commentRef))
    .limit(1);
  if (!row) return failWith('NOT_FOUND', VOICE_SENTENCES.commentGone);
  return ok(row.platformCommentId);
}

export async function publishItem(ctx: VoiceContext, payload: JobPayload): Promise<Result<{ ok: boolean }>> {
  const parsed = payloadSchema.safeParse(payload);
  if (!parsed.success) return failWith('INVALID_INPUT', 'The clock handed over something unexpected.');
  const { attemptId, item } = parsed.data;

  const reconciliation = await reconcilePending(ctx);
  if (!reconciliation.ok) return reconciliation;

  // BR2.2: one attempt makes at most one call. This runs before every check, so a
  // repeated call sends nothing at all — not even the image request.
  const existing = await findPublicationByAttempt(ctx.db, attemptId);
  if (!existing.ok) return existing;
  if (existing.value !== null) return reportStored(ctx, existing.value, item);

  const link = await getAccountLink(ctx.db);
  if (!link.ok) return link;

  // BR1.1: the connection is checked here, because u1 does not know it exists.
  if (link.value === null || stateOf(link.value, ctx.now) !== 'connected') {
    return refuseBeforeCall(ctx, {
      item,
      attemptId,
      sentence: VOICE_SENTENCES.notConnected,
      code: 'NOT_CONNECTED',
    });
  }

  // A decrypt failure is a re-authorisation, not a decrypt retry (security-design §5).
  const token = await tokenFor(ctx, link.value);
  if (!token.ok) {
    return refuseBeforeCall(ctx, {
      item,
      attemptId,
      sentence: VOICE_SENTENCES.notConnected,
      code: 'NOT_CONNECTED',
    });
  }

  // BR2.1: the text about to be sent must be the text u1 checked. The approval's
  // own row is the source of truth, read back now.
  const approved = await approvedBodyFor(ctx.db, item.queueItemId);
  if (!approved || approved.body !== item.body || approved.decisionId !== item.decisionId) {
    return refuseBeforeCall(ctx, {
      item,
      attemptId,
      sentence: VOICE_SENTENCES.textChanged,
      code: 'TEXT_CHANGED',
    });
  }

  const sentText = sentTextOf(item);
  if (sentText.trim() === '') {
    return refuseBeforeCall(ctx, { item, attemptId, sentence: VOICE_SENTENCES.textChanged, code: 'TEXT_CHANGED' });
  }

  // A listing sends its caption, so `item.body` being the approval body proves
  // nothing about the text that would go out. The caption itself must be the
  // approved text, or the thing that was checked is not the thing being posted
  // (BR2.1, BR5.3; repair finding 1).
  if (item.kind === 'listing' && sentText !== approved.body) {
    return refuseBeforeCall(ctx, {
      item,
      attemptId,
      sentence: VOICE_SENTENCES.captionChanged,
      code: 'CAPTION_CHANGED',
    });
  }

  // C11 never saw the hashtags, so they are never appended: either they are
  // already inside the approved text, or nothing is sent.
  const missingHashtag = item.hashtags.find((tag) => !sentText.includes(tag));
  if (missingHashtag !== undefined) {
    return refuseBeforeCall(ctx, {
      item,
      attemptId,
      sentence: VOICE_SENTENCES.hashtagsOutside,
      code: 'HASHTAGS_OUTSIDE',
    });
  }

  // BR5.3: a listing goes out with its buy link in the caption it was approved with.
  if (item.kind === 'listing') {
    if (item.buyUrl === undefined || !sentText.includes(item.buyUrl)) {
      return refuseBeforeCall(ctx, {
        item,
        attemptId,
        sentence: VOICE_SENTENCES.buyLinkMissing,
        code: 'BUY_LINK_MISSING',
      });
    }
  }

  // BR5.1, S24/S25: the platform fetches the image anonymously, so it must be
  // reachable at its own public host before anything is sent.
  let imageUrl: string | undefined;
  if (item.imageRef !== undefined) {
    const built = imageUrlFor(item.imageRef, ctx.imageBaseUrl);
    if (!built.ok) {
      return refuseBeforeCall(ctx, {
        item,
        attemptId,
        sentence: VOICE_SENTENCES.imageUnreachable,
        code: 'IMAGE_UNREACHABLE',
      });
    }
    const safe = assertFetchableImageUrl(built.value, ctx.imageBaseUrl);
    if (!safe.ok) {
      return refuseBeforeCall(ctx, {
        item,
        attemptId,
        sentence: VOICE_SENTENCES.imageUnreachable,
        code: 'IMAGE_BLOCKED',
      });
    }
    const reachable = await ctx.client.headImage({ url: built.value });
    if (!reachable.ok) {
      return refuseBeforeCall(ctx, {
        item,
        attemptId,
        sentence: VOICE_SENTENCES.imageUnreachable,
        code: 'IMAGE_UNREACHABLE',
      });
    }
    imageUrl = built.value;
  }

  let platformCommentId: string | undefined;
  if (item.kind === 'reply') {
    const comment = await platformCommentIdFor(ctx, item.commentRef);
    if (!comment.ok) {
      return refuseBeforeCall(ctx, {
        item,
        attemptId,
        sentence: VOICE_SENTENCES.commentGone,
        code: 'COMMENT_GONE',
      });
    }
    platformCommentId = comment.value;
  }

  // Written before the call, so a crash leaves an attributable row (BR2.6).
  const publication = await insertPublication(ctx.db, {
    queueItemId: item.queueItemId,
    attemptId,
    accountLinkId: link.value.accountLinkId,
    kind: item.kind,
    ...(platformCommentId === undefined ? {} : { platformCommentId }),
    state: 'pending',
    attemptedAt: ctx.now,
  });
  if (!publication.ok) {
    if (publication.error.code === 'PUBLICATION_EXISTS') {
      const raced = await findPublicationByAttempt(ctx.db, attemptId);
      if (raced.ok && raced.value !== null) return reportStored(ctx, raced.value, item);
    }
    return publication;
  }

  const started = Date.now();
  const call: Result<string> = await callPlatform(ctx, {
    token: token.value,
    accountRef: link.value.accountRef,
    item,
    sentText,
    imageUrl,
    platformCommentId,
  });

  if (!call.ok) {
    // No answer after the request left: the post may exist. Nothing is retried;
    // u1 records `unknown` and the owner answers "did it post?" (BR2.3).
    if (call.error.code === 'PLATFORM_TIMEOUT') {
      logger.error('platform.publish.failed', {
        attemptId,
        kind: item.kind,
        code: call.error.code,
        message: call.error.message,
        durationMs: Date.now() - started,
      });
      return ok({ ok: false });
    }

    if (call.error.code === 'TOKEN_REJECTED') {
      await markNeedsReauthorisation(ctx, { outcome: 'revoked', detail: call.error.message });
    }

    const sentence = call.error.code === 'PLATFORM_UNREACHABLE' ? VOICE_SENTENCES.unreachable : call.error.message;
    await markPublicationFailed(ctx.db, {
      publicationId: publication.value.publicationId,
      failureReason: sentence,
      resolvedAt: ctx.now,
    });
    // C6b writes the sentence on the card; C2 closes the attempt and records it.
    await hold(ctx.db, { queueItemId: item.queueItemId, reason: sentence, at: ctx.now });
    await recordPublishResult(ctx.db, {
      queueItemId: item.queueItemId,
      attemptId,
      ok: false,
      failure: { code: call.error.code, message: sentence, retryable: false },
      at: ctx.now,
    });
    logger.error('platform.publish.failed', {
      attemptId,
      kind: item.kind,
      code: call.error.code,
      message: sentence,
      durationMs: Date.now() - started,
    });
    return ok({ ok: true });
  }

  await markPublicationPosted(ctx.db, {
    publicationId: publication.value.publicationId,
    platformPostId: call.value,
    resolvedAt: ctx.now,
  });
  await recordPublishResult(ctx.db, {
    queueItemId: item.queueItemId,
    attemptId,
    ok: true,
    platformPostId: call.value,
    at: ctx.now,
  });
  await append(ctx.db, {
    at: ctx.now,
    actor: 'clock',
    action: 'publish_ok',
    itemRef: item.queueItemId,
    reason:
      item.kind === 'reply'
        ? `Replied '${excerpt(sentText)}' under the comment it answers.`
        : `Posted '${excerpt(sentText)}' to Instagram.`,
  });
  logger.info('platform.publish.ok', {
    attemptId,
    kind: item.kind,
    platformPostId: call.value,
    durationMs: Date.now() - started,
  });
  return ok({ ok: true });
}

/** One call by kind: a post is a container then a publish; a reply names its comment. */
async function callPlatform(
  ctx: VoiceContext,
  input: {
    token: string;
    accountRef: string;
    item: PublishItem;
    sentText: string;
    imageUrl: string | undefined;
    platformCommentId: string | undefined;
  },
): Promise<Result<string>> {
  if (input.item.kind === 'reply') {
    if (input.platformCommentId === undefined) return failWith('INVALID_INPUT', VOICE_SENTENCES.commentGone);
    const replied = await ctx.client.replyToComment({
      token: input.token,
      commentId: input.platformCommentId,
      message: input.sentText,
    });
    if (!replied.ok) return replied;
    return ok(replied.value.platformCommentId);
  }

  const container = await ctx.client.createMediaContainer({
    token: input.token,
    accountRef: input.accountRef,
    caption: input.sentText,
    ...(input.imageUrl === undefined ? {} : { imageUrl: input.imageUrl }),
  });
  if (!container.ok) return container;

  const published = await ctx.client.publishContainer({
    token: input.token,
    accountRef: input.accountRef,
    containerId: container.value.containerId,
  });
  if (!published.ok) return published;
  return ok(published.value.platformPostId);
}

/** The handler u1's clock calls as `publish` (C10). It reports; it never takes. */
export function createPublishHandler(options: {
  openDb: () => Promise<Db>;
  context: (db: Db, at: Date) => VoiceContext;
}): JobHandler {
  return async (payload) => {
    const at = typeof payload.at === 'string' ? new Date(payload.at) : new Date();
    const db = await options.openDb();
    return publishItem(options.context(db, at), payload);
  };
}
