/**
 * AES-256-GCM snapshot encryption, gzip helpers and strict manifest schema.
 *
 * Plaintext is gzipped then encrypted with a fresh 12-byte nonce; the stored
 * envelope is `{ keyVersion, nonce, authTag, ciphertext }` (base64 values).
 * The manifest checksum is the SHA-256 hex of the stored encrypted artifact
 * bytes, so it is verified before authenticated decryption. No key material
 * ever appears in an error, envelope, manifest or log.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { gunzip, gzip } from 'node:zlib';

import { UUID_PATTERN, opsError } from './errors';
import {
  MAX_SNAPSHOT_BYTES,
  MAX_V1_UNCOMPRESSED_BYTES,
  OpsError,
  type BackupKind,
  type BackupManifest,
} from './types';

export type BackupEnvelope = {
  keyVersion: number;
  nonce: string;
  authTag: string;
  ciphertext: string;
};

export type ParsedEncryptionKey = {
  key: Buffer;
  keyVersion: number;
};

export type EncryptionKeyRing = {
  active: ParsedEncryptionKey;
  keysByVersion: Map<number, Buffer>;
  resolve: (keyVersion: number) => Buffer | undefined;
};

export type KeyByVersion =
  | Map<number, Uint8Array | Buffer>
  | Record<number, Uint8Array | Buffer>
  | ((keyVersion: number) => Uint8Array | Buffer | null | undefined);

export function sha256Hex(input: Uint8Array | Buffer | string): string {
  return createHash('sha256').update(input).digest('hex');
}

export function manifestChecksum(artifactBytes: Uint8Array): string {
  return sha256Hex(artifactBytes);
}

export function gzipBytes(input: Uint8Array): Promise<Uint8Array> {
  if (!(input instanceof Uint8Array)) {
    return Promise.reject(opsError('ENCRYPT_FAILED', 'plaintext'));
  }
  return new Promise((resolve, reject) => {
    gzip(Buffer.from(input), (error, result) => {
      if (error) reject(opsError('ENCRYPT_FAILED', 'gzip'));
      else resolve(new Uint8Array(result));
    });
  });
}

export function gunzipBytes(
  input: Uint8Array,
  options: { maxOutputLength?: number } = {},
): Promise<Uint8Array> {
  if (!(input instanceof Uint8Array)) return Promise.reject(opsError('INTEGRITY_FAILED', 'gzip'));
  const max = options.maxOutputLength ?? MAX_V1_UNCOMPRESSED_BYTES;
  return new Promise((resolve, reject) => {
    const zlibOptions = { maxOutputLength: max };
    gunzip(Buffer.from(input), zlibOptions, (error, result) => {
      if (error) {
        const code = (error as { code?: string }).code;
        if (code === 'ERR_BUFFER_TOO_LARGE') reject(opsError('OVERSIZE', 'plaintext'));
        else reject(opsError('INTEGRITY_FAILED', 'gzip'));
        return;
      }
      resolve(new Uint8Array(result));
    });
  });
}

function decodeKeyMaterial(raw: unknown): Buffer {
  if (typeof raw !== 'string') throw opsError('ENCRYPT_FAILED', 'BACKUP_ENCRYPTION_KEY');
  const trimmed = raw.trim();
  if (trimmed === '') throw opsError('ENCRYPT_FAILED', 'BACKUP_ENCRYPTION_KEY');

  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    const key = Buffer.from(trimmed, 'hex');
    if (key.length === 32) return key;
  }
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    const normalized = trimmed.replace(/=+$/, '');
    if (normalized.length % 4 !== 1) {
      const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
      const key = Buffer.from(padded, 'base64');
      if (key.length === 32 && key.toString('base64').replace(/=+$/, '') === normalized) {
        return key;
      }
    }
  }
  throw opsError('ENCRYPT_FAILED', 'BACKUP_ENCRYPTION_KEY');
}

function keyVersionFromEnv(env: Record<string, string | undefined>): number {
  const raw = env['BACKUP_ENCRYPTION_KEY_VERSION'];
  if (raw === undefined || raw.trim() === '') return 1;
  const trimmed = raw.trim();
  if (!/^[1-9][0-9]{0,5}$/.test(trimmed)) {
    throw opsError('ENCRYPT_FAILED', 'BACKUP_ENCRYPTION_KEY_VERSION');
  }
  return Number.parseInt(trimmed, 10);
}

/** Resolves the active backup encryption key from env (hex or base64, 32 bytes). */
export function parseEncryptionKey(
  env: Record<string, string | undefined> = process.env,
): ParsedEncryptionKey {
  const keyVersion = keyVersionFromEnv(env);
  const versionedName = `BACKUP_ENCRYPTION_KEY_V${keyVersion}`;
  const versioned = env[versionedName];
  const raw =
    versioned !== undefined && versioned.trim() !== ''
      ? versioned
      : keyVersion === 1
        ? env['BACKUP_ENCRYPTION_KEY']
        : undefined;
  if (raw === undefined || raw.trim() === '') {
    throw opsError('ENCRYPT_FAILED', 'BACKUP_ENCRYPTION_KEY');
  }
  return { key: decodeKeyMaterial(raw), keyVersion };
}

/** Collects every available versioned key for verification/decryption. */
export function parseEncryptionKeyRing(
  env: Record<string, string | undefined> = process.env,
): EncryptionKeyRing {
  const active = parseEncryptionKey(env);
  const keysByVersion = new Map<number, Buffer>();
  const base = env['BACKUP_ENCRYPTION_KEY'];
  if (base !== undefined && base.trim() !== '') {
    keysByVersion.set(1, decodeKeyMaterial(base));
  }
  for (const [name, value] of Object.entries(env)) {
    const match = /^BACKUP_ENCRYPTION_KEY_V([1-9][0-9]{0,5})$/.exec(name);
    if (!match || value === undefined || value.trim() === '') continue;
    const version = Number.parseInt(match[1]!, 10);
    keysByVersion.set(version, decodeKeyMaterial(value));
  }
  keysByVersion.set(active.keyVersion, active.key);
  return {
    active,
    keysByVersion,
    resolve: (version) => keysByVersion.get(version),
  };
}

function encodeBase64(bytes: Buffer): string {
  return bytes.toString('base64');
}

function decodeBase64Strict(value: unknown): Buffer {
  if (typeof value !== 'string' || value === '') throw opsError('DECRYPT_FAILED', 'envelope');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw opsError('DECRYPT_FAILED', 'envelope');
  const normalized = value.replace(/=+$/, '');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const decoded = Buffer.from(padded, 'base64');
  if (decoded.length === 0 || decoded.toString('base64').replace(/=+$/, '') !== normalized) {
    throw opsError('DECRYPT_FAILED', 'envelope');
  }
  return decoded;
}

const ENVELOPE_KEYS = ['keyVersion', 'nonce', 'authTag', 'ciphertext'] as const;

function serializeEnvelope(envelope: BackupEnvelope): string {
  return JSON.stringify({
    keyVersion: envelope.keyVersion,
    nonce: envelope.nonce,
    authTag: envelope.authTag,
    ciphertext: envelope.ciphertext,
  });
}

export function parseEnvelope(envelopeBytes: Uint8Array | string): BackupEnvelope {
  let parsed: unknown;
  try {
    const text =
      typeof envelopeBytes === 'string'
        ? envelopeBytes
        : new TextDecoder().decode(envelopeBytes);
    parsed = JSON.parse(text);
  } catch {
    throw opsError('DECRYPT_FAILED', 'envelope');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw opsError('DECRYPT_FAILED', 'envelope');
  }
  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (
    keys.length !== ENVELOPE_KEYS.length ||
    !keys.every((key, index) => key === [...ENVELOPE_KEYS].sort()[index])
  ) {
    throw opsError('DECRYPT_FAILED', 'envelope');
  }
  const keyVersion = record['keyVersion'];
  if (typeof keyVersion !== 'number' || !Number.isInteger(keyVersion) || keyVersion < 1) {
    throw opsError('DECRYPT_FAILED', 'envelope');
  }
  decodeBase64Strict(record['nonce']);
  decodeBase64Strict(record['authTag']);
  decodeBase64Strict(record['ciphertext']);
  return {
    keyVersion,
    nonce: record['nonce'] as string,
    authTag: record['authTag'] as string,
    ciphertext: record['ciphertext'] as string,
  };
}

export type EncryptExportOptions = {
  maxEnvelopeBytes?: number;
  maxPlaintextBytes?: number;
};

/**
 * Gzips plaintext, encrypts with AES-256-GCM using a fresh 12-byte nonce and
 * returns the canonical envelope JSON bytes. Rejects with closed `OVERSIZE`
 * when the plaintext or stored envelope exceeds its limit.
 */
export async function encryptExport(
  plaintextBytes: Uint8Array,
  key: Uint8Array | Buffer,
  keyVersion = 1,
  options: EncryptExportOptions = {},
): Promise<Uint8Array> {
  try {
    if (!(plaintextBytes instanceof Uint8Array)) throw opsError('ENCRYPT_FAILED', 'plaintext');
    if (plaintextBytes.byteLength > (options.maxPlaintextBytes ?? MAX_V1_UNCOMPRESSED_BYTES)) {
      throw opsError('OVERSIZE', 'plaintext');
    }
    if (!(key instanceof Uint8Array) || key.byteLength !== 32) {
      throw opsError('ENCRYPT_FAILED', 'BACKUP_ENCRYPTION_KEY');
    }
    if (!Number.isInteger(keyVersion) || keyVersion < 1) {
      throw opsError('ENCRYPT_FAILED', 'BACKUP_ENCRYPTION_KEY_VERSION');
    }
    const compressed = Buffer.from(await gzipBytes(plaintextBytes));
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', Buffer.from(key), nonce);
    const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const envelope: BackupEnvelope = {
      keyVersion,
      nonce: encodeBase64(nonce),
      authTag: encodeBase64(authTag),
      ciphertext: encodeBase64(ciphertext),
    };
    const serialized = Buffer.from(serializeEnvelope(envelope), 'utf8');
    if (serialized.byteLength > (options.maxEnvelopeBytes ?? MAX_SNAPSHOT_BYTES)) {
      throw opsError('OVERSIZE', 'envelope');
    }
    return new Uint8Array(serialized);
  } catch (error) {
    if (error instanceof OpsError) throw error;
    throw opsError('ENCRYPT_FAILED');
  }
}

function lookupKey(keyByVersion: KeyByVersion, keyVersion: number): Uint8Array | undefined {
  if (typeof keyByVersion === 'function') {
    const key = keyByVersion(keyVersion);
    return key ?? undefined;
  }
  if (keyByVersion instanceof Map) return keyByVersion.get(keyVersion);
  return keyByVersion[keyVersion];
}

/**
 * Parses the envelope, validates key version availability and decrypts with
 * authenticated AES-256-GCM; any tamper/wrong key/nonce/tag fails with
 * `DECRYPT_FAILED` before plaintext is released. On success returns the
 * original plaintext bytes (gunzip after authentication).
 */
export async function decryptEnvelope(
  envelopeBytes: Uint8Array,
  keyByVersion: KeyByVersion,
  options: { maxPlaintextBytes?: number } = {},
): Promise<Uint8Array> {
  const envelope = parseEnvelope(envelopeBytes);
  const nonce = decodeBase64Strict(envelope.nonce);
  const authTag = decodeBase64Strict(envelope.authTag);
  const ciphertext = decodeBase64Strict(envelope.ciphertext);
  if (nonce.length !== 12 || authTag.length !== 16) {
    throw opsError('DECRYPT_FAILED', 'envelope');
  }
  const key = lookupKey(keyByVersion, envelope.keyVersion);
  if (key === undefined || !(key instanceof Uint8Array) || key.byteLength !== 32) {
    throw opsError('DECRYPT_FAILED', 'BACKUP_ENCRYPTION_KEY');
  }
  let compressed: Buffer;
  try {
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key), nonce);
    decipher.setAuthTag(authTag);
    compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw opsError('DECRYPT_FAILED', 'envelope');
  }
  return gunzipBytes(compressed, {
    maxOutputLength: options.maxPlaintextBytes ?? MAX_V1_UNCOMPRESSED_BYTES,
  });
}

/* -------------------------------------------------------------------------- *
 * Strict manifest schema.
 * -------------------------------------------------------------------------- */

const MANIFEST_KEYS = ['snapshotId', 'createdAt', 'bytes', 'checksum', 'keyVersion', 'kind'];
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export function isValidIsoInstant(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_UTC.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}

export function validateManifest(value: unknown): BackupManifest {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw opsError('INTEGRITY_FAILED', 'manifest');
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (
    keys.length !== MANIFEST_KEYS.length ||
    !keys.every((key, index) => key === [...MANIFEST_KEYS].sort()[index])
  ) {
    throw opsError('INTEGRITY_FAILED', 'manifest');
  }
  const snapshotId = record['snapshotId'];
  const createdAt = record['createdAt'];
  const bytes = record['bytes'];
  const checksum = record['checksum'];
  const keyVersion = record['keyVersion'];
  const kind = record['kind'];
  if (typeof snapshotId !== 'string' || !UUID_PATTERN.test(snapshotId)) {
    throw opsError('INTEGRITY_FAILED', 'manifest');
  }
  if (!isValidIsoInstant(createdAt)) throw opsError('INTEGRITY_FAILED', 'manifest');
  if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes <= 0) {
    throw opsError('INTEGRITY_FAILED', 'manifest');
  }
  if (typeof checksum !== 'string' || !/^[0-9a-f]{64}$/.test(checksum)) {
    throw opsError('INTEGRITY_FAILED', 'manifest');
  }
  if (typeof keyVersion !== 'number' || !Number.isInteger(keyVersion) || keyVersion < 1) {
    throw opsError('INTEGRITY_FAILED', 'manifest');
  }
  if (kind !== 'daily' && kind !== 'weekly') throw opsError('INTEGRITY_FAILED', 'manifest');
  return {
    snapshotId,
    createdAt,
    bytes,
    checksum,
    keyVersion,
    kind: kind as BackupKind,
  };
}

export function buildManifest(input: BackupManifest): BackupManifest {
  return validateManifest({
    snapshotId: input.snapshotId,
    createdAt: input.createdAt,
    bytes: input.bytes,
    checksum: input.checksum,
    keyVersion: input.keyVersion,
    kind: input.kind,
  });
}

export function serializeManifest(manifest: BackupManifest): string {
  const safe = validateManifest(manifest);
  return JSON.stringify({
    snapshotId: safe.snapshotId,
    createdAt: safe.createdAt,
    bytes: safe.bytes,
    checksum: safe.checksum,
    keyVersion: safe.keyVersion,
    kind: safe.kind,
  });
}

export function parseManifest(text: string): BackupManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw opsError('INTEGRITY_FAILED', 'manifest');
  }
  return validateManifest(parsed);
}
