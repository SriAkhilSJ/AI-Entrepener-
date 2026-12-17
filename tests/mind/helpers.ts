/**
 * Fixtures for this unit's tests.
 *
 * The five mind tables are not part of u1's seed, so each test file empties them
 * itself: five tables, one statement, no change to u1's fixture file.
 *
 * `mindContext` is the only way a test builds a run: a recorded model, a
 * memory image store and a recorded source fetcher, never a real one.
 */

import { sql } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import {
  comments,
  reachSnapshots,
  salesFacts,
  usageFacts,
  visitFacts,
  workspaceSettings,
  type WorkspaceSettingsRow,
} from '../../src/db/schema';
import type { ImageStore } from '../../src/foundation/mind/image';
import type { ModelClient } from '../../src/foundation/mind/model/client';
import type { MindContext } from '../../src/foundation/mind/run';
import type { AnalysisWrite } from '../../src/foundation/mind/store';
import type { PlaybookWrite } from '../../src/foundation/mind/store';
import { WORKSPACE_ID } from '../../src/foundation/workspace/settings';
import { ok, type Result } from '../../src/shared/result';
import { DAY, HOUR, NOW } from '../setup';
import { ALLOWLIST } from './sources.fixture';

export { DAY, HOUR, NOW };

/** Empties this unit's six tables. u1's seed writes none of them under test. */
export async function clearMind(db: Db): Promise<void> {
  await db.execute(
    sql`TRUNCATE TABLE plan_change, weekly_analysis, playbook_entry, stop_loss_state, run, run_lease RESTART IDENTITY CASCADE`,
  );
}

/** An image store that keeps the names it was handed and never writes a file. */
export type RecordingImageStore = ImageStore & { names: string[]; contents: string[] };

export function imageStore(options: { fail?: boolean } = {}): RecordingImageStore {
  const names: string[] = [];
  const contents: string[] = [];
  return {
    kind: 'local',
    names,
    contents,
    async put(input) {
      if (options.fail === true) {
        return { ok: false, error: { code: 'IMAGE_STORE_FAILED', message: 'The image could not be stored.', retryable: false } };
      }
      names.push(input.name);
      contents.push(`r2://posts/${input.name}`);
      return ok({ imageRef: `r2://posts/${input.name}` });
    },
  };
}

export type ContextOptions = {
  model: ModelClient;
  now?: Date;
  store?: ImageStore;
  allowlist?: readonly string[];
  sourceFetch?: typeof fetch;
  resolveHost?: (host: string) => Promise<string>;
  hardStopMs?: number;
};

export function mindContext(db: Db, options: ContextOptions): MindContext {
  return {
    db,
    now: options.now ?? NOW,
    model: options.model,
    imageStore: options.store ?? imageStore(),
    allowlist: options.allowlist ?? ALLOWLIST,
    ...(options.sourceFetch === undefined ? {} : { sourceFetch: options.sourceFetch }),
    ...(options.resolveHost === undefined ? {} : { resolveHost: options.resolveHost }),
    ...(options.hardStopMs === undefined ? {} : { hardStopMs: options.hardStopMs }),
  };
}

export function sourceCheck() {
  return async () => ok({ sourceRef: 'The Hindu — https://www.thehindu.com/business/invoicing' });
}

export function refusingSourceCheck() {
  return async (): Promise<Result<{ sourceRef: string }>> => ({
    ok: false,
    error: { code: 'MISSING_SOURCE', message: 'I dropped a claim because I couldn’t find a source I could open.', retryable: false },
  });
}

/* -------------------------------------------------------------------------- *
 * u1's tables, written by hand: the figures the read folds.
 * -------------------------------------------------------------------------- */

let factCounter = 0;
function factId(prefix: string): string {
  factCounter += 1;
  return `${prefix}-${factCounter}`;
}

export async function addUsage(
  db: Db,
  input: { tokensIn: number; tokensOut: number; at?: Date },
): Promise<void> {
  await db.insert(usageFacts).values({
    eventId: factId('usage'),
    at: input.at ?? NOW,
    tokensIn: input.tokensIn,
    tokensOut: input.tokensOut,
    runId: null,
  });
}

export async function addReach(
  db: Db,
  input: { postRef: string; views: number; likes?: number; comments?: number; saves?: number; follows?: number; at?: Date },
): Promise<void> {
  await db.insert(reachSnapshots).values({
    eventId: factId('reach'),
    capturedAt: input.at ?? NOW,
    postRef: input.postRef,
    views: input.views,
    likes: input.likes ?? 0,
    commentsCount: input.comments ?? 0,
    follows: input.follows ?? 0,
    clicks: 0,
    saves: input.saves ?? 0,
  });
}

export async function addClickOut(db: Db, input: { postRef: string; at?: Date }): Promise<void> {
  await db.insert(salesFacts).values({
    eventId: factId('click'),
    kind: 'click_out',
    postRef: input.postRef,
    platform: 'amazon',
    amount: 0,
    at: input.at ?? NOW,
  });
}

export async function addVisit(
  db: Db,
  input: { postRef: string; visits: number; at?: Date },
): Promise<void> {
  await db.insert(visitFacts).values({
    eventId: factId('visit'),
    postRef: input.postRef,
    visits: input.visits,
    at: input.at ?? NOW,
  });
}

/**
 * One sale and, optionally, its delivery and refund facts — the only three shapes
 * the money fold reads. `delivered` writes a delivery fact; `refunded` a refund.
 */
export async function addSale(
  db: Db,
  input: {
    saleId: string;
    amount: number;
    at: Date;
    postRef?: string;
    delivered?: boolean;
    refunded?: boolean;
  },
): Promise<void> {
  await db.insert(salesFacts).values({
    eventId: factId('sale'),
    kind: 'sale',
    saleIdRef: input.saleId,
    productRef: 'prod-kit',
    postRef: input.postRef ?? null,
    platform: 'razorpay',
    amount: input.amount,
    at: input.at,
  });
  if (input.delivered === true) {
    await db.insert(salesFacts).values({
      eventId: factId('delivery'),
      kind: 'delivery',
      saleIdRef: input.saleId,
      amount: 0,
      deliveryState: 'delivered',
      at: new Date(input.at.getTime() + 60_000),
    });
  }
  if (input.refunded === true) {
    await db.insert(salesFacts).values({
      eventId: factId('refund'),
      kind: 'refund',
      saleIdRef: input.saleId,
      amount: -input.amount,
      at: new Date(input.at.getTime() + 120_000),
    });
  }
}

/** A platform comment row, so a reply has a real id to name. */
export async function addComment(db: Db, input: { body?: string; at?: Date } = {}): Promise<string> {
  const [row] = await db
    .insert(comments)
    .values({
      eventId: factId('comment'),
      platformCommentId: factId('ig-comment'),
      postRef: 'post-12',
      author: '@rhea.builds',
      body: input.body ?? 'How do I price a first retainer?',
      seenAt: input.at ?? NOW,
    })
    .returning({ commentId: comments.commentId });
  return row!.commentId;
}

/* -------------------------------------------------------------------------- *
 * u1's settings row: the cap and the pause the run reads.
 * -------------------------------------------------------------------------- */

export async function setDailyCap(db: Db, dailyTokenCap: number): Promise<void> {
  await db.insert(workspaceSettings).values({ workspaceId: WORKSPACE_ID }).onConflictDoNothing();
  await db.update(workspaceSettings).set({ dailyTokenCap }).where(sql`${workspaceSettings.workspaceId} = ${WORKSPACE_ID}`);
}

export async function setPaused(db: Db, paused: boolean, reason: string | null = null): Promise<void> {
  await db.insert(workspaceSettings).values({ workspaceId: WORKSPACE_ID }).onConflictDoNothing();
  await db
    .update(workspaceSettings)
    .set({ paused, pausedBy: paused ? 'ai' : null, pausedReason: paused ? reason : null })
    .where(sql`${workspaceSettings.workspaceId} = ${WORKSPACE_ID}`);
}

export async function settings(db: Db): Promise<WorkspaceSettingsRow> {
  const [row] = await db.select().from(workspaceSettings).limit(1);
  if (!row) throw new Error('the settings row is missing');
  return row;
}

/* -------------------------------------------------------------------------- *
 * The two write shapes the store takes, with every field filled in.
 * -------------------------------------------------------------------------- */

export function analysisWrite(overrides: Partial<AnalysisWrite> = {}): AnalysisWrite {
  return {
    weekStart: '2026-11-30',
    weekEnd: '2026-12-06',
    salesCount: 2,
    revenuePaise: 19_800,
    clicks: 9,
    visits: 40,
    reach: 1_100,
    engagement: 66,
    weakestGate: 'clicks',
    gateNumbers: 'clicks out: 13.6 in 100 this week, from 66 the stage before, best week 20.0 in 100',
    perPost: [{ postRef: 'post-12', views: 980, clicks: 7 }],
    sentence: 'More people saw the post than clicked through.',
    comparedToAnalysisId: null,
    createdAt: NOW,
    ...overrides,
  };
}

export function playbookWrite(overrides: Partial<PlaybookWrite> = {}): PlaybookWrite {
  return {
    pattern: 'the topic #invoices',
    kind: 'topic',
    evidencePostRefs: ['post-12'],
    evidenceSummary: '3 posts, 2 clicks, 0 sales',
    confidence: 'moderate',
    uses: 3,
    wins: 1,
    firstSeenAt: NOW,
    lastUsedAt: NOW,
    retiredAt: null,
    ...overrides,
  };
}
