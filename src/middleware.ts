/**
 * The app's front door for pages (S4, S11).
 *
 * Two jobs, both cheap enough for the edge runtime:
 *   1. every state-changing request must come from the app's own origin;
 *   2. a page behind the login needs a cookie whose signature verifies.
 *
 * The signature check is not the whole session check — the row and its expiry are
 * verified server-side in the route or page that reads it. This only stops a
 * forged cookie from reaching a page at all.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE, verifyCookieValue } from './foundation/auth/session';

const PROTECTED_PREFIXES = [
  '/queue',
  '/activity',
  '/settings',
  '/setup',
  '/weekly',
  // The owner's money screen. The buyer's pages (`/buy`, `/download`, `/go`) are
  // public by design and are deliberately absent from this list.
  '/sales',
  // U8 Console: all console pages are owner-session-gated; legacy paths unchanged.
  '/console',
];
/**
 * Routes that answer for themselves. `/api/tick` proves itself with its own
 * token; `/api/webhook/*` proves itself with the provider's HMAC over the raw
 * body (a provider sends no `Origin`); `/api/checkout` is the buyer's own public
 * post, guarded by the token and the rate limit.
 */
const PUBLIC_API = ['/api/health', '/api/ready', '/api/tick', '/api/auth', '/api/webhook', '/api/checkout'];
/**
 * u1's API answers only for a signed-in owner (BR1.2). The edge can check the seal
 * but not the row, so this is a cheap refusal for a forged or absent cookie; the
 * row, its expiry and its revocation are checked in each handler before it reads
 * anything.
 */
const OWNER_API = ['/api/projects'];
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function isPublicApi(pathname: string): boolean {
  return PUBLIC_API.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function isOwnerApi(pathname: string): boolean {
  return OWNER_API.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export async function middleware(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;

  if (
    WRITE_METHODS.has(request.method) &&
    !isPublicApi(pathname) &&
    !pathname.startsWith('/api/console/')
  ) {
    const origin = request.headers.get('origin');
    const expected = process.env.APP_ORIGIN;
    if (origin === null || expected === undefined || origin !== expected) {
      return NextResponse.json(
        {
          ok: false,
          error: { code: 'FORBIDDEN', message: 'That action needs the owner signed in.', retryable: false },
        },
        { status: 403 },
      );
    }
  }

  const needsOwnerApi = isOwnerApi(pathname);
  if (needsOwnerApi) {
    const cookieValue = request.cookies.get(SESSION_COOKIE)?.value;
    const secret = process.env.SESSION_SECRET;
    const verified = cookieValue && secret ? await verifyCookieValue(cookieValue, secret) : null;
    if (verified === null) {
      return NextResponse.json(
        {
          ok: false,
          error: { code: 'UNAUTHENTICATED', message: 'Please sign in again to continue.', retryable: false },
        },
        { status: 401 },
      );
    }
    return NextResponse.next();
  }

  const needsOwner = PROTECTED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  if (!needsOwner) return NextResponse.next();

  const cookieValue = request.cookies.get(SESSION_COOKIE)?.value;
  const secret = process.env.SESSION_SECRET;
  const verified = cookieValue && secret ? await verifyCookieValue(cookieValue, secret) : null;

  if (verified === null) {
    const url = request.nextUrl.clone();
    url.pathname = '/signin';
    if (pathname === '/console' || pathname.startsWith('/console/')) {
      const target = `${pathname}${request.nextUrl.search}`;
      url.search = `?next=${encodeURIComponent(target)}`;
    } else {
      url.search = '';
    }
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/queue/:path*',
    '/activity/:path*',
    '/settings/:path*',
    '/setup/:path*',
    '/weekly/:path*',
    '/sales/:path*',
    '/console/:path*',
    '/console',
    // `/api/:path*` already covers every u1 route: `/api/projects` and each
    // `/api/projects/[id]/…` under it.
    '/api/:path*',
  ],
};
