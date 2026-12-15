/** Project-scoped repository and connection guard tests. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/client';
import { instagramConnections } from '../../src/foundation/db/schema';
import { dmMessages, publications } from '../../src/foundation/db/u5-schema';
import { eq } from 'drizzle-orm';
import { startPublication } from '../../src/foundation/instagram/publication';
import {
  decodeCursor,
  encodeCursor,
  getConversation,
  getDmMessage,
  getPublication,
  insightDedupeKey,
  listComments,
  listConversations,
  listDmMessages,
  listInsightSnapshots,
  listPublications,
  validateMetricMap,
} from '../../src/foundation/instagram/repo';
import {
  connectInstagramAccount,
  connectionBanner,
  reconnectInstagramAccount,
  requireConnected,
} from '../../src/foundation/instagram/connection';
import { InstagramError } from '../../src/foundation/instagram/errors';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  PROJECT_A,
  PROJECT_B,
  PROJECT_OTHER,
  seedInstagram,
  approvedContentItem,
  createConversation,
  type InstagramFixture,
} from './helpers';

let db: Db;
let fx: InstagramFixture;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  fx = await seedInstagram(db);
});

async function expectErr(promise: Promise<unknown>, code: string): Promise<InstagramError> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(InstagramError);
  expect((caught as InstagramError).code).toBe(code);
  return caught as InstagramError;
}

describe('u5 repository and connection guard', () => {
  it('reads project-scoped lists and returns null for another project', async () => {
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A });
    const started = await startPublication(db, {
      projectId: PROJECT_A,
      ownerId: fx.ownerId,
      reviewItemId: approved.reviewItemId,
      approvalId: approved.approvalId,
      contentHash: approved.contentHash,
      version: approved.version,
    });
    const pubId = started.publication.publicationId;
    expect((await getPublication(db, PROJECT_A, pubId))?.publicationId).toBe(pubId);
    expect(await getPublication(db, PROJECT_B, pubId)).toBeNull();
    const listB = await listPublications(db, PROJECT_B);
    expect(listB.items).toHaveLength(0);
    const listA = await listPublications(db, PROJECT_A, { limit: 1 });
    expect(listA.items).toHaveLength(1);
    expect(listA.nextCursor).toBeNull();
    expect((await listPublications(db, PROJECT_A, { state: 'Published' })).items).toHaveLength(0);
    expect((await listPublications(db, PROJECT_A, { state: 'Pending' })).items).toHaveLength(1);
  });

  it('supports keyset cursor pagination bounded at 50 and rejects invalid cursor safely', async () => {
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A });
    for (let i = 0; i < 3; i += 1) {
      await db.insert(publications).values({
        projectId: PROJECT_A,
        operationRef: `op-page-${i}`,
        reviewItemId: approved.reviewItemId,
        version: i + 1,
        contentHash: approved.contentHash,
        kind: 'image',
        payload: { kind: 'image', caption: 'c', media: [{ mediaId: 'm', order: 0 }] },
        operationMarker: 'marker',
        state: 'Pending',
        attempt: 1,
        createdAt: NOW,
        updatedAt: NOW,
      });
    }
    const first = await listPublications(db, PROJECT_A, { limit: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    expect(decodeCursor(first.nextCursor!)).not.toBeNull();
    expect(decodeCursor('!!!not-base64!!!')).toBeNull();
    const second = await listPublications(db, PROJECT_A, { limit: 2, cursor: first.nextCursor! });
    expect(second.items).toHaveLength(1);
    expect(second.items[0]!.publicationId).not.toBe(first.items[0]!.publicationId);
    const bounded = await listPublications(db, PROJECT_A, { limit: 999 });
    expect(bounded.items.length).toBeLessThanOrEqual(50);
    const encoded = encodeCursor(NOW, approved.reviewItemId);
    expect(decodeCursor(encoded)?.id).toBe(approved.reviewItemId);
  });

  it('keeps conversations, messages, comments and insights project-scoped', async () => {
    const conv = await createConversation(db, { projectId: PROJECT_A, participantRef: 'p-a' });
    expect(await getConversation(db, PROJECT_B, conv.conversationId)).toBeNull();
    expect((await listConversations(db, PROJECT_A)).length).toBe(1);
    expect((await listConversations(db, PROJECT_B)).length).toBe(0);
    const [msg] = await db
      .insert(dmMessages)
      .values({
        projectId: PROJECT_A,
        conversationId: conv.conversationId,
        direction: 'inbound',
        providerMessageId: 'in-1',
        text: 'hi',
        state: 'Received',
        createdAt: NOW,
        updatedAt: NOW,
      })
      .returning();
    expect(await getDmMessage(db, PROJECT_B, msg!.messageId)).toBeNull();
    expect((await listDmMessages(db, PROJECT_A, { conversationId: conv.conversationId })).length).toBe(1);
    expect((await listComments(db, PROJECT_A)).length).toBe(0);
    expect((await listInsightSnapshots(db, PROJECT_A)).length).toBe(0);
    expect((await listInsightSnapshots(db, PROJECT_B)).length).toBe(0);
  });

  it('validates metric maps, builds deterministic dedupe keys and rejects unknown keys/negative values', () => {
    expect(validateMetricMap({ reach: 2, saves: 0 })).toEqual({ reach: 2, saves: 0 });
    expect(() => validateMetricMap({ reach: -1 })).toThrow(InstagramError);
    expect(() => validateMetricMap({ nonsense: 1 })).toThrow(InstagramError);
    expect(() => validateMetricMap({ reach: 1.5 })).toThrow(InstagramError);
    const a = insightDedupeKey({
      projectId: PROJECT_A,
      level: 'media',
      source: 'instagram_native_insight',
      providerObjectId: 'media-1',
      windowStart: NOW.toISOString(),
      windowEnd: new Date(NOW.getTime() + 1000).toISOString(),
    });
    const b = insightDedupeKey({
      projectId: PROJECT_A,
      level: 'media',
      source: 'instagram_native_insight',
      providerObjectId: 'media-1',
      windowStart: NOW.toISOString(),
      windowEnd: new Date(NOW.getTime() + 1000).toISOString(),
    });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it('guards connection state, banner and reconnect without leaking token', async () => {
    const connected = await requireConnected(db, PROJECT_A);
    expect(connected.state).toBe('Connected');
    const banner = await connectionBanner(db, PROJECT_B);
    expect(banner.connected).toBe(true);
    expect(banner.banner).toBe(false);
    // Another bound account is refused ACCOUNT_ALREADY_BOUND.
    await expectErr(
      connectInstagramAccount(db, {
        projectId: PROJECT_B,
        providerAccountId: fx.providerAccountA,
        username: 'taken',
        now: NOW,
      }),
      'ACCOUNT_ALREADY_BOUND',
    );
    await db
      .update(instagramConnections)
      .set({ state: 'Revoked', connectedAt: NOW })
      .where(eq(instagramConnections.projectId, PROJECT_A));
    const revokedBanner = await connectionBanner(db, PROJECT_A);
    expect(revokedBanner.connected).toBe(false);
    expect(revokedBanner.banner).toBe(true);
    await expectErr(requireConnected(db, PROJECT_A), 'CONNECTION_REQUIRED');
    const reconnected = await reconnectInstagramAccount(db, { projectId: PROJECT_A, now: NOW });
    expect(reconnected.connected).toBe(true);
    expect(reconnected.state).toBe('Connected');
    expect(JSON.stringify(reconnected)).not.toContain('token');
    // Project with no connection row.
    const freshBanner = await connectionBanner(db, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd');
    expect(freshBanner.state).toBe('Disconnected');
    expect(freshBanner.banner).toBe(true);
    expect((await connectionBanner(db, PROJECT_OTHER)).providerAccountId).toBe(fx.providerAccountOther);
  });
});
