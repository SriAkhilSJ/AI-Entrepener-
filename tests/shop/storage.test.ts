/**
 * The product store (u4-shop, security-design §3, infrastructure §4).
 *
 * The pure half of the private bucket: the local store's round trip, the SigV4
 * signatures (which can be asserted without a network call), and the one choice
 * of which store to use. The R2 requests themselves are never made here — that is
 * the point of a signature being a pure function.
 */

import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  createLocalProductStore,
  createR2ProductStore,
  fileRefFor,
  newFileName,
  objectKeyOf,
  productStoreFromEnv,
  r2SignedGet,
  r2SignedPut,
  readWhole,
} from '../../src/foundation/shop/storage';

const BYTES = new TextEncoder().encode('%PDF-1.4 test content');
const LOCAL_DIR = 'test-results/product-store-unit';

describe('the local store', () => {
  it('puts a file under an opaque name, finds it, and reads it back', async () => {
    const store = createLocalProductStore(LOCAL_DIR);
    const name = newFileName();
    expect(name).toMatch(/^[0-9a-f]{32}\.pdf$/);

    const put = await store.put({ name, bytes: BYTES });
    expect(put.ok).toBe(true);
    if (!put.ok) return;
    expect(put.value.fileRef).toBe(fileRefFor(name));
    expect(put.value.bytes).toBe(BYTES.length);

    const stat = await store.stat({ fileRef: put.value.fileRef });
    expect(stat.ok && stat.value.bytes).toBe(BYTES.length);

    const whole = await readWhole(store, put.value.fileRef);
    expect(whole.ok).toBe(true);
    if (whole.ok) expect(new TextDecoder().decode(whole.value)).toBe('%PDF-1.4 test content');

    const opened = await store.open({ fileRef: put.value.fileRef });
    expect(opened.ok).toBe(true);
    if (opened.ok) await new Response(opened.value.body).arrayBuffer();
  });

  it('reports a missing file rather than throwing', async () => {
    const store = createLocalProductStore(LOCAL_DIR);
    const stat = await store.stat({ fileRef: 'r2://products/not-there.pdf' });
    expect(stat.ok).toBe(false);
    const opened = await store.open({ fileRef: 'r2://products/not-there.pdf' });
    expect(opened.ok).toBe(false);
    const whole = await readWhole(store, 'r2://products/not-there.pdf');
    expect(whole.ok).toBe(false);
  });

  it('names the object after nothing but randomness', () => {
    expect(objectKeyOf('r2://products/abc.pdf')).toBe('products/abc.pdf');
    expect(objectKeyOf('/products/abc.pdf')).toBe('products/abc.pdf');
    expect(objectKeyOf('abc.pdf')).toBe('products/abc.pdf');
  });
});

describe('the R2 signature', () => {
  const credential = {
    accountId: 'acct123',
    bucket: 'products',
    accessKeyId: 'AKIAEXAMPLE',
    secretAccessKey: 'secret-example',
  };
  const at = new Date('2026-12-11T09:00:00.000Z');

  it('signs a PUT with the payload hash and the object path', () => {
    const signed = r2SignedPut({ ...credential, key: 'products/abc.pdf', bytes: BYTES, at });
    expect(signed.url).toBe('https://acct123.r2.cloudflarestorage.com/products/products/abc.pdf');
    expect(signed.headers.authorization).toContain('AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20261211/auto/s3/aws4_request');
    expect(signed.headers.authorization).toMatch(/Signature=[0-9a-f]{64}$/);
    expect(signed.headers['x-amz-date']).toBe('20261211T090000Z');
    expect(signed.headers['content-type']).toBe('application/pdf');
  });

  it('is deterministic for the same bytes and instant, and changes with the secret', () => {
    const first = r2SignedPut({ ...credential, key: 'products/a.pdf', bytes: BYTES, at });
    const second = r2SignedPut({ ...credential, key: 'products/a.pdf', bytes: BYTES, at });
    expect(second.headers.authorization).toBe(first.headers.authorization);

    const other = r2SignedPut({ ...credential, secretAccessKey: 'different', key: 'products/a.pdf', bytes: BYTES, at });
    expect(other.headers.authorization).not.toBe(first.headers.authorization);
  });

  it('presigns a short-lived GET, and a HEAD for the size check', () => {
    const url = r2SignedGet({ ...credential, key: 'products/a.pdf', at });
    expect(url).toContain('https://acct123.r2.cloudflarestorage.com/products/products/a.pdf?');
    expect(url).toContain('X-Amz-Expires=60');
    expect(url).toContain('X-Amz-Signature=');

    const head = r2SignedGet({ ...credential, key: 'products/a.pdf', method: 'HEAD', expiresSeconds: 30, at });
    expect(head).toContain('X-Amz-Expires=30');
  });

  it('explains a missing bucket in one sentence rather than writing anywhere', async () => {
    const store = createR2ProductStore({ NODE_ENV: 'production' });
    const put = await store.put({ name: 'a.pdf', bytes: BYTES });
    expect(put.ok).toBe(false);
    if (!put.ok) {
      expect(put.error.code).toBe('PRODUCT_BUCKET_MISSING');
      expect(put.error.message).toContain('PRODUCT_BUCKET');
    }
  });

  it('writes and reads through a stubbed fetch, so nothing here is a live call', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (input: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${input}`);
      if (init?.method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-length': '17' } });
      if (init?.method === 'PUT') return new Response('', { status: 200 });
      return new Response(BYTES, { status: 200, headers: { 'content-length': String(BYTES.length) } });
    }) as unknown as typeof fetch;

    const store = createR2ProductStore(
      {
        R2_ACCOUNT_ID: 'acct123',
        R2_ACCESS_KEY_ID: 'AKIAEXAMPLE',
        R2_SECRET_ACCESS_KEY: 'secret-example',
        PRODUCT_BUCKET: 'products',
      },
      fetchImpl,
      () => at,
    );

    const put = await store.put({ name: 'b.pdf', bytes: BYTES });
    expect(put.ok).toBe(true);
    const stat = await store.stat({ fileRef: 'r2://products/b.pdf' });
    expect(stat.ok && stat.value.bytes).toBe(17);
    const opened = await store.open({ fileRef: 'r2://products/b.pdf' });
    expect(opened.ok).toBe(true);
    expect(calls[0]?.startsWith('PUT https://acct123.r2.cloudflarestorage.com/')).toBe(true);
    expect(calls.some((call) => call.startsWith('HEAD '))).toBe(true);
    expect(calls.some((call) => call.startsWith('GET '))).toBe(true);
  });
});

describe('the choice of store', () => {
  it('is the local directory in development and test', () => {
    expect(productStoreFromEnv({ NODE_ENV: 'test' }).kind).toBe('local');
    expect(productStoreFromEnv({ NODE_ENV: 'development' }).kind).toBe('local');
  });

  it('is R2 in production, and when asked for explicitly either way', () => {
    expect(productStoreFromEnv({ NODE_ENV: 'production' }).kind).toBe('r2');
    expect(productStoreFromEnv({ PRODUCT_STORE: 'r2' }).kind).toBe('r2');
    expect(productStoreFromEnv({ NODE_ENV: 'production', PRODUCT_STORE: 'local' }).kind).toBe('local');
  });

  it('writes somewhere inside the repository', async () => {
    const store = createLocalProductStore(LOCAL_DIR);
    await store.put({ name: 'checked.pdf', bytes: BYTES });
    expect(existsSync(`${LOCAL_DIR}/products/checked.pdf`)).toBe(true);
  });
});
