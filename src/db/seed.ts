/**
 * Deterministic fixtures: one account, one workspace, ten queue items across
 * the five kinds, and the sale / reach / visit / usage facts the tests read.
 *
 * It refuses to run with `NODE_ENV=production`: a seed that can reach production
 * is a seed that eventually will.
 *
 * Every id is fixed, so a screen test can name the card it expects and a unit
 * test can name the row it asserts on.
 */

import { sql } from 'drizzle-orm';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Db } from './client';
import {
  accounts,
  activityEntries,
  attempts,
  clickOuts,
  comments,
  decisions,
  deliveries,
  findings,
  heartbeats,
  linkTokens,
  pendingTriggers,
  planChanges,
  playbookEntries,
  products,
  queueItems,
  rateLimits,
  reachSnapshots,
  refunds,
  runLeases,
  runs,
  sales,
  salesFacts,
  schedules,
  sessions,
  shopOrphans,
  shopProducts,
  stopLossStates,
  usageFacts,
  visitFacts,
  weeklyAnalyses,
  workspaceSettings,
} from './schema';
import { hashPassword, TEST_ARGON2_PARAMS } from '../foundation/auth/password';
import { renderPdf } from '../foundation/shop/pdf';
import { optionalEnv } from '../shared/env';

export const SEED = {
  accountEmail: 'owner@example.com',
  accountPassword: 'correct-horse-battery',
  niche: 'small-business finance for Indian freelancers',
  workspaceId: 'primary',
  commentEventId: 'evt-comment-1',
  items: {
    postOne: '11111111-1111-4111-8111-111111111101',
    postTwo: '11111111-1111-4111-8111-111111111102',
    replyOne: '11111111-1111-4111-8111-111111111103',
    replyTwo: '11111111-1111-4111-8111-111111111104',
    listingOne: '11111111-1111-4111-8111-111111111105',
    listingTwo: '11111111-1111-4111-8111-111111111106',
    linkOne: '11111111-1111-4111-8111-111111111107',
    linkTwo: '11111111-1111-4111-8111-111111111108',
    planOne: '11111111-1111-4111-8111-111111111109',
    planTwo: '11111111-1111-4111-8111-111111111110',
    approvedPost: '11111111-1111-4111-8111-111111111111',
    missedPost: '11111111-1111-4111-8111-111111111112',
  },
  sales: {
    deliveredSaleId: 'sale-delivered',
    refundedSaleId: 'sale-refunded',
    pendingSaleId: 'sale-pending',
  },
  /**
   * u4-shop's dev fixtures: one product with a known buy token, one delivered
   * sale, one PAID, NOT DELIVERED order and one click-out. Fixed ids, so the
   * browser suite can name the row it expects.
   */
  shop: {
    productId: 'prod_seed_kit',
    buyToken: 'c2VlZC1idXktdG9rZW4tMDE',
    deliveredSaleId: '22222222-2222-4222-8222-222222222201',
    attentionSaleId: '22222222-2222-4222-8222-222222222202',
    clickOutId: '22222222-2222-4222-8222-222222222203',
  },
} as const;

export type SeedResult = {
  accountId: string;
  queueItemIds: string[];
  commentId: string;
};

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function base(now: Date): Date {
  return new Date(now.getTime() - 2 * HOUR);
}

/**
 * Writes the fixtures. Idempotent: a second call on the same database does
 * nothing, so a dev server that boots twice does not double the queue.
 */
export async function seed(db: Db, now: Date = new Date()): Promise<SeedResult> {
  const consoleTimingFixture =
    process.env.CONSOLE_TIMING_FIXTURE === '1' && process.env.SEED_CONSOLE_FIXTURE === '1';
  if (process.env.NODE_ENV === 'production' && !consoleTimingFixture) {
    throw new Error('The seed refuses to run in production.');
  }

  const existing = await db.select({ id: accounts.accountId }).from(accounts).limit(1);
  if (existing.length > 0) {
    const items = await db.select({ id: queueItems.queueItemId }).from(queueItems);
    const comment = await db.select({ id: comments.commentId }).from(comments).limit(1);
    return {
      accountId: existing[0]?.id ?? '',
      queueItemIds: items.map((row) => row.id),
      commentId: comment[0]?.id ?? '',
    };
  }

  const params = process.env.NODE_ENV === 'test' ? TEST_ARGON2_PARAMS : undefined;
  const passwordHash = await hashPassword(SEED.accountPassword, params);
  const [account] = await db
    .insert(accounts)
    .values({ email: SEED.accountEmail, passwordHash })
    .returning({ id: accounts.accountId });

  await db.insert(workspaceSettings).values({
    workspaceId: SEED.workspaceId,
    niche: SEED.niche,
    nicheChangedAt: base(now),
    modelBaseUrl: 'https://openrouter.ai/api/v1',
    modelName: 'openai/gpt-4o-mini',
    keyRef: 'env:MODEL_KEY',
    paymentProvider: 'razorpay',
    dailyTokenCap: 4000,
  });

  /**
   * u5-face's fresh-install server: the account and the workspace, and not one
   * fact. That is the only way the browser suite can see the dashboard's empty
   * state honestly — every other e2e server is seeded with money. Set only by
   * `playwright.config.ts`; nothing else reads it.
   */
  if (optionalEnv('SEED_EMPTY_INSTALL', '0') === '1') {
    return { accountId: account?.id ?? '', queueItemIds: [], commentId: '' };
  }

  const [comment] = await db
    .insert(comments)
    .values({
      eventId: SEED.commentEventId,
      platformCommentId: 'ig-comment-42',
      postRef: 'post-12',
      author: '@rhea.builds',
      body: 'How do I price a first retainer?',
      seenAt: base(now),
    })
    .returning({ id: comments.commentId });

  const claims = [
    { text: 'freelancers in India spend 11 hours a month on invoices', sourceRef: 'Freelance Report — https://example.org/report' },
  ];

  const items = [
    {
      queueItemId: SEED.items.postOne,
      kind: 'post' as const,
      body: 'Three invoices, one hour. Here is the routine I use every Friday.',
      hashtags: ['#freelance', '#invoices'],
      imageRef: 'r2://images/post-one.png',
      claims,
      reason: 'Friday invoicing performs best for this account.',
      createdAt: base(now),
    },
    {
      queueItemId: SEED.items.postTwo,
      kind: 'post' as const,
      body: 'A late invoice is a cash-flow problem, not a client problem.',
      hashtags: ['#cashflow'],
      imageRef: 'r2://images/post-two.png',
      claims: [],
      reason: 'Cash-flow posts draw the most saves.',
      createdAt: base(now),
    },
    {
      queueItemId: SEED.items.replyOne,
      kind: 'reply' as const,
      body: 'Start with the outcome you deliver, then price the hours it takes. Never the other way round.',
      commentRef: comment?.id ?? '',
      claims: [],
      reason: 'A direct question from a follower who engages often.',
      createdAt: base(now),
    },
    {
      queueItemId: SEED.items.replyTwo,
      kind: 'reply' as const,
      body: 'Send it the same day, every time, and the awkward email never happens.',
      commentRef: comment?.id ?? '',
      claims: [],
      reason: 'Repeats the account’s best-performing advice.',
      createdAt: base(now),
    },
    {
      queueItemId: SEED.items.listingOne,
      kind: 'listing' as const,
      body: 'The invoice kit: three templates and the Friday routine.',
      hashtags: ['#template'],
      listing: {
        format: 'prompt_pack' as const,
        title: 'The Friday Invoice Kit',
        price: 9900,
        brief: 'Templates and the routine for freelancers who hate invoicing.',
        body: 'Three invoice templates plus the Friday routine, written out.',
        imageRef: 'r2://images/kit.png',
        caption: 'The invoice kit I use every Friday. Link in bio.',
      },
      claims: [],
      reason: 'Sells the thing the account already talks about.',
      createdAt: base(now),
    },
    {
      queueItemId: SEED.items.listingTwo,
      kind: 'listing' as const,
      body: 'The pricing sheet that answers the “how much?” message for you.',
      listing: {
        format: 'pdf_guide' as const,
        title: 'The Pricing Sheet',
        price: 14900,
        brief: 'A one-page pricing sheet a freelancer can send instead of guessing.',
        body: 'A one-page pricing sheet, filled in and ready to send.',
        caption: 'Stop guessing your price. Link in bio.',
      },
      claims: [],
      reason: 'Answers the most common direct message.',
      createdAt: base(now),
    },
    {
      queueItemId: SEED.items.linkOne,
      kind: 'link' as const,
      body: 'The accounting app I actually open every week.',
      link: { url: 'https://example.org/accounting', platform: 'amazon' },
      claims: [],
      reason: 'An affiliate link that matches this week’s topic.',
      createdAt: base(now),
    },
    {
      queueItemId: SEED.items.linkTwo,
      kind: 'link' as const,
      body: 'A timer that keeps the deep-work hour honest.',
      link: { url: 'https://example.org/timer', platform: 'amazon' },
      claims: [],
      reason: 'Pairs with the focus post already approved.',
      createdAt: base(now),
    },
    {
      queueItemId: SEED.items.planOne,
      kind: 'plan_change' as const,
      body: 'More invoice routine posts, fewer generic motivation posts.',
      planChange: {
        moreOf: 'invoice routine posts',
        stopDoing: 'generic motivation posts',
        tryInstead: 'one walkthrough a week',
        evidence: 'invoice posts averaged 7 clicks, motivation posts 1.',
      },
      claims: [],
      reason: 'Clicks per post moved sharply toward practical posts.',
      createdAt: base(now),
    },
    {
      queueItemId: SEED.items.planTwo,
      kind: 'plan_change' as const,
      body: 'Post the reply drafts earlier in the day.',
      planChange: {
        moreOf: 'morning replies',
        stopDoing: 'evening reply batches',
        tryInstead: 'reply by 10:00',
        evidence: 'morning replies drew 3× the follows.',
      },
      claims: [],
      reason: 'Reply timing moved follows more than reply count did.',
      createdAt: base(now),
    },
    {
      queueItemId: SEED.items.approvedPost,
      kind: 'post' as const,
      state: 'approved' as const,
      scheduledFor: new Date(now.getTime() + 2 * HOUR),
      body: 'The one number to look at every Monday.',
      hashtags: ['#metrics'],
      imageRef: 'r2://images/post-three.png',
      claims: [],
      reason: 'A weekly habit the account can own.',
      createdAt: base(now),
    },
    {
      queueItemId: SEED.items.missedPost,
      kind: 'post' as const,
      state: 'missed' as const,
      scheduledFor: new Date(now.getTime() - 3 * HOUR),
      body: 'What a refund taught me about pricing.',
      hashtags: ['#pricing'],
      imageRef: 'r2://images/post-four.png',
      claims: [],
      reason: 'A story the audience already engaged with.',
      createdAt: base(now),
    },
  ];

  await db.insert(queueItems).values(items);

  // One approval already standing, so the approval rule has a row to read.
  await db.insert(decisions).values([
    {
      queueItemId: SEED.items.approvedPost,
      action: 'enqueue',
      actor: 'ai',
      reason: 'A weekly habit the account can own.',
      decidedAt: base(now),
    },
    {
      queueItemId: SEED.items.approvedPost,
      action: 'approve',
      actor: 'owner',
      body: 'The one number to look at every Monday.',
      scheduledFor: new Date(now.getTime() + 2 * HOUR),
      decidedAt: new Date(now.getTime() - HOUR),
    },
    {
      queueItemId: SEED.items.missedPost,
      action: 'enqueue',
      actor: 'ai',
      reason: 'A story the audience already engaged with.',
      decidedAt: new Date(now.getTime() - DAY),
    },
    {
      queueItemId: SEED.items.missedPost,
      action: 'approve',
      actor: 'owner',
      body: 'What a refund taught me about pricing.',
      scheduledFor: new Date(now.getTime() - 3 * HOUR),
      decidedAt: new Date(now.getTime() - DAY),
    },
    {
      queueItemId: SEED.items.missedPost,
      action: 'publish_missed',
      actor: 'clock',
      reason: 'The time passed by more than an hour.',
      decidedAt: new Date(now.getTime() - 2 * HOUR),
    },
  ]);

  // The dashboard's "Today" block is in IST. Near IST midnight an entry four
  // hours ago belongs to yesterday, so the fixture scales the offsets into the
  // part of today that has elapsed; the four lines then stay visible at any
  // time the suite runs while keeping their order.
  const IST_OFFSET_MS = 5.5 * HOUR;
  const shiftedNow = new Date(now.getTime() + IST_OFFSET_MS);
  const istDayStartMs =
    Date.UTC(shiftedNow.getUTCFullYear(), shiftedNow.getUTCMonth(), shiftedNow.getUTCDate()) -
    IST_OFFSET_MS;
  const todaySpanMs = Math.max(0, now.getTime() - istDayStartMs);
  const activityAt = (hoursAgo: number): Date => {
    if (todaySpanMs >= 4 * HOUR) return new Date(now.getTime() - hoursAgo * HOUR);
    return new Date(now.getTime() - (hoursAgo / 4) * todaySpanMs);
  };

  await db.insert(activityEntries).values([
    {
      at: activityAt(4),
      actor: 'clock',
      action: 'run_started',
      reason: 'The 04:00 run started.',
    },
    {
      at: activityAt(4),
      actor: 'ai',
      action: 'drafted',
      itemRef: SEED.items.postOne,
      reason: 'wrote one post draft',
    },
    {
      at: activityAt(3),
      actor: 'ai',
      action: 'drafted',
      itemRef: SEED.items.replyOne,
      reason: 'drafted a reply',
    },
    {
      at: activityAt(2),
      actor: 'clock',
      action: 'publish_missed',
      itemRef: SEED.items.missedPost,
      reason: 'What a refund taught me about pricing — its time passed by more than an hour.',
    },
  ]);

  await db.insert(heartbeats).values([{ at: new Date(now.getTime() - 4 * 60 * 1000) }]);

  await db.insert(salesFacts).values([
    {
      eventId: 'evt-sale-delivered',
      kind: 'sale',
      saleIdRef: SEED.sales.deliveredSaleId,
      productRef: 'prod-kit',
      postRef: 'post-12',
      platform: 'razorpay',
      amount: 9900,
      at: new Date(now.getTime() - 2 * DAY),
    },
    {
      eventId: 'evt-delivery-delivered',
      kind: 'delivery',
      saleIdRef: SEED.sales.deliveredSaleId,
      amount: 0,
      deliveryState: 'delivered',
      at: new Date(now.getTime() - 2 * DAY + 60_000),
    },
    {
      eventId: 'evt-sale-refunded',
      kind: 'sale',
      saleIdRef: SEED.sales.refundedSaleId,
      productRef: 'prod-sheet',
      postRef: 'post-9',
      platform: 'razorpay',
      amount: 14900,
      at: new Date(now.getTime() - DAY),
    },
    {
      eventId: 'evt-refund-1',
      kind: 'refund',
      saleIdRef: SEED.sales.refundedSaleId,
      amount: -14900,
      at: new Date(now.getTime() - DAY + 60_000),
    },
    {
      eventId: 'evt-sale-pending',
      kind: 'sale',
      saleIdRef: SEED.sales.pendingSaleId,
      productRef: 'prod-kit',
      postRef: 'post-12',
      platform: 'razorpay',
      amount: 9900,
      at: new Date(now.getTime() - 30 * 60 * 1000),
    },
    {
      eventId: 'evt-click-out-1',
      kind: 'click_out',
      postRef: 'post-12',
      platform: 'amazon',
      amount: 0,
      at: new Date(now.getTime() - DAY),
    },
  ]);

  await db.insert(reachSnapshots).values([
    {
      eventId: 'evt-reach-1',
      capturedAt: new Date(now.getTime() - DAY),
      postRef: 'post-12',
      views: 980,
      likes: 54,
      commentsCount: 6,
      follows: 9,
      clicks: 7,
      saves: 11,
    },
    {
      eventId: 'evt-reach-2',
      capturedAt: new Date(now.getTime() - 6 * HOUR),
      postRef: 'post-9',
      views: 120,
      likes: 4,
      commentsCount: 1,
      follows: 0,
      clicks: 2,
      saves: 1,
    },
  ]);

  await db.insert(visitFacts).values([
    { eventId: 'evt-visit-1', postRef: 'post-12', visits: 34, at: new Date(now.getTime() - DAY) },
    { eventId: 'evt-visit-2', postRef: 'post-9', visits: 6, at: new Date(now.getTime() - 6 * HOUR) },
  ]);

  await db.insert(usageFacts).values([
    {
      eventId: 'evt-usage-1',
      at: new Date(now.getTime() - 4 * HOUR),
      tokensIn: 1200,
      tokensOut: 400,
      runId: 'run-seed-1',
    },
  ]);

  // u3-mind: the Weekly read needs one reading to render, so `/weekly` is not an
  // empty page on a fresh install. The unit tests build their own rows instead, so
  // nothing here runs under `NODE_ENV=test`.
  if (process.env.NODE_ENV !== 'test' && !consoleTimingFixture) {
    await seedMindFixtures(db, now);
    await seedShopFixtures(db, now);
  }
  if (process.env.SEED_CONSOLE_FIXTURE === '1') {
    const { seedConsoleFixtures } = await import('./seed-console');
    await seedConsoleFixtures(db, now);
  }

  return {
    accountId: account?.id ?? '',
    queueItemIds: items.map((item) => item.queueItemId),
    commentId: comment?.id ?? '',
  };
}

/** Empties every table. Used by the test setup, never by the app. */
export async function reset(db: Db): Promise<void> {
  await db.execute(
    sql`TRUNCATE TABLE
      ${accounts}, ${sessions}, ${rateLimits}, ${workspaceSettings},
      ${queueItems}, ${decisions}, ${attempts}, ${findings},
      ${activityEntries}, ${heartbeats}, ${schedules}, ${pendingTriggers},
      ${comments}, ${reachSnapshots}, ${visitFacts}, ${salesFacts}, ${usageFacts}, ${products},
      ${planChanges}, ${weeklyAnalyses}, ${playbookEntries}, ${stopLossStates}, ${runs}, ${runLeases},
      ${shopProducts}, ${sales}, ${deliveries}, ${linkTokens}, ${clickOuts}, ${refunds}, ${shopOrphans}
      RESTART IDENTITY CASCADE`,
  );
}

/* -------------------------------------------------------------------------- *
 * u3-mind's dev fixtures: one reading, two playbook entries, one measured change.
 * -------------------------------------------------------------------------- */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** The last completed Monday–Sunday, in IST, without importing the unit. */
function lastCompletedWeek(now: Date): { weekStart: string; weekEnd: string; weekStartAt: Date } {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const daysSinceMonday = (shifted.getUTCDay() + 6) % 7;
  const midnight = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  const thisMonday = midnight - daysSinceMonday * DAY - IST_OFFSET_MS;
  const start = new Date(thisMonday - 7 * DAY);
  const day = (at: Date): string => new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
  return { weekStart: day(start), weekEnd: day(new Date(thisMonday - DAY)), weekStartAt: start };
}

/**
 * The screen's data. Guarded on "no reading yet", so booting twice does not add a
 * second week, and the analysis is a *stored* one: `/weekly` reads, never computes.
 */
async function seedMindFixtures(db: Db, now: Date): Promise<void> {
  const existing = await db.select({ id: weeklyAnalyses.analysisId }).from(weeklyAnalyses).limit(1);
  if (existing.length > 0) return;

  const week = lastCompletedWeek(now);
  const [analysis] = await db
    .insert(weeklyAnalyses)
    .values({
      weekStart: week.weekStart,
      weekEnd: week.weekEnd,
      salesCount: 2,
      revenuePaise: 19800,
      clicks: 9,
      visits: 40,
      reach: 1100,
      engagement: 66,
      weakestGate: 'clicks',
      gateNumbers: 'clicks out: 13.6 in 100 this week, from 66 likes, comments and saves, best week 20.0 in 100',
      perPost: [
        { postRef: 'post-12', views: 980, clicks: 7 },
        { postRef: 'post-9', views: 120, clicks: 2 },
      ],
      sentence: 'More people saw the post than clicked through: 13.6 clicks in 100 this week, against 20.0 in your best week.',
      comparedToAnalysisId: null,
      createdAt: new Date(week.weekStartAt.getTime() - DAY),
    })
    .returning({ analysisId: weeklyAnalyses.analysisId });

  await db.insert(playbookEntries).values([
    {
      pattern: 'the topic #invoices',
      kind: 'topic',
      evidencePostRefs: ['post-12', 'post-9'],
      evidenceSummary: '6 posts, 9 clicks, 2 sales',
      confidence: 'strong',
      uses: 6,
      wins: 3,
      firstSeenAt: new Date(now.getTime() - 28 * DAY),
      lastUsedAt: new Date(now.getTime() - DAY),
      retiredAt: null,
    },
    {
      pattern: 'the topic #motivation',
      kind: 'topic',
      evidencePostRefs: ['post-4'],
      evidenceSummary: '4 posts, 0 clicks, 0 sales',
      confidence: 'weak',
      uses: 4,
      wins: 0,
      firstSeenAt: new Date(now.getTime() - 56 * DAY),
      lastUsedAt: new Date(now.getTime() - 21 * DAY),
      // Retired, kept, never deleted (BR4.4) — and still readable.
      retiredAt: new Date(now.getTime() - 14 * DAY),
    },
  ]);

  if (analysis !== undefined) {
    await db.insert(planChanges).values({
      analysisId: analysis.analysisId,
      queueItemId: null,
      weakestGate: 'clicks',
      options: [
        { option: 'Put the link’s promise in the first line', why: 'the first line is what earns the tap' },
        { option: 'Add one clear call to action', why: 'a post without an ask is read and left' },
        { option: 'Show the result before the method', why: 'a visible result is the strongest reason to click' },
      ],
      chosen: 'Put the link’s promise in the first line',
      expectedEffect: 'clicks out above 20.0 in 100 next week.',
      baselineSalesCount: 8,
      baselineGateValue: 0.2,
      state: 'applied',
      appliedAt: new Date(now.getTime() - 21 * DAY),
      outcomeMeasuredAt: new Date(week.weekStartAt.getTime() - DAY),
      outcome: 'worse',
    });
  }
}

/* -------------------------------------------------------------------------- *
 * u4-shop's dev fixtures: one ready product with a known buy token, one
 * delivered sale (with its two facts), one PAID, NOT DELIVERED order and one
 * click-out — so `/buy`, `/download` and `/sales` render on a fresh install and
 * the browser suite has a row it can name.
 *
 * The file is written into the local product store when the store is the local
 * one, because "Deliver it now" must actually be able to deliver it.
 * -------------------------------------------------------------------------- */

async function seedShopFixtures(db: Db, now: Date): Promise<void> {
  const existing = await db.select({ id: shopProducts.productId }).from(shopProducts).limit(1);
  if (existing.length > 0) return;

  const name = 'seed-kit.pdf';
  const fileRef = `r2://products/${name}`;
  const bytes = renderPdf({
    title: 'The Friday Invoice Kit',
    body: 'Three invoice templates plus the Friday routine, written out.',
    footer: 'Made by AI Founder',
  });

  if ((process.env.NODE_ENV ?? '') !== 'production') {
    try {
      const root = process.env.PRODUCT_STORE_DIR ?? '.product-store';
      await mkdir(join(root, 'products'), { recursive: true });
      await writeFile(join(root, 'products', name), bytes);
    } catch {
      // A dev machine without a writable directory still gets a product row; the
      // deliver step then reports that the file is not there, which is honest.
    }
  }

  await db.insert(shopProducts).values({
    productId: SEED.shop.productId,
    listingQueueItemId: SEED.items.listingOne,
    format: 'prompt_pack',
    title: 'The Friday Invoice Kit',
    fileRef,
    fileBytes: bytes.length,
    pricePaise: 29_900,
    priceSource: 'ladder',
    state: 'ready',
    manufacturedAt: new Date(now.getTime() - 3 * DAY),
  });

  // C6d's row, so the publish path finds the buy link for the seeded listing.
  await db.insert(products).values({
    productId: SEED.shop.productId,
    queueItemId: SEED.items.listingOne,
    fileRef,
    buyUrl: `${process.env.APP_ORIGIN ?? 'http://127.0.0.1:3000'}/go/${SEED.shop.buyToken}`,
    title: 'The Friday Invoice Kit',
    format: 'prompt_pack',
    price: 29_900,
    guardrailPassed: true,
  });

  await db.insert(linkTokens).values({
    token: SEED.shop.buyToken,
    kind: 'buy',
    queueItemId: SEED.items.listingOne,
  });

  await db.insert(sales).values([
    {
      saleId: SEED.shop.deliveredSaleId,
      providerPaymentId: 'pay_seed_delivered',
      providerOrderId: 'pl_seed_delivered',
      productId: SEED.shop.productId,
      amountPaise: 29_900,
      currency: 'INR',
      buyerRef: 'r•••@example.com',
      postRef: SEED.items.listingOne,
      state: 'delivered',
      factPending: false,
      paidAt: new Date(now.getTime() - 3 * HOUR),
      deliveredAt: new Date(now.getTime() - 3 * HOUR + 60_000),
    },
    {
      saleId: SEED.shop.attentionSaleId,
      providerPaymentId: 'pay_seed_attention',
      providerOrderId: 'pl_seed_attention',
      productId: SEED.shop.productId,
      amountPaise: 29_900,
      currency: 'INR',
      buyerRef: 'a•••@example.com',
      postRef: SEED.items.listingOne,
      state: 'paid_not_delivered',
      factPending: false,
      paidAt: new Date(now.getTime() - HOUR),
    },
  ]);

  await db.insert(salesFacts).values([
    {
      eventId: `sale:${SEED.shop.deliveredSaleId}`,
      kind: 'sale',
      saleIdRef: SEED.shop.deliveredSaleId,
      productRef: SEED.shop.productId,
      postRef: SEED.items.listingOne,
      platform: 'razorpay',
      amount: 29_900,
      at: new Date(now.getTime() - 3 * HOUR),
    },
    {
      eventId: `delivery:${SEED.shop.deliveredSaleId}`,
      kind: 'delivery',
      saleIdRef: SEED.shop.deliveredSaleId,
      productRef: SEED.shop.productId,
      platform: 'razorpay',
      amount: 0,
      deliveryState: 'delivered',
      at: new Date(now.getTime() - 3 * HOUR + 60_000),
    },
    {
      eventId: `sale:${SEED.shop.attentionSaleId}`,
      kind: 'sale',
      saleIdRef: SEED.shop.attentionSaleId,
      productRef: SEED.shop.productId,
      postRef: SEED.items.listingOne,
      platform: 'razorpay',
      amount: 29_900,
      at: new Date(now.getTime() - HOUR),
    },
  ]);

  await db.insert(clickOuts).values({
    clickOutId: SEED.shop.clickOutId,
    linkToken: SEED.shop.buyToken,
    postRef: SEED.items.listingOne,
    platform: 'own',
    // A buy click is stored as our own path, exactly as `/go/<token>` records it:
    // the absolute form is composed when the browser is redirected (BR3.1).
    targetUrl: `/buy/${SEED.shop.buyToken}`,
    clickedAt: new Date(now.getTime() - 2 * HOUR),
  });
}
