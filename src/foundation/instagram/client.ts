/**
 * C10 InstagramClient (outbound + explicit reconciliation reads).
 *
 * Instagram receives no provider idempotency key or custom metadata. The local
 * operation marker is a log/audit correlation id only. Tests use the stub seam
 * and never call the live API.
 */

import { createHash } from 'node:crypto';
import type { Authorization } from '../content/approvalGate';
import type { PublishInput } from '../../shared/contracts/v1';

export type InstagramClientErrorCode =
  | 'RATE_LIMITED'
  | 'TOKEN_REVOKED'
  | 'PROVIDER_ERROR'
  | 'TIMEOUT'
  | 'RECONCILIATION_UNAVAILABLE'
  | 'UNKNOWN_OUTCOME';

export class InstagramClientError extends Error {
  readonly code: InstagramClientErrorCode;
  readonly retryable: boolean;
  readonly retryAfterSeconds?: number;
  readonly status?: number;

  constructor(
    code: InstagramClientErrorCode,
    message?: string,
    details: { retryable?: boolean; retryAfterSeconds?: number; status?: number } = {},
  ) {
    super(message ?? code);
    this.name = 'InstagramClientError';
    this.code = code;
    this.retryable = details.retryable ?? code !== 'TOKEN_REVOKED';
    this.retryAfterSeconds = details.retryAfterSeconds;
    this.status = details.status;
  }
}

export type RecentMediaItem = {
  providerMediaId: string;
  caption: string | null;
  mediaType: 'IMAGE' | 'CAROUSEL_ALBUM' | 'VIDEO';
  mediaProductType?: string | null;
  permalink: string | null;
  timestamp: string;
};

export type RecentMediaPage = {
  items: RecentMediaItem[];
  nextCursor: string | null;
  complete: boolean;
};

export type RecentMessageItem = {
  providerMessageId: string;
  conversationRef: string;
  fromRef: string;
  toRef: string;
  text: string | null;
  createdAt: string;
};

export type RecentMessagePage = {
  items: RecentMessageItem[];
  nextCursor: string | null;
  complete: boolean;
};

export type InsightRow = {
  level: 'account' | 'media';
  publicationId?: string | null;
  providerObjectId?: string | null;
  source: 'instagram_native_insight' | 'instagram_story_link_click';
  metrics: Record<string, number>;
  windowStart: string;
  windowEnd: string;
  fetchedAt?: string;
};

export type CommentRow = {
  providerCommentId: string;
  providerMediaId?: string | null;
  authorRef: string;
  text: string;
  kind: 'comment' | 'mention';
  postedAt: string;
};

export interface InstagramClient {
  publish(
    projectId: string,
    content: PublishInput,
    auth: Authorization,
    operationRef: string,
  ): Promise<{ publicationId: string; permalink: string }>;
  fetchInsights(projectId: string, since: string): Promise<InsightRow[]>;
  fetchComments(projectId: string, since: string): Promise<CommentRow[]>;
  sendDm(
    projectId: string,
    to: string,
    text: string,
    auth: Authorization,
    operationRef: string,
  ): Promise<{ messageId: string }>;
  /** Provider recent media: max 50/page, no guarantee new post is visible. */
  listRecentMedia(
    projectId: string,
    since: string,
    until: string,
    after?: string,
  ): Promise<RecentMediaPage>;
  /** Provider recent messages: max 20/page (Meta exposes only 20 most recent). */
  listRecentMessages(
    projectId: string,
    conversationRef: string,
    since: string,
    until: string,
    after?: string,
  ): Promise<RecentMessagePage>;
}

export const RECENT_MEDIA_PAGE_LIMIT = 50;
export const RECENT_MESSAGE_PAGE_LIMIT = 20;
export const INSTAGRAM_TIMEOUT_MS = 30_000;

export function publicationOperationMarker(projectId: string, operationRef: string): string {
  return createHash('sha256')
    .update(`ig-publish-op:v1:${projectId}:${operationRef}`)
    .digest('hex')
    .slice(0, 24);
}

export function dmOperationMarker(projectId: string, operationRef: string): string {
  return createHash('sha256')
    .update(`ig-dm-op:v1:${projectId}:${operationRef}`)
    .digest('hex')
    .slice(0, 24);
}

export type InstagramAdapterConfig = {
  baseUrl?: string;
  apiVersion?: string;
  getToken: (projectId: string) => Promise<string>;
  getUserId?: (projectId: string) => Promise<string>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

/** Production adapter over built-in fetch. Tests never use this live. */
export function createInstagramClient(config: InstagramAdapterConfig): InstagramClient {
  const baseUrl = config.baseUrl ?? 'https://graph.facebook.com';
  const version = config.apiVersion ?? 'v21.0';
  const fetchImpl = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? INSTAGRAM_TIMEOUT_MS;

  async function requestJson<T>(
    projectId: string,
    path: string,
    init: RequestInit = {},
  ): Promise<T> {
    const token = await config.getToken(projectId);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const separator = path.includes('?') ? '&' : '?';
      const url = `${baseUrl}/${version}${path}${separator}access_token=${encodeURIComponent(token)}`;
      const response = await fetchImpl(url, { ...init, signal: controller.signal });
      const body = (await response.json().catch(() => ({}))) as {
        error?: { code?: number; message?: string; retry_after?: number };
      };
      if (!response.ok) {
        const err = body.error ?? {};
        if (response.status === 429 || err.code === 4 || err.code === 17 || err.code === 32) {
          throw new InstagramClientError('RATE_LIMITED', 'Instagram rate limited the request.', {
            status: response.status,
            retryAfterSeconds:
              typeof err.retry_after === 'number' && err.retry_after > 0 ? Math.ceil(err.retry_after) : 60,
          });
        }
        if (response.status === 401 || response.status === 403 || err.code === 190) {
          throw new InstagramClientError('TOKEN_REVOKED', 'Instagram token is invalid or revoked.', {
            status: response.status,
            retryable: false,
          });
        }
        if (response.status >= 500) {
          throw new InstagramClientError('UNKNOWN_OUTCOME', 'Instagram returned a server error.', {
            status: response.status,
          });
        }
        throw new InstagramClientError('PROVIDER_ERROR', err.message ?? 'Instagram refused the request.', {
          status: response.status,
          retryable: false,
        });
      }
      return body as T;
    } catch (error) {
      if (error instanceof InstagramClientError) throw error;
      if (error instanceof Error && (error.name === 'AbortError' || controller.signal.aborted)) {
        throw new InstagramClientError('TIMEOUT', 'Instagram call timed out.');
      }
      throw new InstagramClientError('UNKNOWN_OUTCOME', 'Instagram call outcome is unknown.');
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async publish(projectId, content, _auth, operationRef) {
      const userId = config.getUserId ? await config.getUserId(projectId) : 'me';
      const created = await requestJson<{ id?: string }>(projectId, `/${userId}/media`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        // Only approved content fields travel to the provider. operationRef is
        // kept local for audit/correlation and is never sent to Instagram.
        body: JSON.stringify({
          kind: content.kind,
          caption: content.caption,
          media: content.media,
          ...(content.firstComment === undefined ? {} : { firstComment: content.firstComment }),
          ...(content.locationId === undefined ? {} : { locationId: content.locationId }),
        }),
      });
      if (!created.id) throw new InstagramClientError('UNKNOWN_OUTCOME', 'No container id returned.');
      const published = await requestJson<{ id?: string }>(projectId, `/${userId}/media_publish`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ creation_id: created.id }),
      });
      if (!published.id) throw new InstagramClientError('UNKNOWN_OUTCOME', 'No publication id returned.');
      return { publicationId: published.id, permalink: `https://www.instagram.com/p/${published.id}/` };
    },
    async fetchInsights(projectId, since) {
      const userId = config.getUserId ? await config.getUserId(projectId) : 'me';
      const body = await requestJson<{ data?: InsightRow[] }>(
        projectId,
        `/${userId}/insights?since=${encodeURIComponent(since)}`,
      );
      return body.data ?? [];
    },
    async fetchComments(projectId, since) {
      const userId = config.getUserId ? await config.getUserId(projectId) : 'me';
      const body = await requestJson<{ data?: CommentRow[] }>(
        projectId,
        `/${userId}/comments?since=${encodeURIComponent(since)}`,
      );
      return body.data ?? [];
    },
    async sendDm(projectId, to, text, _auth, operationRef) {
      const userId = config.getUserId ? await config.getUserId(projectId) : 'me';
      const body = await requestJson<{ message_id?: string; id?: string }>(
        projectId,
        `/${userId}/messages`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          // No operation_ref / local correlation metadata is sent to Instagram.
          body: JSON.stringify({ recipient: { id: to }, message: { text } }),
        },
      );
      const id = body.message_id ?? body.id;
      if (!id) throw new InstagramClientError('UNKNOWN_OUTCOME', 'No message id returned.');
      return { messageId: id };
    },
    async listRecentMedia(projectId, since, until, after) {
      const userId = config.getUserId ? await config.getUserId(projectId) : 'me';
      const query = new URLSearchParams({
        fields: 'id,caption,media_type,media_product_type,permalink,timestamp',
        limit: String(RECENT_MEDIA_PAGE_LIMIT),
        since,
        until,
      });
      if (after) query.set('after', after);
      try {
        const body = await requestJson<{
          data?: Array<{
            id: string;
            caption?: string | null;
            media_type: 'IMAGE' | 'CAROUSEL_ALBUM' | 'VIDEO';
            media_product_type?: string | null;
            permalink?: string | null;
            timestamp: string;
          }>;
          paging?: { cursors?: { after?: string }; next?: string };
        }>(projectId, `/${userId}/media?${query.toString()}`);
        const items = (body.data ?? []).map((row) => ({
          providerMediaId: row.id,
          caption: row.caption ?? null,
          mediaType: row.media_type,
          mediaProductType: row.media_product_type ?? null,
          permalink: row.permalink ?? null,
          timestamp: row.timestamp,
        }));
        const hasNext = Boolean(body.paging?.next);
        const next = hasNext ? body.paging?.cursors?.after ?? null : null;
        // complete is true only when no further page is indicated. A next page
        // without a cursor is incomplete-and-unusable (callers treat as unavailable).
        return { items, nextCursor: next, complete: !hasNext };
      } catch (error) {
        if (error instanceof InstagramClientError && error.code === 'RATE_LIMITED') throw error;
        throw new InstagramClientError(
          'RECONCILIATION_UNAVAILABLE',
          'Recent media listing is unavailable or incomplete.',
        );
      }
    },
    async listRecentMessages(projectId, conversationRef, since, until, after) {
      const query = new URLSearchParams({
        fields: 'id,created_time,from,to,message',
        limit: String(RECENT_MESSAGE_PAGE_LIMIT),
        since,
        until,
      });
      if (after) query.set('after', after);
      try {
        const body = await requestJson<{
          data?: Array<{
            id: string;
            created_time: string;
            from?: { id?: string };
            to?: Array<{ id?: string }>;
            message?: string;
          }>;
          paging?: { cursors?: { after?: string }; next?: string };
        }>(
          projectId,
          `/${encodeURIComponent(conversationRef)}/messages?${query.toString()}`,
        );
        const items = (body.data ?? []).map((row) => ({
          providerMessageId: row.id,
          conversationRef,
          fromRef: row.from?.id ?? '',
          toRef: row.to?.[0]?.id ?? '',
          text: row.message ?? null,
          createdAt: row.created_time,
        }));
        const hasNext = Boolean(body.paging?.next);
        const next = hasNext ? body.paging?.cursors?.after ?? null : null;
        // Meta Instagram Messaging exposes only the 20 most recent messages in a
        // conversation. A full 20-item page is visibility-limited (not complete)
        // even when the provider indicates no further page.
        const visibilityLimited = items.length >= RECENT_MESSAGE_PAGE_LIMIT;
        return {
          items,
          nextCursor: next,
          complete: !hasNext && !visibilityLimited,
        };
      } catch (error) {
        if (error instanceof InstagramClientError && error.code === 'RATE_LIMITED') throw error;
        throw new InstagramClientError(
          'RECONCILIATION_UNAVAILABLE',
          'Recent message listing is unavailable or incomplete.',
        );
      }
    },
  };
}
