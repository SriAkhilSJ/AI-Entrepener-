/**
 * The connection screen's API (u2-voice, security-design §4).
 *
 * Three verbs, one owner, one rate limit:
 *
 *   GET    state, handle, expiry, the newest check — and never the token
 *   POST   verify a pasted token, then store it encrypted
 *   DELETE destroy the token and its expiry
 *
 * All three sit behind u1's `requireOwner` and the same-origin check, and the two
 * state-changing verbs are counted per address at five a minute, because a token
 * is a credential and guessing at it should cost something.
 */

import { openDb } from '@/db/client';
import { requireOwner } from '@/foundation/auth/guard';
import { checkRateLimit } from '@/foundation/auth/rate-limit';
import {
  assertSameOrigin,
  clientAddress,
  failureResponse,
  jsonResponse,
  readJson,
  sessionFromRequest,
} from '@/foundation/auth/request';
import { connect, connectionHistory, disconnect, readConnection } from '@/foundation/voice/connection';
import { LiveCallRefused } from '@/foundation/voice/platform/client';
import { voiceContextFor } from '@/foundation/voice/publish';
import { logger } from '@/shared/logger';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 60_000;

const connectBodySchema = z.object({ token: z.string().min(1) });

/**
 * A build that is not allowed to reach Instagram says so in its own words. It is
 * never reported as "the database is not responding", because that sentence would
 * send the owner looking in the wrong place.
 */
const LIVE_REFUSED_FAILURE = {
  code: 'PLATFORM_UNAVAILABLE',
  message: 'This build is not allowed to reach Instagram. Set INSTAGRAM_LIVE=1 on the server and restart.',
  retryable: false,
} as const;

function isLiveRefusal(error: unknown): boolean {
  return error instanceof LiveCallRefused || (error instanceof Error && error.name === 'LiveCallRefused');
}

function historyJson(checks: Awaited<ReturnType<typeof connectionHistory>>): unknown {
  if (!checks.ok) return [];
  return checks.value.map((check) => ({
    outcome: check.outcome,
    detail: check.detail,
    checkedAt: check.checkedAt.toISOString(),
  }));
}

/** GET — what the screen and the site-wide banner read. Never a token, on any path. */
export async function GET(request: Request): Promise<Response> {
  try {
    const db = await openDb();
    const now = new Date();
    const session = await sessionFromRequest(db, request, now);
    if (!session.ok) return failureResponse(session.error, 503);

    const owner = requireOwner(session.value, now);
    if (!owner.ok) return failureResponse(owner.error, 401);

    // A read never builds a platform client: the screen shows what is stored.
    const ctx = { db, now };
    const connection = await readConnection(ctx);
    if (!connection.ok) return failureResponse(connection.error, 503);

    const checks = await connectionHistory(ctx);
    return jsonResponse({ ok: true, connection: connection.value, history: historyJson(checks) });
  } catch (error) {
    if (isLiveRefusal(error)) {
      logger.error('connection.live_refused', { message: (error as Error).message });
      return failureResponse(LIVE_REFUSED_FAILURE, 503);
    }
    logger.error('connection.crashed', { error });
    return failureResponse(
      { code: 'DB_UNAVAILABLE', message: 'The database is not responding. Try again in a moment.', retryable: true },
      503,
    );
  }
}

/** POST — verify with one read call, then store encrypted. A failure stores nothing new. */
export async function POST(request: Request): Promise<Response> {
  const origin = assertSameOrigin(request);
  if (!origin.ok) return failureResponse(origin.error, 403);

  const body = await readJson(request);
  if (!body.ok) return failureResponse(body.error, 400);
  const parsed = connectBodySchema.safeParse(body.value);
  if (!parsed.success) {
    return failureResponse({ code: 'INVALID_INPUT', message: 'Paste the access token first.', retryable: false }, 400);
  }

  try {
    const db = await openDb();
    const now = new Date();
    const session = await sessionFromRequest(db, request, now);
    if (!session.ok) return failureResponse(session.error, 503);

    const owner = requireOwner(session.value, now);
    if (!owner.ok) return failureResponse(owner.error, 401);

    const limited = await checkRateLimit(db, {
      bucket: `connection:${clientAddress(request)}`,
      now,
      max: RATE_LIMIT_MAX,
      windowMs: RATE_LIMIT_WINDOW_MS,
    });
    if (!limited.ok) return failureResponse(limited.error, 429);

    const ctx = voiceContextFor(db, now);
    const result = await connect(ctx, { rawToken: parsed.data.token });
    if (!result.ok) {
      // The token itself is never echoed: the failure message is the platform's
      // sentence, already scrubbed, or our own fixed line.
      const status = result.error.code === 'PLATFORM_UNREACHABLE' ? 503 : 400;
      return failureResponse({ ...result.error, retryable: false }, status);
    }

    const connection = await readConnection(ctx);
    if (!connection.ok) return failureResponse(connection.error, 503);
    return jsonResponse({ ok: true, connection: connection.value });
  } catch (error) {
    if (isLiveRefusal(error)) {
      logger.error('connection.live_refused', { message: (error as Error).message });
      return failureResponse(LIVE_REFUSED_FAILURE, 503);
    }
    logger.error('connection.crashed', { error });
    return failureResponse(
      { code: 'DB_UNAVAILABLE', message: 'The database is not responding. Try again in a moment.', retryable: true },
      503,
    );
  }
}

/** DELETE — destroy the token and the expiry. The queue and history are untouched. */
export async function DELETE(request: Request): Promise<Response> {
  const origin = assertSameOrigin(request);
  if (!origin.ok) return failureResponse(origin.error, 403);

  try {
    const db = await openDb();
    const now = new Date();
    const session = await sessionFromRequest(db, request, now);
    if (!session.ok) return failureResponse(session.error, 503);

    const owner = requireOwner(session.value, now);
    if (!owner.ok) return failureResponse(owner.error, 401);

    const limited = await checkRateLimit(db, {
      bucket: `connection:${clientAddress(request)}`,
      now,
      max: RATE_LIMIT_MAX,
      windowMs: RATE_LIMIT_WINDOW_MS,
    });
    if (!limited.ok) return failureResponse(limited.error, 429);

    // Disconnecting is a database act; it never builds a platform client.
    const ctx = { db, now };
    const result = await disconnect(ctx);
    if (!result.ok) return failureResponse(result.error, 503);

    const connection = await readConnection(ctx);
    if (!connection.ok) return failureResponse(connection.error, 503);
    return jsonResponse({ ok: true, connection: connection.value });
  } catch (error) {
    if (isLiveRefusal(error)) {
      logger.error('connection.live_refused', { message: (error as Error).message });
      return failureResponse(LIVE_REFUSED_FAILURE, 503);
    }
    logger.error('connection.crashed', { error });
    return failureResponse(
      { code: 'DB_UNAVAILABLE', message: 'The database is not responding. Try again in a moment.', retryable: true },
      503,
    );
  }
}
