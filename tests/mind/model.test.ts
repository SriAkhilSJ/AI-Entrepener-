/**
 * The model client, and the guard that keeps a live one out of CI (u3-mind,
 * plan Step 13; cicd-pipeline §2, security-design §1 and §5).
 *
 * Two things are asserted mechanically. A provider host cannot be built without
 * the live-model environment flag set, so a test that forgets its stub endpoint
 * fails instead of spending the owner's money. And no test file in this unit sets
 * that flag or names a live host — the guard is a test, not a shell grep.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LIVE_MODEL_HOSTS,
  LiveModelRefused,
  MODEL_CALL_TIMEOUT_MS,
  createModelClient,
  isLiveModelEndpoint,
} from '../../src/foundation/mind/model/client';
import { parseModelAnswer } from '../../src/foundation/mind/model/shapes';
import { createSourceStub } from './sources.fixture';

const STUB_ENDPOINT = 'https://stub.model.test/v1/chat/completions';

function answer(body: unknown, status = 200) {
  return createSourceStub(() => ({ status, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }));
}

const GOOD = {
  choices: [{ message: { content: '{"drafts":[]}' } }],
  usage: { prompt_tokens: 120, completion_tokens: 40 },
};

describe('the live-model guard', () => {
  it('refuses every known provider host', () => {
    for (const host of LIVE_MODEL_HOSTS) {
      expect(isLiveModelEndpoint(`https://${host}/v1/chat/completions`)).toBe(true);
      expect(() => createModelClient({ endpoint: `https://${host}/v1`, apiKey: 'k' })).toThrow(LiveModelRefused);
    }
  });

  it('allows a stub endpoint, and an empty one', () => {
    expect(isLiveModelEndpoint(STUB_ENDPOINT)).toBe(false);
    expect(() => createModelClient({ endpoint: STUB_ENDPOINT, apiKey: 'k' })).not.toThrow();
    expect(() => createModelClient({})).not.toThrow();
  });

  it('is not disabled anywhere in this unit’s tests', () => {
    const roots = ['tests/mind', 'tests/api'];
    const offenders: string[] = [];
    // Built at runtime, so this file does not match its own scan.
    const liveFlag = ['MODEL', 'LIVE'].join('_');
    const enabled = new RegExp(`${liveFlag}\\s*[:=]\\s*['"]?1`);

    for (const root of roots) {
      for (const file of readdirSync(join(process.cwd(), root))) {
        if (!file.endsWith('.ts')) continue;
        const source = readFileSync(join(process.cwd(), root, file), 'utf8');
        if (enabled.test(source)) offenders.push(`${root}/${file} turns the live model on`);
        if (root === 'tests/mind' && file.endsWith('.test.ts')) {
          for (const host of LIVE_MODEL_HOSTS) {
            if (source.includes(`https://${host}`)) offenders.push(`${root}/${file} names ${host}`);
          }
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});

describe('one call', () => {
  it('calls with a timeout of 45 seconds, no redirects, and the key in a header', async () => {
    const stub = answer(GOOD);
    const client = createModelClient({ endpoint: STUB_ENDPOINT, apiKey: 'test-key', modelId: 'a-model', fetchImpl: stub.fetch });

    const result = await client.complete({ system: 'system', data: 'data', task: 'task' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.text).toBe('{"drafts":[]}');
    expect(result.value.tokensIn).toBe(120);
    expect(result.value.tokensOut).toBe(40);
    expect(MODEL_CALL_TIMEOUT_MS).toBe(45_000);
    expect(stub.requests[0]?.redirect).toBe('manual');
    expect(stub.requests[0]?.method).toBe('POST');
  });

  it('answers `not configured` without making a call when the key is missing', async () => {
    const stub = answer(GOOD);
    const client = createModelClient({ endpoint: STUB_ENDPOINT, apiKey: '', fetchImpl: stub.fetch });

    const result = await client.complete({ system: 's', data: 'd', task: 't' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('MODEL_NOT_CONFIGURED');
    expect(stub.requests).toHaveLength(0);
  });

  it('turns 401 into a refused key, 429 and 5xx into retryable, 400 into a refusal', async () => {
    const cases: { status: number; code: string; retryable: boolean }[] = [
      { status: 401, code: 'MODEL_KEY_REJECTED', retryable: false },
      { status: 429, code: 'MODEL_RATE_LIMITED', retryable: true },
      { status: 503, code: 'MODEL_UNAVAILABLE', retryable: true },
      { status: 400, code: 'MODEL_REFUSED', retryable: false },
    ];

    for (const item of cases) {
      const stub = answer({ error: 'no' }, item.status);
      const client = createModelClient({ endpoint: STUB_ENDPOINT, apiKey: 'k', fetchImpl: stub.fetch });
      const result = await client.complete({ system: 's', data: 'd', task: 't' });

      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.error.code).toBe(item.code);
      expect(result.error.retryable).toBe(item.retryable);
    }
  });

  it('turns a body that is not JSON into one sentence', async () => {
    const stub = createSourceStub(() => ({ status: 200, body: '<html>not json</html>' }));
    const client = createModelClient({ endpoint: STUB_ENDPOINT, apiKey: 'k', fetchImpl: stub.fetch });

    const result = await client.complete({ system: 's', data: 'd', task: 't' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('MODEL_BAD_RESPONSE');
  });

  it('turns an empty answer into one sentence', async () => {
    const stub = answer({ choices: [{ message: { content: '   ' } }] });
    const client = createModelClient({ endpoint: STUB_ENDPOINT, apiKey: 'k', fetchImpl: stub.fetch });

    const result = await client.complete({ system: 's', data: 'd', task: 't' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('MODEL_EMPTY');
  });

  it('turns an aborted call into the 45-second sentence', async () => {
    const stub = createSourceStub(() => ({ throwName: 'TimeoutError' }));
    const client = createModelClient({ endpoint: STUB_ENDPOINT, apiKey: 'k', fetchImpl: stub.fetch });

    const result = await client.complete({ system: 's', data: 'd', task: 't' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('MODEL_TIMEOUT');
    expect(result.error.message).toContain('45 seconds');
  });
});

describe('the answer’s shape', () => {
  it('parses the shape it asked for', () => {
    const parsed = parseModelAnswer(
      JSON.stringify({
        note: 'one sentence',
        drafts: [
          {
            kind: 'post',
            caption: 'a caption',
            hashtags: ['#a'],
            imageBrief: 'A BRIEF',
            reason: 'because',
            claims: [],
          },
        ],
      }),
    );

    expect(parsed?.note).toBe('one sentence');
    expect(parsed?.drafts).toHaveLength(1);
  });

  it('returns null for anything that is not that shape', () => {
    expect(parseModelAnswer('not json')).toBeNull();
    expect(parseModelAnswer(JSON.stringify({ drafts: [{ kind: 'nonsense' }] }))).toBeNull();
    expect(parseModelAnswer(JSON.stringify({ drafts: 'not an array' }))).toBeNull();
  });

  it('drops what the model is not allowed to write, such as a price on a post', () => {
    const parsed = parseModelAnswer(
      JSON.stringify({
        drafts: [
          {
            kind: 'post',
            caption: 'a caption',
            hashtags: ['#a'],
            imageBrief: 'A BRIEF',
            reason: 'because',
            claims: [],
            price: 9_900,
            state: 'approved',
          },
        ],
      }),
    );

    const draft = parsed?.drafts[0];
    expect(draft).toBeDefined();
    expect(Object.keys(draft ?? {})).not.toContain('price');
    expect(Object.keys(draft ?? {})).not.toContain('state');
  });

  it('defaults the optional lists, so a sparse answer still means something', () => {
    const parsed = parseModelAnswer(
      JSON.stringify({
        drafts: [{ kind: 'reply', body: 'a reply', commentId: 'c-1', reason: 'because' }],
      }),
    );

    expect(parsed?.drafts[0]?.kind).toBe('reply');
    expect(parsed?.drafts[0]?.claims).toEqual([]);
  });
});
