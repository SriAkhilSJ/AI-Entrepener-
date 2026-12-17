/**
 * The queue's two recovery actions on the publish boundary (u2-voice, BR4.2).
 *
 * "Post it now" is a re-time, not a bypass: it calls u1's `reapprove`, so the
 * approval still has to stand and the item still goes out at a tick. "Did it post?"
 * is the owner's answer for an unknown outcome — the one thing that resolves an
 * attempt this unit could not.
 */

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, MINUTE, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { decisions, publications, queueItems } from '../../src/db/schema';
import { SESSION_COOKIE, createSession } from '../../src/foundation/auth/session';
import { insertPublication, markPublicationUnknown } from '../../src/foundation/voice/store';
import { readPlatform, setOwnerAnswerApplier } from '../../src/foundation/voice/read';
import { failWith } from '../../src/shared/result';
import { clearVoice, connectLink, voiceContext } from '../voice/helpers';
import { createStub, json, type Stub } from '../voice/platform/stub';
import { POST } from '../../src/app/api/queue/route';

let db: Db;
let stub: Stub | null = null;
const ORIGIN = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100';
const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret';

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  stub?.restore();
  setOwnerAnswerApplier(null);
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearVoice(db);
  stub?.restore();
  stub = null;
});

async function cookieFor(): Promise<string> {
  const created = await createSession(db, { secret: SECRET });
  if (!created.ok) throw new Error('no session');
  return `${SESSION_COOKIE}=${created.value.cookieValue}`;
}

function request(body: unknown, cookie?: string): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json', origin: ORIGIN };
  if (cookie) headers.cookie = cookie;
  return new Request('http://127.0.0.1:3100/api/queue', { method: 'POST', headers, body: JSON.stringify(body) });
}

async function heldItem(options: { withStandingApproval?: boolean } = {}): Promise<string> {
  const [row] = await db
    .insert(queueItems)
    .values({
      kind: 'post',
      state: 'held',
      body: 'The one number to look at every Monday.',
      imageRef: 'r2://posts/abc.jpg',
      errorMessage: 'waiting for the Instagram connection',
      claims: [],
    })
    .returning({ queueItemId: queueItems.queueItemId });
  const queueItemId = row!.queueItemId;
  if (options.withStandingApproval !== false) {
    await db.insert(decisions).values({
      queueItemId,
      action: 'approve',
      body: 'The one number to look at every Monday.',
      decidedAt: new Date(Date.now() - 10 * MINUTE),
      actor: 'owner',
    });
  }
  return queueItemId;
}

describe('the queue actions this unit relies on', () => {
  it('re-times a held item to the next tick when the owner says "post it now"', async () => {
    const cookie = await cookieFor();
    const id = await heldItem();
    const nextTick = new Date(Date.now() + 5 * MINUTE).toISOString();

    const response = await POST(request({ action: 'reapprove', queueItemId: id, scheduledFor: nextTick }, cookie));
    expect(response.status).toBe(200);

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
    expect(item?.state).toBe('approved');
    expect(item?.scheduledFor?.toISOString()).toBe(new Date(nextTick).toISOString());
    expect(item?.scheduleConsumed).toBe(false);
    expect(item?.errorMessage).toBeNull();
  });

  it('refuses "post it now" when the item was edited after approval', async () => {
    const cookie = await cookieFor();
    const id = await heldItem();
    await db.insert(decisions).values({
      queueItemId: id,
      action: 'edit',
      body: 'edited after approval',
      decidedAt: new Date(),
      actor: 'owner',
    });

    const response = await POST(
      request({ action: 'reapprove', queueItemId: id, scheduledFor: new Date(Date.now() + 5 * MINUTE).toISOString() }, cookie),
    );
    expect(response.status).toBe(400);

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
    expect(item?.state).toBe('held');
  });

  it('resolves an unknown outcome when the owner says "it posted"', async () => {
    const cookie = await cookieFor();
    const [row] = await db
      .insert(queueItems)
      .values({ kind: 'post', state: 'unknown', body: 'did it post?', imageRef: 'r2://posts/abc.jpg', claims: [] })
      .returning({ queueItemId: queueItems.queueItemId });
    const id = row!.queueItemId;

    const response = await POST(request({ action: 'resolveUnknown', queueItemId: id, posted: true }, cookie));
    expect(response.status).toBe(200);

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
    expect(item?.state).toBe('published');
  });

  it('sends an unknown back to the queue with a new time when the owner says "it didn\'t"', async () => {
    const cookie = await cookieFor();
    const [row] = await db
      .insert(queueItems)
      .values({ kind: 'post', state: 'unknown', body: 'did it post?', imageRef: 'r2://posts/abc.jpg', claims: [] })
      .returning({ queueItemId: queueItems.queueItemId });
    const id = row!.queueItemId;
    const newTime = new Date(Date.now() + 10 * MINUTE).toISOString();

    const response = await POST(
      request({ action: 'resolveUnknown', queueItemId: id, posted: false, scheduledFor: newTime }, cookie),
    );
    expect(response.status).toBe(200);

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
    expect(item?.state).toBe('approved');
    expect(item?.scheduledFor?.toISOString()).toBe(new Date(newTime).toISOString());
  });

  it('refuses both actions without a session', async () => {
    const id = await heldItem();
    const response = await POST(
      request({ action: 'reapprove', queueItemId: id, scheduledFor: new Date(Date.now() + 5 * MINUTE).toISOString() }),
    );
    expect(response.status).toBe(401);
  });

  it('closes the publication as owner-confirmed when the owner says "it posted"', async () => {
    const cookie = await cookieFor();
    const [row] = await db
      .insert(queueItems)
      .values({ kind: 'post', state: 'unknown', body: 'did it post?', imageRef: 'r2://posts/abc.jpg', claims: [] })
      .returning({ queueItemId: queueItems.queueItemId });
    const id = row!.queueItemId;

    const written = await insertPublication(db, {
      queueItemId: id,
      attemptId: crypto.randomUUID(),
      accountLinkId: null,
      kind: 'post',
      state: 'pending',
      attemptedAt: new Date(Date.now() - MINUTE),
    });
    if (!written.ok) throw new Error('fixture');
    await markPublicationUnknown(db, {
      publicationId: written.value.publicationId,
      failureReason: 'Fifteen minutes with no result.',
      resolvedAt: new Date(),
    });

    const response = await POST(request({ action: 'resolveUnknown', queueItemId: id, posted: true }, cookie));
    expect(response.status).toBe(200);

    const [publication] = await db
      .select()
      .from(publications)
      .where(eq(publications.publicationId, written.value.publicationId));
    expect(publication?.state).toBe('posted');
    expect(publication?.confirmedByOwner).toBe(true);
    expect(publication?.platformPostId).toBeNull();
    expect(publication?.failureReason).toBeNull();
    expect(publication?.ownerAnswer).toBeNull();
  });

  it('closes the publication as failed when the owner says "it didn\'t"', async () => {
    const cookie = await cookieFor();
    const [row] = await db
      .insert(queueItems)
      .values({ kind: 'post', state: 'unknown', body: 'did it post?', imageRef: 'r2://posts/abc.jpg', claims: [] })
      .returning({ queueItemId: queueItems.queueItemId });
    const id = row!.queueItemId;

    const written = await insertPublication(db, {
      queueItemId: id,
      attemptId: crypto.randomUUID(),
      accountLinkId: null,
      kind: 'post',
      state: 'pending',
      attemptedAt: new Date(Date.now() - MINUTE),
    });
    if (!written.ok) throw new Error('fixture');
    await markPublicationUnknown(db, {
      publicationId: written.value.publicationId,
      failureReason: 'Fifteen minutes with no result.',
      resolvedAt: new Date(),
    });

    const response = await POST(
      request(
        {
          action: 'resolveUnknown',
          queueItemId: id,
          posted: false,
          scheduledFor: new Date(Date.now() + 10 * MINUTE).toISOString(),
        },
        cookie,
      ),
    );
    expect(response.status).toBe(200);

    const [publication] = await db
      .select()
      .from(publications)
      .where(eq(publications.publicationId, written.value.publicationId));
    expect(publication?.state).toBe('failed');
    expect(publication?.failureReason).toContain("didn't post");
    expect(publication?.platformPostId).toBeNull();
    expect(publication?.ownerAnswer).toBeNull();
  });

  it('keeps the answer on the row when applying it fails, and the next read closes it', async () => {
    const cookie = await cookieFor();
    const [row] = await db
      .insert(queueItems)
      .values({ kind: 'post', state: 'unknown', body: 'did it post?', imageRef: 'r2://posts/abc.jpg', claims: [] })
      .returning({ queueItemId: queueItems.queueItemId });
    const id = row!.queueItemId;

    const written = await insertPublication(db, {
      queueItemId: id,
      attemptId: crypto.randomUUID(),
      accountLinkId: null,
      kind: 'post',
      state: 'pending',
      attemptedAt: new Date(Date.now() - MINUTE),
    });
    if (!written.ok) throw new Error('fixture');
    await markPublicationUnknown(db, {
      publicationId: written.value.publicationId,
      failureReason: 'Fifteen minutes with no result.',
      resolvedAt: new Date(),
    });

    // Force the u1-queue seam's apply step to fail. The request must still succeed
    // (u1 has already moved the item) and the answer must stay on the row.
    setOwnerAnswerApplier(async () => failWith('DB_UNAVAILABLE', 'forced failure', true));
    try {
      const response = await POST(request({ action: 'resolveUnknown', queueItemId: id, posted: true }, cookie));
      expect(response.status).toBe(200);

      const [held] = await db
        .select()
        .from(publications)
        .where(eq(publications.publicationId, written.value.publicationId));
      expect(held?.state).toBe('unknown');
      expect(held?.ownerAnswer).toBe('posted');
    } finally {
      setOwnerAnswerApplier(null);
    }

    // The next read pass applies the stored answer; the row is not stranded.
    await connectLink(db);
    const local = createStub((incoming) => (incoming.url.includes('/comments') ? json({ data: [] }) : undefined));
    stub = local;
    const report = await readPlatform(voiceContext(db, local));
    expect(report.ok).toBe(true);

    const [after] = await db
      .select()
      .from(publications)
      .where(eq(publications.publicationId, written.value.publicationId));
    expect(after?.state).toBe('posted');
    expect(after?.confirmedByOwner).toBe(true);
    expect(after?.ownerAnswer).toBeNull();
  });
});
