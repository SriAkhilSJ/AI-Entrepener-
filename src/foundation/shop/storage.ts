/**
 * The private product bucket (u4-shop, security-design §3, infrastructure §1).
 *
 * One port, two implementations, and the same shape u3 gave its image store:
 * a local directory for dev and tests, Cloudflare R2 for production. The bucket
 * is **private**: the buyer never sees a storage URL, because the download route
 * streams the object through the app.
 *
 * Three rules are mechanical here:
 *
 *   1. **The object name carries no title and no buyer.** 128 bits of randomness
 *      and `.pdf`, nothing else, so a guessed URL cannot reach another product.
 *   2. **A missing bucket is one sentence**, not a quiet write to a directory the
 *      free host will throw away.
 *   3. **`stat` is the check BR4.3 asks for**: a file that is missing or empty is
 *      not a product, and nothing is offered for it.
 *
 * SigV4 is signed here rather than pulled in: the unit ships on a free host with
 * no paid asset pipeline, and the two requests it needs (PUT, GET) are short.
 */

import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { failWith, ok, type Result } from '../../shared/result';
import { PRODUCT_BUCKET_MISSING_SENTENCE } from '../../shared/env';

/** BR4.3's size rule: an object over this is not a product. */
export const MAX_PRODUCT_BYTES = 2_000_000;

export const PRODUCT_STORE_ENV = 'PRODUCT_STORE';
export const PRODUCT_STORE_LOCAL = 'local';
export const PRODUCT_STORE_R2 = 'r2';
export const PRODUCT_STORE_SUPABASE = 'supabase';
export const SUPABASE_URL_ENV = 'SUPABASE_URL';
export const SUPABASE_SERVICE_ROLE_KEY_ENV = 'SUPABASE_SERVICE_ROLE_KEY';
export const SUPABASE_PRODUCT_BUCKET_ENV = 'SUPABASE_PRODUCT_BUCKET';
export const DEFAULT_SUPABASE_PRODUCT_BUCKET = 'ai-founder-products';

export type StoredFile = { fileRef: string; bytes: number };

export type ProductStore = {
  readonly kind: 'local' | 'r2' | 'supabase';
  put(input: { name: string; bytes: Uint8Array }): Promise<Result<StoredFile>>;
  stat(input: { fileRef: string }): Promise<Result<{ bytes: number }>>;
  open(input: { fileRef: string }): Promise<Result<{ body: ReadableStream<Uint8Array>; size: number }>>;
};

/** A random, opaque object name. Never derived from the title or the date. */
export function newFileName(): string {
  return `${randomBytes(16).toString('hex')}.pdf`;
}

export function fileRefFor(name: string): string {
  return `r2://products/${name}`;
}

/** `r2://products/ab.pdf`, `/products/ab.pdf` and a bare name all give the key. */
export function objectKeyOf(fileRef: string): string {
  const stripped = fileRef.replace(/^r2:\/\//i, '').replace(/^\/+/, '');
  return stripped.startsWith('products/') ? stripped : `products/${stripped}`;
}

/* -------------------------------------------------------------------------- *
 * SigV4 — just enough for a private bucket.
 * -------------------------------------------------------------------------- */

function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function amzDateOf(at: Date): string {
  return at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

export type R2Credential = {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

export type R2PutInput = R2Credential & {
  key: string;
  bytes: Uint8Array;
  contentType?: string;
  at?: Date;
};

/** A SigV4-signed `PUT`. Pure, so the signature can be asserted without a network call. */
export function r2SignedPut(input: R2PutInput): { url: string; headers: Record<string, string> } {
  const host = `${input.accountId}.r2.cloudflarestorage.com`;
  const path = `/${input.bucket}/${input.key}`;
  const contentType = input.contentType ?? 'application/pdf';
  const amzDate = amzDateOf(input.at ?? new Date());
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(input.bytes);

  const canonicalHeaders = [
    `content-type:${contentType}`,
    `host:${host}`,
    `x-amz-content-sha256:${payloadHash}`,
    `x-amz-date:${amzDate}`,
    '',
  ].join('\n');
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = ['PUT', path, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');

  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, dateStamp), 'auto'), 's3'), 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');

  return {
    url: `https://${host}${path}`,
    headers: {
      'content-type': contentType,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

export type R2GetInput = R2Credential & {
  key: string;
  method?: 'GET' | 'HEAD';
  /** Seconds the URL is good for. The design wants short-lived. */
  expiresSeconds?: number;
  at?: Date;
};

/** A presigned `GET`/`HEAD`, good for a minute by default. */
export function r2SignedGet(input: R2GetInput): string {
  const method = input.method ?? 'GET';
  const host = `${input.accountId}.r2.cloudflarestorage.com`;
  const path = `/${input.bucket}/${input.key}`;
  const amzDate = amzDateOf(input.at ?? new Date());
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const expires = String(input.expiresSeconds ?? 60);

  const query: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${input.accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': expires,
    'X-Amz-SignedHeaders': 'host',
  };
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(query[key] ?? '')}`)
    .join('&');
  const canonicalRequest = [method, path, canonicalQuery, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');

  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, dateStamp), 'auto'), 's3'), 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');

  return `https://${host}${path}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/* -------------------------------------------------------------------------- *
 * The two stores.
 * -------------------------------------------------------------------------- */

const STORE_FAILED = 'The file could not be stored, so nothing was offered.';
const READ_FAILED = 'The file could not be read just now.';

export function createLocalProductStore(root = process.env.PRODUCT_STORE_DIR ?? '.product-store'): ProductStore {
  const directory = join(root, 'products');
  const pathOf = (name: string): string => join(directory, name);

  return {
    kind: 'local',

    async put({ name, bytes }) {
      try {
        await mkdir(directory, { recursive: true });
        await writeFile(pathOf(name), bytes);
        return ok({ fileRef: fileRefFor(name), bytes: bytes.length });
      } catch {
        return failWith('FILE_STORE_FAILED', STORE_FAILED);
      }
    },

    async stat({ fileRef }) {
      try {
        const info = await stat(pathOf(objectKeyOf(fileRef).replace(/^products\//, '')));
        return ok({ bytes: info.size });
      } catch {
        return failWith('FILE_MISSING', 'The file is not there.');
      }
    },

    async open({ fileRef }) {
      const name = objectKeyOf(fileRef).replace(/^products\//, '');
      try {
        const info = await stat(pathOf(name));
        const stream = Readable.toWeb(createReadStream(pathOf(name))) as ReadableStream<Uint8Array>;
        return ok({ body: stream, size: info.size });
      } catch {
        return failWith('FILE_MISSING', READ_FAILED);
      }
    },
  };
}

export function createR2ProductStore(
  env: Record<string, string | undefined> = process.env,
  fetchImpl?: typeof fetch,
  now?: () => Date,
): ProductStore {
  const send: typeof fetch = fetchImpl ?? ((input, init) => fetch(input, init));

  function credential(): Result<R2Credential> {
    const accountId = (env.R2_ACCOUNT_ID ?? '').trim();
    const accessKeyId = (env.R2_ACCESS_KEY_ID ?? '').trim();
    const secretAccessKey = (env.R2_SECRET_ACCESS_KEY ?? '').trim();
    // The bucket comes from the same handle as the keys, so one `env` governs all
    // four values — a store built for a test cannot silently read production's.
    const bucket = (env.PRODUCT_BUCKET ?? '').trim();
    if (accountId === '' || accessKeyId === '' || secretAccessKey === '' || bucket === '') {
      return failWith('PRODUCT_BUCKET_MISSING', PRODUCT_BUCKET_MISSING_SENTENCE);
    }
    return ok({ accountId, bucket, accessKeyId, secretAccessKey });
  }

  const at = now === undefined ? undefined : now();

  return {
    kind: 'r2',

    async put({ name, bytes }) {
      const credentials = credential();
      if (!credentials.ok) return credentials;
      try {
        const signed = r2SignedPut({
          ...credentials.value,
          key: objectKeyOf(fileRefFor(name)),
          bytes,
          ...(at === undefined ? {} : { at }),
        });
        const payload = new Uint8Array(bytes);
        const response = await send(signed.url, {
          method: 'PUT',
          headers: signed.headers,
          body: new Blob([payload], { type: 'application/pdf' }),
          redirect: 'manual',
        });
        if (!response.ok) return failWith('FILE_STORE_FAILED', STORE_FAILED);
        return ok({ fileRef: fileRefFor(name), bytes: bytes.length });
      } catch {
        return failWith('FILE_STORE_FAILED', STORE_FAILED);
      }
    },

    async stat({ fileRef }) {
      const credentials = credential();
      if (!credentials.ok) return credentials;
      try {
        const url = r2SignedGet({
          ...credentials.value,
          key: objectKeyOf(fileRef),
          method: 'HEAD',
          ...(at === undefined ? {} : { at }),
        });
        const response = await send(url, { method: 'HEAD', redirect: 'manual' });
        if (!response.ok) return failWith('FILE_MISSING', 'The file is not there.');
        const length = Number.parseInt(response.headers.get('content-length') ?? '0', 10);
        return ok({ bytes: Number.isFinite(length) ? length : 0 });
      } catch {
        return failWith('FILE_MISSING', 'The file is not there.');
      }
    },

    async open({ fileRef }) {
      const credentials = credential();
      if (!credentials.ok) return credentials;
      try {
        const url = r2SignedGet({ ...credentials.value, key: objectKeyOf(fileRef), ...(at === undefined ? {} : { at }) });
        const response = await send(url, { method: 'GET', redirect: 'manual' });
        if (!response.ok || response.body === null) return failWith('FILE_MISSING', READ_FAILED);
        const length = Number.parseInt(response.headers.get('content-length') ?? '0', 10);
        return ok({ body: response.body, size: Number.isFinite(length) ? length : 0 });
      } catch {
        return failWith('FILE_MISSING', READ_FAILED);
      }
    },
  };
}

/** Supabase Storage product store (private bucket, streamed through the app). */
export function createSupabaseProductStore(
  env: Record<string, string | undefined> = process.env,
  fetchImpl?: typeof fetch,
): ProductStore {
  const send: typeof fetch = fetchImpl ?? ((input, init) => fetch(input, init));
  const base = (env[SUPABASE_URL_ENV] ?? '').trim().replace(/\/+$/, '');
  const key = (env[SUPABASE_SERVICE_ROLE_KEY_ENV] ?? '').trim();
  const bucket = (env[SUPABASE_PRODUCT_BUCKET_ENV] ?? DEFAULT_SUPABASE_PRODUCT_BUCKET).trim() || DEFAULT_SUPABASE_PRODUCT_BUCKET;

  function missing(): Result<never> | null {
    if (base === '' || key === '' || bucket === '') return failWith('PRODUCT_BUCKET_MISSING', PRODUCT_BUCKET_MISSING_SENTENCE);
    return null;
  }
  function objectUrl(fileRef: string): string {
    const path = objectKeyOf(fileRef).split('/').map(encodeURIComponent).join('/');
    return `${base}/storage/v1/object/authenticated/${encodeURIComponent(bucket)}/${path}`;
  }
  const authHeaders = { apikey: key, authorization: `Bearer ${key}` };

  return {
    kind: 'supabase',

    async put({ name, bytes }) {
      const fail = missing();
      if (fail) return fail;
      try {
        const path = `products/${encodeURIComponent(name)}`;
        const payload = new Uint8Array(bytes);
        const response = await send(`${base}/storage/v1/object/${encodeURIComponent(bucket)}/${path}`, {
          method: 'POST',
          headers: { ...authHeaders, 'content-type': 'application/pdf', 'x-upsert': 'true' },
          body: new Blob([payload], { type: 'application/pdf' }),
          redirect: 'manual',
        });
        if (!response.ok) return failWith('FILE_STORE_FAILED', STORE_FAILED);
        return ok({ fileRef: fileRefFor(name), bytes: bytes.length });
      } catch {
        return failWith('FILE_STORE_FAILED', STORE_FAILED);
      }
    },

    async stat({ fileRef }) {
      const fail = missing();
      if (fail) return fail;
      try {
        const response = await send(objectUrl(fileRef), { method: 'HEAD', headers: authHeaders, redirect: 'manual' });
        if (!response.ok) return failWith('FILE_MISSING', 'The file is not there.');
        const length = Number.parseInt(response.headers.get('content-length') ?? '0', 10);
        return ok({ bytes: Number.isFinite(length) ? length : 0 });
      } catch {
        return failWith('FILE_MISSING', 'The file is not there.');
      }
    },

    async open({ fileRef }) {
      const fail = missing();
      if (fail) return fail;
      try {
        const response = await send(objectUrl(fileRef), { method: 'GET', headers: authHeaders, redirect: 'manual' });
        if (!response.ok || response.body === null) return failWith('FILE_MISSING', READ_FAILED);
        const length = Number.parseInt(response.headers.get('content-length') ?? '0', 10);
        return ok({ body: response.body, size: Number.isFinite(length) ? length : 0 });
      } catch {
        return failWith('FILE_MISSING', READ_FAILED);
      }
    },
  };
}

/**
 * The choice: R2 in production, the local directory only where a dev or test
 * flag says so — because a free host throws its disk away, and a file
 * "stored" into it means a paid buyer with nothing to download.
 */
export function productStoreFromEnv(
  env: Record<string, string | undefined> = process.env,
  fetchImpl?: typeof fetch,
): ProductStore {
  const mode = (env[PRODUCT_STORE_ENV] ?? '').trim().toLowerCase();
  if (mode === PRODUCT_STORE_LOCAL) return createLocalProductStore(env.PRODUCT_STORE_DIR ?? '.product-store');
  if (mode === PRODUCT_STORE_R2) return createR2ProductStore(env, fetchImpl);
  if (mode === PRODUCT_STORE_SUPABASE) return createSupabaseProductStore(env, fetchImpl);
  if ((env.NODE_ENV ?? '') === 'production') return createR2ProductStore(env, fetchImpl);
  return createLocalProductStore(env.PRODUCT_STORE_DIR ?? '.product-store');
}

/** Reads a whole stored object. Only used where a full buffer is the answer (tests, a size check). */
export async function readWhole(store: ProductStore, fileRef: string): Promise<Result<Uint8Array>> {
  const opened = await store.open({ fileRef });
  if (!opened.ok) return opened;
  return ok(new Uint8Array(await new Response(opened.value.body).arrayBuffer()));
}
