/**
 * POST /api/deliver — the owner's one tap (u4-shop, BR2.2, frontend-components).
 *
 * Owner only: the session is read from the cookie, verified against its row, and
 * minted through the guard. A PAID, NOT DELIVERED order becomes `delivered`, the
 * delivery fact is written, and the order joins the sales table.
 */

import { z } from 'zod';
import { openDb } from '@/db/client';
import { requireOwner } from '@/foundation/auth/guard';
import {
  assertSameOrigin,
  failureResponse,
  jsonResponse,
  readJson,
  sessionFromRequest,
} from '@/foundation/auth/request';
import { deliverSale } from '@/foundation/shop/delivery';
import { logger } from '@/shared/logger';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({ saleId: z.string().uuid() });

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

    const session = await sessionFromRequest(db, request, now);
    if (!session.ok) return failureResponse(session.error, 503);

    const owner = requireOwner(session.value, now);
    if (!owner.ok) return failureResponse(owner.error, 401);

    const result = await deliverSale(db, { saleId: parsed.data.saleId, now });
    if (!result.ok) {
      const status = result.error.code === 'NOT_FOUND' ? 404 : 400;
      return failureResponse(result.error, status);
    }

    return jsonResponse({
      ok: true,
      state: result.value.state,
      // The plaintext token exists only here: a delivery stores the hash alone.
      downloadToken: result.value.token,
      sentence: result.value.sentence,
    });
  } catch (error) {
    logger.error('shop.deliver.crashed', { error });
    return failureResponse(
      { code: 'DB_UNAVAILABLE', message: 'The database is not responding. Try again in a moment.', retryable: true },
      503,
    );
  }
}
