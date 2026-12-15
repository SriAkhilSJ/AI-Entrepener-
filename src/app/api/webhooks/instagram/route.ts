/**
 * C12 Instagram webhook ingress. No session cookie; raw-body signature
 * verification runs first. Refusals 401/404 are audited as portfolio-level
 * security events and write no domain rows.
 */

import { openDb } from '@/db/client';
import { failureResponse, jsonResponse } from '@/foundation/auth/request';
import { handleInstagramWebhook } from '@/foundation/instagram/webhook';
import { resolveInstagramDeps } from '@/foundation/instagram/runtime';
import { logger } from '@/shared/logger';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  try {
    const db = await openDb();
    const deps = resolveInstagramDeps(db);
    const result = await handleInstagramWebhook(db, request, {
      appSecret: deps.appSecret,
      now: deps.now,
      logger: deps.logger,
      metricsPort: deps.metricsPort,
    });
    if (result.status === 401) {
      return failureResponse(
        { code: 'BAD_SIGNATURE', message: 'Signature verification failed.', retryable: false },
        401,
      );
    }
    if (result.status === 404) {
      return failureResponse(
        { code: 'UNKNOWN_ACCOUNT', message: 'Unknown Instagram account.', retryable: false },
        404,
      );
    }
    if (result.status !== 200) {
      return failureResponse(
        { code: 'INVALID_INPUT', message: 'Webhook body could not be processed.', retryable: false },
        result.status,
      );
    }
    return jsonResponse(result.body, 200);
  } catch (error) {
    logger.error('instagram.webhook_failed', { error: error instanceof Error ? error.message : 'unknown' });
    return failureResponse(
      { code: 'ENGINE_ERROR', message: 'Webhook processing failed.', retryable: true },
      503,
    );
  }
}
