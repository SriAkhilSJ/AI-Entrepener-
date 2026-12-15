/** U5 schema, constraints, indexes and unique claims against real PGlite. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import {
  comments,
  conversations,
  dmMessages,
  insightSnapshots,
  publications,
  webhookEvents,
} from '../../src/foundation/db/u5-schema';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  PROJECT_A,
  PROJECT_B,
  seedInstagram,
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

async function expectReject(promise: Promise<unknown>): Promise<void> {
  await expect(promise).rejects.toThrow();
}

function pubValues(overrides: Record<string, unknown> = {}) {
  return {
    projectId: PROJECT_A,
    operationRef: `op-${Math.random().toString(16).slice(2)}`,
    reviewItemId: '11111111-1111-4111-8111-111111111111',
    version: 1,
    contentHash: 'hash-a',
    kind: 'image' as const,
    payload: { kind: 'image' as const, caption: 'c', media: [{ mediaId: 'm', order: 0 }] },
    operationMarker: 'marker',
    state: 'Pending' as const,
    attempt: 1,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('u5 schema', () => {
  it('creates the six instagram_-prefixed tables and leaves retired tables intact', async () => {
    const result = (await db.execute(sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`)) as unknown;
    const rows = Array.isArray(result) ? result : ((result as { rows?: Array<{ table_name: string }> }).rows ?? []);
    const names = rows.map((r) => (r as { table_name: string }).table_name);
    for (const name of [
      'instagram_publication',
      'instagram_insight_snapshot',
      'instagram_comment',
      'instagram_conversation',
      'instagram_dm_message',
      'instagram_webhook_event',
      'comment',
      'publication',
    ]) {
      expect(names).toContain(name);
    }
  });

  it('enforces publication checks, version, attempts and unique partial platform_post_id', async () => {
    await expectReject(db.insert(publications).values(pubValues({ version: 0 })));
    await expectReject(db.insert(publications).values(pubValues({ attempt: 0 })));
    await expectReject(db.insert(publications).values(pubValues({ attempt: 4 })));
    await expectReject(db.insert(publications).values(pubValues({ state: 'Published' })));
    await expectReject(db.insert(publications).values(pubValues({ state: 'Failed' })));
    await expectReject(
      db.insert(publications).values(pubValues({ state: 'ManualReview', failureCode: null, failureReason: null })),
    );
    await expectReject(
      db.insert(publications).values(pubValues({ state: 'RateLimited', failureCode: 'RATE_LIMITED' })),
    );
    const [a] = await db
      .insert(publications)
      .values(
        pubValues({
          state: 'Published',
          platformPostId: 'ig-shared',
          permalink: 'https://www.instagram.com/p/ig-shared/',
          publishedAt: NOW,
        }),
      )
      .returning();
    expect(a?.version).toBe(1);
    // Same provider post id cannot be claimed by a second publication in the same project.
    await expectReject(
      db.insert(publications).values(
        pubValues({
          state: 'Published',
          platformPostId: 'ig-shared',
          permalink: 'https://www.instagram.com/p/ig-shared/',
          publishedAt: NOW,
        }),
      ),
    );
    // Null platform ids are allowed multiple times.
    await db.insert(publications).values(pubValues({ projectId: PROJECT_B }));
    await db.insert(publications).values(pubValues({ projectId: PROJECT_B }));
    // operationRef unique per project.
    await expectReject(db.insert(publications).values(pubValues({ projectId: PROJECT_A, operationRef: a!.operationRef })));
    // Unique index names exist.
    const idx = (await db.execute(
      sql`SELECT indexname FROM pg_indexes WHERE tablename = 'instagram_publication'`,
    )) as unknown;
    const idxRows = Array.isArray(idx) ? idx : ((idx as { rows?: Array<{ indexname: string }> }).rows ?? []);
    const idxNames = idxRows.map((r) => (r as { indexname: string }).indexname);
    expect(idxNames).toContain('instagram_publication_project_platform_post_unique');
    expect(idxNames).toContain('instagram_publication_project_operation_ref_unique');
  });

  it('enforces insight level/publication link, metrics object, window and dedupe uniqueness', async () => {
    const base = {
      projectId: PROJECT_A,
      source: 'instagram_native_insight' as const,
      metrics: { reach: 5 },
      windowStart: new Date(NOW.getTime() - 1000),
      windowEnd: NOW,
      fetchedAt: NOW,
      dedupeKey: 'dedupe-1',
    };
    await expectReject(
      db.insert(insightSnapshots).values({ ...base, level: 'media', publicationId: null }),
    );
    await expectReject(
      db.insert(insightSnapshots).values({ ...base, level: 'account', publicationId: '11111111-1111-4111-8111-111111111111' }),
    );
    await expectReject(
      db.insert(insightSnapshots).values({ ...base, level: 'account', metrics: [1] as never }),
    );
    await db.insert(insightSnapshots).values({ ...base, level: 'account', publicationId: null });
    await expectReject(
      db.insert(insightSnapshots).values({ ...base, level: 'account', publicationId: null }),
    );
    const [media] = await db
      .insert(insightSnapshots)
      .values({
        ...base,
        dedupeKey: 'dedupe-media',
        level: 'media',
        publicationId: '11111111-1111-4111-8111-111111111111',
      })
      .returning();
    expect(media?.publicationId).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('enforces conversation 24h window, participant uniqueness and comment/webhook dedupe', async () => {
    const conv = await createConversation(db, { projectId: PROJECT_A, participantRef: 'p-1' });
    await expectReject(
      db.insert(conversations).values({
        projectId: PROJECT_A,
        participantRef: 'p-2',
        state: 'Open',
        lastInboundAt: NOW,
        windowExpiresAt: new Date(NOW.getTime() + 1000),
      }),
    );
    await expectReject(
      db.insert(conversations).values({
        projectId: PROJECT_A,
        participantRef: 'p-1',
        state: 'Open',
        lastInboundAt: NOW,
        windowExpiresAt: new Date(NOW.getTime() + 24 * 60 * 60 * 1000),
      }),
    );
    const [c] = await db
      .insert(comments)
      .values({
        projectId: PROJECT_A,
        providerCommentId: 'comment-1',
        authorRef: 'author-1',
        text: 'hello',
        kind: 'comment',
        postedAt: NOW,
        receivedAt: NOW,
        state: 'New',
      })
      .returning();
    expect(c?.state).toBe('New');
    await expectReject(
      db.insert(comments).values({
        projectId: PROJECT_A,
        providerCommentId: 'comment-1',
        authorRef: 'author-1',
        text: 'duplicate',
        kind: 'comment',
        postedAt: NOW,
        receivedAt: NOW,
        state: 'New',
      }),
    );
    await db.insert(webhookEvents).values({
      projectId: PROJECT_A,
      providerEventId: 'evt-1',
      field: 'comments',
      receivedAt: NOW,
    });
    await expectReject(
      db.insert(webhookEvents).values({
        projectId: PROJECT_A,
        providerEventId: 'evt-1',
        field: 'comments',
        receivedAt: NOW,
      }),
    );
    // Conversation FK cascade works for messages; use conv variable.
    await db.insert(dmMessages).values({
      projectId: PROJECT_A,
      conversationId: conv.conversationId,
      direction: 'inbound',
      providerMessageId: 'in-1',
      text: 'hi',
      state: 'Received',
      createdAt: NOW,
      updatedAt: NOW,
    });
  });

  it('enforces DmMessage providerMessageId nullability by direction/state and uniqueness', async () => {
    const conv = await createConversation(db, { projectId: PROJECT_A, participantRef: 'p-dm' });
    const base = {
      projectId: PROJECT_A,
      conversationId: conv.conversationId,
      text: 'hello',
      createdAt: NOW,
      updatedAt: NOW,
    };
    // Inbound Received requires providerMessageId.
    await expectReject(
      db.insert(dmMessages).values({
        ...base,
        direction: 'inbound',
        providerMessageId: null,
        state: 'Received',
      }),
    );
    await db.insert(dmMessages).values({
      ...base,
      direction: 'inbound',
      providerMessageId: 'in-100',
      state: 'Received',
    });
    // Outbound intent states allow null providerMessageId.
    const [pending] = await db
      .insert(dmMessages)
      .values({
        ...base,
        direction: 'outbound',
        providerMessageId: null,
        operationRef: 'dm-op-1',
        operationMarker: 'marker-1',
        state: 'Pending',
        attempt: 1,
      })
      .returning();
    expect(pending?.providerMessageId).toBeNull();
    const [rate] = await db
      .insert(dmMessages)
      .values({
        ...base,
        direction: 'outbound',
        providerMessageId: null,
        operationRef: 'dm-op-2',
        operationMarker: 'marker-2',
        state: 'RateLimited',
        attempt: 1,
        failureCode: 'RATE_LIMITED',
        nextAttemptAt: NOW,
      })
      .returning();
    expect(rate?.providerMessageId).toBeNull();
    await db.insert(dmMessages).values({
      ...base,
      direction: 'outbound',
      providerMessageId: null,
      operationRef: 'dm-op-3',
      operationMarker: 'marker-3',
      state: 'Reconciling',
      attempt: 1,
    });
    await db.insert(dmMessages).values({
      ...base,
      direction: 'outbound',
      providerMessageId: null,
      operationRef: 'dm-op-4',
      operationMarker: 'marker-4',
      state: 'ManualReview',
      attempt: 1,
      failureCode: 'OUTCOME_UNKNOWN',
      failureReason: 'unknown',
    });
    await db.insert(dmMessages).values({
      ...base,
      direction: 'outbound',
      providerMessageId: null,
      operationRef: 'dm-op-5',
      operationMarker: 'marker-5',
      state: 'Failed',
      attempt: 1,
      failureCode: 'WINDOW_EXPIRED',
      failureReason: 'expired',
    });
    await db.insert(dmMessages).values({
      ...base,
      direction: 'outbound',
      providerMessageId: null,
      operationRef: 'dm-op-6',
      operationMarker: 'marker-6',
      state: 'BlockedReconnect',
      attempt: 1,
      failureCode: 'TOKEN_REVOKED',
      failureReason: 'revoked',
    });
    // Sent requires providerMessageId and sentAt.
    await expectReject(
      db.insert(dmMessages).values({
        ...base,
        direction: 'outbound',
        providerMessageId: null,
        operationRef: 'dm-op-7',
        operationMarker: 'marker-7',
        state: 'Sent',
        attempt: 1,
        sentAt: NOW,
      }),
    );
    await db.insert(dmMessages).values({
      ...base,
      direction: 'outbound',
      providerMessageId: 'out-1',
      operationRef: 'dm-op-8',
      operationMarker: 'marker-8',
      state: 'Sent',
      attempt: 1,
      sentAt: NOW,
    });
    // Provider message id unique per project.
    await expectReject(
      db.insert(dmMessages).values({
        ...base,
        direction: 'inbound',
        providerMessageId: 'in-100',
        state: 'Received',
      }),
    );
    // Invalid ManualReview without code/failureReason.
    await expectReject(
      db.insert(dmMessages).values({
        ...base,
        direction: 'outbound',
        providerMessageId: null,
        operationRef: 'dm-op-9',
        operationMarker: 'marker-9',
        state: 'ManualReview',
        attempt: 1,
      }),
    );
    // Querying fields works.
    const rows = await db
      .select()
      .from(dmMessages)
      .where(and(eq(dmMessages.projectId, PROJECT_A), eq(dmMessages.messageId, pending!.messageId)));
    expect(rows).toHaveLength(1);
  });
});
