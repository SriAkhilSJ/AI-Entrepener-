/**
 * The encryption box (BR1.7, BR1.8, security-design §5).
 *
 * AES-256-GCM, one key per **key version**, and the version is written beside the
 * ciphertext so a rotation never has to guess which key opened which row. The
 * version is also bound into the GCM tag as additional authenticated data: a row
 * whose `key_version` was edited to point at another key fails to open rather than
 * decrypting to nonsense.
 *
 * Envelope: `base64( iv[12] | tag[16] | ciphertext )`. Twelve-byte IV, fresh per
 * seal — a repeated IV under one key is the one mistake GCM does not survive.
 *
 * `SecretValue` is the other half of the rule. A decrypted value lives in a class
 * whose `toJSON`, `toString` and `Symbol.toPrimitive` all throw, so the three
 * accidents that leak a string — `JSON.stringify(response)`, `${value}`, and
 * `String(value)` — are errors instead of log lines. `reveal()` is the one door,
 * and it exists to be called inside the function that needs the value.
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import { PLAIN_MESSAGES } from '../../shared/errors';

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** One variable per version: `DATA_KEY_V1`, `DATA_KEY_V2`, … */
export const KEY_ENV_PREFIX = 'DATA_KEY_V';
/** Names the version new writes use. Absent, the highest configured one is used. */
export const CURRENT_KEY_VERSION_ENV = 'DATA_KEY_VERSION';

const LEAK_SENTENCE =
  'A decrypted secret cannot be serialised, printed or interpolated. Pass reveal() to the one call that needs it (BR1.8).';

export type EnvSource = Record<string, string | undefined>;

/** A sealed value as it is stored: the ciphertext and the key that opens it. */
export type Sealed = { ciphertext: string; keyVersion: number };

/**
 * A decrypted secret, for the length of one call.
 *
 * Every implicit conversion throws. That is not defensive decoration: it is the
 * mechanism behind BR1.8's leak test.
 */
export class SecretValue {
  readonly #plaintext: string;

  constructor(plaintext: string) {
    if (typeof plaintext !== 'string') throw new TypeError('A secret value is a string.');
    this.#plaintext = plaintext;
  }

  /** The one way out. */
  reveal(): string {
    return this.#plaintext;
  }

  /** Length only — useful to a screen that wants "saved" without the value. */
  get length(): number {
    return this.#plaintext.length;
  }

  toJSON(): never {
    throw new Error(LEAK_SENTENCE);
  }

  toString(): never {
    throw new Error(LEAK_SENTENCE);
  }

  [Symbol.toPrimitive](): never {
    throw new Error(LEAK_SENTENCE);
  }
}

/** No key at all — the same remedy as a missing setting, hence the same code. */
export class SecretKeyMissing extends Error {
  readonly code = 'SECRET_MISSING' as const;
  readonly retryable = false;
  readonly variable: string;

  constructor(variable: string) {
    super(`${PLAIN_MESSAGES.SECRET_MISSING} (${variable} is missing or is not 32 bytes.)`);
    this.name = 'SecretKeyMissing';
    this.variable = variable;
  }
}

/** A stored value that will not open: the wrong key, or a row that was altered. */
export class SecretUnreadable extends Error {
  readonly code = 'SECRET_UNREADABLE' as const;
  readonly retryable = false;

  constructor(detail: string) {
    super(`${PLAIN_MESSAGES.SECRET_UNREADABLE} (${detail})`);
    this.name = 'SecretUnreadable';
  }
}

function readKey(version: number, source: EnvSource): Buffer {
  const variable = `${KEY_ENV_PREFIX}${version}`;
  const raw = source[variable]?.trim();
  if (raw === undefined || raw === '') throw new SecretKeyMissing(variable);

  // 64 hex characters, or the 32 bytes themselves in base64.
  const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (key.length !== KEY_BYTES) throw new SecretKeyMissing(variable);
  return key;
}

/** The version new writes use: `DATA_KEY_VERSION`, else the highest one present. */
export function keyVersionInUse(source: EnvSource = process.env): number {
  const named = Number.parseInt(source[CURRENT_KEY_VERSION_ENV] ?? '', 10);
  if (Number.isFinite(named) && named >= 1) return named;

  let highest = 0;
  for (const name of Object.keys(source)) {
    if (!name.startsWith(KEY_ENV_PREFIX)) continue;
    const version = Number.parseInt(name.slice(KEY_ENV_PREFIX.length), 10);
    if (Number.isFinite(version) && version > highest) highest = version;
  }
  return highest === 0 ? 1 : highest;
}

/** Encrypts one value. `keyVersion` defaults to the version new writes use. */
export function seal(
  plaintext: string,
  options: { keyVersion?: number; source?: EnvSource } = {},
): Sealed {
  const source = options.source ?? process.env;
  const keyVersion = options.keyVersion ?? keyVersionInUse(source);
  const key = readKey(keyVersion, source);

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  // The version is authenticated, not just stored: it cannot be edited alone.
  cipher.setAAD(Buffer.from(String(keyVersion), 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return { ciphertext: Buffer.concat([iv, tag, ciphertext]).toString('base64'), keyVersion };
}

/** Decrypts one stored value. Throws `SecretUnreadable` rather than returning junk. */
export function open(sealed: Sealed, options: { source?: EnvSource } = {}): SecretValue {
  const source = options.source ?? process.env;
  const key = readKey(sealed.keyVersion, source);

  let envelope: Buffer;
  try {
    envelope = Buffer.from(sealed.ciphertext, 'base64');
  } catch {
    throw new SecretUnreadable('the stored value is not valid base64');
  }
  if (envelope.length < IV_BYTES + TAG_BYTES) {
    throw new SecretUnreadable('the stored value is too short to be an envelope');
  }

  const iv = envelope.subarray(0, IV_BYTES);
  const tag = envelope.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = envelope.subarray(IV_BYTES + TAG_BYTES);

  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAAD(Buffer.from(String(sealed.keyVersion), 'utf8'));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return new SecretValue(plaintext);
  } catch {
    throw new SecretUnreadable(`key version ${sealed.keyVersion} did not open the value`);
  }
}
