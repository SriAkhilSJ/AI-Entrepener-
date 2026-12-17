/**
 * Step 1's boot check: four variables, refused by name.
 *
 * The check is a function rather than a module-level throw, so a build or a test
 * run that never touches the database still works; this file is what proves the
 * refusal itself is right, including that it names every variable at fault at
 * once instead of one per restart.
 */

import { describe, expect, it } from 'vitest';

import {
  EnvMissing,
  REQUIRED_ENV_VARS,
  envReady,
  envSchema,
  loadEnv,
} from '../../src/foundation/db/env';

const GOOD: Record<string, string> = {
  DATABASE_URL: 'postgres://owner:secret@localhost:5432/ai_founder',
  SESSION_SECRET: 'a-test-session-secret-0123456789',
  DATA_KEY_V1: '0123456789abcdef0123456789abcdef',
  APP_ORIGIN: 'http://127.0.0.1:3100',
};

describe('the environment check', () => {
  it('accepts a complete environment', () => {
    expect(loadEnv(GOOD)).toEqual(GOOD);
    expect(envReady(GOOD)).toBe(true);
  });

  it('names every missing variable in one refusal', () => {
    let thrown: unknown;
    try {
      loadEnv({ APP_ORIGIN: GOOD.APP_ORIGIN });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(EnvMissing);
    expect((thrown as EnvMissing).missing).toHaveLength(3);
    for (const name of ['DATABASE_URL', 'SESSION_SECRET', 'DATA_KEY_V1']) {
      expect((thrown as EnvMissing).message).toContain(name);
    }
    expect((thrown as EnvMissing).code).toBe('SECRET_MISSING');
    expect((thrown as EnvMissing).retryable).toBe(false);
  });

  it('refuses a value that is present but malformed', () => {
    expect(() => loadEnv({ ...GOOD, DATABASE_URL: 'mysql://localhost/db' })).toThrow(EnvMissing);
    expect(() => loadEnv({ ...GOOD, APP_ORIGIN: 'not a url' })).toThrow(EnvMissing);
    expect(() => loadEnv({ ...GOOD, DATA_KEY_V1: 'too-short' })).toThrow(EnvMissing);
  });

  it('keeps the declared list and the schema in step', () => {
    expect([...REQUIRED_ENV_VARS].sort()).toEqual(Object.keys(envSchema.shape).sort());
  });
});
