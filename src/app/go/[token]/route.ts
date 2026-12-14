/**
 * GET /go/[token] — the address a post carries (u4-shop, BR3.1, BR4.4).
 *
 * One click-out is recorded, then the browser is sent to a target this unit
 * stored: our own buy page for a buy token, the affiliate's https address for an
 * affiliate token. A query parameter is ignored entirely — nothing here reads a
 * URL from the request, which is the actual mechanism behind "`?url=` changes
 * nothing".
 *
 * Six a minute per address (S47), because this is the app's first unsigned public
 * write. A refusal is one plain sentence, never a redirect.
 */

import { openDb } from '@/db/client';
import { clientAddress } from '@/foundation/auth/request';
import { checkRateLimit } from '@/foundation/auth/rate-limit';
import { openLink } from '@/foundation/shop/links';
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

    // No query string is read, on purpose: the destination is the stored one.
    const result = await openLink(db, { token, at: now, origin: process.env.APP_ORIGIN });
    if (!result.ok) {
      const status = result.error.code === 'NOT_FOUND' ? 404 : 500;
      return sentencePage(result.error.message, status);
    }

    return new Response(null, {
      status: 302,
      headers: { location: result.value.redirectTo, 'cache-control': 'no-store' },
    });
  } catch (error) {
    logger.error('shop.go.crashed', { error });
    return sentencePage('That link could not be opened just now. Try again in a moment.', 503);
  }
}
