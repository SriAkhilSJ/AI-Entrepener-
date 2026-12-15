/**
 * GET /go/[token] — compatibility dispatcher (u6-commerce + retained u4-shop fallback).
 *
 * U6 active affiliate links: one ClickOut + Pending outbox click in one
 * transaction, then 302 to the stored targetUrl (query string ignored). Inactive
 * U6 token: 404, no write. Tokens absent from the U6 table fall through to the
 * existing retired-shop openLink path unchanged, so existing tests stay green.
 */

import { openDb } from '@/db/client';
import { clientAddress } from '@/foundation/auth/request';
import { checkRateLimit } from '@/foundation/auth/rate-limit';
import { openLink } from '@/foundation/shop/links';
import { resolveGoRedirect } from '@/foundation/commerce/affiliate';
import { requestFailureLogFields } from '@/foundation/commerce/errors';
import { logger } from '@/shared/logger';

export const dynamic = 'force-dynamic';

export const PUBLIC_RATE_LIMIT = 6;

function sentencePage(sentence: string, status: number): Response {
  const html = [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>That link</title></head><body>',
    `<main style="max-width:32rem;margin:12vh auto;padding:0 1rem;font-family:system-ui,sans-serif;line-height:1.5">`,
    '<h1 style="font-size:1.25rem">That link</h1>',
    `<p>${sentence.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</p>`,
    '</main></body></html>',
  ].join('');
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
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
      bucket: `go:${clientAddress(request)}`,
      now,
      max: PUBLIC_RATE_LIMIT,
      windowMs: 60_000,
    });
    if (!limited.ok) return sentencePage(limited.error.message, 429);

    // U6 active affiliate link branch first (query string is never read).
    const u6 = await resolveGoRedirect(db, token, { now: () => now, logger });
    if (u6.handled) {
      if (u6.status === 302) {
        return new Response(null, {
          status: 302,
          headers: { location: u6.location, 'cache-control': 'no-store' },
        });
      }
      return sentencePage('That affiliate link is not active.', 404);
    }

    // Retired-shop fallback, unchanged.
    const result = await openLink(db, { token, at: now, origin: process.env.APP_ORIGIN });
    if (!result.ok) {
      const status = result.error.code === 'NOT_FOUND' ? 404 : 500;
      return sentencePage(result.error.message, status);
    }

    return new Response(null, {
      status: 302,
      headers: { location: result.value.redirectTo, 'cache-control': 'no-store' },
    });
  } catch {
    logger.error('shop.request_failed', requestFailureLogFields('go_redirect'));
    return sentencePage('That link could not be opened just now. Try again in a moment.', 503);
  }
}
