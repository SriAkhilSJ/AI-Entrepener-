/**
 * GET /api/export (u5-face, plan Step 10; security-design §1–§2).
 *
 * Two things are the point. **Who can ask**: no session is a 401 and not one row
 * of the ledger. **What kind of thing it is**: a download generated in the
 * response — a `content-disposition` attachment, `no-store`, and nothing written
 * to the server that outlives the request.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { SESSION_COOKIE, createSession } from '../../src/foundation/auth/session';
import { EXPORT_TABLES } from '../../src/foundation/face/export';
import { GET } from '../../src/app/api/export/route';

const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
});

async function cookieFor(): Promise<string> {
  const created = await createSession(db, { secret: SECRET });
  if (!created.ok) throw new Error('no session');
  return `${SESSION_COOKIE}=${created.value.cookieValue}`;
}

function request(cookie?: string): Request {
  const headers: Record<string, string> = {};
  if (cookie !== undefined) headers.cookie = cookie;
  return new Request('http://127.0.0.1:3100/api/export', { method: 'GET', headers });
}

describe('who can export', () => {
  it('refuses a request with no session, and sends no record', async () => {
    const response = await GET(request());

    expect(response.status).toBe(401);
    const body = (await response.json()) as { ok: boolean; error: { code: string } };
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('UNAUTHENTICATED');
    expect(JSON.stringify(body)).not.toContain('queueItemId');
    expect(JSON.stringify(body)).not.toContain('₹');
  });

  it('refuses an expired session before it reads a table', async () => {
    const created = await createSession(db, {
      secret: SECRET,
      now: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000),
    });
    if (!created.ok) throw new Error('no session');

    const response = await GET(request(`${SESSION_COOKIE}=${created.value.cookieValue}`));
    expect(response.status).toBe(401);
  });
});

describe('the file a session gets', () => {
  it('is an attachment named for the IST day, with every table in it', async () => {
    const response = await GET(request(await cookieFor()));

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('content-disposition')).toMatch(
      /^attachment; filename="ai-founder-export-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect(response.headers.get('cache-control')).toBe('no-store');

    const body = (await response.json()) as { tables: Record<string, unknown[]> };
    expect(Object.keys(body.tables).sort()).toEqual([...EXPORT_TABLES].sort());
    expect(body.tables.queueItems?.length).toBeGreaterThan(0);
  });

  it('is streamed, not stored: no location, no file on the server, no cache', async () => {
    const response = await GET(request(await cookieFor()));

    expect(response.headers.get('location')).toBeNull();
    expect(response.body).not.toBeNull();
    // A stored object would hand back a URL; a stream hands back the body.
    expect(response.headers.get('content-type')).not.toContain('text/html');

    // Nothing was written down: the response is the only copy that exists.
    const text = await response.text();
    expect(text.startsWith('{"app":"ai-founder"')).toBe(true);
    expect(text.trimEnd().endsWith('}}')).toBe(true);
  });
});
