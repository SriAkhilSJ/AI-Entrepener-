/**
 * The client's error mapping (u2-voice, functional-spec §8).
 *
 * Every status the platform can answer with becomes one `code` and one plain
 * sentence, because the sentence is what the owner reads on a card. The status
 * codes are never shown to them.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPlatformClient } from '../../../src/foundation/voice/platform/client';
import { FAILURES, createStub, STUB_BASE_URL, TEST_TOKEN, type Stub } from './stub';

let stub: Stub | null = null;

beforeAll(() => undefined);
afterAll(() => {
  stub?.restore();
});

async function verifyWith(answer: () => ReturnType<typeof FAILURES.ok>) {
  stub?.restore();
  const local = createStub(() => answer());
  stub = local;
  const client = createPlatformClient({ baseUrl: STUB_BASE_URL, fetchImpl: local.fetch });
  const result = await client.verifyToken({ token: TEST_TOKEN });
  return { result, local };
}

describe('platform answers become our sentences', () => {
  it('reads the identity from a 200', async () => {
    const { result } = await verifyWith(FAILURES.ok);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.accountRef).toBe('ig-account-1');
      expect(result.value.displayName).toBe('the.owner');
      expect(result.value.expiresAt).toBeInstanceOf(Date);
    }
  });

  it('maps 401 to TOKEN_REJECTED, not retryable', async () => {
    const { result } = await verifyWith(FAILURES.unauthorised);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('TOKEN_REJECTED');
      expect(result.error.retryable).toBe(false);
      expect(result.error.message).toContain('connection screen');
    }
  });

  it('maps 403 to the platform’s own sentence', async () => {
    const { result } = await verifyWith(FAILURES.refused);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PLATFORM_REFUSED');
      expect(result.error.message).toBe('The caption needs a media file.');
    }
  });

  it('maps 429 to a retryable rate limit', async () => {
    const { result } = await verifyWith(FAILURES.rateLimited);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PLATFORM_RATE_LIMITED');
      expect(result.error.retryable).toBe(true);
    }
  });

  it('maps 500 to a retryable unavailable', async () => {
    const { result } = await verifyWith(FAILURES.serverError);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PLATFORM_UNAVAILABLE');
      expect(result.error.retryable).toBe(true);
    }
  });

  it('maps a timeout to an unknown outcome, never retried', async () => {
    const { result } = await verifyWith(FAILURES.timeout);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PLATFORM_TIMEOUT');
      expect(result.error.retryable).toBe(false);
      expect(result.error.message).toContain('cannot tell whether it posted');
    }
  });

  it('refuses a redirect rather than following it', async () => {
    const { result, local } = await verifyWith(FAILURES.redirect);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('PLATFORM_REDIRECT_REFUSED');
    // One request: the redirect target was never fetched.
    expect(local.requests).toHaveLength(1);
  });

  it('maps a refused connection to "waiting for the Instagram connection"', async () => {
    const { result } = await verifyWith(FAILURES.unreachable);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PLATFORM_UNREACHABLE');
      expect(result.error.message).toBe('waiting for the Instagram connection');
    }
  });

  it('maps a body that is not the shape we expect', async () => {
    stub?.restore();
    const local = createStub(() => ({ status: 200, body: { unexpected: true } }));
    stub = local;
    const client = createPlatformClient({ baseUrl: STUB_BASE_URL, fetchImpl: local.fetch });
    const result = await client.verifyToken({ token: TEST_TOKEN });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('PLATFORM_BAD_RESPONSE');
  });

  it('never puts the token in the sentence it returns', async () => {
    const { result } = await verifyWith(FAILURES.unauthorised);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).not.toContain(TEST_TOKEN);
  });
});
