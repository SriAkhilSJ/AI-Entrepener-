/**
 * The recorded source fetcher (u3-mind, plan Step 2; security-design §3).
 *
 * A claim's source is checked with a real `GET` in production: https only, an
 * allowlisted host, a public address, no redirects, a 2xx. Every one of those
 * branches needs an answer, and none of them may be a real request — so this is a
 * recorded `fetch` plus a recorded DNS answer, and every call is kept.
 *
 * A route the test did not write answers 404, which is how a test notices a fetch
 * it did not expect.
 */

export const ALLOWLIST = ['economictimes.indiatimes.com', 'thehindu.com', 'rbi.org.in'] as const;

export const ALLOWLISTED_URL = 'https://www.thehindu.com/business/invoicing';
export const ALLOWLISTED_PUBLISHER = 'The Hindu';
export const OTHER_HOST_URL = 'https://blog.example.org/invoicing';
export const PRIVATE_URL = 'https://www.thehindu.com.internal/secret';
export const REDIRECT_TARGET = 'https://elsewhere.example/landing';

export const PUBLIC_ADDRESS = '13.126.10.20';
export const PRIVATE_ADDRESS = '192.168.1.10';

export type SourceRequest = {
  url: string;
  method: string;
  redirect: string | null;
};

export type SourceAnswer = {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
  /** Throw instead of answering: a timeout, a refused connection. */
  throwName?: 'TimeoutError' | 'TypeError';
};

export type SourceRoute = (request: SourceRequest) => SourceAnswer | undefined;

export type SourceStub = {
  fetch: typeof fetch;
  requests: SourceRequest[];
  /** The addresses fetched, in order. */
  urls(): string[];
};

export function createSourceStub(route: SourceRoute): SourceStub {
  const requests: SourceRequest[] = [];

  const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const request: SourceRequest = {
      url,
      method: (init?.method ?? 'GET').toUpperCase(),
      redirect: init?.redirect ?? null,
    };
    requests.push(request);

    const answer = route(request);
    if (answer === undefined) {
      return new Response('not the page we asked for', { status: 404, headers: { 'content-type': 'text/html' } });
    }
    if (answer.throwName !== undefined) {
      const error = new Error('the recorded fetch refused the request');
      error.name = answer.throwName;
      throw error;
    }
    return new Response(answer.body ?? '<html></html>', {
      status: answer.status ?? 200,
      headers: answer.headers ?? { 'content-type': 'text/html' },
    });
  };

  return {
    fetch: fetchImpl as unknown as typeof fetch,
    requests,
    urls: () => requests.map((request) => request.url),
  };
}

/** The answers every source test starts from, one per case the rule has. */
export const SOURCE_ANSWERS = {
  ok: (): SourceAnswer => ({ status: 200 }),
  redirect: (): SourceAnswer => ({ status: 302, headers: { location: REDIRECT_TARGET } }),
  permanentRedirect: (): SourceAnswer => ({ status: 301, headers: { location: REDIRECT_TARGET } }),
  notFound: (): SourceAnswer => ({ status: 404 }),
  serverError: (): SourceAnswer => ({ status: 500 }),
  timeout: (): SourceAnswer => ({ throwName: 'TimeoutError' }),
  unreachable: (): SourceAnswer => ({ throwName: 'TypeError' }),
} as const;

/** A recorded DNS answer: an allowlisted host resolving to a private address. */
export function resolvingTo(address: string): (host: string) => Promise<string> {
  return async () => address;
}

/** A recorded DNS failure. */
export function resolutionFails(): (host: string) => Promise<string> {
  return async () => {
    throw new Error('ENOTFOUND');
  };
}
