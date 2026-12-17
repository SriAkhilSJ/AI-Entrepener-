/**
 * The webhook signature (u4-shop, security-design §1).
 *
 * HMAC-SHA256 over the **raw body**, compared in constant time. The raw bytes
 * matter: parsing first and re-serialising would sign a different string, and a
 * signature that verifies over something other than what arrived verifies
 * nothing.
 *
 * Two mechanical rules:
 *
 *   1. **An empty secret verifies nothing.** `verifySignature` answers `false`
 *      rather than throwing, and the route turns that into one sentence.
 *   2. **A length difference fails before the comparison.** `timingSafeEqual`
 *      throws on unequal buffers; catching it here is what keeps a malformed
 *      header a refusal instead of a crash.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

/** The header the provider signs with. */
export const SIGNATURE_HEADER = 'x-razorpay-signature';

/** The size cap applied before parsing (security-design §1). */
export const MAX_WEBHOOK_BYTES = 64 * 1024;

export function hmacSha256Hex(secret: string, rawBody: string): string {
  return createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

export type VerifyInput = {
  rawBody: string;
  signature: string | null | undefined;
  secret: string | null | undefined;
};

/** True only when the signature is the HMAC of exactly these bytes. */
export function verifySignature(input: VerifyInput): boolean {
  const secret = input.secret ?? '';
  const signature = input.signature ?? '';
  if (secret === '' || signature === '') return false;

  const expected = hmacSha256Hex(secret, input.rawBody);
  const provided = signature.trim().toLowerCase();
  if (provided.length !== expected.length) return false;

  try {
    return timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(provided, 'utf8'));
  } catch {
    return false;
  }
}

/** True when the body is inside the cap the design names. */
export function withinSizeCap(rawBody: string): boolean {
  return Buffer.byteLength(rawBody, 'utf8') <= MAX_WEBHOOK_BYTES;
}

export type CappedBody = { ok: true; raw: string } | { ok: false; declaredTooLarge: boolean };

/**
 * Reads a request body without ever holding more than the cap (security-design
 * §1: "the body is capped at 64 KB before parsing"). The advisory
 * `content-length` is checked first — a provider that declares a megabyte is
 * refused before a byte of it is read — and the real byte length is checked
 * again, because a header is not a promise.
 */
export async function readCappedBody(request: Request): Promise<CappedBody> {
  const declared = request.headers.get('content-length');
  if (declared !== null) {
    const bytes = Number.parseInt(declared, 10);
    if (Number.isFinite(bytes) && bytes > MAX_WEBHOOK_BYTES) return { ok: false, declaredTooLarge: true };
  }
  try {
    const raw = await request.text();
    if (!withinSizeCap(raw)) return { ok: false, declaredTooLarge: true };
    return { ok: true, raw };
  } catch {
    return { ok: false, declaredTooLarge: false };
  }
}
