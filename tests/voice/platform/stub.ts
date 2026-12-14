/**
 * The recorded `fetch` (u2-voice). This file is the only thing that ever answers
 * an HTTP call in this unit's tests.
 *
 * A test hands it a route function; every call is recorded, so "exactly one
 * platform call" and "nothing was sent" are assertions about real data rather
 * than hopes about a mock. A route the test did not write answers 404, which is
 * how a test notices an unexpected call.
 *
 * The real host is never reachable from here: `createPlatformClient` throws if it
 * is asked for a live base URL, and every test passes `STUB_BASE_URL`.
 */

import type { FetchLike } from '../../../src/foundation/voice/platform/client';

/** A token-shaped fixture: long enough for the screen's rule, and not a secret. */
export const TEST_TOKEN = 'IGQVJzdHViLXRva2VuLW9ubHktZm9yLXRlc3RzLTAwMDAwMDAwMDAwMDAwMDA';

export const STUB_BASE_URL = 'https://stub.instagram.test';
export const PUBLIC_BASE_URL = 'https://images.example.test';
export const PUBLIC_IMAGE_URL = `${PUBLIC_BASE_URL}/posts/abc123.jpg`;
export const TEST_KEY = 'test-token-encryption-key-0123456789';

export type StubRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
};

export type StubAnswer = {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
  /** Throw instead of answering, to model a timeout or a refused connection. */
  throwName?: 'TimeoutError' | 'TypeError';
  throwCode?: string;
};

export type StubRoute = (request: StubRequest) => StubAnswer | undefined;

export type Stub = {
  fetch: FetchLike;
  requests: StubRequest[];
  /** Only the calls whose URL contains this fragment. */
  calls(fragment: string): StubRequest[];
  /** Calls that are not the image `HEAD`. */
  platformCalls(): StubRequest[];
  restore(): void;
};

function toHeaders(init?: RequestInit): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = init?.headers;
  if (raw === undefined) return out;
  if (raw instanceof Headers) {
    raw.forEach((value, key) => {
      out[key.toLowerCase()] = value;
    });
    return out;
  }
  if (Array.isArray(raw)) {
    for (const [key, value] of raw) out[key.toLowerCase()] = value;
    return out;
  }
  for (const [key, value] of Object.entries(raw as Record<string, string>)) out[key.toLowerCase()] = value;
  return out;
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): StubAnswer {
  return { status, body, headers: { 'content-type': 'application/json', ...headers } };
}

export function platformError(message: string, status: number): StubAnswer {
  return json({ error: { message, type: 'OAuthException', code: status } }, status);
}

/** Installs the stub as `globalThis.fetch` too, so an accidental global call is recorded. */
export function createStub(route: StubRoute): Stub {
  const requests: StubRequest[] = [];
  const original = globalThis.fetch;

  const fetchImpl: FetchLike = async (input, init) => {
    const request: StubRequest = {
      url: input,
      method: (init?.method ?? 'GET').toUpperCase(),
      headers: toHeaders(init),
      body: typeof init?.body === 'string' ? init.body : null,
    };
    requests.push(request);

    const answer = route(request);
    if (answer === undefined) {
      return new Response(JSON.stringify({ error: { message: `no stub route for ${request.method} ${input}` } }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (answer.throwName !== undefined) {
      const error = new Error(answer.throwCode ?? 'the stub refused the request');
      error.name = answer.throwName;
      if (answer.throwCode !== undefined) (error as Error & { cause?: unknown }).cause = { code: answer.throwCode };
      throw error;
    }
    const body =
      answer.body === undefined ? null : typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body);
    return new Response(body, { status: answer.status ?? 200, headers: answer.headers ?? {} });
  };

  globalThis.fetch = fetchImpl as typeof fetch;

  return {
    fetch: fetchImpl,
    requests,
    calls: (fragment) => requests.filter((request) => request.url.includes(fragment)),
    platformCalls: () => requests.filter((request) => request.method !== 'HEAD'),
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

/** The standard first-call answer: the token's own identity. */
export function tokenIdentity(accountRef = 'ig-account-1', username = 'the.owner'): StubAnswer {
  // Far enough ahead that no fixture clock lands past it (2030-03).
  return json({ id: accountRef, username, expires_at: 1900000000 });
}

export function container(id = 'container-1'): StubAnswer {
  return json({ id });
}

export function published(id = 'post-1'): StubAnswer {
  return json({ id });
}

export function imageOk(): StubAnswer {
  return { status: 200, headers: { 'content-type': 'image/jpeg' } };
}

/**
 * The recorded failure answers, one per case the unit must handle. Tests route a
 * request to one of these instead of inventing a status each time.
 */
export const FAILURES = {
  /** 200 with the token's identity — the happy verification. */
  ok: (): StubAnswer => tokenIdentity(),
  /** 401: the token itself is refused. */
  unauthorised: (): StubAnswer => platformError('Invalid OAuth access token', 401),
  /** 403: the platform refuses the action itself. */
  refused: (): StubAnswer => platformError('The caption needs a media file.', 403),
  /** 429: rate limited — retryable at the read path. */
  rateLimited: (): StubAnswer => json({ error: { message: 'Rate limit reached' } }, 429),
  /** 500: the platform is having a bad minute — retryable. */
  serverError: (): StubAnswer => json({ error: { message: 'Something broke' } }, 500),
  /** No answer at all: the outcome is unknown, never retried. */
  timeout: (): StubAnswer => ({ throwName: 'TimeoutError' }),
  /** A redirect: never followed. */
  redirect: (): StubAnswer => ({ status: 302, headers: { location: `${STUB_BASE_URL}/elsewhere` } }),
  /** The network refuses the connection: held, waiting for the connection. */
  unreachable: (): StubAnswer => ({ throwName: 'TypeError', throwCode: 'ECONNREFUSED' }),
} as const;
