/**
 * The source rule (u3-mind, plan Step 8; security-design §3, S36–S37).
 *
 * A claim is only checkable if its source is https, on the allowlist, resolving to
 * a public address, answering 2xx **without a redirect**. Each of those is a test,
 * and each one asserts the recorded fetcher was or was not called — "never fetched"
 * is data here, not a promise.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearQueue, closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { queueItems } from '../../src/db/schema';
import {
  DEFAULT_SOURCE_ALLOWLIST,
  DRAFT_SENTENCES,
  createSourceChecker,
  isAllowedHost,
  isPrivateHost,
  parseAllowlist,
  validateSourceUrl,
} from '../../src/foundation/mind/drafts';
import { parseModelAnswer } from '../../src/foundation/mind/model/shapes';
import { checkDraft } from '../../src/foundation/mind/drafts';
import { aClaim, aPost, answerWith } from './stub-model';
import {
  ALLOWLIST,
  ALLOWLISTED_PUBLISHER,
  ALLOWLISTED_URL,
  OTHER_HOST_URL,
  PRIVATE_ADDRESS,
  PUBLIC_ADDRESS,
  SOURCE_ANSWERS,
  createSourceStub,
  resolutionFails,
  resolvingTo,
} from './sources.fixture';
import { NOW, clearMind, sourceCheck } from './helpers';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearMind(db);
});

describe('the allowlist', () => {
  it('defaults to the three publishers the team started with', () => {
    expect(parseAllowlist(undefined)).toEqual([...DEFAULT_SOURCE_ALLOWLIST]);
    expect(parseAllowlist('  ')).toEqual([...DEFAULT_SOURCE_ALLOWLIST]);
  });

  it('reads a comma-separated list, trimmed and lower-cased', () => {
    expect(parseAllowlist(' TheHindu.com , rbi.org.in ')).toEqual(['thehindu.com', 'rbi.org.in']);
  });

  it('accepts an allowlisted host and its subdomains, and nothing that merely ends the same way', () => {
    expect(isAllowedHost('thehindu.com', ALLOWLIST)).toBe(true);
    expect(isAllowedHost('www.thehindu.com', ALLOWLIST)).toBe(true);
    expect(isAllowedHost('notthehindu.com', ALLOWLIST)).toBe(false);
    expect(isAllowedHost('thehindu.com.example.org', ALLOWLIST)).toBe(false);
    expect(isAllowedHost('blog.example.org', ALLOWLIST)).toBe(false);
  });
});

describe('a url, before anything is fetched', () => {
  it('accepts an https link on an allowlisted host', () => {
    const valid = validateSourceUrl(ALLOWLISTED_URL, ALLOWLIST);
    expect(valid.ok).toBe(true);
  });

  it('refuses http, a bare host, a port, credentials and a non-allowlisted host', () => {
    const refused = (url: string): boolean => !validateSourceUrl(url, ALLOWLIST).ok;

    expect(refused('http://www.thehindu.com/business')).toBe(true);
    expect(refused('not a url')).toBe(true);
    expect(refused('https://www.thehindu.com:8080/business')).toBe(true);
    expect(refused('https://user:pass@www.thehindu.com/business')).toBe(true);
    expect(refused(OTHER_HOST_URL)).toBe(true);
  });

  it('refuses an address that can only be reached from inside', () => {
    expect(isPrivateHost('127.0.0.1')).toBe(true);
    expect(isPrivateHost('10.1.2.3')).toBe(true);
    expect(isPrivateHost('192.168.1.10')).toBe(true);
    expect(isPrivateHost('172.16.0.1')).toBe(true);
    expect(isPrivateHost('172.31.255.255')).toBe(true);
    expect(isPrivateHost('169.254.169.254')).toBe(true);
    expect(isPrivateHost('100.64.0.1')).toBe(true);
    expect(isPrivateHost('localhost')).toBe(true);
    expect(isPrivateHost('redis.internal')).toBe(true);
    expect(isPrivateHost('::1')).toBe(true);
    expect(isPrivateHost('fd00::1')).toBe(true);

    expect(isPrivateHost('13.126.10.20')).toBe(false);
    expect(isPrivateHost('thehindu.com')).toBe(false);
  });
});

describe('checking a claim’s source', () => {
  function checker(answers: Parameters<typeof createSourceStub>[0], resolveHost: (host: string) => Promise<string> = resolvingTo(PUBLIC_ADDRESS)) {
    const stub = createSourceStub(answers);
    return {
      stub,
      check: createSourceChecker({
        allowlist: ALLOWLIST,
        fetchImpl: stub.fetch,
        resolveHost,
        timeoutMs: 1_000,
      }),
    };
  }

  const claim = (overrides: Record<string, unknown> = {}) => ({
    text: 'Indian freelancers lose eleven hours a month to invoices',
    publisher: ALLOWLISTED_PUBLISHER,
    link: ALLOWLISTED_URL,
    ...overrides,
  });

  it('accepts a 200 on an allowlisted host and returns the publisher with the link', async () => {
    const { stub, check } = checker(SOURCE_ANSWERS.ok);
    const result = await check(claim());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.sourceRef).toBe(`${ALLOWLISTED_PUBLISHER} — ${ALLOWLISTED_URL}`);
    expect(stub.urls()).toEqual([ALLOWLISTED_URL]);
  });

  it('refuses a redirect, because the page that answered is not the page the model named', async () => {
    const { check } = checker(SOURCE_ANSWERS.redirect);
    const result = await check(claim());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('MISSING_SOURCE');
    expect(result.error.message).toBe(DRAFT_SENTENCES.missingSource);
  });

  it('asks for no redirect to be followed at all', async () => {
    const { stub, check } = checker(SOURCE_ANSWERS.ok);
    await check(claim());
    expect(stub.requests[0]?.redirect).toBe('manual');
  });

  it('refuses a host that resolves to a private address', async () => {
    const { stub, check } = checker(SOURCE_ANSWERS.ok, resolvingTo(PRIVATE_ADDRESS));
    const result = await check(claim());

    expect(result.ok).toBe(false);
    expect(stub.requests).toHaveLength(0);
  });

  it('refuses when the address cannot be resolved at all', async () => {
    const { stub, check } = checker(SOURCE_ANSWERS.ok, resolutionFails());
    const result = await check(claim());

    expect(result.ok).toBe(false);
    expect(stub.requests).toHaveLength(0);
  });

  it('refuses a non-allowlisted host before resolving or fetching it', async () => {
    const { stub, check } = checker(SOURCE_ANSWERS.ok);
    const result = await check(claim({ link: OTHER_HOST_URL }));

    expect(result.ok).toBe(false);
    expect(stub.requests).toHaveLength(0);
  });

  it('refuses a 404, a 500, a timeout and a refused connection', async () => {
    for (const answer of [SOURCE_ANSWERS.notFound, SOURCE_ANSWERS.serverError, SOURCE_ANSWERS.timeout, SOURCE_ANSWERS.unreachable]) {
      const { check } = checker(answer);
      const result = await check(claim({ link: `${ALLOWLISTED_URL}?case=${Math.random()}` }));
      expect(result.ok).toBe(false);
    }
  });

  it('refuses a claim with no publisher, because a link alone is not a source', async () => {
    const { stub, check } = checker(SOURCE_ANSWERS.ok);
    const result = await check(claim({ publisher: '   ' }));

    expect(result.ok).toBe(false);
    expect(stub.requests).toHaveLength(0);
  });
});

describe('a link that arrived inside a comment', () => {
  it('is never fetched: only a declared claim is checked', async () => {
    const parsed = parseModelAnswer(
      answerWith([
        aPost({
          caption: 'A follower sent me this link: https://example.org/notes and I read it twice.',
          hashtags: ['#reading'],
        }),
      ]),
    );
    if (parsed === null) throw new Error('the fixture is not a draft');

    const stub = createSourceStub(SOURCE_ANSWERS.ok);
    const checked = await checkDraft(parsed.drafts[0]!, {
      db,
      now: NOW,
      commentIds: [],
      // The real checker, over the recorded fetcher: if anything fetched, it is here.
      checkSource: createSourceChecker({ allowlist: ALLOWLIST, fetchImpl: stub.fetch, resolveHost: resolvingTo(PUBLIC_ADDRESS) }),
    });

    // The draft itself passes: it declares no claim, so there is no source to check.
    expect(checked.ok).toBe(true);
    // And nothing was requested, from that link or any other.
    expect(stub.requests).toHaveLength(0);
  });

  it('drops the draft when the model names the comment’s link as a claim on a non-allowlisted host', async () => {
    const parsed = parseModelAnswer(
      answerWith([
        aPost({
          caption: 'A follower’s link, treated as a claim.',
          claims: [aClaim({ link: 'https://evil.example/draft', publisher: 'a comment' })],
        }),
      ]),
    );
    if (parsed === null) throw new Error('the fixture is not a draft');

    const stub = createSourceStub(SOURCE_ANSWERS.ok);
    const checked = await checkDraft(parsed.drafts[0]!, {
      db,
      now: NOW,
      commentIds: [],
      checkSource: createSourceChecker({ allowlist: ALLOWLIST, fetchImpl: stub.fetch, resolveHost: resolvingTo(PUBLIC_ADDRESS) }),
    });

    expect(checked.ok).toBe(false);
    expect(stub.requests).toHaveLength(0);
  });
});

describe('the queue stays untouched by a dropped claim', () => {
  it('writes nothing when the source is refused', async () => {
    await clearQueue(db);
    const parsed = parseModelAnswer(
      answerWith([aPost({ caption: 'A claim with no source at all.', claims: [aClaim({ link: OTHER_HOST_URL })] })]),
    );
    if (parsed === null) throw new Error('the fixture is not a draft');

    const stub = createSourceStub(SOURCE_ANSWERS.ok);
    const checked = await checkDraft(parsed.drafts[0]!, {
      db,
      now: NOW,
      commentIds: [],
      checkSource: createSourceChecker({ allowlist: ALLOWLIST, fetchImpl: stub.fetch, resolveHost: resolvingTo(PUBLIC_ADDRESS) }),
    });

    expect(checked.ok).toBe(false);
    const rows = await db.select({ id: queueItems.queueItemId }).from(queueItems);
    expect(rows).toHaveLength(0);
  });

  it('keeps the stubbed checker honest: a passing claim is queued with its publisher', async () => {
    const parsed = parseModelAnswer(
      answerWith([
        aPost({
          caption: 'Indian freelancers lose eleven hours a month to invoices.',
          claims: [aClaim()],
        }),
      ]),
    );
    if (parsed === null) throw new Error('the fixture is not a draft');

    const checked = await checkDraft(parsed.drafts[0]!, {
      db,
      now: NOW,
      commentIds: [],
      checkSource: sourceCheck(),
    });

    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.value.enqueue.claims[0]?.sourceRef).toContain('The Hindu');
  });
});
