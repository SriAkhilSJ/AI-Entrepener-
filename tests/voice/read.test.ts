/**
 * Reads (u2-voice, functional-spec §5, BR3.1).
 *
 * Cursors are the whole design: a read that fails moves nothing, a read that
 * succeeds moves the cursor to what it actually stored, and at most twenty posts'
 * figures are fetched in one pass. A 429 is never "no comments".
 */

import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, clearFacts, freshDb, NOW, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { accountLinks, activityEntries, attempts, comments, publications, queueItems } from '../../src/db/schema';
import {
  insertPublication,
  markPublicationPosted,
  confirmPostedByOwner,
} from '../../src/foundation/voice/store';
import { readPlatform, reconcilePending } from '../../src/foundation/voice/read';
import { clearVoice, connectLink, HOUR, voiceContext } from './helpers';
import { createStub, json, type Stub, type StubRoute } from './platform/stub';

let db: Db;
let stub: Stub | null = null;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  stub?.restore();
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearFacts(db);
  await clearVoice(db);
  stub?.restore();
  stub = null;
});

function aComment(id: string, iso: string, text = 'How do I price a first retainer?') {
  return { id, text, username: '@rhea.builds', timestamp: iso, media: { id: 'ig-post-1' } };
}

const insights: StubRoute = (request) => {
  if (request.url.includes('/comments')) return json({ data: [] });
  if (request.url.includes('/insights')) {
    return json({
      data: [
        { name: 'impressions', values: [{ value: 980 }] },
        { name: 'like_count', values: [{ value: 54 }] },
        { name: 'comments_count', values: [{ value: 6 }] },
        { name: 'saves', values: [{ value: 11 }] },
        { name: 'clicks', values: [{ value: 7 }] },
        { name: 'follows', values: [{ value: 9 }] },
      ],
    });
  }
  return undefined;
};

async function aPostedPublication(platformPostId: string, options: { at?: Date; confirmed?: boolean } = {}): Promise<string> {
  const link = await db.select().from(accountLinks).limit(1);
  const accountLinkId = link[0]?.accountLinkId ?? (await connectLink(db));
  const row = await insertPublication(db, {
    queueItemId: crypto.randomUUID(),
    attemptId: crypto.randomUUID(),
    accountLinkId,
    kind: 'post',
    state: 'pending',
    attemptedAt: options.at ?? new Date(NOW.getTime() - HOUR),
  });
  if (!row.ok) throw new Error('fixture');
  await markPublicationPosted(db, { publicationId: row.value.publicationId, platformPostId, resolvedAt: NOW });
  if (options.confirmed === true) {
    await confirmPostedByOwner(db, { publicationId: row.value.publicationId, resolvedAt: NOW });
  }
  return row.value.publicationId;
}

describe('reading the platform', () => {
  it('reads every comment on the first pass and sets the cursor to the newest', async () => {
    await connectLink(db);
    const local = createStub((request) => {
      if (request.url.includes('/comments')) {
        return json({
          data: [aComment('c-1', '2026-12-10T01:00:00.000Z'), aComment('c-2', '2026-12-10T02:30:00.000Z')],
        });
      }
      return undefined;
    });
    stub = local;

    const report = await readPlatform(voiceContext(db, local));
    expect(report.ok && report.value.commentsRead).toBe(2);

    const rows = await db.select().from(comments).where(eq(comments.postRef, 'ig-post-1'));
    expect(rows).toHaveLength(2);

    const [link] = await db.select().from(accountLinks);
    expect(link?.lastCommentReadAt?.toISOString()).toBe('2026-12-10T02:30:00.000Z');
    // The first read asks for everything: no `since`.
    expect(local.calls('/comments')[0]?.url).not.toContain('since=');
  });

  it('reads only newer comments on the second pass', async () => {
    await connectLink(db);
    const first = createStub((request) => {
      if (request.url.includes('/comments')) return json({ data: [aComment('c-1', '2026-12-10T01:00:00.000Z')] });
      return undefined;
    });
    stub = first;
    await readPlatform(voiceContext(db, first));
    first.restore();

    const second = createStub((request) => {
      if (request.url.includes('/comments')) return json({ data: [aComment('c-2', '2026-12-10T02:00:00.000Z')] });
      return undefined;
    });
    stub = second;
    const report = await readPlatform(voiceContext(db, second));
    expect(report.ok && report.value.commentsRead).toBe(1);

    const asked = second.calls('/comments')[0]?.url ?? '';
    expect(decodeURIComponent(asked)).toContain('since=2026-12-10T01:00:00.000Z');

    const rows = await db.select().from(comments);
    expect(rows.map((row) => row.platformCommentId).sort()).toEqual(['c-1', 'c-2']);
  });

  it('leaves the cursor untouched when the platform rate-limits, and tries again next hour', async () => {
    await connectLink(db);
    const limited = createStub((request) => {
      if (request.url.includes('/comments')) return json({ error: { message: 'Rate limit reached' } }, 429);
      return undefined;
    });
    stub = limited;

    const first = await readPlatform(voiceContext(db, limited));
    expect(first.ok).toBe(true);
    expect(first.ok && first.value.commentsRead).toBe(0);

    const [link] = await db.select().from(accountLinks);
    expect(link?.lastCommentReadAt).toBeNull();
    const stored = await db.select().from(comments);
    expect(stored).toHaveLength(0);

    // The next attempt is the next tick, and the same request still asks for everything.
    limited.restore();
    const next = createStub((request) => {
      if (request.url.includes('/comments')) return json({ data: [aComment('c-1', '2026-12-10T02:00:00.000Z')] });
      return undefined;
    });
    stub = next;
    const second = await readPlatform(voiceContext(db, next));
    expect(second.ok && second.value.commentsRead).toBe(1);
    expect(next.calls('/comments')[0]?.url).not.toContain('since=');
  });

  it('reads at most twenty posts of reach in one pass, and the rest next hour', async () => {
    await connectLink(db);
    for (let index = 0; index < 25; index += 1) {
      await aPostedPublication(`ig-post-${index}`);
    }
    const local = createStub(insights);
    stub = local;

    const first = await readPlatform(voiceContext(db, local));
    expect(first.ok && first.value.postsRead).toBe(20);
    expect(local.calls('/insights')).toHaveLength(20);

    const second = await readPlatform(voiceContext(db, local));
    expect(second.ok && second.value.postsRead).toBe(5);

    const read = await db.select().from(publications);
    expect(read.filter((row) => row.lastReachReadAt !== null)).toHaveLength(25);
  });

  it('does not read reach again inside six hours, and does after a day', async () => {
    await connectLink(db);
    await aPostedPublication('ig-post-1');
    const local = createStub(insights);
    stub = local;

    await readPlatform(voiceContext(db, local));
    expect(local.calls('/insights')).toHaveLength(1);

    const soon = await readPlatform(voiceContext(db, local, new Date(NOW.getTime() + 2 * HOUR)));
    expect(soon.ok && soon.value.postsRead).toBe(0);

    const later = await readPlatform(voiceContext(db, local, new Date(NOW.getTime() + 25 * HOUR)));
    expect(later.ok && later.value.postsRead).toBe(1);
  });

  it('skips a post the owner confirmed, because it has no platform id', async () => {
    await connectLink(db);
    await aPostedPublication('ig-post-confirmed', { confirmed: true });
    const local = createStub(insights);
    stub = local;

    const report = await readPlatform(voiceContext(db, local));
    expect(report.ok && report.value.postsRead).toBe(0);
    expect(local.calls('/insights')).toHaveLength(0);
  });

  it('closes a stranded publication as unknown on the next pass, with one line', async () => {
    await connectLink(db);
    const [item] = await db
      .insert(queueItems)
      .values({ kind: 'post', state: 'unknown', body: 'the draft', errorMessage: 'Fifteen minutes with no result.' })
      .returning({ queueItemId: queueItems.queueItemId });
    const [attempt] = await db
      .insert(attempts)
      .values({ queueItemId: item!.queueItemId, startedAt: NOW, state: 'stranded' })
      .returning({ attemptId: attempts.attemptId });
    const row = await insertPublication(db, {
      queueItemId: item!.queueItemId,
      attemptId: attempt!.attemptId,
      accountLinkId: null,
      kind: 'post',
      state: 'pending',
      attemptedAt: NOW,
    });
    expect(row.ok).toBe(true);

    const local = createStub(() => json({ data: [] }));
    stub = local;
    const reconcile = await reconcilePending(voiceContext(db, local));
    expect(reconcile.ok && reconcile.value.closed).toBe(1);

    const [publication] = await db.select().from(publications);
    expect(publication?.state).toBe('unknown');
    expect(publication?.failureReason).toBe('Fifteen minutes with no result.');

    const lines = await db
      .select()
      .from(activityEntries)
      .where(eq(activityEntries.action, 'publication_reconciled'));
    expect(lines).toHaveLength(1);
  });

  it('leaves a pending publication alone while its attempt is still open', async () => {
    await connectLink(db);
    const [item] = await db
      .insert(queueItems)
      .values({ kind: 'post', state: 'publishing', body: 'the draft' })
      .returning({ queueItemId: queueItems.queueItemId });
    const [attempt] = await db
      .insert(attempts)
      .values({ queueItemId: item!.queueItemId, startedAt: NOW, state: 'open' })
      .returning({ attemptId: attempts.attemptId });
    await insertPublication(db, {
      queueItemId: item!.queueItemId,
      attemptId: attempt!.attemptId,
      accountLinkId: null,
      kind: 'post',
      state: 'pending',
      attemptedAt: NOW,
    });

    const local = createStub(() => json({ data: [] }));
    stub = local;
    const reconcile = await reconcilePending(voiceContext(db, local));
    expect(reconcile.ok && reconcile.value.closed).toBe(0);
    const [publication] = await db.select().from(publications);
    expect(publication?.state).toBe('pending');
  });

  it('writes nothing at all while the connection is not connected', async () => {
    const local = createStub(() => json({ data: [aComment('c-1', '2026-12-10T08:00:00.000Z')] }));
    stub = local;

    const report = await readPlatform(voiceContext(db, local));
    expect(report.ok && report.value.skipped).toBe(true);
    expect(local.requests).toHaveLength(0);
    expect(await db.select().from(comments)).toHaveLength(0);
  });

  it('records one fact per comment id, so a replay is ignored', async () => {
    await connectLink(db);
    const local = createStub((request) => {
      if (request.url.includes('/comments')) return json({ data: [aComment('c-1', '2026-12-10T01:00:00.000Z')] });
      return undefined;
    });
    stub = local;

    // Simulate the same comment arriving twice in one pass.
    await db.insert(comments).values({
      eventId: 'c-1',
      platformCommentId: 'c-1',
      postRef: 'ig-post-1',
      author: '@rhea.builds',
      body: 'already here',
      seenAt: NOW,
    });    const report = await readPlatform(voiceContext(db, local));
    expect(report.ok && report.value.commentsRead).toBe(0);
    expect(await db.select().from(comments)).toHaveLength(1);
  });

  it('absorbs a second reach reading taken at the same instant into one fact', async () => {
    await connectLink(db);
    const publicationId = await aPostedPublication('ig-post-1');
    const local = createStub(insights);
    stub = local;

    const first = await readPlatform(voiceContext(db, local));
    expect(first.ok && first.value.postsRead).toBe(1);

    // Same clock, so the same `capturedAt`: make the post due again by hand, so a
    // second fetch really happens. The `(postRef, capturedAt)` hash is the only
    // thing that can stop it becoming a second fact.
    await db
      .update(publications)
      .set({ reachReads: 0, lastReachReadAt: null })
      .where(eq(publications.publicationId, publicationId));

    const second = await readPlatform(voiceContext(db, local));
    expect(second.ok && second.value.postsRead).toBe(1);
    expect(local.calls('/insights')).toHaveLength(2);

    const snapshots = (await db.execute<{ count: string }>(
      sql`select count(*)::text as count from reach_snapshot where post_ref = 'ig-post-1'`,
    )) as unknown as { rows: { count: string }[] };
    expect(snapshots.rows[0]?.count).toBe('1');

    const [row] = await db.select().from(publications).where(eq(publications.publicationId, publicationId));
    expect(row?.lastReachReadAt?.getTime()).toBe(NOW.getTime());
  });
});
