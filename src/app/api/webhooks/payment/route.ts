/**
 * POST /api/webhooks/payment — C12 public payment ingress (no cookie).
 * Reads raw bytes and lets handlePaymentWebhook verify the signature before parsing.
 */

import { openDb } from '@/db/client';
import { failureResponse, jsonResponse } from '@/foundation/auth/request';
import { handlePaymentWebhook } from '@/foundation/commerce/webhook';
import { requestFailureLogFields } from '@/foundation/commerce/errors';
import { logger } from '@/shared/logger';

export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 256 * 1024;

export async function POST(request: Request): Promise<Response> {
  try {
    const buffer = await request.arrayBuffer();
    if (buffer.byteLength > MAX_BODY_BYTES) {
      return failureResponse(
        { code: 'INVALID_WEBHOOK_BODY', message: 'Webhook body is too large.', retryable: false },
        400,
      );
    }
    const db = await openDb();
    const result = await handlePaymentWebhook(db, {
      rawBody: new Uint8Array(buffer),
      signature: request.headers.get('x-razorpay-signature'),
      now: new Date(),
    });
    if (result.status === 200) return jsonResponse(result.body, 200);
    const messages: Record<string, string> = {
      BAD_SIGNATURE: 'Signature verification failed.',
      INVALID_WEBHOOK_BODY: 'Webhook body could not be processed.',
      UNKNOWN_REF: 'Unknown payment reference.',
    };
    const code = result.code ?? 'INVALID_WEBHOOK_BODY';
    return failureResponse(
      { code, message: messages[code] ?? 'Webhook refused.', retryable: false },
      result.status,
    );
  } catch {
    logger.error('shop.request_failed', requestFailureLogFields('payment_webhook'));
    return failureResponse(
      { code: 'DELIVERY_UNAVAILABLE', message: 'Webhook processing failed.', retryable: true },
      503,
    );
  }
}
