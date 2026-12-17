/**
 * POST /api/run — "Run now" (u3-mind, plan Step 10).
 *
 * The manual trigger is the owner's, so the session boundary is the point of the
 * test: no cookie is 401, another origin is 403, and two clicks are one run. The
 * model is injected through this unit's own factory seam, so no request here can
 * reach anything.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearFacts, clearQueue, closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { runs } from '../../src/db/schema';
import { SESSION_COOKIE, createSession } from '../../src/foundation/auth/session';
import { setMindContextFactory } from '../../src/foundation/mind/registration';
import { EMPTY_ANSWER, blockingModel, stubModel } from '../mind/stub-model';
import { clearMind, mindContext } from '../mind/helpers';
import { POST } from '../../src/app/api/run/route';

let db: Db;
const ORIGIN = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100';
const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret';

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearFacts(db);
  await clearQueue(db);
  await clearMind(db);
  setMindContextFactory((handle, now) => mindContext(handle, { model: stubModel(EMPTY_ANSWER), now }));
});
afterEach(() => {
  setMindContextFactory(null);
});

async function cookieFor(): Promise<string> {
  const created = await createSession(db, { secret: SECRET });
  if (!created.ok) throw new Error('no session');
  return `${SESSION_COOKIE}=${created.value.cookieValue}`;
}

function request(options: { cookie?: string; origin?: string | null } = {}): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (options.cookie) headers.cookie = options.cookie;
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.origin = origin;
  return new Request('http://127.0.0.1:3100/api/run', { method: 'POST', headers });
}

describe('the run route', () => {
  it('refuses a request with no session, and runs nothing', async () => {
    const response = await POST(request());
    expect(response.status).toBe(401);

    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('UNAUTHENTICATED');
    expect(await db.select().from(runs)).toHaveLength(0);
  });

  it('refuses a request from another origin before it reads anything', async () => {
    const cookie = await cookieFor();
    const response = await POST(request({ cookie, origin: 'https://evil.example' }));
    expect(response.status).toBe(403);
    expect(await db.select().from(runs)).toHaveLength(0);
  });

  it('runs for the owner and answers with what happened', async () => {
    const cookie = await cookieFor();
    const response = await POST(request({ cookie }));

    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; started: boolean; state: string; queued: number };
    expect(body.ok).toBe(true);
    expect(body.started).toBe(true);
    expect(body.state).toBe('nothing');
    expect(body.queued).toBe(0);

    const rows = await db.select().from(runs);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.trigger).toBe('manual');
  });

  it('refuses a session that has expired', async () => {
    const created = await createSession(db, { secret: SECRET, now: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) });
    if (!created.ok) throw new Error('no session');

    const response = await POST(request({ cookie: `${SESSION_COOKIE}=${created.value.cookieValue}` }));
    expect(response.status).toBe(401);
  });

  it('runs once when two clicks arrive together', async () => {
    const model = blockingModel(EMPTY_ANSWER);
    setMindContextFactory((handle, now) => mindContext(handle, { model, now }));
    const cookie = await cookieFor();

    const first = POST(request({ cookie }));
    await model.started;
    const second = await POST(request({ cookie }));

    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as { started: boolean; note: string };
    expect(secondBody.started).toBe(false);
    expect(secondBody.note).toBe('A run is already going.');

    model.release();
    const firstResponse = await first;
    expect(firstResponse.status).toBe(200);

    expect(model.calls).toHaveLength(1);
  });

  it('answers one sentence when the run cannot start because the machine is paused', async () => {
    const { setPaused } = await import('../mind/helpers');
    await setPaused(db, true, 'Four weeks with no sale.');
    const cookie = await cookieFor();

    const response = await POST(request({ cookie }));
    expect(response.status).toBe(200);

    const body = (await response.json()) as { started: boolean; note: string };
    expect(body.started).toBe(false);
    expect(body.note).toContain('paused');
  });
});
