/**
 * Fixtures for this unit's tests.
 *
 * The voice tables are not part of u1's seed, so each test empties them itself:
 * three tables, one statement, no change to u1's fixture file.
 */

import { sql } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { accountLinks, attempts, comments, decisions, queueItems } from '../../src/db/schema';
import { encryptToken } from '../../src/foundation/voice/platform/credentials';
import { createPlatformClient } from '../../src/foundation/voice/platform/client';
import { buildVoiceContext, type VoiceContext } from '../../src/foundation/voice/publish';
import { NOW } from '../setup';
import { PUBLIC_BASE_URL, STUB_BASE_URL, TEST_KEY, TEST_TOKEN, type Stub } from './platform/stub';

export const DAY = 24 * 60 * 60 * 1000;
export const HOUR = 60 * 60 * 1000;

/** Empties this unit's three tables. u1's seed has no rows in them. */
export async function clearVoice(db: Db): Promise<void> {
  await db.execute(sql`TRUNCATE TABLE connection_check, publication, account_link RESTART IDENTITY CASCADE`);
}

/** A context wired to the stub: the only client a test ever builds. */
export function voiceContext(
  db: Db,
  stub: Stub,
  at: Date = NOW,
  extra: { key?: string; imageBaseUrl?: string } = {},
): VoiceContext {
  return buildVoiceContext(db, at, {
    client: createPlatformClient({ baseUrl: STUB_BASE_URL, fetchImpl: stub.fetch }),
    key: extra.key ?? TEST_KEY,
    imageBaseUrl: extra.imageBaseUrl ?? PUBLIC_BASE_URL,
  });
}

/** The one row a connected workspace has: encrypted token, future expiry. */
export async function connectLink(
  db: Db,
  options: { at?: Date; expiresAt?: Date; state?: 'connected' | 'needs_reauthorisation' | 'not_connected'; accountRef?: string } = {},
): Promise<string> {
  const at = options.at ?? NOW;
  const encrypted = encryptToken(TEST_TOKEN, TEST_KEY);
  if (!encrypted.ok) throw new Error('the fixture token could not be encrypted');
  const state = options.state ?? 'connected';
  const [row] = await db
    .insert(accountLinks)
    .values({
      platform: 'instagram',
      accountRef: options.accountRef ?? 'ig-account-1',
      displayName: 'the.owner',
      tokenCiphertext: state === 'not_connected' ? null : encrypted.value,
      tokenExpiresAt: state === 'not_connected' ? null : (options.expiresAt ?? new Date(at.getTime() + 30 * DAY)),
      state,
      createdAt: at,
      updatedAt: at,
    })
    .returning({ accountLinkId: accountLinks.accountLinkId });
  return row!.accountLinkId;
}

export type PublishFixture = {
  queueItemId: string;
  decisionId: string;
  attemptId: string;
  item: {
    queueItemId: string;
    kind: 'post' | 'reply' | 'listing' | 'link';
    body: string;
    hashtags: string[];
    imageRef?: string;
    commentRef?: string;
    decisionId: string;
    buyUrl?: string;
    listing?: { caption: string };
  };
};

/**
 * An item exactly as u1 hands it over: approved, schedule consumed, attempt open.
 * `body` is what the approve decision stored, so BR2.1's comparison passes unless
 * a test deliberately changes one side.
 */
export async function approvedItem(
  db: Db,
  options: {
    kind?: 'post' | 'reply' | 'listing' | 'link';
    body?: string;
    approvedBody?: string;
    hashtags?: string[];
    imageRef?: string;
    commentRef?: string;
    buyUrl?: string;
    caption?: string;
    at?: Date;
  } = {},
): Promise<PublishFixture> {
  const at = options.at ?? NOW;
  const kind = options.kind ?? 'post';
  const body = options.body ?? 'Three invoices, one hour. #freelance';
  const listing =
    kind === 'listing'
      ? {
          format: 'pdf_guide' as const,
          title: 'The Friday Invoice Kit',
          price: 9900,
          brief: 'templates',
          body: 'the product body',
          caption: options.caption ?? `The invoice kit I use every Friday. ${options.buyUrl ?? 'https://shop.example.test/kit'}`,
        }
      : null;

  const [itemRow] = await db
    .insert(queueItems)
    .values({
      kind,
      state: 'publishing',
      scheduleConsumed: true,
      scheduledFor: new Date(at.getTime() - 60_000),
      body,
      hashtags: options.hashtags ?? [],
      imageRef: options.imageRef ?? null,
      commentRef: options.commentRef ?? null,
      claims: [],
      listing,
    })
    .returning({ queueItemId: queueItems.queueItemId });
  const queueItemId = itemRow!.queueItemId;

  const [decisionRow] = await db
    .insert(decisions)
    .values({
      queueItemId,
      action: 'approve',
      body: options.approvedBody ?? body,
      scheduledFor: new Date(at.getTime() - 60_000),
      decidedAt: new Date(at.getTime() - 120_000),
      actor: 'owner',
    })
    .returning({ decisionId: decisions.decisionId });

  const [attemptRow] = await db
    .insert(attempts)
    .values({ queueItemId, startedAt: at, state: 'open' })
    .returning({ attemptId: attempts.attemptId });

  return {
    queueItemId,
    decisionId: decisionRow!.decisionId,
    attemptId: attemptRow!.attemptId,
    item: {
      queueItemId,
      kind,
      body,
      hashtags: options.hashtags ?? [],
      decisionId: decisionRow!.decisionId,
      ...(options.imageRef === undefined ? {} : { imageRef: options.imageRef }),
      ...(options.commentRef === undefined ? {} : { commentRef: options.commentRef }),
      ...(kind === 'listing'
        ? {
            buyUrl: options.buyUrl ?? 'https://shop.example.test/kit',
            listing: { caption: options.caption ?? `The invoice kit I use every Friday. ${options.buyUrl ?? 'https://shop.example.test/kit'}` },
          }
        : {}),
    },
  };
}

/** A platform comment row in u1's table, so a reply has something to answer. */
export async function aComment(db: Db, platformCommentId = 'ig-comment-42'): Promise<string> {
  const [row] = await db
    .insert(comments)
    .values({
      eventId: `fixture-${platformCommentId}`,
      platformCommentId,
      postRef: 'post-12',
      author: '@rhea.builds',
      body: 'How do I price a first retainer?',
      seenAt: NOW,
    })
    .returning({ commentId: comments.commentId });
  return row!.commentId;
}

/** The payload u1's clock passes: `{attemptId, item, at}`. */
export function jobPayload(fixture: PublishFixture, at: Date = NOW): Record<string, unknown> {
  return { attemptId: fixture.attemptId, item: fixture.item, at: at.toISOString() };
}
