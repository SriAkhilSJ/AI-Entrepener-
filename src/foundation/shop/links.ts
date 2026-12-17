/**
 * `/go/<token>` — the public address a post carries (u4-shop, BR3.1, BR4.4).
 *
 * Two things happen here and nothing else: the token is looked up, and one
 * click-out is recorded. What the browser is sent to is **always a value this
 * unit stored** — a buy page on our own host, or the affiliate target saved at
 * listing time. There is no code path that reads a URL from the request, which
 * is what makes `?url=https://evil.example` a no-op rather than a redirect.
 *
 * A click is attention, never money: the click-out row is written, a
 * `kind: click_out` fact goes to u1's fold (M5 counts it and never revenue), and
 * **no sale, no delivery and no money fact is created**. BR3.1's "never a money
 * fact" is read as "never a sale fact" — C7 explicitly defines `click_out`, and
 * u3's weekly read counts clicks from it.
 */

import { randomBytes } from 'node:crypto';
import type { Db, Tx } from '../../db/client';
import { publishSaleFact } from '../facts/write';
import { failWith, ok, type Result } from '../../shared/result';
import { logger } from '../../shared/logger';
import { optionalEnv } from '../../shared/env';
import { insertClickOut, insertLinkToken, latestClickOutForToken, linkTokenByToken, linkTokenForItem } from './store';

type Handle = Db | Tx;

/** 128 bits of CSPRNG, base64url — the same rule the delivery token follows. */
export function newLinkToken(): string {
  return randomBytes(16).toString('base64url');
}

export function appOrigin(): string {
  return optionalEnv('APP_ORIGIN', 'http://127.0.0.1:3000');
}

/** The address the caption carries. Built from our own origin, never from a request. */
export function buyUrlFor(token: string): string {
  return `${appOrigin()}/go/${token}`;
}

/**
 * The buy token for a listing: the one u3 recorded at draft time if it is there,
 * otherwise one made now. BR4.4 wants it before the caption is written; this is
 * the honest fallback for a listing approved before that wiring existed.
 */
export async function ensureBuyToken(
  db: Handle,
  queueItemId: string,
): Promise<Result<{ token: string; buyUrl: string; created: boolean }>> {
  const existing = await linkTokenForItem(db, queueItemId, 'buy');
  if (!existing.ok) return existing;
  if (existing.value !== null) {
    return ok({ token: existing.value.token, buyUrl: buyUrlFor(existing.value.token), created: false });
  }

  const token = newLinkToken();
  const inserted = await insertLinkToken(db, { token, kind: 'buy', queueItemId });
  if (!inserted.ok) return inserted;
  return ok({ token, buyUrl: buyUrlFor(token), created: true });
}

/** u3's path: an affiliate token with the https destination stored at draft time. */
export async function recordAffiliateLink(
  db: Handle,
  input: { queueItemId?: string | null; targetUrl: string; platform: string },
): Promise<Result<{ token: string; goUrl: string }>> {
  let url: URL;
  try {
    url = new URL(input.targetUrl);
  } catch {
    return failWith('INVALID_INPUT', 'That affiliate address is not a link.');
  }
  if (url.protocol !== 'https:') {
    return failWith('INVALID_INPUT', 'An affiliate address must be https.');
  }
  if (input.platform.trim() === '') {
    return failWith('INVALID_INPUT', 'An affiliate link must name the platform that pays.');
  }

  const token = newLinkToken();
  const inserted = await insertLinkToken(db, {
    token,
    kind: 'affiliate',
    queueItemId: input.queueItemId ?? null,
    targetUrl: url.toString(),
    platform: input.platform,
  });
  if (!inserted.ok) return inserted;
  return ok({ token, goUrl: `${appOrigin()}/go/${token}` });
}

export type LinkResolution = {
  token: string;
  kind: 'buy' | 'affiliate';
  queueItemId: string | null;
  /** Where the click is attributed: the post, or the listing until a post exists. */
  postRef: string | null;
  platform: string | null;
  /**
   * The **stored** target: our own buy page as a path, or the affiliate's https
   * address. Never anything from the request.
   */
  targetUrl: string;
};

/**
 * What a token points at, or `null` when it points at nothing this unit made.
 * The caller records the click-out with exactly this result; nothing about the
 * resolution is taken from the request.
 */
export async function resolveToken(db: Handle, token: string): Promise<Result<LinkResolution | null>> {
  const row = await linkTokenByToken(db, token);
  if (!row.ok) return row;
  if (row.value === null) return ok(null);

  const link = row.value;
  if (link.kind === 'affiliate') {
    if (link.targetUrl === null || !link.targetUrl.startsWith('https://')) return ok(null);
    return ok({
      token: link.token,
      kind: 'affiliate',
      queueItemId: link.queueItemId,
      postRef: link.queueItemId,
      platform: link.platform,
      targetUrl: link.targetUrl,
    });
  }

  return ok({
    token: link.token,
    kind: 'buy',
    queueItemId: link.queueItemId,
    postRef: link.queueItemId,
    platform: 'own',
    targetUrl: `/buy/${link.token}`,
  });
}

export type OpenResult = {
  clickOutId: string;
  /** The stored destination, https or our own absolute path. */
  redirectTo: string;
  kind: 'buy' | 'affiliate';
};

/**
 * One visit to `/go/<token>`: resolve, record one click-out, hand back the stored
 * destination. The caller redirects; it never builds a URL of its own.
 */
export async function openLink(
  db: Db,
  input: { token: string; at: Date; origin?: string },
): Promise<Result<OpenResult>> {
  const resolved = await resolveToken(db, input.token);
  if (!resolved.ok) return resolved;
  if (resolved.value === null) {
    return failWith('NOT_FOUND', 'That link isn’t one I recognise.');
  }

  const link = resolved.value;
  const origin = input.origin ?? appOrigin();
  // The stored target is what is recorded; the absolute form is composed here for
  // the browser. A request still cannot supply either one.
  const redirectTo = link.targetUrl.startsWith('/') ? `${origin}${link.targetUrl}` : link.targetUrl;

  const click = await insertClickOut(db, {
    linkToken: link.token,
    postRef: link.postRef,
    platform: link.platform,
    targetUrl: link.targetUrl,
    clickedAt: input.at,
  });
  if (!click.ok) return click;

  // C7's click-out kind: counted as attention, never as revenue (M5).
  const fact = await publishSaleFact(db, {
    eventId: `click:${click.value.clickOutId}`,
    kind: 'click_out',
    postRef: link.postRef ?? link.token,
    platform: link.platform ?? 'own',
    amount: 0,
    at: input.at,
  });
  if (!fact.ok) {
    // The click is recorded either way; a fact that cannot be written is one log
    // line, never a failure the buyer sees.
    logger.warn('shop.click_out.fact_failed', { code: fact.error.code });
  }

  logger.info('shop.click_out', { kind: link.kind, token: link.token });
  return ok({ clickOutId: click.value.clickOutId, redirectTo, kind: link.kind });
}

/** BR4.2: the post a payment came through, if a click-out recorded one. */
export async function postRefForToken(db: Handle, token: string): Promise<Result<string | null>> {
  const click = await latestClickOutForToken(db, token);
  if (!click.ok) return click;
  return ok(click.value?.postRef ?? null);
}
