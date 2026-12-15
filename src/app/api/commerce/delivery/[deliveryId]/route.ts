/**
 * GET /api/commerce/delivery/[deliveryId]?t=<signed token> — private buyer
 * download. No session; validates Delivery state/expiry/count and the MediaStore
 * token through the delivery service. Rate limited 6/min per address.
 */

import { openDb } from '@/db/client';
import {
  clientAddress,
  failureResponse,
} from '@/foundation/auth/request';
import { checkRateLimit } from '@/foundation/auth/rate-limit';
import { downloadDelivery } from '@/foundation/commerce/delivery';
import { commerceHttpStatus, CommerceError } from '@/foundation/commerce/errors';
import { logger } from '@/shared/logger';

export const dynamic = 'force-dynamic';
export const PUBLIC_RATE_LIMIT = 6;

export async function GET(
  request: Request,
  { params }: { params: Promise<{ deliveryId: string }> },
): Promise<Response> {
  try {
    const { deliveryId } = await params;
    const db = await openDb();
    const limited = await checkRateLimit(db, {
      bucket: `delivery:${clientAddress(request)}`,
      now: new Date(),
      max: PUBLIC_RATE_LIMIT,
      windowMs: 60_000,
    });
    if (!limited.ok) return failureResponse(limited.error, 429);
    const url = new URL(request.url);
    const token = url.searchParams.get('t') ?? '';
    const result = await downloadDelivery(db, deliveryId, token);
    return new Response(Buffer.from(result.bytes), {
      status: 200,
      headers: {
        'content-type': result.contentType,
        'content-length': String(result.bytes.byteLength),
        'content-disposition': `attachment; filename="${result.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  } catch (error) {
    if (error instanceof CommerceError) {
      return failureResponse(
        { code: error.code, message: error.message, retryable: error.retryable },
        commerceHttpStatus(error.code),
      );
    }
    logger.error('commerce.delivery_download_failed', {
      message: error instanceof Error ? error.message : 'unknown',
    });
    return failureResponse(
      { code: 'DELIVERY_UNAVAILABLE', message: 'The download is not available right now.', retryable: true },
      503,
    );
  }
}
