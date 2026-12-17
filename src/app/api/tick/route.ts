/**
 * POST /api/tick — the clock (S16, C23).
 *
 * The only proof here is `X-Tick-Token`, compared in constant time against the
 * environment secret. A cron has no cookie, and this route cannot approve, edit,
 * reject or change a setting: it takes no body and calls no owner function.
 */

import { openDb } from '@/db/client';
import { failureResponse, constantTimeEquals, jsonResponse } from '@/foundation/auth/request';
import { registry } from '@/foundation/clock/registry';
import { tick } from '@/foundation/clock/tick';
import { ensureMindRegistered } from '@/foundation/mind/registration';
import { ensureShopRegistered } from '@/foundation/shop/registration';
import { ensureVoiceRegistered } from '@/foundation/voice/registration';
import { runNextContentRenderJob } from '@/foundation/content/renderService';
import { resolveContentDeps } from '@/foundation/content/runtime';
import { drainInstagramJobs } from '@/foundation/instagram/tick';
import { drainCommerceTick } from '@/foundation/commerce/tick';
import { assertTokenEncryptionKey } from '@/shared/env';
import { logger } from '@/shared/logger';

export const dynamic = 'force-dynamic';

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

  if (process.env.NODE_ENV === 'production') {
    try {
      assertTokenEncryptionKey();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The server is missing TOKEN_ENCRYPTION_KEY.';
      logger.error('tick.key_missing', { message });
      return failureResponse({ code: 'SECRET_MISSING', message, retryable: false }, 500);
    }
  }

  try {
    const db = await openDb();
    ensureVoiceRegistered(registry());
    ensureMindRegistered(registry());
    ensureShopRegistered(registry());
    let result: Awaited<ReturnType<typeof tick>> | null = null;
    try {
      result = await tick({ db, registry: registry(), now: new Date() });
    } catch (error) {
      logger.error('tick.crashed', { error });
    }
    // u5-instagram's reserved slice runs first: claim at most 10 U5 jobs or stop
    // claiming at 15 s, so U4 renders cannot starve U5 and vice versa.
    let instagramJobs = 0;
    try {
      const drained = await drainInstagramJobs(db, {
        maxJobs: 10,
        maxDurationMs: 15_000,
        now: () => new Date(),
      });
      instagramJobs = drained.jobsRun;
    } catch (error) {
      logger.error('tick.instagram_worker_failed', { error, instagramJobs });
    }
    // u4-content's async render worker is independent of the clock.
    const deps = resolveContentDeps(db);
    let contentRenderJobs = 0;
    for (let index = 0; index < 5; index += 1) {
      try {
        const ran = await runNextContentRenderJob(db, deps.renderDeps);
        if (!ran) break;
        contentRenderJobs += 1;
      } catch (error) {
        logger.error('tick.content_render_worker_failed', { error, contentRenderJobs });
        break;
      }
    }
    // u6-commerce reserved slice: <=10 s wall clock after U5/U4 slices.
    let commerceJobs = 0;
    try {
      const commerce = await drainCommerceTick(db, {
        now: new Date(),
        maxSliceMs: 10_000,
        wallNow: () => Date.now(),
      });
      commerceJobs =
        commerce.checkoutExpired +
        commerce.staleRefundsFailed +
        commerce.refundsProcessed +
        commerce.factsProcessed +
        commerce.retentionPolicies;
    } catch (error) {
      logger.error('tick.commerce_worker_failed', { error, commerceJobs });
    }
    if (result === null) {
      return jsonResponse(
        {
          ok: false,
          error: { code: 'ENGINE_ERROR', message: 'The clock could not run.', retryable: true },
          contentRenderJobs,
          instagramJobs,
          commerceJobs,
        },
        500,
      );
    }
    if (!result.ok) {
      logger.error('tick.failed', {
        code: result.error.code,
        message: result.error.message,
        contentRenderJobs,
        instagramJobs,
        commerceJobs,
      });
      return jsonResponse(
        { ok: false, error: result.error, contentRenderJobs, instagramJobs, commerceJobs },
        result.error.retryable ? 503 : 500,
      );
    }
    return jsonResponse({
      ok: true,
      ...result.value,
      contentRenderJobs,
      instagramJobs,
      commerceJobs,
    });
  } catch (error) {
    logger.error('tick.crashed', { error });
    return failureResponse(
      { code: 'ENGINE_ERROR', message: 'The clock could not run.', retryable: true },
      500,
    );
  }
}
