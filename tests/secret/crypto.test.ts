/**
 * Step 8 — the encryption box (BR1.7, BR1.8).
 *
 * Round trip, rotation across key versions, a tampered envelope, and **the leak
 * test**: the four accidents that turn a value into a log line — `JSON.stringify`,
 * a template literal, `String()`, and the redacting logger — must each be a failure
 * rather than a leak.
 */

import { describe, expect, it } from 'vitest';

import {
  SecretKeyMissing,
  SecretUnreadable,
  SecretValue,
  keyVersionInUse,
  open,
  seal,
} from '../../src/foundation/secret/crypto-box';
import { createLogger } from '../../src/shared/logger';

const KEY_V1 = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const KEY_V2 = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
const SOURCE = { DATA_KEY_V1: KEY_V1, DATA_KEY_V2: KEY_V2 };
const ONE_KEY = { DATA_KEY_V1: KEY_V1 };

const TOKEN = 'IGQVJYb-secret-token-value-0123456789';

describe('sealing and opening', () => {
  it('round-trips a value unchanged', () => {
    const sealed = seal(TOKEN, { source: ONE_KEY });
    expect(open(sealed, { source: ONE_KEY }).reveal()).toBe(TOKEN);
  });

  it('never puts the plaintext in the envelope', () => {
    const sealed = seal(TOKEN, { source: ONE_KEY });
    expect(sealed.ciphertext).not.toContain(TOKEN);
    expect(sealed.ciphertext).not.toContain('secret-token');
    // base64 of iv | tag | ciphertext
    expect(Buffer.from(sealed.ciphertext, 'base64').length).toBeGreaterThan(28);
    expect(sealed.keyVersion).toBe(1);
  });

  it('uses a fresh IV, so the same value seals to different bytes', () => {
    const first = seal(TOKEN, { source: ONE_KEY });
    const second = seal(TOKEN, { source: ONE_KEY });
    expect(first.ciphertext).not.toBe(second.ciphertext);
    expect(open(first, { source: ONE_KEY }).reveal()).toBe(TOKEN);
    expect(open(second, { source: ONE_KEY }).reveal()).toBe(TOKEN);
  });

  it('handles an empty value and a long one', () => {
    expect(open(seal('', { source: ONE_KEY }), { source: ONE_KEY }).reveal()).toBe('');
    const long = 'x'.repeat(10_000);
    expect(open(seal(long, { source: ONE_KEY }), { source: ONE_KEY }).reveal()).toBe(long);
  });
});

describe('rotation (§W6, key version)', () => {
  it('names the version new writes use: the highest configured, or DATA_KEY_VERSION', () => {
    expect(keyVersionInUse(ONE_KEY)).toBe(1);
    expect(keyVersionInUse(SOURCE)).toBe(2);
    expect(keyVersionInUse({ ...SOURCE, DATA_KEY_VERSION: '1' })).toBe(1);
    expect(keyVersionInUse({})).toBe(1);
  });

  it('opens an old value with its own version while new writes use the next', () => {
    const old = seal(TOKEN, { source: ONE_KEY, keyVersion: 1 });
    expect(old.keyVersion).toBe(1);

    // A store holding both keys reads the old value and writes the new one.
    expect(open(old, { source: SOURCE }).reveal()).toBe(TOKEN);
    const fresh = seal('second-value', { source: SOURCE });
    expect(fresh.keyVersion).toBe(2);
    expect(open(fresh, { source: SOURCE }).reveal()).toBe('second-value');
  });

  it('refuses a value whose version has no key, naming the variable', () => {
    const sealed = seal(TOKEN, { source: ONE_KEY, keyVersion: 1 });
    let thrown: unknown;
    try {
      open(sealed, { source: { DATA_KEY_V2: KEY_V2 } });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(SecretKeyMissing);
    expect((thrown as SecretKeyMissing).variable).toBe('DATA_KEY_V1');
    expect((thrown as SecretKeyMissing).code).toBe('SECRET_MISSING');
  });

  it('refuses a key that is present but not 32 bytes', () => {
    expect(() => seal('x', { source: { DATA_KEY_V1: 'too-short' } })).toThrow(SecretKeyMissing);
    expect(() => seal('x', { source: {} })).toThrow(/DATA_KEY_V1/);
  });
});

describe('a tampered value does not open', () => {
  it('refuses a ciphertext with a flipped byte (the GCM tag catches it)', () => {
    const sealed = seal(TOKEN, { source: ONE_KEY });
    const bytes = Buffer.from(sealed.ciphertext, 'base64');
    bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0xff;
    const tampered = { ...sealed, ciphertext: bytes.toString('base64') };

    expect(() => open(tampered, { source: ONE_KEY })).toThrow(SecretUnreadable);
  });

  it('refuses a value whose key version was edited to point elsewhere', () => {
    // Sealed under v1, relabelled as v2: the version is authenticated, so v2 does not open it.
    const sealed = seal(TOKEN, { source: ONE_KEY, keyVersion: 1 });
    expect(() => open({ ...sealed, keyVersion: 2 }, { source: SOURCE })).toThrow(SecretUnreadable);
  });

  it('refuses an envelope that is too short, or not base64 at all', () => {
    expect(() => open({ ciphertext: 'abc', keyVersion: 1 }, { source: ONE_KEY })).toThrow(SecretUnreadable);
    expect(() =>
      open({ ciphertext: Buffer.alloc(20).toString('base64'), keyVersion: 1 }, { source: ONE_KEY }),
    ).toThrow(SecretUnreadable);
  });
});

describe('the leak test (BR1.8)', () => {
  const value = new SecretValue(TOKEN);

  it('throws instead of serialising', () => {
    expect(() => JSON.stringify(value)).toThrow(/cannot be serialised/);
    expect(() => JSON.stringify({ token: value })).toThrow(/cannot be serialised/);
    expect(() => ({ ...JSON.parse(JSON.stringify({ nested: { token: value } })) })).toThrow();
  });

  it('throws instead of stringifying or interpolating', () => {
    expect(() => String(value)).toThrow(/cannot be serialised/);
    expect(() => `${value}`).toThrow(/cannot be serialised/);
    expect(() => value + '').toThrow(/cannot be serialised/);
  });

  it('does not leak through a spread or Object.entries', () => {
    expect(Object.keys(value)).toHaveLength(0);
    expect(Object.values(value)).toHaveLength(0);
    expect(JSON.stringify({ ...value })).toBe('{}');
  });

  it('gives the value up only through reveal()', () => {
    expect(value.reveal()).toBe(TOKEN);
    expect(value.length).toBe(TOKEN.length);
  });

  it('puts no plaintext in a log line, even when handed the object', () => {
    const lines: string[] = [];
    // The same factory the app's singleton uses, bound to a collecting sink.
    const testLogger = createLogger((line) => lines.push(JSON.stringify(line)));

    testLogger.info('secret.stored', { kind: 'instagram_token', value });
    testLogger.error('secret.failed', { detail: { token: value } });

    const joined = lines.join('\n');
    expect(joined).not.toContain(TOKEN);
    expect(joined).not.toContain('secret-token');
    // The key itself is masked by the logger's redactor.
    expect(joined).toContain('[masked]');
  });
});
