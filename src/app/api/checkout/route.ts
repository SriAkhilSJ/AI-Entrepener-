/**
 * POST /api/checkout — ask the provider to collect (u4-shop, infrastructure §3).
 *
 * Public by design: the buyer's page posts here, and the token in the body is the
 * only credential. Capped at six a minute per address, like every other public
 * route, and it creates **no sale**: only a verified webhook does that.
 */

import { z } from 'zod';
import { openDb } from '@/db/client';
import {
  assertSameOrigin,
  clientAddress,
  failureResponse,
  jsonResponse,
  readJson,
} from '@/foundation/auth/request';
import { checkRateLimit } from '@/foundation/auth/rate-limit';
import { createCheckout } from '@/foundation/shop/checkout';
import { paymentConfigOrNull } from '@/shared/env';
import { logger } from '@/shared/logger';
import type { Failure } from '@/shared/result';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({ token: z.string().min(1) });

/** Six a minute, the same cap the design puts on every public route. */
export const PUBLIC_RATE_LIMIT = 6;

function statusFor(error: Failure): number {
  if (error.code === 'RATE_LIMITED') return 429;
  if (error.code === 'NOT_FOUND') return 404;
  if (error.code === 'PAYMENT_NOT_CONFIGURED' || error.code === 'SECRET_MISSING' || error.code === 'PRODUCT_BUCKET_MISSING') {
    return 503;
  }
  return 400;
}

export async function POST(request: Request): Promise<Response> {
  const origin = assertSameOrigin(request);
  if (!origin.ok) return failureResponse(origin.error, 403);

  const body = await readJson(request);
  if (!body.ok) return failureResponse(body.error, 400);
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) {
    return failureResponse(
      { code: 'INVALID_INPUT', message: 'Something in that form is missing or not quite right.', retryable: false },
      400,
    );
  }

  try {
    const db = await openDb();
    const now = new Date();

    const limited = await checkRateLimit(db, {
      bucket: `checkout:${clientAddress(request)}`,
      now,
      max: PUBLIC_RATE_LIMIT,
      windowMs: 60_000,
    });
    if (!limited.ok) return failureResponse(limited.error, statusFor(limited.error));

    // A missing key is one sentence, and the app keeps serving (infrastructure §5).
    if (paymentConfigOrNull() === null) {
      return failureResponse(
        {
          code: 'PAYMENT_NOT_CONFIGURED',
          message: 'Payments aren’t set up on the server yet. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET, then try again.',
          retryable: false,
        },
        503,
      );
    }

    const result = await createCheckout(db, {
      token: parsed.data.token,
      origin: process.env.APP_ORIGIN,
      now,
    });
    if (!result.ok) return failureResponse(result.error, statusFor(result.error));

    return jsonResponse({
      ok: true,
      orderId: result.value.orderId,
      checkoutUrl: result.value.checkoutUrl,
      amountPaise: result.value.amountPaise,
      currency: result.value.currency,
    });
  } catch (error) {
    logger.error('shop.checkout.crashed', { error });
    return failureResponse(
      { code: 'DB_UNAVAILABLE', message: 'The database is not responding. Try again in a moment.', retryable: true },
      503,
    );
  }
}
