/**
 * The small layer every route shares: a JSON body read without throwing, the
 * POST origin check (S11), the owner session read (S6), and one response shape.
 *
 * It exists because the same four lines were about to be written five times, and
 * the origin check is exactly the kind of line that gets forgotten once.
 */

import type { Db } from '../../db/client';
import type { SessionRow } from '../../db/schema';
import { PLAIN_MESSAGES } from '../../shared/errors';
import { fail, failWith, ok, type Failure, type Result } from '../../shared/result';
import { SESSION_COOKIE, readSession } from './session';

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export function failureResponse(error: Failure, status = 400): Response {
  return jsonResponse({ ok: false, error }, status);
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return null;
}

/**
 * S11: a state change must come from the app's own origin. A request with no
 * `Origin` is not a browser form post — only the tick route may omit it, and it
 * proves itself with its own token instead.
 */
export function assertSameOrigin(request: Request, options: { allowMissingOrigin?: boolean } = {}): Result<true> {
  const origin = request.headers.get('origin');
  const expected = process.env.APP_ORIGIN;

  if (origin === null || origin === '') {
    if (options.allowMissingOrigin === true) return ok(true);
    return fail({ code: 'FORBIDDEN', message: PLAIN_MESSAGES.FORBIDDEN, retryable: false });
  }
  if (expected === undefined || expected === '') {
    // Unconfigured is a server fault, and it must not silently allow writes.
    return fail({ code: 'SECRET_MISSING', message: 'The server is missing APP_ORIGIN.', retryable: false });
  }
  if (origin !== expected) {
    return fail({ code: 'FORBIDDEN', message: PLAIN_MESSAGES.FORBIDDEN, retryable: false });
  }
  return ok(true);
}

export async function readJson(request: Request): Promise<Result<unknown>> {
  try {
    const parsed: unknown = await request.json();
    return ok(parsed);
  } catch {
    return failWith('INVALID_INPUT', PLAIN_MESSAGES.INVALID_INPUT);
  }
}

/** The session a request carries, verified against its row and its expiry. */
export async function sessionFromRequest(
  db: Db,
  request: Request,
  now: Date = new Date(),
): Promise<Result<SessionRow | null>> {
  const secret = process.env.SESSION_SECRET;
  if (secret === undefined || secret === '') {
    return failWith('SECRET_MISSING', 'The server is missing SESSION_SECRET.');
  }
  return readSession(db, readCookie(request, SESSION_COOKIE), { secret, now });
}

/** The address a rate-limit bucket is keyed by (S3), behind the host's proxy. */
export function clientAddress(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return request.headers.get('x-real-ip') ?? 'unknown';
}

/** Constant-time equality, for a shared secret compared in a route (S16). */
export function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return diff === 0;
}
