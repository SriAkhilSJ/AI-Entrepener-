/**
 * The platform client (u2-voice): one `fetch`, twenty seconds, no redirects, and
 * every answer mapped to one plain sentence.
 *
 * Three rules are mechanical here, not conventions:
 *
 *   1. **A live call cannot be constructed by accident.** Passing no base URL, or
 *      the real host, throws unless `INSTAGRAM_LIVE=1`. Every test passes a stub,
 *      so a test that forgets one fails instead of posting.
 *   2. **The token travels in a header, never in a URL.** A URL that would carry
 *      it is refused before `fetch` is called (S20).
 *   3. **A redirect is never followed.** `redirect: 'manual'` on every call, and a
 *      3xx is a failure — for the API and, especially, for the image link (S25).
 *
 * This module knows nothing about queue items, approvals or the connection state;
 * it turns HTTP into `Result` and stops (logical-components.md).
 */

import { z } from 'zod';
import { failWith, ok, type Failure, type Result } from '../../../shared/result';
import {
  commentsResponseSchema,
  containerSchema,
  countsFromInsights,
  insightsResponseSchema,
  pagesSchema,
  platformErrorSchema,
  plainPlatformSentence,
  publishedSchema,
  tokenIdentitySchema,
  type InsightCounts,
  type PlatformComment,
} from './shapes';
import { scrubSecret } from './credentials';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Where the Graph lives. Two setups exist:
 *  - `graph.facebook.com` (Facebook Login / Unified Login): the token is a user
 *    token, and the Instagram account is reached through its Page.
 *  - `graph.instagram.com` (Instagram Login): the token *is* the account.
 * A new Meta app uses the first, so it is the default; the env can point at
 * either.
 */
export const LIVE_BASE_URL = (process.env.INSTAGRAM_GRAPH_BASE_URL ?? 'https://graph.facebook.com/v21.0').replace(
  /\/$/,
  '',
);

export function isFacebookGraph(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname.toLowerCase().endsWith('graph.facebook.com');
  } catch {
    return false;
  }
}
export const CALL_TIMEOUT_MS = 20_000;
export const IMAGE_TIMEOUT_MS = 3_000;

/**
 * Thrown when code tries to build a client that could reach Instagram. The build
 * treats this as a defect: a test that reaches the platform is a test that posts.
 */
export class LiveCallRefused extends Error {
  constructor(message = 'Refusing to build a live Instagram client. Pass a stub base URL, or set INSTAGRAM_LIVE=1 for the real app.') {
    super(message);
    this.name = 'LiveCallRefused';
  }
}

const BLOCKED_HOST_PATTERNS = [
  /^localhost$/,
  /\.localhost$/,
  /^127\./,
  /^0\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /^\[?::1\]?$/,
  /^\[?fc[0-9a-f]{2}:/,
  /^\[?fd[0-9a-f]{2}:/,
  /^\[?fe80:/,
];

export function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return BLOCKED_HOST_PATTERNS.some((pattern) => pattern.test(host));
}

/**
 * The image link the platform will fetch (S24, S25): built from our own
 * `imageRef` and the configured public base, parsed, and refused unless it is
 * https on the public bucket's own host.
 */
export function assertFetchableImageUrl(raw: string, publicBaseUrl: string): Result<URL> {
  let url: URL;
  let base: URL;
  try {
    url = new URL(raw);
    base = new URL(publicBaseUrl);
  } catch {
    return failWith('IMAGE_URL_INVALID', "the image isn't reachable");
  }

  if (url.protocol !== 'https:') return failWith('IMAGE_URL_INVALID', "the image isn't reachable");
  if (url.username !== '' || url.password !== '') return failWith('IMAGE_URL_INVALID', "the image isn't reachable");
  if (isBlockedHost(url.hostname)) return failWith('IMAGE_URL_BLOCKED', "the image isn't reachable");
  if (url.port !== '' && url.port !== '443') return failWith('IMAGE_URL_BLOCKED', "the image isn't reachable");
  if (url.hostname.toLowerCase() !== base.hostname.toLowerCase()) {
    return failWith('IMAGE_URL_BLOCKED', "the image isn't reachable");
  }
  return ok(url);
}

/** `r2://posts/ab.jpg`, `/posts/ab.jpg` and a full https URL all become one public URL. */
export function imageUrlFor(imageRef: string, publicBaseUrl: string): Result<string> {
  const base = publicBaseUrl.replace(/\/+$/, '');
  if (/^https?:\/\//i.test(imageRef)) {
    const checked = assertFetchableImageUrl(imageRef, publicBaseUrl);
    return checked.ok ? ok(checked.value.toString()) : checked;
  }
  const objectPath = imageRef.replace(/^r2:\/\//i, '').replace(/^\/+/, '');
  if (objectPath === '') return failWith('IMAGE_URL_INVALID', "the image isn't reachable");
  const built = `${base}/${objectPath}`;
  const checked = assertFetchableImageUrl(built, publicBaseUrl);
  return checked.ok ? ok(checked.value.toString()) : checked;
}

export type PlatformClient = {
  verifyToken(input: { token: string }): Promise<Result<{ accountRef: string; displayName?: string; expiresAt?: Date }>>;
  createMediaContainer(input: {
    token: string;
    accountRef: string;
    caption: string;
    imageUrl?: string;
  }): Promise<Result<{ containerId: string }>>;
  publishContainer(input: { token: string; accountRef: string; containerId: string }): Promise<Result<{ platformPostId: string }>>;
  replyToComment(input: {
    token: string;
    commentId: string;
    message: string;
  }): Promise<Result<{ platformCommentId: string }>>;
  readComments(input: {
    token: string;
    accountRef: string;
    since: Date | null;
  }): Promise<Result<{ comments: PlatformComment[] }>>;
  readPostInsights(input: { token: string; postRef: string }): Promise<Result<InsightCounts>>;
  headImage(input: { url: string }): Promise<Result<{ reachable: true }>>;
};

export type PlatformClientOptions = {
  /** Required in tests: the stub's base URL. Omitted = the real host, which refuses unless INSTAGRAM_LIVE=1. */
  baseUrl?: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  imageTimeoutMs?: number;
};

function assertNoLiveCall(baseUrl: string): void {
  let host: string;
  try {
    host = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    throw new LiveCallRefused(`"${baseUrl}" is not a URL, so no client can be built from it.`);
  }
  if (host === 'graph.instagram.com' || host.endsWith('graph.facebook.com')) {
    if (process.env.INSTAGRAM_LIVE !== '1') throw new LiveCallRefused();
  }
}

function isTimeout(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name;
  return name === 'TimeoutError' || name === 'AbortError';
}

function networkFailure(error: unknown): Failure {
  if (isTimeout(error)) {
    return {
      code: 'PLATFORM_TIMEOUT',
      message: 'Instagram didn’t answer in time, so we cannot tell whether it posted.',
      retryable: false,
    };
  }
  return { code: 'PLATFORM_UNREACHABLE', message: 'waiting for the Instagram connection', retryable: false };
}

function statusFailure(status: number, sentence: string): Failure {
  if (status === 401) {
    return {
      code: 'TOKEN_REJECTED',
      message: 'Instagram refused the saved token. Paste a fresh one on the connection screen.',
      retryable: false,
    };
  }
  if (status === 404) {
    return { code: 'PLATFORM_NOT_FOUND', message: "Instagram couldn't find that item.", retryable: false };
  }
  if (status === 429) {
    return {
      code: 'PLATFORM_RATE_LIMITED',
      message: 'Instagram is limiting how often the app asks. It will try again later.',
      retryable: true,
    };
  }
  if (status >= 500) {
    return {
      code: 'PLATFORM_UNAVAILABLE',
      message: 'Instagram didn’t answer. Try again in a minute.',
      retryable: true,
    };
  }
  if (status >= 300 && status < 400) {
    return {
      code: 'PLATFORM_REDIRECT_REFUSED',
      message: 'Instagram answered with a redirect, which we never follow.',
      retryable: false,
    };
  }
  return { code: 'PLATFORM_REFUSED', message: sentence, retryable: false };
}

async function readErrorSentence(response: Response): Promise<string> {
  try {
    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return plainPlatformSentence(text, 'Instagram refused this.');
    }
    const shape = platformErrorSchema.safeParse(parsed);
    if (!shape.success) return 'Instagram refused this.';
    return plainPlatformSentence(shape.data.error?.message ?? shape.data.message, 'Instagram refused this.');
  } catch {
    return 'Instagram refused this.';
  }
}

export function createPlatformClient(options: PlatformClientOptions = {}): PlatformClient {
  const baseUrl = (options.baseUrl ?? LIVE_BASE_URL).replace(/\/+$/, '');
  assertNoLiveCall(baseUrl);

  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? CALL_TIMEOUT_MS;
  const imageTimeoutMs = options.imageTimeoutMs ?? IMAGE_TIMEOUT_MS;

  async function call<T>(
    path: string,
    request: {
      method: 'GET' | 'POST';
      token: string;
      query?: Record<string, string>;
      form?: Record<string, string>;
      schema: z.ZodType<T, z.ZodTypeDef, unknown>;
      timeoutMs?: number;
    },
  ): Promise<Result<T>> {
    const url = new URL(`${baseUrl}${path}`);
    for (const [key, value] of Object.entries(request.query ?? {})) url.searchParams.set(key, value);

    // S20: the token is a header, never a query parameter. If it would appear in
    // the URL at all, nothing is sent.
    if (url.toString().includes(request.token)) {
      return failWith('TOKEN_IN_URL', 'The connection cannot be used because the token would travel in a URL.');
    }

    const headers: Record<string, string> = { authorization: `Bearer ${request.token}` };
    let body: string | undefined;
    if (request.form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(request.form).toString();
    }

    let response: Response;
    try {
      response = await fetchImpl(url.toString(), {
        method: request.method,
        headers,
        ...(body === undefined ? {} : { body }),
        redirect: 'manual',
        signal: AbortSignal.timeout(request.timeoutMs ?? timeoutMs),
      });
    } catch (error) {
      return { ok: false, error: networkFailure(error) };
    }

    if (response.status >= 300 && response.status < 400) {
      return { ok: false, error: statusFailure(response.status, 'Instagram answered with a redirect.') };
    }

    if (!response.ok) {
      // The platform's own sentence, with the token cut out of it: an echoed
      // credential is exactly how a secret reaches a log line (S7, BR5.2).
      const sentence = scrubSecret(await readErrorSentence(response), request.token);
      return { ok: false, error: statusFailure(response.status, sentence) };
    }

    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      return failWith('PLATFORM_BAD_RESPONSE', "Instagram's answer did not look right.");
    }
    const shape = request.schema.safeParse(parsed);
    if (!shape.success) return failWith('PLATFORM_BAD_RESPONSE', "Instagram's answer did not look right.");
    return ok(shape.data);
  }

  return {
    async verifyToken({ token }) {
      // Facebook Login: the token belongs to a person, and the account we publish
      // as is the Instagram business account on their Page.
      if (isFacebookGraph(baseUrl)) {
        const pages = await call('/me/accounts', {
          method: 'GET',
          token,
          query: { fields: 'name,instagram_business_account' },
          schema: pagesSchema,
        });
        if (!pages.ok) return pages;
        const page = pages.value.data.find((p) => p.instagram_business_account !== undefined);
        if (page?.instagram_business_account === undefined) {
          return failWith(
            'TOKEN_REJECTED',
            'This token has no Instagram business account behind it. Connect the Instagram account to a Facebook Page, then make a new token.',
          );
        }
        return ok({
          accountRef: page.instagram_business_account.id,
          ...(page.name === undefined ? {} : { displayName: page.name }),
        });
      }

      const result = await call('/me', {
        method: 'GET',
        token,
        query: { fields: 'id,username,expires_at' },
        schema: tokenIdentitySchema,
      });
      if (!result.ok) return result;

      let expiresAt: Date | undefined;
      const raw = result.value.expires_at;
      if (typeof raw === 'number' && Number.isFinite(raw)) expiresAt = new Date(raw * 1000);
      if (typeof raw === 'string' && raw.trim() !== '') {
        const asNumber = Number.parseInt(raw, 10);
        const parsed = Number.isFinite(asNumber) && `${asNumber}` === raw.trim() ? new Date(asNumber * 1000) : new Date(raw);
        if (!Number.isNaN(parsed.getTime())) expiresAt = parsed;
      }

      return ok({
        accountRef: result.value.id,
        ...(result.value.username === undefined ? {} : { displayName: result.value.username }),
        ...(expiresAt === undefined ? {} : { expiresAt }),
      });
    },

    async createMediaContainer({ token, accountRef, caption, imageUrl }) {
      const result = await call(`/${encodeURIComponent(accountRef)}/media`, {
        method: 'POST',
        token,
        form: { caption, ...(imageUrl === undefined ? {} : { image_url: imageUrl }) },
        schema: containerSchema,
      });
      return result.ok ? ok({ containerId: result.value.id }) : result;
    },

    async publishContainer({ token, accountRef, containerId }) {
      const result = await call(`/${encodeURIComponent(accountRef)}/media_publish`, {
        method: 'POST',
        token,
        form: { creation_id: containerId },
        schema: publishedSchema,
      });
      return result.ok ? ok({ platformPostId: result.value.id }) : result;
    },

    async replyToComment({ token, commentId, message }) {
      const result = await call(`/${encodeURIComponent(commentId)}/replies`, {
        method: 'POST',
        token,
        form: { message },
        schema: publishedSchema,
      });
      return result.ok ? ok({ platformCommentId: result.value.id }) : result;
    },

    async readComments({ token, accountRef, since }) {
      const result = await call(`/${encodeURIComponent(accountRef)}/comments`, {
        method: 'GET',
        token,
        query: since === null ? { limit: '100' } : { since: since.toISOString(), limit: '100' },
        schema: commentsResponseSchema,
      });
      return result.ok ? ok({ comments: result.value.data }) : result;
    },

    async readPostInsights({ token, postRef }) {
      const result = await call(`/${encodeURIComponent(postRef)}/insights`, {
        method: 'GET',
        token,
        query: { metric: 'impressions,like_count,comments_count,follows,saves,clicks' },
        schema: insightsResponseSchema,
      });
      return result.ok ? ok(countsFromInsights(result.value)) : result;
    },

    async headImage({ url }) {
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: 'HEAD',
          redirect: 'manual',
          signal: AbortSignal.timeout(imageTimeoutMs),
        });
      } catch {
        return failWith('IMAGE_UNREACHABLE', "the image isn't reachable");
      }
      if (response.status >= 300 && response.status < 400) {
        return failWith('IMAGE_REDIRECT_REFUSED', "the image isn't reachable");
      }
      if (response.status !== 200) {
        return failWith('IMAGE_UNREACHABLE', "the image isn't reachable");
      }
      return ok({ reachable: true as const });
    },
  };
}
