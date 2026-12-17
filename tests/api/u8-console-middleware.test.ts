import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { sql } from 'drizzle-orm';

import type { Db } from '../../src/db/client';
import { sealCookieValue, SESSION_COOKIE } from '../../src/foundation/auth/session';
import { revokeOwnerSession } from '../../src/foundation/auth/owner-session';
import { sessionStore } from '../../src/foundation/session/store';
import { middleware } from '../../src/middleware';
import { POST as createProject } from '../../src/app/api/console/projects/route';
import { POST as runRoute } from '../../src/app/api/console/run/route';
import { POST as legacyProjects } from '../../src/app/api/projects/route';
import { safeSigninNext } from '../../src/app/signin/next-path';
import { closeTestDb, openTestDb } from '../setup';
import { freshConsoleDb, type ConsoleFixture } from '../console/helpers';
import { configureProvider, evaluateProvider } from '../fixtures/u2';

const ORIGIN = 'http://127.0.0.1:3100';
const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret-0123456789abcdef';
let db: Db;
let fx: ConsoleFixture;
let sessionId: string;
let cookie: string;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  process.env.APP_ORIGIN = ORIGIN;
  fx = await freshConsoleDb(db);
  const session = await sessionStore(db).issue(fx.ownerId, { now: new Date() });
  sessionId = session.sessionId;
  const sealed = await sealCookieValue(session.sessionId, SECRET);
  cookie = `${SESSION_COOKIE}=${sealed}`;
});

function req(path: string, options: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...options.headers };
  return new NextRequest(new URL(`${ORIGIN}${path}`), {
    method: options.method ?? 'GET',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

describe('middleware + BFF integration', () => {
  it('unauthenticated wrong-Origin POST /api/console/* reaches BFF and returns 401 (not middleware 403)', async () => {
    const request = req('/api/console/projects', {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
      body: { name: 'A', niche: 'N', businessModel: 'content' },
    });
    const mw = await middleware(request);
    expect(mw.status).not.toBe(403);
    // Route handler still rejects before origin/body because the session is missing.
    const bare = new Request(`${ORIGIN}/api/console/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ name: 'A', niche: 'N', businessModel: 'content' }),
    });
    const res = await createProject(bare);
    expect(res.status).toBe(401);
  });

  it('valid session wrong Origin returns 403 from BFF; invalid body 400; foreign project 404', async () => {
    const wrongOrigin = new Request(`${ORIGIN}/api/console/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example', cookie },
      body: JSON.stringify({}),
    });
    expect(await runRoute(wrongOrigin)).toMatchObject({ status: 403 });

    await configureProvider(db, fx.projectId, 'reasoning', [
      { provider: 'prov-fast', model: 'model-fast', estimateMinor: 250 },
    ]);
    await evaluateProvider(db, { capability: 'reasoning', provider: 'prov-fast', score: 0.9 });
    const invalid = new Request(`${ORIGIN}/api/console/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, cookie },
      body: JSON.stringify({ name: 'A' }),
    });
    expect(await createProject(invalid)).toMatchObject({ status: 400 });

    const foreign = new Request(`${ORIGIN}/api/console/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, cookie },
      body: JSON.stringify({
        projectId: fx.secondProjectId,
        operationRef: 'op',
        estimateMinor: 250,
        authorizationRef: '00000000-0000-4000-8000-000000000000',
      }),
    });
    expect(await runRoute(foreign)).toMatchObject({ status: 404 });
  });

  it('legacy /api/projects wrong-origin write still gets middleware 403', async () => {
    const request = req('/api/projects', {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
      body: { name: 'x' },
    });
    const mw = await middleware(request);
    expect(mw.status).toBe(403);
    const bare = new Request(`${ORIGIN}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: '{}',
    });
    const res = await legacyProjects(bare);
    expect(res.status).toBe(403);
  });

  it('unauthenticated /console redirects to /signin?next=... while legacy /queue keeps no next', async () => {
    const consoleReq = req('/console/settings?notice=connect_failed');
    const mw = await middleware(consoleReq);
    expect(mw.status).toBe(307);
    const location = mw.headers.get('location') ?? '';
    const url = new URL(location);
    expect(url.pathname).toBe('/signin');
    expect(url.searchParams.get('next')).toBe('/console/settings?notice=connect_failed');
    expect(safeSigninNext(url.searchParams.get('next'))).toBe('/console/settings?notice=connect_failed');

    const legacyReq = req('/queue');
    const legacyMw = await middleware(legacyReq);
    const legacyUrl = new URL(legacyMw.headers.get('location') ?? '');
    expect(legacyUrl.pathname).toBe('/signin');
    expect(legacyUrl.searchParams.get('next')).toBeNull();
  });

  it('valid cookie passes middleware; forged or revoked cookie is refused server-side', async () => {
    const okReq = req('/console', { headers: { cookie } });
    const okMw = await middleware(okReq);
    expect(okMw.headers.get('location')).toBeNull();

    const forged = `${SESSION_COOKIE}=forged-signature`;
    const forgedMw = await middleware(req('/console', { headers: { cookie: forged } }));
    expect(forgedMw.status).toBe(307);

    await revokeOwnerSession(db, sessionId, new Date());
    const revokedReq = new Request(`${ORIGIN}/api/console/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, cookie },
      body: JSON.stringify({ name: 'A', niche: 'N', businessModel: 'content' }),
    });
    const res = await createProject(revokedReq);
    expect(res.status).toBe(401);
  });
});

void sql;
