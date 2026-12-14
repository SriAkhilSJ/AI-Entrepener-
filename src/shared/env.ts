/**
 * The startup check from security-design.md: a needed secret that is absent
 * fails the boot with the variable's name, not a stack trace at first use.
 */

import type { Failure } from './result';

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === '') {
    const failure: Failure = {
      code: 'SECRET_MISSING',
      message: `The server is missing ${name}. Add it to the environment and restart.`,
      retryable: false,
    };
    throw new Error(failure.message);
  }
  return value;
}

export function optionalEnv(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value.trim() === '' ? fallback : value;
}

/** Checked once at boot by the routes that need them, and by the tick. */
export const REQUIRED_ENV = ['DATABASE_URL', 'SESSION_SECRET', 'TICK_SECRET', 'APP_ORIGIN'] as const;

/**
 * The key that encrypts the Instagram token (S17). Its absence means every
 * stored token is unreadable, so the app refuses to start rather than failing
 * one request at a time — one sentence naming the variable (security-design §5).
 */
export const TOKEN_ENCRYPTION_KEY_ENV = 'TOKEN_ENCRYPTION_KEY';

/** The public image bucket's base URL; the SSRF guard is built on its host. */
export const R2_PUBLIC_BASE_URL_ENV = 'R2_PUBLIC_BASE_URL';

export function assertTokenEncryptionKey(): string {
  return requireEnv(TOKEN_ENCRYPTION_KEY_ENV);
}

/** The public image host, or a plain failure message when it is not set. */
export function publicBaseUrl(): string {
  return requireEnv(R2_PUBLIC_BASE_URL_ENV);
}

export function assertRequiredEnv(names: readonly string[] = REQUIRED_ENV): string[] {
  return names.map((name) => requireEnv(name));
}

/**
 * u3-mind's model settings. A missing key is **not** a boot failure: the app
 * keeps serving, and the next run fails with one sentence naming the variable
 * (infrastructure-specification §6). `null` is the "not configured" answer.
 */
export const MODEL_API_KEY_ENV = 'MODEL_API_KEY';
export const MODEL_ENDPOINT_ENV = 'MODEL_ENDPOINT';
export const MODEL_ID_ENV = 'MODEL_ID';
export const SOURCE_ALLOWLIST_ENV = 'SOURCE_ALLOWLIST';

export type ModelConfig = {
  apiKey: string;
  endpoint: string;
  modelId: string;
};

export function modelConfigOrNull(): ModelConfig | null {
  const apiKey = process.env[MODEL_API_KEY_ENV];
  const endpoint = process.env[MODEL_ENDPOINT_ENV];
  if (apiKey === undefined || apiKey.trim() === '') return null;
  if (endpoint === undefined || endpoint.trim() === '') return null;
  return {
    apiKey,
    endpoint,
    modelId: optionalEnv(MODEL_ID_ENV, 'default'),
  };
}

/** The one sentence a run carries when the key is absent. */
export const MODEL_NOT_CONFIGURED_SENTENCE =
  'The AI has no model key, so today’s run did not start. Add MODEL_API_KEY on the server.';

/* -------------------------------------------------------------------------- *
 * u4-shop's four settings. A missing key is **not** a boot failure: the queue,
 * the weekly read and the owner's screens keep working, and only checkout and
 * the webhooks answer with one sentence (infrastructure-specification §5).
 * -------------------------------------------------------------------------- */

export const PAYMENT_KEY_ID_ENV = 'RAZORPAY_KEY_ID';
export const PAYMENT_KEY_SECRET_ENV = 'RAZORPAY_KEY_SECRET';
export const PAYMENT_WEBHOOK_SECRET_ENV = 'RAZORPAY_WEBHOOK_SECRET';
export const PRODUCT_BUCKET_ENV = 'PRODUCT_BUCKET';
/** `1` allows a real outbound call to api.razorpay.com. Never set in tests or CI. */
export const PAYMENT_LIVE_ENV = 'RAZORPAY_LIVE';

export type PaymentConfig = { keyId: string; keySecret: string };

/** The two keys checkout needs, or `null` — never a throw at boot. */
export function paymentConfigOrNull(): PaymentConfig | null {
  const keyId = process.env[PAYMENT_KEY_ID_ENV];
  const keySecret = process.env[PAYMENT_KEY_SECRET_ENV];
  if (keyId === undefined || keyId.trim() === '') return null;
  if (keySecret === undefined || keySecret.trim() === '') return null;
  return { keyId: keyId.trim(), keySecret: keySecret.trim() };
}

export function webhookSecretOrNull(): string | null {
  const secret = process.env[PAYMENT_WEBHOOK_SECRET_ENV];
  return secret === undefined || secret.trim() === '' ? null : secret;
}

export function productBucketOrNull(): string | null {
  const bucket = process.env[PRODUCT_BUCKET_ENV];
  return bucket === undefined || bucket.trim() === '' ? null : bucket.trim();
}

/** A live call needs the flag *and* the keys; the flag alone is not enough. */
export function paymentsLive(): boolean {
  return process.env[PAYMENT_LIVE_ENV] === '1';
}

export const PAYMENT_NOT_CONFIGURED_SENTENCE =
  'Payments aren’t set up on the server yet. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET, then try again.';

export const WEBHOOK_SECRET_MISSING_SENTENCE =
  'The server is missing RAZORPAY_WEBHOOK_SECRET, so that message could not be verified and nothing changed.';

export const PRODUCT_BUCKET_MISSING_SENTENCE =
  'The server has no PRODUCT_BUCKET, so the file cannot be stored or served right now.';

