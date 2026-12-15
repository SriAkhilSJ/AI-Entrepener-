/**
 * U6 Commerce production configuration (Step 1).
 *
 * Payment provider credentials are read from server environment variables only:
 * RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET. They are
 * never placed in client bundles, logs, audit details, outbox payloads or
 * responses. Tests configure the runtime seam with stubs and a test webhook
 * secret from tests/setup.ts; no test ever calls a live provider.
 *
 * Hosting: Render free web service pinned for production v1 (Node 22) with a
 * free keep-alive ping to /api/health; Vercel Hobby is previews only. No new
 * npm dependency, service, queue, object store or paid hosting is added.
 */

export const RAZORPAY_DEFAULT_BASE_URL = 'https://api.razorpay.com/v1';

export type PaymentProviderEnv = {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  baseUrl: string;
};

function envOr(name: string, fallback = ''): string {
  const value = process.env[name];
  return value === undefined ? fallback : value;
}

/** Reads the payment provider configuration from server env (never logged). */
export function paymentProviderEnv(): PaymentProviderEnv {
  return {
    keyId: envOr('RAZORPAY_KEY_ID'),
    keySecret: envOr('RAZORPAY_KEY_SECRET'),
    webhookSecret: envOr('RAZORPAY_WEBHOOK_SECRET'),
    baseUrl: envOr('RAZORPAY_BASE_URL', RAZORPAY_DEFAULT_BASE_URL),
  };
}

/** True when all server-side payment secrets are configured. */
export function paymentProviderConfigured(): boolean {
  const env = paymentProviderEnv();
  return env.keyId.trim() !== '' && env.keySecret.trim() !== '' && env.webhookSecret.trim() !== '';
}
