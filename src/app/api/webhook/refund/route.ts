/**
 * POST /api/webhook/refund — a refund the provider reported (u4-shop, BR2.4).
 *
 * Recording, never issuing. There is no button, no function and no call in this
 * app that asks the provider for money back; this route only writes down what it
 * was told, so the sale leaves the week's total at once.
 */

import { openDb } from '@/db/client';
import { clientAddress, failureResponse, jsonResponse } from '@/foundation/auth/request';
import { checkRateLimit } from '@/foundation/auth/rate-limit';
import { readCappedBody, SIGNATURE_HEADER } from '@/foundation/shop/provider/signature';
import { handleRefundWebhook } from '@/foundation/shop/webhooks';
import { webhookSecretOrNull } from '@/shared/env';
import { logger } from '@/shared/logger';

export const dynamic = 'force-dynamic';

export const WEBHOOK_RATE_LIMIT = 60;

export async function POST(request: Request): Promise<Response> {
  try {
    const db = await openDb();
    const now = new Date();

    const limited = await checkRateLimit(db, {
      bucket: `webhook-refund:${clientAddress(request)}`,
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

    const result = await handleRefundWebhook(db, {
      rawBody: body.raw,
      signature: request.headers.get(SIGNATURE_HEADER),
      secret: webhookSecretOrNull(),
      now,
    });
    if (!result.ok) return failureResponse(result.error, 503);

    return jsonResponse({ ...result.value, ok: result.value.ok }, result.value.status);
  } catch (error) {
    logger.error('shop.webhook.refund_crashed', { error });
    return failureResponse(
      { code: 'DB_UNAVAILABLE', message: 'The database is not responding. Try again in a moment.', retryable: true },
      503,
    );
  }
}
