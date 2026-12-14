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
  const configured = [
    env[SUPABASE_URL_ENV],
    env[SUPABASE_SERVICE_ROLE_KEY_ENV],
    env[SUPABASE_MEDIA_BUCKET_ENV],
  ].some((value) => typeof value === 'string' && value.trim() !== '');

  const unavailable = async (): Promise<never> => {
    throw new Error(
      configured
        ? 'SUPABASE_MEDIA_STORAGE_NOT_IMPLEMENTED: the Supabase media adapter is still a TODO stub.'
        : 'SUPABASE_MEDIA_STORAGE_NOT_CONFIGURED: the Supabase media adapter has no configuration and is a TODO stub.',
    );
  };

  return {
    kind: 'supabase',
    put: unavailable,
    get: unavailable,
    delete: unavailable,
  };
}
