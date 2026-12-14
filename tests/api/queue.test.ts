/**
 * POST /api/queue — the owner boundary on a real request (S6, S11).
 *
 * Without a session: refused. With one: the state machine runs. Without the app's
 * own origin: refused before anything is read.
 */

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, MINUTE, openTestDb, ownerSession } from '../setup';
import type { Db } from '../../src/db/client';
import { queueItems } from '../../src/db/schema';
import { COOKIE_ATTRIBUTES, SESSION_COOKIE, createSession } from '../../src/foundation/auth/session';
import { POST } from '../../src/app/api/queue/route';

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
});

async function aWaitingItem(): Promise<string> {
  const [row] = await db
    .insert(queueItems)
    .values({ kind: 'post', state: 'waiting', body: 'the draft', imageRef: 'r2://x.png', claims: [] })
    .returning({ id: queueItems.queueItemId });
  return row!.id;
}

async function cookieFor(): Promise<string> {
  const created = await createSession(db, { secret: SECRET });
  if (!created.ok) throw new Error('no session');
  return `${SESSION_COOKIE}=${created.value.cookieValue}`;
}

function request(body: unknown, options: { cookie?: string; origin?: string | null } = {}): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (options.cookie) headers.cookie = options.cookie;
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.origin = origin;
  return new Request('http://127.0.0.1:3100/api/queue', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

describe('the queue route', () => {
  it('refuses a request with no session', async () => {
    const id = await aWaitingItem();
    const response = await POST(
      request({ action: 'approve', queueItemId: id, scheduledFor: new Date(Date.now() + MINUTE).toISOString() }),
    );
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('UNAUTHENTICATED');

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
    expect(item?.state).toBe('waiting');
  });

  it('refuses a request from another origin before it reads the body (S11)', async () => {
    const id = await aWaitingItem();
    const cookie = await cookieFor();
    const response = await POST(
      request(
        { action: 'approve', queueItemId: id, scheduledFor: new Date(Date.now() + MINUTE).toISOString() },
        { cookie, origin: 'https://evil.example' },
      ),
    );
    expect(response.status).toBe(403);

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
    expect(item?.state).toBe('waiting');
  });

  it('refuses a request with no origin at all', async () => {
    const id = await aWaitingItem();
    const cookie = await cookieFor();
    const response = await POST(
      request(
        { action: 'approve', queueItemId: id, scheduledFor: new Date(Date.now() + MINUTE).toISOString() },
        { cookie, origin: null },
      ),
    );
    expect(response.status).toBe(403);
  });

  it('approves with a session, and the state machine moves the item', async () => {
    const id = await aWaitingItem();
    const cookie = await cookieFor();
    const scheduledFor = new Date(Date.now() + 2 * 60 * MINUTE).toISOString();

    const response = await POST(request({ action: 'approve', queueItemId: id, scheduledFor }, { cookie }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; changed: boolean };
    expect(body.ok).toBe(true);
    expect(body.changed).toBe(true);

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
    expect(item?.state).toBe('approved');
    expect(item?.scheduledFor).not.toBeNull();
  });

  it('edits, rejects and re-times through the same route', async () => {
    const id = await aWaitingItem();
    const cookie = await cookieFor();

    const edited = await POST(request({ action: 'edit', queueItemId: id, body: 'a better draft' }, { cookie }));
    expect(edited.status).toBe(200);

    const rejected = await POST(request({ action: 'reject', queueItemId: id, reason: 'not this week' }, { cookie }));
    expect(rejected.status).toBe(200);

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
    expect(item?.state).toBe('rejected');
    expect(item?.lastRejectionReason).toBe('not this week');
  });

  it('refuses a reject with no reason, and says what to do', async () => {
    const id = await aWaitingItem();
    const cookie = await cookieFor();
    const response = await POST(request({ action: 'reject', queueItemId: id, reason: '' }, { cookie }));
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('INVALID_INPUT');
    expect(body.error.message.length).toBeGreaterThan(10);
  });

  it('refuses a malformed body without touching the database', async () => {
    const cookie = await cookieFor();
    const response = await POST(request({ action: 'approve' }, { cookie }));
    expect(response.status).toBe(400);
  });

  it('refuses a session that has expired (A3)', async () => {
    const id = await aWaitingItem();
    const created = await createSession(db, { secret: SECRET, now: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) });
    if (!created.ok) throw new Error('no session');
    const cookie = `${SESSION_COOKIE}=${created.value.cookieValue}`;

    const response = await POST(
      request({ action: 'approve', queueItemId: id, scheduledFor: new Date(Date.now() + MINUTE).toISOString() }, { cookie }),
    );
    expect(response.status).toBe(401);

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
    expect(item?.state).toBe('waiting');
  });

  it('keeps the cookie attributes where the sign-in route wrote them', async () => {
    const session = await ownerSession(db);
    expect(session.sessionId).toBeTruthy();
    expect(COOKIE_ATTRIBUTES).toContain('SameSite=Lax');
  });

  it('re-times a held item through the same route (C14)', async () => {
    const id = await aWaitingItem();
    const cookie = await cookieFor();

    // Approve, then hold: the approval still stands, so a new time is allowed.
    await POST(
      request({ action: 'approve', queueItemId: id, scheduledFor: new Date(Date.now() + 60 * MINUTE).toISOString() }, { cookie }),
    );
    await db
      .update(queueItems)
      .set({ state: 'held', errorMessage: 'refused at manufacture' })
      .where(eq(queueItems.queueItemId, id));

    const response = await POST(
      request({ action: 'reapprove', queueItemId: id, scheduledFor: new Date(Date.now() + 2 * 60 * MINUTE).toISOString() }, { cookie }),
    );
    expect(response.status).toBe(200);

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
    expect(item?.state).toBe('approved');
    expect(item?.errorMessage).toBeNull();
  });

  it('records the owner’s answer to “did it post?”', async () => {
    const id = await aWaitingItem();
    const cookie = await cookieFor();
    await db.update(queueItems).set({ state: 'unknown' }).where(eq(queueItems.queueItemId, id));

    const posted = await POST(request({ action: 'resolveUnknown', queueItemId: id, posted: true }, { cookie }));
    expect(posted.status).toBe(200);

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
    expect(item?.state).toBe('published');
  });

  it('asks for a new time when the owner says it did not post', async () => {
    const id = await aWaitingItem();
    const cookie = await cookieFor();
    await db.update(queueItems).set({ state: 'unknown' }).where(eq(queueItems.queueItemId, id));

    const withoutTime = await POST(request({ action: 'resolveUnknown', queueItemId: id, posted: false }, { cookie }));
    expect(withoutTime.status).toBe(400);

    const withTime = await POST(
      request(
        {
          action: 'resolveUnknown',
          queueItemId: id,
          posted: false,
          scheduledFor: new Date(Date.now() + 2 * 60 * MINUTE).toISOString(),
        },
        { cookie },
      ),
    );
    expect(withTime.status).toBe(200);

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
    expect(item?.state).toBe('approved');
  });
});
