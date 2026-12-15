/**
 * POST /api/buy/[token]/checkout — public buyer checkout intent.
 * Same-origin + 6/min rate limit + strict empty JSON body. Returns the provider
 * checkout URL; creates only a Checkout Pending row, never a Sale.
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
import { createCheckoutForListing } from '@/foundation/commerce/checkout';
import { commerceHttpStatus, CommerceError } from '@/foundation/commerce/errors';
import { logger } from '@/shared/logger';

export const dynamic = 'force-dynamic';
export const PUBLIC_RATE_LIMIT = 6;

const bodySchema = z.object({}).strict();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const origin = assertSameOrigin(request);
  if (!origin.ok) return failureResponse(origin.error, 403);
  const raw = await readJson(request);
  if (!raw.ok) return failureResponse(raw.error, 400);
  const parsed = bodySchema.safeParse(raw.value);
  if (!parsed.success) {
    return failureResponse(
      { code: 'INVALID_INPUT', message: 'The checkout request is not valid.', retryable: false },
      400,
    );
  }
  try {
    const { token } = await params;
    const db = await openDb();
    const limited = await checkRateLimit(db, {
      bucket: `buy-checkout:${clientAddress(request)}`,
      now: new Date(),
      max: PUBLIC_RATE_LIMIT,
      windowMs: 60_000,
    });
    if (!limited.ok) return failureResponse(limited.error, 429);
    const result = await createCheckoutForListing(db, token);
    return jsonResponse({
      ok: true,
      checkoutUrl: result.checkoutUrl,
      providerRef: result.providerRef,
      amountMinor: result.checkout.amountMinor,
    });
  } catch (error) {
    if (error instanceof CommerceError) {
      return failureResponse(
        { code: error.code, message: error.message, retryable: error.retryable },
        commerceHttpStatus(error.code),
      );
    }
    logger.error('commerce.public_checkout_failed', {
      message: error instanceof Error ? error.message : 'unknown',
    });
    return failureResponse(
      { code: 'DELIVERY_UNAVAILABLE', message: 'Checkout is not available right now.', retryable: true },
      503,
    );
  }
}
