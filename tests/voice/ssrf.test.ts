/**
 * SSRF and the token's path (u2-voice, security-design §2–§3).
 *
 * The image link is the only URL this unit builds that a stranger's browser (the
 * platform) fetches for us, so it is the one that must not point anywhere else:
 * not localhost, not a private range, not a host that is not our public bucket,
 * and not through a redirect.
 *
 * The token is the other half: it travels in a header, so a URL that would carry
 * it is refused before `fetch` is called.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, clearFacts, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { publications, queueItems } from '../../src/db/schema';
import { eq } from 'drizzle-orm';
import {
  LiveCallRefused,
  assertFetchableImageUrl,
  createPlatformClient,
  imageUrlFor,
  LIVE_BASE_URL,
} from '../../src/foundation/voice/platform/client';
import { publishItem, VOICE_SENTENCES } from '../../src/foundation/voice/publish';
import { approvedItem, clearVoice, connectLink, jobPayload, voiceContext } from './helpers';
import { createStub, imageOk, PUBLIC_BASE_URL, STUB_BASE_URL, TEST_TOKEN, type Stub } from './platform/stub';

let db: Db;
let stub: Stub | null = null;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  stub?.restore();
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearFacts(db);
  await clearVoice(db);
  stub?.restore();
  stub = null;
});

const BLOCKED = [
  'https://localhost/posts/a.jpg',
  `https://127.0.0.1/posts/a.jpg`,
  'https://10.0.0.7/posts/a.jpg',
  'https://192.168.1.20/posts/a.jpg',
  'https://172.16.5.5/posts/a.jpg',
  'https://169.254.169.254/latest/meta-data',
  'https://[::1]/posts/a.jpg',
  'https://0.0.0.0/posts/a.jpg',
];

describe('the image URL guard', () => {
  it('refuses loopback, private and link-local hosts', () => {
    for (const url of BLOCKED) {
      const result = assertFetchableImageUrl(url, PUBLIC_BASE_URL);
      expect(result.ok, `${url} should be refused`).toBe(false);
    }
  });

  it('refuses plain http even on the right host', () => {
    const result = assertFetchableImageUrl('http://images.example.test/posts/a.jpg', PUBLIC_BASE_URL);
    expect(result.ok).toBe(false);
  });

  it('refuses a host that is not the public bucket', () => {
    const result = assertFetchableImageUrl('https://evil.example/posts/a.jpg', PUBLIC_BASE_URL);
    expect(result.ok).toBe(false);
  });

  it('accepts our own public bucket over https', () => {
    const result = assertFetchableImageUrl(`${PUBLIC_BASE_URL}/posts/a.jpg`, PUBLIC_BASE_URL);
    expect(result.ok).toBe(true);
  });

  it('builds the URL from imageRef, not from anything a draft supplied', () => {
    const built = imageUrlFor('r2://posts/abc123.jpg', PUBLIC_BASE_URL);
    expect(built.ok && built.value).toBe(`${PUBLIC_BASE_URL}/posts/abc123.jpg`);

    // An `r2://` ref is a path, never a host: the host is always our public bucket.
    const hostile = imageUrlFor('r2://127.0.0.1/posts/abc123.jpg', PUBLIC_BASE_URL);
    expect(hostile.ok).toBe(true);
    if (hostile.ok) expect(new URL(hostile.value).host).toBe('images.example.test');

    // A full URL from a draft is only accepted when it is our own host.
    expect(imageUrlFor('https://evil.example/x.jpg', PUBLIC_BASE_URL).ok).toBe(false);
  });
});

describe('a redirect is never followed', () => {
  it('refuses a redirecting image at the client, without a second request', async () => {
    const local = createStub((request) => {
      if (request.method === 'HEAD') return { status: 302, headers: { location: 'https://elsewhere.example/x.jpg' } };
      return undefined;
    });
    stub = local;

    const client = createPlatformClient({ baseUrl: STUB_BASE_URL, fetchImpl: local.fetch });
    const result = await client.headImage({ url: `${PUBLIC_BASE_URL}/posts/a.jpg` });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('IMAGE_REDIRECT_REFUSED');
    expect(local.requests).toHaveLength(1);
  });

  it('holds the item when its image redirects, and sends nothing', async () => {
    await connectLink(db);
    const local = createStub((request) => {
      if (request.method === 'HEAD') return { status: 301, headers: { location: 'https://elsewhere.example/x.jpg' } };
      if (request.url.includes('/media')) return { status: 200, body: { id: 'container-1' } };
      return undefined;
    });
    stub = local;
    const fixture = await approvedItem(db, { imageRef: 'r2://posts/abc123.jpg' });

    await publishItem(voiceContext(db, local), jobPayload(fixture));

    expect(local.platformCalls()).toHaveLength(0);
    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, fixture.queueItemId));
    expect(item?.state).toBe('held');
    expect(item?.errorMessage).toBe(VOICE_SENTENCES.imageUnreachable);
    const [publication] = await db.select().from(publications);
    expect(publication?.state).toBe('failed');
  });

  it('refuses a redirecting platform API answer', async () => {
    const local = createStub(() => ({ status: 307, headers: { location: 'https://elsewhere.example/me' } }));
    stub = local;
    const client = createPlatformClient({ baseUrl: STUB_BASE_URL, fetchImpl: local.fetch });

    const result = await client.verifyToken({ token: TEST_TOKEN });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('PLATFORM_REDIRECT_REFUSED');
  });
});

describe('the token never travels in a URL', () => {
  it('throws nothing and fetches nothing when the URL would contain the token', async () => {
    const local = createStub(() => imageOk());
    stub = local;
    const client = createPlatformClient({
      baseUrl: `${STUB_BASE_URL}/${TEST_TOKEN}`,
      fetchImpl: local.fetch,
    });

    const result = await client.verifyToken({ token: TEST_TOKEN });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('TOKEN_IN_URL');
    expect(local.requests).toHaveLength(0);
  });

  it('sends the token in an Authorization header on every call it does make', async () => {
    const local = createStub(() => ({ status: 200, body: { id: 'ig-1', username: 'the.owner' } }));
    stub = local;
    const client = createPlatformClient({ baseUrl: STUB_BASE_URL, fetchImpl: local.fetch });

    await client.verifyToken({ token: TEST_TOKEN });
    expect(local.requests[0]?.headers.authorization).toBe(`Bearer ${TEST_TOKEN}`);
    expect(local.requests[0]?.url).not.toContain(TEST_TOKEN);
  });
});

describe('a live client cannot be constructed', () => {
  it('refuses the real host unless INSTAGRAM_LIVE is set', () => {
    const previous = process.env.INSTAGRAM_LIVE;
    delete process.env.INSTAGRAM_LIVE;
    try {
      expect(() => createPlatformClient()).toThrow(LiveCallRefused);
      expect(() => createPlatformClient({ baseUrl: LIVE_BASE_URL })).toThrow(LiveCallRefused);
    } finally {
      if (previous !== undefined) process.env.INSTAGRAM_LIVE = previous;
    }
  });
});
