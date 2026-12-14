/**
 * The connection's three words and the token's lifecycle (u2-voice, BR1.2, §6).
 *
 * The vocabulary is exactly `not connected`, `connected` and `needs
 * re-authorisation`. Nothing else exists, because a fourth word would be a fourth
 * thing the owner has to learn about the one part of the app that can post for
 * them.
 *
 * A token is verified with one read call before it is stored; a token that fails
 * verification stores nothing new. The token never comes back out of this module:
 * `connect` and `verify` take it, `readConnection` returns state, handle and
 * expiry only (BR5.2).
 */

import type { AccountLinkRow, ConnectionCheckRow } from '../../db/schema';
import { failWith, ok, type Result } from '../../shared/result';
import { append } from '../chronicle/append';
import { logger } from '../../shared/logger';
import {
  decryptToken,
  encryptToken,
  expiryFrom,
  hasExpired,
  looksLikeToken,
  normalizeToken,
  scrubSecret,
  verifyToken,
} from './platform/credentials';
import {
  clearCredentials,
  getAccountLink,
  latestConnectionCheck,
  recentConnectionChecks,
  recordConnectionCheck,
  saveConnection,
  setAccountState,
} from './store';
import type { VoiceContext } from './publish';

export type ConnectionStateWord = 'not_connected' | 'connected' | 'needs_reauthorisation';

export const STATE_WORDS: Record<ConnectionStateWord, string> = {
  not_connected: 'Not connected',
  connected: 'Connected',
  needs_reauthorisation: 'Needs re-authorisation',
};

/** One plain sentence per state, saying what it means for publishing (§7). */
export const STATE_SENTENCES: Record<ConnectionStateWord, string> = {
  not_connected: 'Nothing will post until you connect Instagram.',
  connected: 'Approved items will post to Instagram at their time.',
  needs_reauthorisation: 'Instagram needs you to reconnect. Nothing will post until you do.',
};

export type ConnectionView = {
  state: ConnectionStateWord;
  word: string;
  sentence: string;
  accountRef: string | null;
  displayName: string | null;
  tokenExpiresAt: Date | null;
  newestCheck: { outcome: ConnectionCheckRow['outcome']; detail: string | null; checkedAt: Date } | null;
};

/**
 * BR1.2, the whole rule in one place: an unknown state and an expired token both
 * read as `needs re-authorisation`, never as `connected`.
 */
export function stateOf(link: AccountLinkRow | null, now: Date): ConnectionStateWord {
  if (!link) return 'not_connected';
  if (link.state === 'not_connected') return 'not_connected';
  if (link.state === 'needs_reauthorisation') return 'needs_reauthorisation';
  if (link.tokenCiphertext === null) return 'needs_reauthorisation';
  if (hasExpired(link.tokenExpiresAt, now)) return 'needs_reauthorisation';
  return 'connected';
}

export function viewOf(
  link: AccountLinkRow | null,
  newestCheck: ConnectionCheckRow | null,
  now: Date,
): ConnectionView {
  const state = stateOf(link, now);
  return {
    state,
    word: STATE_WORDS[state],
    sentence: STATE_SENTENCES[state],
    accountRef: link?.accountRef ?? null,
    displayName: link?.displayName ?? null,
    tokenExpiresAt: state === 'connected' ? (link?.tokenExpiresAt ?? null) : null,
    newestCheck:
      newestCheck === null
        ? null
        : { outcome: newestCheck.outcome, detail: newestCheck.detail, checkedAt: newestCheck.checkedAt },
  };
}

/** What the screens need: the database and the clock. No platform client is built for a read. */
export type ConnectionReadContext = { db: VoiceContext['db']; now: Date };

/** A read plus the key material, for the one function that decrypts (S18). */
export type ConnectionTokenContext = ConnectionReadContext & { key: string };

/** What the screen and the site-wide banner read. Never the token. */
export async function readConnection(ctx: ConnectionReadContext): Promise<Result<ConnectionView>> {
  const link = await getAccountLink(ctx.db);
  if (!link.ok) return link;
  if (link.value === null) return ok(viewOf(null, null, ctx.now));

  const check = await latestConnectionCheck(ctx.db, link.value.accountLinkId);
  if (!check.ok) return check;
  return ok(viewOf(link.value, check.value, ctx.now));
}

export async function connectionHistory(
  ctx: ConnectionReadContext,
  limit = 5,
): Promise<Result<ConnectionCheckRow[]>> {
  const link = await getAccountLink(ctx.db);
  if (!link.ok) return link;
  if (link.value === null) return ok([]);
  return recentConnectionChecks(ctx.db, link.value.accountLinkId, limit);
}

export type ConnectResult = {
  state: 'connected';
  word: string;
  accountRef: string;
  displayName: string | null;
  tokenExpiresAt: Date;
};

/**
 * Connect and re-authorise are the same action (§6): verify, encrypt, store. A
 * failed verification writes nothing on a first connect; on an existing
 * connection it raises `needs re-authorisation`, because the token the app holds
 * has just been shown not to work.
 */
export async function connect(ctx: VoiceContext, input: { rawToken: string }): Promise<Result<ConnectResult>> {
  if (!looksLikeToken(input.rawToken)) {
    return failWith('INVALID_INPUT', "That doesn't look like an access token.");
  }

  const token = normalizeToken(input.rawToken);
  const identity = await verifyToken(ctx.client, token);
  if (!identity.ok) {
    logger.warn('platform.token.verify.failed', {
      message: scrubSecret(identity.error.message, token),
      code: identity.error.code,
    });
    const existing = await getAccountLink(ctx.db);
    if (existing.ok && existing.value !== null) {
      await markNeedsReauthorisation(ctx, {
        outcome: identity.error.code === 'TOKEN_REJECTED' ? 'revoked' : 'unreachable',
        detail: scrubSecret(identity.error.message, token),
      });
    }
    return identity;
  }

  const encrypted = encryptToken(token, ctx.key);
  if (!encrypted.ok) return encrypted;

  const expiresAt = expiryFrom(identity.value.expiresAt, ctx.now);
  const saved = await saveConnection(ctx.db, {
    accountRef: scrubSecret(identity.value.accountRef, token),
    displayName: identity.value.displayName === undefined ? undefined : scrubSecret(identity.value.displayName, token),
    tokenCiphertext: encrypted.value,
    tokenExpiresAt: expiresAt,
    now: ctx.now,
  });
  if (!saved.ok) return saved;

  await recordConnectionCheck(ctx.db, {
    accountLinkId: saved.value.accountLinkId,
    outcome: 'ok',
    checkedAt: ctx.now,
  });
  await append(ctx.db, {
    at: ctx.now,
    actor: 'owner',
    action: 'connection_connected',
    reason:
      identity.value.displayName === undefined
        ? 'Instagram is connected.'
        : `Instagram is connected again as ${identity.value.displayName}.`,
  });
  logger.info('platform.connection.changed', { from: 'unknown', to: 'connected', outcome: 'ok' });

  return ok({
    state: 'connected',
    word: STATE_WORDS.connected,
    accountRef: identity.value.accountRef,
    displayName: identity.value.displayName ?? null,
    tokenExpiresAt: expiresAt,
  });
}

/**
 * Disconnect destroys the token and its expiry; the queue and the history are
 * untouched, and no platform call is made. The chronicle records it (§6).
 */
export async function disconnect(
  ctx: ConnectionReadContext,
): Promise<Result<{ state: 'not_connected'; word: string }>> {
  const link = await getAccountLink(ctx.db);
  if (!link.ok) return link;
  if (link.value === null) return ok({ state: 'not_connected', word: STATE_WORDS.not_connected });

  const cleared = await clearCredentials(ctx.db, { accountLinkId: link.value.accountLinkId, now: ctx.now });
  if (!cleared.ok) return cleared;

  await append(ctx.db, {
    at: ctx.now,
    actor: 'owner',
    action: 'connection_disconnected',
    reason: 'Instagram was disconnected. Nothing will post until you connect again.',
  });
  logger.info('platform.connection.changed', { from: link.value.state, to: 'not_connected' });
  return ok({ state: 'not_connected', word: STATE_WORDS.not_connected });
}

/**
 * The token the platform refuses is not retried: retrying a dead token is how
 * accounts get locked (security-design §5). The state, the check and one
 * activity line are written instead.
 */
export async function markNeedsReauthorisation(
  ctx: ConnectionReadContext,
  input: { outcome: ConnectionCheckRow['outcome']; detail?: string },
): Promise<Result<{ changed: boolean }>> {
  const link = await getAccountLink(ctx.db);
  if (!link.ok) return link;
  if (link.value === null) return ok({ changed: false });

  await setAccountState(ctx.db, {
    accountLinkId: link.value.accountLinkId,
    state: 'needs_reauthorisation',
    now: ctx.now,
  });
  await recordConnectionCheck(ctx.db, {
    accountLinkId: link.value.accountLinkId,
    outcome: input.outcome,
    ...(input.detail === undefined ? {} : { detail: input.detail }),
    checkedAt: ctx.now,
  });
  await append(ctx.db, {
    at: ctx.now,
    actor: 'system',
    action: 'connection_lost',
    reason: STATE_SENTENCES.needs_reauthorisation,
  });
  logger.warn('platform.connection.changed', {
    from: link.value.state,
    to: 'needs_reauthorisation',
    outcome: input.outcome,
  });
  return ok({ changed: true });
}

/**
 * The saved token, decrypted in memory for one call. A row that cannot be read
 * becomes `needs re-authorisation` with the designed sentence — never a fallback
 * to an unencrypted copy, because none exists (security-design §5).
 */
export async function tokenFor(
  ctx: ConnectionTokenContext,
  link: AccountLinkRow,
): Promise<Result<string>> {
  if (link.tokenCiphertext === null) {
    await markNeedsReauthorisation(ctx, { outcome: 'expired', detail: 'No token is stored.' });
    return failWith('NOT_CONNECTED', "the Instagram connection isn't ready");
  }
  const decrypted = decryptToken(link.tokenCiphertext, ctx.key);
  if (!decrypted.ok) {
    await markNeedsReauthorisation(ctx, {
      outcome: 'expired',
      detail: 'The saved connection could not be read.',
    });
    return decrypted;
  }
  return decrypted;
}
