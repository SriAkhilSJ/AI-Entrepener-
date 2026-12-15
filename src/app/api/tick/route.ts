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

  // The boot check u2 owes (security-design §5): in production, a missing
  // TOKEN_ENCRYPTION_KEY stops the clock with one sentence naming the variable,
  // rather than failing one publish at a time. Development and test keep working
  // so the queue loads before the owner has connected anything.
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
    // u3's two handlers: `run` and `missed_run`. Guarded per kind, so a test that
    // registered its own stub keeps it.
    ensureMindRegistered(registry());
    // u4's one handler: `manufacture`. Same guard, same reason.
    ensureShopRegistered(registry());
    const result = await tick({ db, registry: registry(), now: new Date() });
    if (!result.ok) {
      logger.error('tick.failed', { code: result.error.code, message: result.error.message });
      return failureResponse(result.error, result.error.retryable ? 503 : 500);
    }
    // u4-content's async render worker: claim and run at most a few queued
    // content_render jobs per tick through the U2 job runner (success and
    // retry/failure states stay on the U2 job row).
    const deps = resolveContentDeps(db);
    let contentRenderJobs = 0;
    for (let index = 0; index < 5; index += 1) {
      const ran = await runNextContentRenderJob(db, deps.renderDeps);
      if (!ran) break;
      contentRenderJobs += 1;
    }
    return jsonResponse({ ok: true, ...result.value, contentRenderJobs });
  } catch (error) {
    logger.error('tick.crashed', { error });
    return failureResponse(
      { code: 'ENGINE_ERROR', message: 'The clock could not run.', retryable: true },
      500,
    );
  }
}
