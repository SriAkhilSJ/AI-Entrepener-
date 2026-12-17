/**
 * POST /api/webhook/payment — the provider's one signed payment door
 * (u4-shop, security-design §1).
 *
 * The route does four things and no more: cap the body, hand the raw bytes and
 * the signature to the handler, run it, and answer. It never parses the body
 * itself, because the signature is over the bytes that arrived — and it holds no
 * refund call of any kind.
 */

import { openDb } from '@/db/client';
import { clientAddress, failureResponse, jsonResponse } from '@/foundation/auth/request';
import { checkRateLimit } from '@/foundation/auth/rate-limit';
import { readCappedBody, SIGNATURE_HEADER } from '@/foundation/shop/provider/signature';
import { handlePaymentWebhook } from '@/foundation/shop/webhooks';
import { webhookSecretOrNull } from '@/shared/env';
import { logger } from '@/shared/logger';

export const dynamic = 'force-dynamic';

/** Sixty a minute: a settlement burst, not a flood. */
export const WEBHOOK_RATE_LIMIT = 60;

export async function POST(request: Request): Promise<Response> {
  try {
    const db = await openDb();
    const now = new Date();

    const limited = await checkRateLimit(db, {
      bucket: `webhook-payment:${clientAddress(request)}`,
      now,
      max: WEBHOOK_RATE_LIMIT,
      windowMs: 60_000,
    });
    if (!limited.ok) return failureResponse(limited.error, 429);

    const body = await readCappedBody(request);
    if (!body.ok) {
      return failureResponse(
        { code: 'INVALID_INPUT', message: 'That message was too large to accept, so nothing changed.', retryable: false },
        413,
      );
    }

    const result = await handlePaymentWebhook(db, {
      rawBody: body.raw,
      signature: request.headers.get(SIGNATURE_HEADER),
      secret: webhookSecretOrNull(),
      now,
    });
    if (!result.ok) return failureResponse(result.error, 503);

    return jsonResponse({ ...result.value, ok: result.value.ok }, result.value.status);
  } catch (error) {
    logger.error('shop.webhook.payment_crashed', { error });
    return failureResponse(
      { code: 'DB_UNAVAILABLE', message: 'The database is not responding. Try again in a moment.', retryable: true },
      503,
    );
  }
}
