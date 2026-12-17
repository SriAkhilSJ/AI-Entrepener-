/**
 * Project-scoped media and expiring delivery links (W6, BR2.14, NFR7.3–7.4).
 *
 * `put` writes the object under `projects/<projectId>/<kind>/<mediaId>` before
 * recording the row. `get` and `delete` always start from `scope(projectId)`:
 * another project's media is `NotFound`, not a forbidden row. A delivery grant
 * is created only after the media row is confirmed to belong to the project, so
 * a refusal never mints a token or writes a grant.
 *
 * The delivery token is an HMAC over the grant's (projectId, mediaId, expiresAt,
 * maxDownloads, nonce) plus the grant id, signed with `SESSION_SECRET`. Reading
 * a token increments the download count with one conditional update —
 * `downloads < max_downloads AND expires_at > now()` — so two concurrent readers
 * cannot both take the last download; zero updated rows is the refusal.
 */

import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';

import type { Db, Tx } from '../db/client';
import { scope } from '../db/tenancy';
import {
  deliveryGrants,
  mediaObjects,
  type DeliveryGrantRow,
  type MediaKindValue,
  type MediaObjectRow,
} from '../db/u2-schema';
import { requireOwnedProject } from '../project/repo';
import {
  createMemoryMediaStorage,
  type MediaStorage,
} from './storage';

type Handle = Db | Tx;

export const DEFAULT_LINK_TTL_SECONDS = 7 * 24 * 60 * 60;
export const DEFAULT_MAX_DOWNLOADS = 5;
export const MEDIA_KINDS: readonly MediaKindValue[] = [
  'image',
  'carousel_slide',
  'reel',
  'product_file',
];

/* -------------------------------------------------------------------------- *
 * Refusals.
 * -------------------------------------------------------------------------- */

export type MediaErrorCode =
  | 'NOT_FOUND'
  | 'INVALID_INPUT'
  | 'INVALID_TOKEN'
  | 'LINK_EXPIRED'
  | 'LINK_USED'
  | 'LINK_REFUSED'
  | 'STORAGE_FAILED'
  | 'PRODUCT_FILE_HAS_DELIVERED_SALE'
  | 'SECRET_MISSING';

export class MediaError extends Error {
  readonly code: MediaErrorCode;
  readonly retryable = false;

  constructor(code: MediaErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'MediaError';
    this.code = code;
  }
}

export class MediaNotFound extends MediaError {
  constructor(message = 'That media item is not here.') {
    super('NOT_FOUND', message);
    this.name = 'MediaNotFound';
  }
}

export { MediaNotFound as NotFound };

/* -------------------------------------------------------------------------- *
 * Public shapes.
 * -------------------------------------------------------------------------- */

export type MediaRecord = {
  mediaId: string;
  projectId: string;
  kind: MediaKindValue;
  key: string;
  bytes: number;
  contentType: string;
  ownerKind: string;
  ownerId: string;
  expiresAt: string | null;
  retentionDays: number | null;
};

export type DeliveryGrantRecord = {
  grantId: string;
  projectId: string;
  mediaId: string;
  expiresAt: string;
  maxDownloads: number;
  downloads: number;
};

export type DeliveryLink = {
  token: string;
  grantId: string;
  projectId: string;
  mediaId: string;
  expiresAt: string;
  maxDownloads: number;
  downloads: number;
};

export type MediaWithBytes = {
  media: MediaRecord;
  bytes: Uint8Array;
};

export type DeliveryContent = {
  grant: DeliveryGrantRecord;
  media: MediaRecord;
  bytes: Uint8Array;
};

export type PutMediaMeta = {
  contentType?: string;
  ownerKind?: string;
  ownerId?: string;
  expiresAt?: Date | string | null;
  retentionDays?: number | null;
};

export type DeliveryLinkOptions = {
  expiresInSeconds?: number;
  maxDownloads?: number;
  now?: () => Date;
  secret?: string;
  /** When supplied, confirms the project belongs to this owner before minting anything. */
  ownerId?: string;
};

export type MediaStoreDeps = {
  storage?: MediaStorage;
  now?: () => Date;
  secret?: string;
};

export type ReadDeliveryOptions = {
  now?: () => Date;
  secret?: string;
  storage?: MediaStorage;
};

/* -------------------------------------------------------------------------- *
 * Helpers.
 * -------------------------------------------------------------------------- */

let fallbackStorage: MediaStorage | null = null;

/**
 * A caller-supplied adapter always wins. The module-level memory fallback only
 * keeps simple callers (and tests that do not inject one) coherent; production
 * passes an explicit adapter.
 */
function storageOrDefault(storage?: MediaStorage): MediaStorage {
  if (storage !== undefined) return storage;
  if (fallbackStorage === null) fallbackStorage = createMemoryMediaStorage();
  return fallbackStorage;
}

function asDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function iso(value: Date | string): string {
  return asDate(value).toISOString();
}

function nonEmpty(value: unknown, field: string, fallback?: string): string {
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  if (fallback !== undefined) return fallback;
  throw new MediaError('INVALID_INPUT', `${field} is required.`);
}

function validateKind(kind: unknown): MediaKindValue {
  if (typeof kind !== 'string' || !MEDIA_KINDS.includes(kind as MediaKindValue)) {
    throw new MediaError('INVALID_INPUT', `Unknown media kind ${String(kind)}.`);
  }
  return kind as MediaKindValue;
}

function validateMediaId(mediaId: unknown): string {
  if (typeof mediaId !== 'string' || mediaId.trim() === '') {
    throw new MediaError('INVALID_INPUT', 'mediaId is required.');
  }
  return mediaId.trim();
}

function parsePositiveInteger(value: unknown, field: string, fallback?: number): number {
  const resolved = value === undefined || value === null ? fallback : value;
  if (
    typeof resolved !== 'number' ||
    !Number.isFinite(resolved) ||
    !Number.isInteger(resolved) ||
    resolved <= 0
  ) {
    throw new MediaError('INVALID_INPUT', `${field} must be a positive integer.`);
  }
  return resolved;
}

function mapMedia(row: MediaObjectRow): MediaRecord {
  return {
    mediaId: row.mediaId,
    projectId: row.projectId,
    kind: row.kind,
    key: row.key,
    bytes: row.bytes,
    contentType: row.contentType,
    ownerKind: row.ownerKind,
    ownerId: row.ownerId,
    expiresAt: row.expiresAt === null ? null : iso(row.expiresAt),
    retentionDays: row.retentionDays,
  };
}

function mapGrant(row: DeliveryGrantRow): DeliveryGrantRecord {
  return {
    grantId: row.grantId,
    projectId: row.projectId,
    mediaId: row.mediaId,
    expiresAt: iso(row.expiresAt),
    maxDownloads: row.maxDownloads,
    downloads: row.downloads,
  };
}

function resolveSecret(explicit?: string): string {
  const secret = explicit ?? process.env.SESSION_SECRET;
  if (typeof secret !== 'string' || secret.trim() === '') {
    throw new MediaError('SECRET_MISSING', 'The server is missing SESSION_SECRET.');
  }
  return secret;
}

export function mediaKey(projectId: string, kind: MediaKindValue, mediaId: string): string {
  return `projects/${projectId}/${kind}/${mediaId}`;
}

/* -------------------------------------------------------------------------- *
 * Delivery token.
 * -------------------------------------------------------------------------- */

type TokenPayload = {
  grantId: string;
  projectId: string;
  mediaId: string;
  expiresAt: string;
  maxDownloads: number;
  nonce: string;
};

function tokenMessage(payload: TokenPayload): string {
  // The canonical signed tuple is unambiguous because it is a JSON array.
  // grantId is bound too, so one grant's signature cannot be replayed on another.
  return JSON.stringify([
    payload.grantId,
    payload.projectId,
    payload.mediaId,
    payload.expiresAt,
    payload.maxDownloads,
    payload.nonce,
  ]);
}

function signDeliveryToken(payload: TokenPayload, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = createHmac('sha256', secret).update(tokenMessage(payload), 'utf8').digest('base64url');
  return `${encoded}.${signature}`;
}

function parseTokenPayload(raw: unknown): TokenPayload | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const grantId = record['grantId'];
  const projectId = record['projectId'];
  const mediaId = record['mediaId'];
  const expiresAt = record['expiresAt'];
  const maxDownloads = record['maxDownloads'];
  const nonce = record['nonce'];
  if (
    typeof grantId !== 'string' ||
    grantId === '' ||
    typeof projectId !== 'string' ||
    projectId === '' ||
    typeof mediaId !== 'string' ||
    mediaId === '' ||
    typeof expiresAt !== 'string' ||
    Number.isNaN(new Date(expiresAt).getTime()) ||
    typeof maxDownloads !== 'number' ||
    !Number.isInteger(maxDownloads) ||
    maxDownloads <= 0 ||
    typeof nonce !== 'string' ||
    nonce === ''
  ) {
    return null;
  }
  return { grantId, projectId, mediaId, expiresAt, maxDownloads, nonce };
}

function verifyDeliveryToken(token: string, secret: string): TokenPayload {
  if (typeof token !== 'string' || token.trim() === '') {
    throw new MediaError('INVALID_TOKEN', 'This delivery link isn’t one I recognise.');
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new MediaError('INVALID_TOKEN', 'This delivery link isn’t one I recognise.');
  }
  const [encoded, provided] = parts;
  if (!encoded || !provided) {
    throw new MediaError('INVALID_TOKEN', 'This delivery link isn’t one I recognise.');
  }

  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    throw new MediaError('INVALID_TOKEN', 'This delivery link isn’t one I recognise.');
  }
  const payload = parseTokenPayload(decoded);
  if (payload === null) {
    throw new MediaError('INVALID_TOKEN', 'This delivery link isn’t one I recognise.');
  }

  const expected = createHmac('sha256', secret).update(tokenMessage(payload), 'utf8').digest();
  let supplied: Buffer;
  try {
    supplied = Buffer.from(provided, 'base64url');
  } catch {
    throw new MediaError('INVALID_TOKEN', 'This delivery link isn’t one I recognise.');
  }
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw new MediaError('INVALID_TOKEN', 'This delivery link isn’t one I recognise.');
  }
  return payload;
}

/* -------------------------------------------------------------------------- *
 * put / get / delete.
 * -------------------------------------------------------------------------- */

export async function putMedia(
  db: Handle,
  rawProjectId: string,
  kindInput: MediaKindValue,
  bytesInput: Uint8Array,
  meta: PutMediaMeta = {},
  deps: MediaStoreDeps = {},
): Promise<MediaRecord> {
  const projectId = scope(rawProjectId).projectId;
  const kind = validateKind(kindInput);
  if (!(bytesInput instanceof Uint8Array)) {
    throw new MediaError('INVALID_INPUT', 'Media bytes must be a Uint8Array.');
  }
  const bytes = new Uint8Array(bytesInput);
  const contentType = nonEmpty(meta.contentType, 'contentType', 'application/octet-stream');
  const ownerKind = nonEmpty(meta.ownerKind, 'ownerKind', 'unknown');
  const ownerId = nonEmpty(meta.ownerId, 'ownerId', 'unknown');

  let expiresAt: Date | null = null;
  if (meta.expiresAt !== undefined && meta.expiresAt !== null) {
    const parsed = meta.expiresAt instanceof Date ? new Date(meta.expiresAt.getTime()) : new Date(meta.expiresAt);
    if (Number.isNaN(parsed.getTime())) {
      throw new MediaError('INVALID_INPUT', 'expiresAt must be a valid instant.');
    }
    expiresAt = parsed;
  }

  let retentionDays: number | null = null;
  if (meta.retentionDays !== undefined && meta.retentionDays !== null) {
    retentionDays = parsePositiveInteger(meta.retentionDays, 'retentionDays');
  }

  const storage = storageOrDefault(deps.storage);
  const mediaId = randomUUID();
  const key = mediaKey(projectId, kind, mediaId);

  try {
    await storage.put({ key, bytes, contentType });
  } catch {
    throw new MediaError('STORAGE_FAILED', 'The media file could not be stored.');
  }

  try {
    const [row] = await db
      .insert(mediaObjects)
      .values({
        mediaId,
        projectId,
        kind,
        key,
        bytes: bytes.byteLength,
        contentType,
        ownerKind,
        ownerId,
        expiresAt,
        retentionDays,
      })
      .returning();
    if (!row) throw new Error('media insert wrote no row');
    return mapMedia(row);
  } catch (error) {
    await storage.delete({ key }).catch(() => undefined);
    throw error;
  }
}

export async function getMedia(
  db: Handle,
  rawProjectId: string,
  mediaIdInput: string,
  deps: MediaStoreDeps = {},
): Promise<MediaWithBytes> {
  const projectId = scope(rawProjectId).projectId;
  const mediaId = validateMediaId(mediaIdInput);

  const [row] = await db
    .select()
    .from(mediaObjects)
    .where(and(eq(mediaObjects.mediaId, mediaId), eq(mediaObjects.projectId, projectId)))
    .limit(1);
  if (!row) throw new MediaNotFound();

  const storage = storageOrDefault(deps.storage);
  let bytes: Uint8Array | null;
  try {
    bytes = await storage.get({ key: row.key });
  } catch {
    throw new MediaError('STORAGE_FAILED', 'The media file could not be read.');
  }
  if (bytes === null) {
    throw new MediaError('STORAGE_FAILED', 'The media file is missing from storage.');
  }
  return { media: mapMedia(row), bytes };
}

async function hasDeliveredSale(db: Handle, row: MediaObjectRow): Promise<boolean> {
  const result = (await db.execute(
    sql`SELECT 1 AS found
        FROM sale s
        JOIN shop_product p ON p.product_id = s.product_id
        WHERE s.state = 'delivered'
          AND (p.product_id = ${row.ownerId} OR p.file_ref = ${row.key})
        LIMIT 1`,
  )) as unknown;
  const rows = Array.isArray(result)
    ? (result as unknown[])
    : ((result as { rows?: unknown[] }).rows ?? []);
  if (rows.length > 0) return true;
  // U6 Commerce: a product_file referenced by a delivered commerce_sale is
  // refused deletion too (BR6.4 / C6). Fail closed: a DB error propagates and
  // refuses deletion rather than letting the guard report no delivered sale.
  const u6Result = (await db.execute(
    sql`SELECT 1 AS found
        FROM commerce_sale cs
        JOIN commerce_listing cl ON cl.listing_id = cs.listing_id
        WHERE cs.state = 'Delivered'
          AND cl.file_media_id = ${row.mediaId}
        LIMIT 1`,
  )) as unknown;
  const u6Rows = Array.isArray(u6Result)
    ? (u6Result as unknown[])
    : ((u6Result as { rows?: unknown[] }).rows ?? []);
  return u6Rows.length > 0;
}

export async function deleteMedia(
  db: Handle,
  rawProjectId: string,
  mediaIdInput: string,
  deps: MediaStoreDeps = {},
): Promise<{ deleted: true }> {
  const projectId = scope(rawProjectId).projectId;
  const mediaId = validateMediaId(mediaIdInput);

  const [row] = await db
    .select()
    .from(mediaObjects)
    .where(and(eq(mediaObjects.mediaId, mediaId), eq(mediaObjects.projectId, projectId)))
    .limit(1);
  if (!row) throw new MediaNotFound();

  // A product file that has been sold and delivered stays available until the
  // owner withdraws the product; deleting it would leave a buyer with no file.
  if (row.kind === 'product_file' && (await hasDeliveredSale(db, row))) {
    throw new MediaError(
      'PRODUCT_FILE_HAS_DELIVERED_SALE',
      'This file belongs to a delivered sale, so it cannot be deleted.',
    );
  }

  const storage = storageOrDefault(deps.storage);
  try {
    await storage.delete({ key: row.key });
  } catch {
    throw new MediaError('STORAGE_FAILED', 'The media file could not be deleted.');
  }

  await db
    .delete(mediaObjects)
    .where(and(eq(mediaObjects.mediaId, mediaId), eq(mediaObjects.projectId, projectId)));
  return { deleted: true };
}

/* -------------------------------------------------------------------------- *
 * deliveryLink / readDelivery.
 * -------------------------------------------------------------------------- */

export async function deliveryLink(
  db: Db,
  rawProjectId: string,
  mediaIdInput: string,
  options: DeliveryLinkOptions = {},
  deps: MediaStoreDeps = {},
): Promise<DeliveryLink> {
  const projectId = scope(rawProjectId).projectId;
  if (options.ownerId !== undefined) {
    await requireOwnedProject(db, options.ownerId, projectId);
  }
  const mediaId = validateMediaId(mediaIdInput);

  // The media must already belong to this project — refused before a token exists.
  const [media] = await db
    .select({ mediaId: mediaObjects.mediaId })
    .from(mediaObjects)
    .where(and(eq(mediaObjects.mediaId, mediaId), eq(mediaObjects.projectId, projectId)))
    .limit(1);
  if (!media) throw new MediaNotFound();

  const expiresInSeconds = parsePositiveInteger(
    options.expiresInSeconds,
    'expiresInSeconds',
    DEFAULT_LINK_TTL_SECONDS,
  );
  const maxDownloads = parsePositiveInteger(
    options.maxDownloads,
    'maxDownloads',
    DEFAULT_MAX_DOWNLOADS,
  );
  const secret = resolveSecret(options.secret ?? deps.secret);
  const now = options.now ?? deps.now ?? (() => new Date());
  const at = now();
  const expiresAt = new Date(at.getTime() + expiresInSeconds * 1000);
  const nonce = randomBytes(16).toString('base64url');

  const [grant] = await db
    .insert(deliveryGrants)
    .values({
      projectId,
      mediaId,
      expiresAt,
      maxDownloads,
      downloads: 0,
    })
    .returning();
  if (!grant) throw new MediaError('STORAGE_FAILED', 'The delivery link could not be recorded.');

  const storedExpiry = iso(grant.expiresAt);
  const token = signDeliveryToken(
    {
      grantId: grant.grantId,
      projectId,
      mediaId,
      expiresAt: storedExpiry,
      maxDownloads,
      nonce,
    },
    secret,
  );

  return {
    token,
    grantId: grant.grantId,
    projectId,
    mediaId,
    expiresAt: storedExpiry,
    maxDownloads,
    downloads: grant.downloads,
  };
}

export async function readDelivery(
  db: Db,
  token: string,
  options: ReadDeliveryOptions = {},
): Promise<DeliveryContent> {
  const secret = resolveSecret(options.secret);
  const payload = verifyDeliveryToken(token, secret);
  const now = options.now ?? (() => new Date());
  const at = now();

  // One conditional update is the lock: two readers racing for the last download
  // cannot both match, and an expired grant matches no row.
  const [updated] = await db
    .update(deliveryGrants)
    .set({ downloads: sql`${deliveryGrants.downloads} + 1` })
    .where(
      and(
        eq(deliveryGrants.grantId, payload.grantId),
        eq(deliveryGrants.projectId, payload.projectId),
        eq(deliveryGrants.mediaId, payload.mediaId),
        sql`${deliveryGrants.downloads} < ${deliveryGrants.maxDownloads}`,
        sql`${deliveryGrants.expiresAt} > ${at}`,
      ),
    )
    .returning();

  if (!updated) {
    const [existing] = await db
      .select()
      .from(deliveryGrants)
      .where(
        and(
          eq(deliveryGrants.grantId, payload.grantId),
          eq(deliveryGrants.projectId, payload.projectId),
          eq(deliveryGrants.mediaId, payload.mediaId),
        ),
      )
      .limit(1);
    if (!existing) {
      throw new MediaError('INVALID_TOKEN', 'This delivery link isn’t one I recognise.');
    }
    if (asDate(existing.expiresAt).getTime() <= at.getTime()) {
      throw new MediaError('LINK_EXPIRED', 'This delivery link has expired.');
    }
    if (existing.downloads >= existing.maxDownloads) {
      throw new MediaError('LINK_USED', 'This delivery link has been used its allowed number of times.');
    }
    throw new MediaError('LINK_REFUSED', 'This delivery link cannot be used.');
  }

  const [media] = await db
    .select()
    .from(mediaObjects)
    .where(
      and(
        eq(mediaObjects.mediaId, payload.mediaId),
        eq(mediaObjects.projectId, payload.projectId),
      ),
    )
    .limit(1);
  if (!media) throw new MediaNotFound();

  const storage = storageOrDefault(options.storage);
  let bytes: Uint8Array | null;
  try {
    bytes = await storage.get({ key: media.key });
  } catch {
    throw new MediaError('STORAGE_FAILED', 'The media file could not be read.');
  }
  if (bytes === null) {
    throw new MediaError('STORAGE_FAILED', 'The media file is missing from storage.');
  }

  return {
    grant: mapGrant(updated),
    media: mapMedia(media),
    bytes,
  };
}

/* -------------------------------------------------------------------------- *
 * Bound store and named convenience exports.
 * -------------------------------------------------------------------------- */

export type MediaStore = {
  put(
    projectId: string,
    kind: MediaKindValue,
    bytes: Uint8Array,
    meta?: PutMediaMeta,
  ): Promise<MediaRecord>;
  get(projectId: string, mediaId: string): Promise<MediaWithBytes>;
  delete(projectId: string, mediaId: string): Promise<{ deleted: true }>;
  deliveryLink(
    projectId: string,
    mediaId: string,
    options?: DeliveryLinkOptions,
  ): Promise<DeliveryLink>;
  readDelivery(token: string, options?: ReadDeliveryOptions): Promise<DeliveryContent>;
};

export type CreateMediaStoreOptions = {
  db: Db;
  storage?: MediaStorage;
  now?: () => Date;
  secret?: string;
};

/** A store bound to one database handle, storage adapter and clock. */
export function createMediaStore(options: CreateMediaStoreOptions): MediaStore {
  const db = options.db;
  const storage = storageOrDefault(options.storage);

  return {
    put(projectId, kind, bytes, meta = {}) {
      return putMedia(db, projectId, kind, bytes, meta, {
        storage,
        ...(options.now ? { now: options.now } : {}),
        ...(options.secret ? { secret: options.secret } : {}),
      });
    },
    get(projectId, mediaId) {
      return getMedia(db, projectId, mediaId, { storage });
    },
    delete(projectId, mediaId) {
      return deleteMedia(db, projectId, mediaId, { storage });
    },
    deliveryLink(projectId, mediaId, linkOptions = {}) {
      return deliveryLink(
        db,
        projectId,
        mediaId,
        {
          ...(options.now ? { now: options.now } : {}),
          ...(options.secret ? { secret: options.secret } : {}),
          ...linkOptions,
        },
        { storage },
      );
    },
    readDelivery(token, readOptions = {}) {
      return readDelivery(
        db,
        token,
        {
          storage,
          ...(options.now ? { now: options.now } : {}),
          ...(options.secret ? { secret: options.secret } : {}),
          ...readOptions,
        },
      );
    },
  };
}

export const put = putMedia;
export const get = getMedia;
