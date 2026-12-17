/**
 * The store (u2-voice): reads and writes only.
 *
 * These tests are deliberately dull — a cursor survives a round trip, a pending
 * row is findable, a disconnect leaves both token columns empty. The interesting
 * decisions live one layer up and are tested there.
 */

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, NOW, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { accountLinks, publications } from '../../src/db/schema';
import {
  clearCredentials,
  confirmPostedByOwner,
  countUnknownPublications,
  findPublicationByAttempt,
  getAccountLink,
  insertPublication,
  latestConnectionCheck,
  listPendingPublications,
  listPostedForReach,
  markPublicationPosted,
  markPublicationUnknown,
  markReachRead,
  recordConnectionCheck,
  saveCommentCursor,
  saveConnection,
} from '../../src/foundation/voice/store';
import { clearVoice, connectLink, HOUR } from './helpers';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearVoice(db);
});

describe('the voice store', () => {
  it('round-trips the comment cursor', async () => {
    const accountLinkId = await connectLink(db);
    const cursor = new Date(NOW.getTime() - 2 * HOUR);
    const saved = await saveCommentCursor(db, { accountLinkId, at: cursor });
    expect(saved.ok).toBe(true);

    const link = await getAccountLink(db);
    expect(link.ok).toBe(true);
    if (!link.ok) return;
    expect(link.value?.lastCommentReadAt?.getTime()).toBe(cursor.getTime());
  });

  it('writes one connection row, and re-authorising updates it in place', async () => {
    const first = await saveConnection(db, {
      accountRef: 'ig-account-1',
      displayName: 'the.owner',
      tokenCiphertext: 'v1.a.b.c',
      tokenExpiresAt: new Date(NOW.getTime() + 1000),
      now: NOW,
    });
    expect(first.ok).toBe(true);

    const second = await saveConnection(db, {
      accountRef: 'ig-account-2',
      displayName: 'the.owner.again',
      tokenCiphertext: 'v1.d.e.f',
      tokenExpiresAt: new Date(NOW.getTime() + 2000),
      now: NOW,
    });
    expect(second.ok).toBe(true);

    const rows = await db.select().from(accountLinks);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.accountRef).toBe('ig-account-2');
    expect(rows[0]?.state).toBe('connected');
  });

  it('clears both token columns on disconnect', async () => {
    const accountLinkId = await connectLink(db);
    const cleared = await clearCredentials(db, { accountLinkId, now: NOW });
    expect(cleared.ok).toBe(true);

    const [row] = await db.select().from(accountLinks).where(eq(accountLinks.accountLinkId, accountLinkId));
    expect(row?.tokenCiphertext).toBeNull();
    expect(row?.tokenExpiresAt).toBeNull();
    expect(row?.state).toBe('not_connected');
  });

  it('finds a pending publication, and the newest connection check', async () => {
    const accountLinkId = await connectLink(db);
    const attemptId = crypto.randomUUID();
    await insertPublication(db, {
      queueItemId: crypto.randomUUID(),
      attemptId,
      accountLinkId,
      kind: 'post',
      state: 'pending',
      attemptedAt: NOW,
    });

    const pending = await listPendingPublications(db);
    expect(pending.ok && pending.value.map((row) => row.attemptId)).toEqual([attemptId]);
    const found = await findPublicationByAttempt(db, attemptId);
    expect(found.ok && found.value?.state).toBe('pending');

    await recordConnectionCheck(db, { accountLinkId, outcome: 'expired', detail: 'the token expired', checkedAt: NOW });
    await recordConnectionCheck(db, { accountLinkId, outcome: 'ok', checkedAt: new Date(NOW.getTime() + 1000) });
    const newest = await latestConnectionCheck(db, accountLinkId);
    expect(newest.ok && newest.value?.outcome).toBe('ok');
  });

  it('refuses a second publication for the same attempt', async () => {
    const accountLinkId = await connectLink(db);
    const attemptId = crypto.randomUUID();
    const first = await insertPublication(db, {
      queueItemId: crypto.randomUUID(),
      attemptId,
      accountLinkId,
      kind: 'post',
      state: 'pending',
      attemptedAt: NOW,
    });
    expect(first.ok).toBe(true);

    const second = await insertPublication(db, {
      queueItemId: crypto.randomUUID(),
      attemptId,
      accountLinkId,
      kind: 'post',
      state: 'pending',
      attemptedAt: NOW,
    });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error.code).toBe('PUBLICATION_EXISTS');
  });

  it('counts posted rows for reach, skipping an owner-confirmed one, and moves the cursor', async () => {
    const accountLinkId = await connectLink(db);
    const posted = await insertPublication(db, {
      queueItemId: crypto.randomUUID(),
      attemptId: crypto.randomUUID(),
      accountLinkId,
      kind: 'post',
      state: 'pending',
      attemptedAt: NOW,
    });
    if (!posted.ok) throw new Error('fixture');
    await markPublicationPosted(db, { publicationId: posted.value.publicationId, platformPostId: 'ig-post-1', resolvedAt: NOW });

    const confirmed = await insertPublication(db, {
      queueItemId: crypto.randomUUID(),
      attemptId: crypto.randomUUID(),
      accountLinkId,
      kind: 'post',
      state: 'pending',
      attemptedAt: NOW,
    });
    if (!confirmed.ok) throw new Error('fixture');
    await markPublicationUnknown(db, {
      publicationId: confirmed.value.publicationId,
      failureReason: 'unknown',
      resolvedAt: NOW,
    });
    await confirmPostedByOwner(db, { publicationId: confirmed.value.publicationId, resolvedAt: NOW });

    const due = await listPostedForReach(db);
    expect(due.ok && due.value.map((row) => row.platformPostId)).toEqual(['ig-post-1']);

    await markReachRead(db, { publicationId: posted.value.publicationId, at: NOW });
    const [row] = await db.select().from(publications).where(eq(publications.publicationId, posted.value.publicationId));
    expect(row?.reachReads).toBe(1);
    expect(row?.lastReachReadAt?.getTime()).toBe(NOW.getTime());
  });

  it('counts the publications still waiting for an answer', async () => {
    const accountLinkId = await connectLink(db);
    const row = await insertPublication(db, {
      queueItemId: crypto.randomUUID(),
      attemptId: crypto.randomUUID(),
      accountLinkId,
      kind: 'post',
      state: 'pending',
      attemptedAt: NOW,
    });
    if (!row.ok) throw new Error('fixture');
    await markPublicationUnknown(db, { publicationId: row.value.publicationId, failureReason: 'unknown', resolvedAt: NOW });

    const count = await countUnknownPublications(db);
    expect(count.ok && count.value).toBe(1);
  });
});
