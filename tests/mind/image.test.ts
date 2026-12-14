/**
 * The image store, and the choice of which one (u3-mind, repair finding 3).
 *
 * The finding: the shipped context always used the local directory, so on a free
 * host every render "succeeded" into a disk that is thrown away, and every post
 * was dropped later while the run reported a quiet day. The fix is a choice, and
 * these tests pin the choice — plus the signed request the production store would
 * make, which is asserted here and never sent anywhere.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import {
  IMAGE_STORE_ENV,
  createR2ImageStore,
  imageStoreFromEnv,
  r2SignedPut,
  type ImageStoreEnv,
} from '../../src/foundation/mind/image';
import { buildMindContext } from '../../src/foundation/mind/registration';
import { NOW } from './helpers';

const R2_ENV: ImageStoreEnv = {
  R2_ACCOUNT_ID: 'acc-1',
  R2_ACCESS_KEY_ID: 'key-1',
  R2_SECRET_ACCESS_KEY: 'secret-1',
  R2_PUBLIC_BUCKET: 'public-images',
};

type Recorded = { url: string; method: string; headers: Record<string, string>; body: unknown };

function recorder(status = 200): { fetchImpl: typeof fetch; calls: Recorded[] } {
  const calls: Recorded[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({
      url,
      method: (init?.method ?? 'GET').toUpperCase(),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body,
    });
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});

describe('choosing the store from the environment', () => {
  it('uses R2 in production, because a free host throws its disk away', () => {
    expect(imageStoreFromEnv({ NODE_ENV: 'production' }).kind).toBe('r2');
    expect(imageStoreFromEnv({ NODE_ENV: 'production', ...R2_ENV }).kind).toBe('r2');
  });

  it('uses the local directory in development and test', () => {
    expect(imageStoreFromEnv({ NODE_ENV: 'development' }).kind).toBe('local');
    expect(imageStoreFromEnv({ NODE_ENV: 'test' }).kind).toBe('local');
    expect(imageStoreFromEnv({}).kind).toBe('local');
  });

  it('lets the flag override the default in either direction', () => {
    expect(imageStoreFromEnv({ NODE_ENV: 'production', [IMAGE_STORE_ENV]: 'local' }).kind).toBe('local');
    expect(imageStoreFromEnv({ NODE_ENV: 'development', [IMAGE_STORE_ENV]: 'r2' }).kind).toBe('r2');
  });

  it('builds the production context with the R2 store', () => {
    const env = process.env as Record<string, string | undefined>;
    const before = env.NODE_ENV;
    const beforeMode = env[IMAGE_STORE_ENV];
    try {
      env.NODE_ENV = 'production';
      delete env[IMAGE_STORE_ENV];

      const context = buildMindContext(db, NOW);
      expect(context.imageStore.kind).toBe('r2');
    } finally {
      if (before === undefined) delete env.NODE_ENV;
      else env.NODE_ENV = before;
      if (beforeMode === undefined) delete env[IMAGE_STORE_ENV];
      else env[IMAGE_STORE_ENV] = beforeMode;
    }
  });
});

describe('the R2 store', () => {
  it('refuses to store without a credential, rather than falling back to a disk', async () => {
    const { fetchImpl, calls } = recorder();

    const refused = await createR2ImageStore({ NODE_ENV: 'production' }, fetchImpl).put({
      name: 'abc.jpg',
      bytes: new Uint8Array([1, 2, 3]),
      contentType: 'image/jpeg',
    });

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error.code).toBe('IMAGE_STORE_NOT_CONFIGURED');
    expect(refused.error.message).toContain('not configured');
    expect(calls).toHaveLength(0);
  });

  it('signs a PUT to the bucket, and hands back the ref u2 reads', async () => {
    const { fetchImpl, calls } = recorder(200);
    const store = createR2ImageStore({ ...R2_ENV, NODE_ENV: 'production' }, fetchImpl);

    const stored = await store.put({
      name: 'abc123.jpg',
      bytes: new Uint8Array([1, 2, 3]),
      contentType: 'image/jpeg',
    });

    expect(stored.ok).toBe(true);
    if (!stored.ok) return;
    expect(stored.value.imageRef).toBe('r2://posts/abc123.jpg');

    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('PUT');
    expect(calls[0]?.url).toBe('https://acc-1.r2.cloudflarestorage.com/public-images/posts/abc123.jpg');
    expect(calls[0]?.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=key-1\//);
    expect(calls[0]?.headers['x-amz-content-sha256']).toMatch(/^[0-9a-f]{64}$/);
    expect(calls[0]?.body).toBeInstanceOf(Blob);
    expect((calls[0]?.body as Blob).size).toBe(3);
  });

  it('answers one sentence when the bucket refuses the write', async () => {
    const { fetchImpl } = recorder(403);
    const store = createR2ImageStore({ ...R2_ENV }, fetchImpl);

    const refused = await store.put({ name: 'abc.jpg', bytes: new Uint8Array([1]), contentType: 'image/jpeg' });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error.code).toBe('IMAGE_STORE_FAILED');
  });

  it('writes to the public bucket, and never to the private one', async () => {
    const { fetchImpl, calls } = recorder();

    // The private bucket holds product files; Instagram fetches post images
    // anonymously, so a store configured only with the private bucket must refuse
    // rather than put an unreachable image on a post.
    const privateOnly = createR2ImageStore(
      { R2_ACCOUNT_ID: 'acc-1', R2_ACCESS_KEY_ID: 'key-1', R2_SECRET_ACCESS_KEY: 'secret-1', R2_BUCKET: 'product-files' },
      fetchImpl,
    );
    const refused = await privateOnly.put({ name: 'abc.jpg', bytes: new Uint8Array([1]), contentType: 'image/jpeg' });

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error.code).toBe('IMAGE_STORE_NOT_CONFIGURED');
    expect(calls).toHaveLength(0);
  });
});

describe('the signature', () => {
  const input = {
    accountId: 'acc-1',
    bucket: 'images',
    accessKeyId: 'key-1',
    secretAccessKey: 'secret-1',
    key: 'posts/abc.jpg',
    contentType: 'image/jpeg',
    bytes: new Uint8Array([1, 2, 3]),
    at: new Date('2026-12-10T03:30:00.000Z'),
  };

  it('is deterministic for the same request and the same instant', () => {
    const first = r2SignedPut(input);
    const second = r2SignedPut(input);
    expect(second).toEqual(first);
    expect(first.headers['x-amz-date']).toBe('20261210T033000Z');
    expect(first.headers.authorization).toContain('SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date');
  });

  it('changes when the bytes do, so two uploads cannot share a signature', () => {
    const other = r2SignedPut({ ...input, bytes: new Uint8Array([9, 9, 9]) });
    expect(other.headers.authorization).not.toBe(r2SignedPut(input).headers.authorization);
  });
});
