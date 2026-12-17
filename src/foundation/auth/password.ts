/**
 * Passwords: argon2id, memory 64 MB, iterations 3, parallelism 1
 * (security-design.md S2), stored as the PHC string the algorithm defines:
 *
 *   $argon2id$v=19$m=65536,t=3,p=1$<salt>$<hash>
 *
 * The hash comes from `@node-rs/argon2`, a native argon2id with prebuilt
 * binaries for the host and CI. The first implementation used a pure-JavaScript
 * argon2id and measured **8.8 seconds per verification at these parameters** —
 * unusable at the login screen and a trivial way to burn a free host's CPU. The
 * parameters are what the security design names; only the implementation changed,
 * and the PHC string is the same either way.
 *
 * The parameters travel with the hash, so verification always uses the cost the
 * hash was made with, and a fixture can be made cheap without the production
 * cost ever dropping below the required floor.
 */

import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';

export type Argon2Params = {
  /** Memory in 1 KiB blocks: 65536 = 64 MB. */
  m: number;
  /** Iterations. */
  t: number;
  /** Parallelism. */
  p: number;
  /** Derived key length in bytes. */
  dkLen: number;
};

/** The production parameters, exactly as security-design.md states them. */
export const ARGON2_PARAMS: Argon2Params = { m: 65536, t: 3, p: 1, dkLen: 32 };

/** Cheap parameters for fixtures only. Never used outside NODE_ENV=test. */
export const TEST_ARGON2_PARAMS: Argon2Params = { m: 1024, t: 1, p: 1, dkLen: 32 };

const PREFIX = 'argon2id';
const VERSION = 19;

/**
 * `Algorithm.Argon2id`. The enum is declared ambient in the package's types, so
 * it cannot be read under `isolatedModules`; the value is fixed by argon2 itself.
 */
const ARGON2ID = 2;

function b64ToBytes(value: string): Uint8Array | null {
  try {
    const normalized = value.replaceAll('-', '+').replaceAll('_', '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

export type ParsedHash = {
  params: Argon2Params;
  salt: Uint8Array;
  hash: Uint8Array;
};

/** Reads a PHC string. Used by the tests and by anything that reports the cost. */
export function parseHash(encoded: string): ParsedHash | null {
  const parts = encoded.split('$');
  // ['', 'argon2id', 'v=19', 'm=..,t=..,p=..', salt, hash]
  if (parts.length !== 6) return null;
  if (parts[1] !== PREFIX) return null;
  if (parts[2] !== `v=${VERSION}`) return null;

  const settings = parts[3];
  const saltPart = parts[4];
  const hashPart = parts[5];
  if (settings === undefined || saltPart === undefined || hashPart === undefined) return null;

  const values = new Map<string, number>();
  for (const pair of settings.split(',')) {
    const [key, raw] = pair.split('=');
    if (key === undefined || raw === undefined) return null;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return null;
    values.set(key, parsed);
  }

  const m = values.get('m');
  const t = values.get('t');
  const p = values.get('p');
  if (m === undefined || t === undefined || p === undefined) return null;

  const salt = b64ToBytes(saltPart);
  const hash = b64ToBytes(hashPart);
  if (salt === null || hash === null || salt.length === 0 || hash.length === 0) return null;

  return { params: { m, t, p, dkLen: hash.length }, salt, hash };
}

export async function hashPassword(password: string, params: Argon2Params = ARGON2_PARAMS): Promise<string> {
  return argonHash(password, {
    algorithm: ARGON2ID,
    memoryCost: params.m,
    timeCost: params.t,
    parallelism: params.p,
    outputLen: params.dkLen,
  });
}

/** Verification is constant-time inside argon2, and a malformed hash is simply "no". */
export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  try {
    return await argonVerify(encoded, password);
  } catch {
    return false;
  }
}
