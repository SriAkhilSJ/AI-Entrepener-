import { describe, expect, it } from 'vitest';

import { createHttpProviderClient } from '../../src/foundation/provider/clients/http';
import { ProviderError, type ProviderCallRequest } from '../../src/foundation/provider/types';

const REQUEST: ProviderCallRequest = {
  projectId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  capability: 'reasoning',
  operationRef: 'ssrf-op',
  provider: 'test-provider',
  model: 'test-model',
  input: { prompt: 'hello' },
  qualityEvidence: { score: 0.9, basis: 'test', evaluatedAt: '2026-12-10T00:00:00.000Z' },
  hardLimit: { budgetMinor: 100 },
};

function stubFetch(responseFactory: () => Response): {
  fetchImpl: typeof fetch;
  calls: { url: string; init?: RequestInit }[];
} {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return responseFactory();
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe('provider egress SSRF guard', () => {
  it('refuses a base URL whose host is not on the allowlist', () => {
    expect(() =>
      createHttpProviderClient({
        provider: 'test-provider',
        baseUrl: 'https://api.not-allowed.test/v1/call',
        allowedHosts: ['api.allowed.test'],
      }),
    ).toThrow(ProviderError);
  });

  it('refuses a redirect to another host and never follows it with the key', async () => {
    const { fetchImpl, calls } = stubFetch(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://evil.example/steal' },
        }),
    );
    const client = createHttpProviderClient({
      provider: 'test-provider',
      baseUrl: 'https://api.allowed.test/v1/call',
      allowedHosts: ['api.allowed.test'],
      fetchImpl,
    });

    await expect(
      client.call(REQUEST, { apiKey: 'sk-planted-secret-key', fetchImpl }),
    ).rejects.toMatchObject({ code: 'PROVIDER_HOST_NOT_ALLOWED' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://api.allowed.test/v1/call');
  });

  it('refuses a redirect to the metadata address', async () => {
    const { fetchImpl, calls } = stubFetch(
      () =>
        new Response(null, {
          status: 307,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        }),
    );
    const client = createHttpProviderClient({
      provider: 'test-provider',
      baseUrl: 'https://api.allowed.test/v1/call',
      allowedHosts: ['api.allowed.test'],
      fetchImpl,
    });

    let thrown: unknown;
    try {
      await client.call(REQUEST, { apiKey: 'sk-planted-secret-key', fetchImpl });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ProviderError);
    expect((thrown as ProviderError).code).toBe('PROVIDER_HOST_NOT_ALLOWED');
    expect(calls).toHaveLength(1);
  });
});
