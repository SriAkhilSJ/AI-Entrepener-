/**
 * The environment u1 refuses to boot without (S7, infrastructure-specification).
 *
 * Four variables, each one load-bearing:
 *
 * - `DATABASE_URL` — the Postgres the tenancy root lives in.
 * - `SESSION_SECRET` — signs the owner's session cookie (S5).
 * - `DATA_KEY_V1` — encrypts every project secret at rest (AES-256-GCM, key
 *   version 1). Changing it makes the stored ciphertext unreadable, by design.
 * - `APP_ORIGIN` — the app's own origin, which the POST origin check compares
 *   against (S11).
 *
 * The check is a *function*, not a module-level throw, so importing this unit
 * never fails a build or a test run that does not need the database. The boot
 * path calls `loadEnv()` once; a missing or malformed variable stops it with the
 * variable's name in one sentence, never a stack trace at first use.
 */

import { z } from 'zod';

/** Postgres accepts both spellings, and so does this check. */
const POSTGRES_URL = /^postgres(ql)?:\/\/\S+$/;

export const envSchema = z.object({
  DATABASE_URL: z
    .string()
    .regex(POSTGRES_URL, 'must be a postgres:// or postgresql:// connection string'),
  SESSION_SECRET: z.string().min(16, 'must be at least 16 characters'),
  /** 32 bytes of key material: 64 hex characters, or ~44 base64 ones. */
  DATA_KEY_V1: z.string().min(32, 'must be at least 32 characters (32 bytes, hex or base64)'),
  APP_ORIGIN: z.string().url('must be an absolute origin, for example https://app.example.com'),
});

export type Env = z.infer<typeof envSchema>;

/** The four names, so `.env.example` and the boot check cannot drift apart. */
export const REQUIRED_ENV_VARS = ['DATABASE_URL', 'SESSION_SECRET', 'DATA_KEY_V1', 'APP_ORIGIN'] as const;

/**
 * What `loadEnv` reads. `process.env` is one; so is a plain object in a test, and
 * taking the wider type is what keeps the check callable without a cast.
 */
export type EnvSource = Record<string, string | undefined>;

/**
 * A boot refusal. `missing` names every variable at fault, so one restart fixes
 * them all rather than one per deploy.
 */
export class EnvMissing extends Error {
  readonly code = 'SECRET_MISSING' as const;
  readonly retryable = false;
  readonly missing: string[];

  constructor(missing: string[]) {
    const list = missing.join('; ');
    super(`The server cannot start: ${list}. Add ${missing.length === 1 ? 'it' : 'them'} and restart.`);
    this.name = 'EnvMissing';
    this.missing = missing;
  }
}

/**
 * Reads and validates the environment. Throws `EnvMissing` listing every
 * variable that is absent or malformed — never one at a time.
 */
export function loadEnv(source: EnvSource = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (parsed.success) return parsed.data;
  const problems = parsed.error.issues.map((issue) => {
    const name = String(issue.path[0] ?? 'environment');
    return `${name} ${issue.message}`;
  });
  throw new EnvMissing(problems);
}

/** The same check as a boolean, for a readiness probe that must not throw. */
export function envReady(source: EnvSource = process.env): boolean {
  return envSchema.safeParse(source).success;
}
