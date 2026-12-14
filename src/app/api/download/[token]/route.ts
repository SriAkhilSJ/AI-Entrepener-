/**
 * GET /api/download/[token] — the file itself (u4-shop, BR2.3, security-design §3).
 *
 * The only place a product file leaves the app. What the browser receives is this
 * host and an opaque path: the storage key, the bucket and any signed storage URL
 * never reach the response — including every failure, which is one JSON sentence.
 *
 * The download is counted here and nowhere else, so opening the page does not
 * spend one of the five.
 */

import { openDb } from '@/db/client';
import { clientAddress, failureResponse } from '@/foundation/auth/request';
import { checkRateLimit } from '@/foundation/auth/rate-limit';
import { streamDelivery } from '@/foundation/shop/delivery';
import { logger } from '@/shared/logger';

export const dynamic = 'force-dynamic';

/** Six a minute: the same cap as the page that links here. */
export const PUBLIC_RATE_LIMIT = 6;

function statusFor(code: string): number {
  if (code === 'LINK_UNKNOWN') return 404;
  if (code === 'LINK_EXPIRED' || code === 'LINK_USED') return 410;
  if (code === 'NOT_DELIVERED') return 409;
  if (code === 'RATE_LIMITED') return 429;
  return 500;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await params;

  try {
    const db = await openDb();
    const now = new Date();

    const limited = await checkRateLimit(db, {
      bucket: `download:${clientAddress(request)}`,
      now,
      max: PUBLIC_RATE_LIMIT,
      windowMs: 60_000,
    });
    if (!limited.ok) return failureResponse(limited.error, 429);

    const result = await streamDelivery(db, { token, now });
    if (!result.ok) {
      return failureResponse(result.error, statusFor(result.error.code));
    }

    const headers: Record<string, string> = {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${result.value.filename}"`,
      'cache-control': 'no-store',
      'x-order-ref': result.value.orderRef,
      'x-downloads-remaining': String(Math.max(0, result.value.maxDownloads - result.value.downloads)),
    };
    if (result.value.size > 0) headers['content-length'] = String(result.value.size);

    return new Response(result.value.body, { status: 200, headers });
  } catch (error) {
    logger.error('shop.download.crashed', { error });
    return failureResponse(
      { code: 'DB_UNAVAILABLE', message: 'The database is not responding. Try again in a moment.', retryable: true },
      503,
    );
  }
}
