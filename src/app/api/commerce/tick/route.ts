/** POST /api/commerce/tick — dedicated 45 s bounded U6 drain (tick token only). */

import { openDb } from '@/db/client';
import { constantTimeEquals, failureResponse, jsonResponse } from '@/foundation/auth/request';
import { drainCommerceTick } from '@/foundation/commerce/tick';
import { requestFailureLogFields } from '@/foundation/commerce/errors';
import { logger } from '@/shared/logger';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const expected = process.env.TICK_SECRET;
  const provided = request.headers.get('x-tick-token') ?? '';
  if (expected === undefined || expected === '' || !constantTimeEquals(provided, expected)) {
    logger.warn('tick.rejected', { reason: 'bad token' });
    return failureResponse(
      { code: 'FORBIDDEN', message: 'That action needs the owner signed in.', retryable: false },
      401,
    );
  }
  try {
    const db = await openDb();
    const result = await drainCommerceTick(db, { now: new Date(), maxSliceMs: 45_000 });
    const commerceJobs =
      result.checkoutExpired +
      result.staleRefundsFailed +
      result.refundsProcessed +
      result.factsProcessed +
      result.retentionPolicies;
    return jsonResponse({ ok: true, commerceJobs, ...result });
  } catch {
    logger.error('shop.request_failed', requestFailureLogFields('commerce_tick'));
    return failureResponse(
      { code: 'DELIVERY_UNAVAILABLE', message: 'The commerce drain could not run.', retryable: true },
      503,
    );
  }
}
