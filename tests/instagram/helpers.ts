/**
 * Shared u5-instagram fixtures: owner + projects A/B/other with Connected
 * Instagram connections, an approved content item and approved DM reply, a
 * fake InstagramClient seam (no live calls), and fact capture.
 */

import type { Db } from '../../src/db/client';
import {
  instagramConnections,
  lifecycleStates,
  projects,
} from '../../src/foundation/db/schema';
import { approvals, reviewItems } from '../../src/foundation/db/u4-schema';
import { conversations } from '../../src/foundation/db/u5-schema';
import { createItem, createPlan, requireItem } from '../../src/foundation/content/contentRepo';
import { evaluateItem } from '../../src/foundation/content/evaluator';
import { approveItem, submitForReview } from '../../src/foundation/content/reviewDesk';
import { putMedia } from '../../src/foundation/media/store';
import { dmContentHash } from '../../src/shared/contracts/v1';
import type {
  InstagramClient,
  InsightRow,
  RecentMediaPage,
  RecentMessagePage,
} from '../../src/foundation/instagram/client';
import type { MetricsFact } from '../../src/foundation/brain/metricsPort';
import { createLogger } from '../../src/shared/logger';
import { clearInstagramTables, clearU2Tables, clearContentTables, clearBrainTables, NOW } from '../setup';
import { resetU1 } from '../fixtures/u1';
import { seedContent, hubResponse, stubHub, type ContentFixture } from '../content/helpers';

export { NOW };
export const OWNER_ID = '11111111-1111-4111-8111-111111111111';
export const OTHER_OWNER_ID = '33333333-3333-4333-8333-333333333333';
export const PROJECT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const PROJECT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const PROJECT_OTHER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
export const APP_SECRET = 'test-meta-app-secret-0123456789abcdef';

export type InstagramFixture = ContentFixture & {
  providerAccountA: string;
  providerAccountB: string;
  providerAccountOther: string;
};

export async function resetInstagramDb(db: Db): Promise<void> {
  await clearInstagramTables(db);
  await clearContentTables(db);
  await clearBrainTables(db);
  await clearU2Tables(db);
  await resetU1(db);
}

export async function insertConnectedProject(
  db: Db,
  input: { projectId: string; ownerId: string; providerAccountId: string; username: string; state?: 'Connected' | 'Revoked' | 'Error' | 'Disconnected' },
): Promise<void> {
  const state = input.state ?? 'Connected';
  await db.insert(instagramConnections).values({
    projectId: input.projectId,
    providerAccountId: input.providerAccountId,
    username: input.username,
    state,
    connectedAt: state === 'Connected' ? NOW : null,
    lastCheckedAt: NOW,
  });
}

export async function seedInstagram(db: Db): Promise<InstagramFixture> {
  await resetInstagramDb(db);
  const fx = await seedContent(db);
  const providerAccountA = 'ig-account-alpha';
  const providerAccountB = 'ig-account-beta';
  const providerAccountOther = 'ig-account-gamma';
  await insertConnectedProject(db, {
    projectId: PROJECT_A,
    ownerId: OWNER_ID,
    providerAccountId: providerAccountA,
    username: 'alpha',
  });
  await insertConnectedProject(db, {
    projectId: PROJECT_B,
    ownerId: OWNER_ID,
    providerAccountId: providerAccountB,
    username: 'beta',
  });
  await insertConnectedProject(db, {
    projectId: PROJECT_OTHER,
    ownerId: OTHER_OWNER_ID,
    providerAccountId: providerAccountOther,
    username: 'gamma',
  });
  return { ...fx, providerAccountA, providerAccountB, providerAccountOther };
}

export async function approvedContentItem(
  db: Db,
  fx: InstagramFixture,
  options: {
    projectId?: string;
    caption?: string;
    format?: 'single_image' | 'carousel' | 'reel';
    at?: Date;
  } = {},
): Promise<{
  contentItemId: string;
  reviewItemId: string;
  approvalId: string;
  contentHash: string;
  version: number;
  caption: string;
  format: 'single_image' | 'carousel' | 'reel';
  media: Array<{ mediaId: string; order: number }>;
  payload: {
    kind: 'image' | 'carousel' | 'reel';
    caption: string;
    media: Array<{ mediaId: string; order: number }>;
  };
}> {
  const projectId = options.projectId ?? PROJECT_A;
  const at = options.at ?? NOW;
  const format = options.format ?? 'single_image';
  const caption = options.caption ?? 'One page budget.';
  const strategyId =
    projectId === PROJECT_A ? fx.strategyA : projectId === PROJECT_B ? fx.strategyB : fx.otherStrategyId;
  const briefId =
    projectId === PROJECT_A ? fx.briefA : projectId === PROJECT_B ? fx.briefB : fx.otherBriefId;
  const plan = await createPlan(db, projectId, { strategyId, objective: 'Grow saves' }, { now: () => at });
  const mediaIds: string[] = [];
  const slideCount = format === 'carousel' ? 2 : 1;
  for (let i = 0; i < slideCount; i += 1) {
    const record = await putMedia(
      db,
      projectId,
      format === 'reel' ? 'reel' : 'image',
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, i + 1, 2, 3]),
      { contentType: format === 'reel' ? 'video/mp4' : 'image/png', ownerKind: 'content_item', ownerId: 'fixture' },
    );
    mediaIds.push(record.mediaId);
  }
  const media = mediaIds.map((mediaId, order) => ({ mediaId, order }));
  const item = await createItem(
    db,
    projectId,
    {
      planId: plan.planId,
      briefId,
      objective: 'Get saves',
      format,
      caption,
      media,
    },
    { now: () => at },
  );
  const hub = stubHub(() =>
    hubResponse('openai', 'gpt-eval', {
      hook: 0.8,
      relevance: 0.8,
      brand: 0.8,
      quality: 0.8,
      cta: 0.8,
    }),
  );
  await evaluateItem(db, projectId, item.contentItemId, hub, { now: () => at });
  const ready = await requireItem(db, projectId, item.contentItemId);
  const review = await submitForReview(db, projectId, ready.contentItemId, { now: () => at });
  const approval = await approveItem(
    db,
    OWNER_ID,
    projectId,
    review.itemId,
    review.version,
    review.contentHash,
    undefined,
    { now: () => at },
  );
  const kind = format === 'single_image' ? 'image' : format;
  return {
    contentItemId: item.contentItemId,
    reviewItemId: review.itemId,
    approvalId: approval.approvalId,
    contentHash: review.contentHash,
    version: review.version,
    caption,
    format,
    media,
    payload: { kind, caption, media },
  };
}

export async function approvedDmReply(
  db: Db,
  input: {
    projectId?: string;
    conversationId: string;
    to: string;
    text: string;
    version?: number;
  },
): Promise<{ reviewItemId: string; approvalId: string; contentHash: string; version: number; text: string; to: string }> {
  const projectId = input.projectId ?? PROJECT_A;
  const version = input.version ?? 1;
  const contentHash = dmContentHash({ to: input.to, text: input.text });
  const [review] = await db
    .insert(reviewItems)
    .values({
      projectId,
      kind: 'dm_reply',
      subjectId: input.conversationId,
      contentHash,
      version,
      state: 'Approved',
      preview: { to: input.to, text: input.text },
      createdAt: NOW,
      updatedAt: NOW,
    })
    .returning();
  if (!review) throw new Error('review insert wrote no row');
  const [approval] = await db
    .insert(approvals)
    .values({
      projectId,
      itemId: review.itemId,
      version,
      contentHash,
      approvedAt: NOW,
      state: 'Active',
    })
    .returning();
  if (!approval) throw new Error('approval insert wrote no row');
  return {
    reviewItemId: review.itemId,
    approvalId: approval.approvalId,
    contentHash,
    version,
    text: input.text,
    to: input.to,
  };
}

export async function createConversation(
  db: Db,
  input: {
    projectId?: string;
    participantRef?: string;
    participant?: string;
    state?: 'Open' | 'WindowExpired' | 'Closed';
    lastInboundAt?: Date;
    windowExpiresAt?: Date;
  } = {},
): Promise<{ conversationId: string; participantRef: string }> {
  const projectId = input.projectId ?? PROJECT_A;
  const participantRef = input.participantRef ?? input.participant ?? 'buyer-ref-1';
  const lastInboundAt = input.lastInboundAt ?? NOW;
  const windowExpiresAt =
    input.windowExpiresAt ?? new Date(lastInboundAt.getTime() + 24 * 60 * 60 * 1000);
  const [row] = await db
    .insert(conversations)
    .values({
      projectId,
      participantRef,
      state: input.state ?? 'Open',
      lastInboundAt,
      windowExpiresAt,
      qualified: false,
      outcome: 'None',
      createdAt: NOW,
      updatedAt: NOW,
    })
    .returning();
  if (!row) throw new Error('conversation insert wrote no row');
  return { conversationId: row.conversationId, participantRef };
}

export type FakeClient = InstagramClient & {
  calls: {
    publish: Array<{ projectId: string; content: unknown; auth: unknown; operationRef: string }>;
    sendDm: Array<{ projectId: string; to: string; text: string; auth: unknown; operationRef: string }>;
    listRecentMedia: Array<{ projectId: string; since: string; until: string; after?: string }>;
    listRecentMessages: Array<{ projectId: string; conversationRef: string; since: string; until: string; after?: string }>;
    fetchInsights: Array<{ projectId: string; since: string }>;
  };
};

export function makeFakeClient(
  overrides: Partial<InstagramClient> = {},
): FakeClient {
  const calls: FakeClient['calls'] = {
    publish: [],
    sendDm: [],
    listRecentMedia: [],
    listRecentMessages: [],
    fetchInsights: [],
  };
  const defaults: InstagramClient = {
    async publish(projectId, content, auth, operationRef) {
      calls.publish.push({ projectId, content, auth, operationRef });
      return { publicationId: `ig-post-${calls.publish.length}`, permalink: `https://www.instagram.com/p/ig-post-${calls.publish.length}/` };
    },
    async fetchInsights(projectId, since) {
      calls.fetchInsights.push({ projectId, since });
      return [] as InsightRow[];
    },
    async fetchComments() {
      return [];
    },
    async sendDm(projectId, to, text, auth, operationRef) {
      calls.sendDm.push({ projectId, to, text, auth, operationRef });
      return { messageId: `ig-msg-${calls.sendDm.length}` };
    },
    async listRecentMedia(projectId, since, until, after): Promise<RecentMediaPage> {
      calls.listRecentMedia.push({ projectId, since, until, ...(after === undefined ? {} : { after }) });
      return { items: [], nextCursor: null, complete: true };
    },
    async listRecentMessages(projectId, conversationRef, since, until, after): Promise<RecentMessagePage> {
      calls.listRecentMessages.push({ projectId, conversationRef, since, until, ...(after === undefined ? {} : { after }) });
      return { items: [], nextCursor: null, complete: true };
    },
  };
  return { ...defaults, ...overrides, calls };
}

export type CapturedLogger = {
  logger: ReturnType<typeof createLogger>;
  lines: Array<{ level: string; event: string; fields: Record<string, unknown>; at: string }>;
};

export function captureLogger(at: Date = NOW): CapturedLogger {
  const lines: CapturedLogger['lines'] = [];
  const logger = createLogger((line) => {
    lines.push(line);
  }, () => at);
  return { logger, lines };
}

export function captureMetrics(): { facts: MetricsFact[]; port: { recordFact: (fact: MetricsFact) => Promise<void>; readMetrics: () => Promise<never> } } {
  const facts: MetricsFact[] = [];
  return {
    facts,
    port: {
      async recordFact(fact) {
        facts.push(fact);
      },
      async readMetrics() {
        throw new Error('not implemented');
      },
    },
  };
}
