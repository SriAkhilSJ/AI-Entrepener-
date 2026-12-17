import { describe, expect, it } from 'vitest';
import {
  buildManifest,
  decryptEnvelope,
  encryptExport,
  gzipBytes,
  gunzipBytes,
  manifestChecksum,
  parseEncryptionKey,
  parseEncryptionKeyRing,
  parseEnvelope,
  parseManifest,
  serializeManifest,
  sha256Hex,
  validateManifest,
} from '../../src/foundation/operations/crypto';

const KEY_HEX = 'a1'.repeat(32);
const KEY_BUFFER = Buffer.from(KEY_HEX, 'hex');
const SNAPSHOT = '22222222-2222-4222-8222-222222222222';

function keyEnv(): Record<string, string | undefined> {
  return { BACKUP_ENCRYPTION_KEY: KEY_HEX, BACKUP_ENCRYPTION_KEY_VERSION: '1' };
}

function manifestFixture(artifactBytes: Uint8Array) {
  return buildManifest({
    snapshotId: SNAPSHOT,
    createdAt: '2026-12-16T00:00:00.000Z',
    bytes: artifactBytes.byteLength,
    checksum: manifestChecksum(artifactBytes),
    keyVersion: 1,
    kind: 'daily',
  });
}

describe('backup encryption', () => {
  it('round-trips gzip + AES-256-GCM with hex and base64 keys', async () => {
    const plaintext = new TextEncoder().encode('{"format":"u9-logical-v1","tables":[]}');
    const encryptedHex = await encryptExport(plaintext, parseEncryptionKey(keyEnv()).key, 1);
    expect(encryptedHex).toBeInstanceOf(Uint8Array);
    const decrypted = await decryptEnvelope(encryptedHex, parseEncryptionKeyRing(keyEnv()).keysByVersion);
    expect(new TextDecoder().decode(decrypted)).toBe(new TextDecoder().decode(plaintext));

    const base64Env = { BACKUP_ENCRYPTION_KEY: KEY_BUFFER.toString('base64') };
    const encryptedB64 = await encryptExport(plaintext, parseEncryptionKey(base64Env).key, 1);
    const out = await decryptEnvelope(encryptedB64, parseEncryptionKeyRing(base64Env).keysByVersion);
    expect(new TextDecoder().decode(out)).toBe(new TextDecoder().decode(plaintext));
  });

  it('uses a fresh nonce so the same plaintext produces different ciphertext', async () => {
    const plaintext = new TextEncoder().encode('same input');
    const a = await encryptExport(plaintext, KEY_BUFFER, 1);
    const b = await encryptExport(plaintext, KEY_BUFFER, 1);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
    expect(parseEnvelope(a).nonce).not.toBe(parseEnvelope(b).nonce);
  });

  it('rejects wrong keys and tampered ciphertext/nonce/authTag/keyVersion without plaintext', async () => {
    const plaintext = new TextEncoder().encode('secret payload body');
    const encrypted = await encryptExport(plaintext, KEY_BUFFER, 1);
    const wrongKey = Buffer.alloc(32, 9);
    await expect(decryptEnvelope(encrypted, new Map([[1, wrongKey]]))).rejects.toMatchObject({ code: 'DECRYPT_FAILED' });

    const envelope = parseEnvelope(encrypted);
    const tamper = (mutator: (obj: Record<string, unknown>) => void) => {
      const copy = { ...envelope } as Record<string, unknown>;
      mutator(copy);
      return new TextEncoder().encode(JSON.stringify(copy));
    };
    const cipherB64 = Buffer.from(envelope.ciphertext, 'base64');
    cipherB64[0] = (cipherB64[0] ?? 0) ^ 0xff;
    await expect(decryptEnvelope(tamper((o) => { o.ciphertext = cipherB64.toString('base64'); }), new Map([[1, KEY_BUFFER]]))).rejects.toMatchObject({ code: 'DECRYPT_FAILED' });

    const nonce = Buffer.from(envelope.nonce, 'base64');
    nonce[0] = (nonce[0] ?? 0) ^ 0x01;
    await expect(decryptEnvelope(tamper((o) => { o.nonce = nonce.toString('base64'); }), new Map([[1, KEY_BUFFER]]))).rejects.toMatchObject({ code: 'DECRYPT_FAILED' });

    const tag = Buffer.from(envelope.authTag, 'base64');
    tag[0] = (tag[0] ?? 0) ^ 0x01;
    await expect(decryptEnvelope(tamper((o) => { o.authTag = tag.toString('base64'); }), new Map([[1, KEY_BUFFER]]))).rejects.toMatchObject({ code: 'DECRYPT_FAILED' });

    await expect(decryptEnvelope(tamper((o) => { o.keyVersion = 2; }), new Map([[1, KEY_BUFFER]]))).rejects.toMatchObject({ code: 'DECRYPT_FAILED' });
  });

  it('rejects missing/short keys without leaking the key material', () => {
    expect(() => parseEncryptionKey({})).toThrow();
    expect(() => parseEncryptionKey({ BACKUP_ENCRYPTION_KEY: 'short' })).toThrow();
    try {
      parseEncryptionKey({ BACKUP_ENCRYPTION_KEY: 'PLANTED_SECRET_KEY_VALUE' });
    } catch (error) {
      expect(String(error)).not.toContain('PLANTED_SECRET_KEY');
    }
  });
});

describe('manifest and checksum', () => {
  it('checksums stored encrypted bytes and verifies before decryption', async () => {
    const plaintext = new TextEncoder().encode('manifest checksum body');
    const artifactBytes = await encryptExport(plaintext, KEY_BUFFER, 1);
    const manifest = manifestFixture(artifactBytes);
    expect(manifest.checksum).toBe(sha256Hex(artifactBytes));
    expect(manifestChecksum(artifactBytes)).toBe(manifest.checksum);
    expect(manifest.bytes).toBe(artifactBytes.byteLength);
    expect(parseManifest(serializeManifest(manifest))).toEqual(manifest);
  });

  it('strictly validates the six manifest fields', () => {
    const artifactBytes = new Uint8Array([1, 2, 3]);
    const manifest = manifestFixture(artifactBytes);
    expect(validateManifest(manifest)).toEqual(manifest);
    expect(() => validateManifest({ ...manifest, extra: true })).toThrow();
    expect(() => validateManifest({ ...manifest, kind: 'monthly' })).toThrow();
    expect(() => validateManifest({ ...manifest, snapshotId: 'not-uuid' })).toThrow();
    expect(() => validateManifest({ ...manifest, checksum: 'abc' })).toThrow();
    expect(() => validateManifest({ ...manifest, bytes: 0 })).toThrow();
    expect(() => validateManifest({ ...manifest, keyVersion: 0 })).toThrow();
  });

  it('enforces plaintext size limits and bounded gunzip', async () => {
    const large = new Uint8Array(100).fill(65);
    await expect(encryptExport(large, KEY_BUFFER, 1, { maxPlaintextBytes: 10 })).rejects.toMatchObject({ code: 'OVERSIZE' });
    const gz = await gzipBytes(new Uint8Array(1000).fill(66));
    await expect(gunzipBytes(gz, { maxOutputLength: 10 })).rejects.toMatchObject({ code: 'OVERSIZE' });
  });
});
