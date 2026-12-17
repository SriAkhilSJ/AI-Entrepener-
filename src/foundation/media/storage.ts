/**
 * The media storage port (security-design NFR7.3, performance-design NFR3.5).
 *
 * Rows carry small metadata; bytes live behind this interface under the key
 * `projects/<projectId>/<kind>/<mediaId>`. The key is always derived from the
 * row, never from a caller's string, so a storage adapter cannot be pointed at
 * another project's object by a request.
 *
 * Tests inject `createMemoryMediaStorage()`. The Supabase adapter is a deliberate
 * thin stub for now: the private bucket is provisioned at deployment time and no
 * test or local run calls it.
 */

export type MediaStoragePutInput = {
  key: string;
  bytes: Uint8Array;
  contentType: string;
};

export interface MediaStorage {
  readonly kind: string;
  put(input: MediaStoragePutInput): Promise<void>;
  get(input: { key: string }): Promise<Uint8Array | null>;
  delete(input: { key: string }): Promise<void>;
}

export type MemoryMediaStorage = MediaStorage & {
  readonly kind: 'memory';
  has(key: string): boolean;
  keys(): string[];
};

/**
 * In-memory adapter for tests and local development. Bytes are copied in and
 * out, so a caller mutating its buffer cannot change a stored object.
 */
export function createMemoryMediaStorage(): MemoryMediaStorage {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();

  return {
    kind: 'memory',

    async put({ key, bytes, contentType }) {
      objects.set(key, { bytes: new Uint8Array(bytes), contentType });
    },

    async get({ key }) {
      const entry = objects.get(key);
      return entry === undefined ? null : new Uint8Array(entry.bytes);
    },

    async delete({ key }) {
      objects.delete(key);
    },

    has(key) {
      return objects.has(key);
    },

    keys() {
      return [...objects.keys()];
    },
  };
}

/**
 * The production media storage when Supabase is configured, or undefined for
 * the in-memory fallback used by tests/local dev. Keeping this in one place
 * prevents a production render from silently storing bytes in process memory.
 */
export function mediaStorageFromEnv(
  env: Record<string, string | undefined> = process.env,
): MediaStorage | undefined {
  const configured = Boolean(
    env[SUPABASE_URL_ENV] || env[SUPABASE_SERVICE_ROLE_KEY_ENV] || env[SUPABASE_MEDIA_BUCKET_ENV],
  );
  return configured ? createSupabaseMediaStorage(env) : undefined;
}

export const SUPABASE_URL_ENV = 'SUPABASE_URL';
export const SUPABASE_SERVICE_ROLE_KEY_ENV = 'SUPABASE_SERVICE_ROLE_KEY';
export const SUPABASE_MEDIA_BUCKET_ENV = 'SUPABASE_MEDIA_BUCKET';

/**
 * Thin Supabase Storage adapter stub.
 *
 * TODO(u2-runtime): implement the private-bucket REST calls (PUT, GET, DELETE)
 * against `${SUPABASE_URL}/storage/v1/object/${bucket}/${key}` using the service
 * role key. Until then this adapter refuses loudly rather than silently writing
 * nowhere; tests inject `createMemoryMediaStorage()` and never call this stub.
 */
export function createSupabaseMediaStorage(
  env: Record<string, string | undefined> = process.env,
): MediaStorage {
  const base = (env[SUPABASE_URL_ENV] ?? '').trim().replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
  const key = (env[SUPABASE_SERVICE_ROLE_KEY_ENV] ?? '').trim();
  const bucket = (env[SUPABASE_MEDIA_BUCKET_ENV] ?? '').trim();
  const configured = base !== '' && key !== '' && bucket !== '';
  const headers = { apikey: key, authorization: `Bearer ${key}` };
  function requireConfigured(): void {
    if (!configured) {
      throw new Error('SUPABASE_MEDIA_STORAGE_NOT_CONFIGURED: Supabase Storage is not configured.');
    }
  }
  function objectUrl(kind: 'object' | 'authenticated', objectKey: string): string {
    const path = objectKey.split('/').map(encodeURIComponent).join('/');
    const prefix = kind === 'authenticated' ? 'object/authenticated' : 'object';
    return `${base}/storage/v1/${prefix}/${encodeURIComponent(bucket)}/${path}`;
  }

  return {
    kind: 'supabase',

    async put({ key: objectKey, bytes, contentType }) {
      requireConfigured();
      const payload = new Uint8Array(bytes);
      const response = await fetch(objectUrl('object', objectKey), {
        method: 'POST',
        headers: { ...headers, 'content-type': contentType, 'x-upsert': 'true' },
        body: new Blob([payload], { type: contentType }),
        redirect: 'manual',
      });
      if (!response.ok) throw new Error('SUPABASE_MEDIA_STORAGE_PUT_FAILED');
    },

    async get({ key: objectKey }) {
      requireConfigured();
      const response = await fetch(objectUrl('authenticated', objectKey), {
        method: 'GET',
        headers,
        redirect: 'manual',
      });
      if (response.status === 404 || response.status === 400) return null;
      if (!response.ok) throw new Error('SUPABASE_MEDIA_STORAGE_GET_FAILED');
      return new Uint8Array(await response.arrayBuffer());
    },

    async delete({ key: objectKey }) {
      requireConfigured();
      const response = await fetch(objectUrl('object', objectKey), {
        method: 'DELETE',
        headers,
        redirect: 'manual',
      });
      if (response.status === 404) return;
      if (!response.ok) throw new Error('SUPABASE_MEDIA_STORAGE_DELETE_FAILED');
    },
  };
}
