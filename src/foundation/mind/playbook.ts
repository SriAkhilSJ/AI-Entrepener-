/**
 * The playbook (u3-mind, BR4.4): arithmetic over the week's figures, never the
 * model's opinion.
 *
 * For each pattern the week carried — a hashtag, a format, a time of day, a
 * price band — `uses` counts the posts that carried it, `wins` counts those that
 * produced a click-out or a delivered sale, and `evidenceSummary` states the
 * numbers a person could check. Confidence starts weak and has to earn strong.
 *
 * A used pattern that did worse than before is **retired, kept, never deleted**,
 * and can be re-evidenced later.
 */

import { and, eq, gte, inArray, lt } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { publications, queueItems, salesFacts, type PlaybookEntryRow } from '../../db/schema';
import { failWith, ok, type Result } from '../../shared/result';
import { listPlaybook, upsertPlaybookEntry, type PlaybookWrite } from './store';

export type PlaybookWeekPost = {
  queueItemId: string;
  kind: 'post' | 'listing';
  hashtags: string[];
  createdAt: Date;
  platformPostId: string | null;
  price: number | null;
};

export type PlaybookFigures = {
  /** Clicks out, keyed by the platform post ref. */
  clicksByPost: Map<string, number>;
  /** Delivered, non-refunded sales, keyed by the platform post ref. */
  salesByPost: Map<string, number>;
};

type PatternGroup = {
  pattern: string;
  kind: PlaybookWrite['kind'];
  posts: PlaybookWeekPost[];
};

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function hourInIst(at: Date): number {
  return new Date(at.getTime() + IST_OFFSET_MS).getUTCHours();
}

function priceBand(price: number | null): string | null {
  if (price === null || price <= 0) return null;
  if (price < 10_000) return 'a price under Rs 100';
  if (price < 30_000) return 'a price between Rs 100 and Rs 300';
  return 'a price above Rs 300';
}

/**
 * Every pattern the week carried. Hashtags are the topics; the format, the time
 * of day and (for a listing) the price band are the other three kinds the entity
 * names. Hook and length have no stored figure in version one, so no entry is
 * guessed for them.
 */
export function patternsFor(posts: readonly PlaybookWeekPost[]): PatternGroup[] {
  const groups = new Map<string, PatternGroup>();
  const add = (pattern: string, kind: PlaybookWrite['kind'], post: PlaybookWeekPost): void => {
    const key = `${kind}:${pattern}`;
    const group = groups.get(key) ?? { pattern, kind, posts: [] };
    group.posts.push(post);
    groups.set(key, group);
  };

  for (const post of posts) {
    for (const tag of post.hashtags) {
      const clean = tag.trim().toLowerCase();
      if (clean !== '') add(`the topic ${clean.startsWith('#') ? clean : `#${clean}`}`, 'topic', post);
    }
    add(post.kind === 'listing' ? 'a product listing' : 'a single post', 'format', post);

    const hour = hourInIst(post.createdAt);
    if (hour < 12) add('posting in the morning', 'timing', post);
    else if (hour < 17) add('posting in the afternoon', 'timing', post);
    else add('posting in the evening', 'timing', post);

    if (post.kind === 'listing') {
      const band = priceBand(post.price);
      if (band !== null) add(band, 'price', post);
    }
  }

  return [...groups.values()];
}

export function confidenceFor(uses: number, wins: number): PlaybookWrite['confidence'] {
  if (uses >= 5 && wins >= 2) return 'strong';
  if (uses >= 3) return 'moderate';
  return 'weak';
}

/** The entries to write, computed from this week's posts and figures. */
export function computePlaybookEntries(input: {
  posts: readonly PlaybookWeekPost[];
  figures: PlaybookFigures;
  existing: readonly PlaybookEntryRow[];
  now: Date;
}): PlaybookWrite[] {
  const byKey = new Map(input.existing.map((entry) => [`${entry.kind}:${entry.pattern}`, entry]));
  const writes: PlaybookWrite[] = [];

  for (const group of patternsFor(input.posts)) {
    const refs: string[] = [];
    let clicks = 0;
    let sales = 0;
    let wins = 0;

    for (const post of group.posts) {
      const ref = post.platformPostId ?? post.queueItemId;
      refs.push(ref);
      const postRef = post.platformPostId;
      const postClicks = postRef === null ? 0 : (input.figures.clicksByPost.get(postRef) ?? 0);
      const postSales = postRef === null ? 0 : (input.figures.salesByPost.get(postRef) ?? 0);
      clicks += postClicks;
      sales += postSales;
      if (postClicks > 0 || postSales > 0) wins += 1;
    }

    const uses = group.posts.length;
    const previous = byKey.get(`${group.kind}:${group.pattern}`);
    const improvedNow = wins > 0;
    const didWorse = !improvedNow && (previous?.wins ?? 0) > 0 && uses > 0;

    const retiredAt = improvedNow ? null : didWorse ? input.now : (previous?.retiredAt ?? null);

    const parts = [`${uses} ${uses === 1 ? 'post' : 'posts'}`, `${clicks} ${clicks === 1 ? 'click' : 'clicks'}`, `${sales} ${sales === 1 ? 'sale' : 'sales'}`];
    writes.push({
      pattern: group.pattern,
      kind: group.kind,
      evidencePostRefs: refs,
      evidenceSummary: parts.join(', '),
      confidence: confidenceFor(uses, wins),
      uses,
      wins,
      firstSeenAt: previous?.firstSeenAt ?? input.now,
      lastUsedAt: input.now,
      retiredAt,
    });
  }

  return writes;
}

/** Delivered, non-refunded sales per platform post, from the money facts. */
export function deliveredSalesByPost(
  facts: readonly { kind: string; saleIdRef: string | null; postRef: string | null; at: Date }[],
  windowStart: Date,
  windowEnd: Date,
): Map<string, number> {
  const sales = new Map<string, { postRef: string | null; at: Date; delivered: boolean; refunded: boolean }>();
  for (const fact of facts) {
    if (fact.kind === 'sale') {
      if (fact.saleIdRef === null || sales.has(fact.saleIdRef)) continue;
      sales.set(fact.saleIdRef, { postRef: fact.postRef, at: fact.at, delivered: false, refunded: false });
      continue;
    }
    if (fact.saleIdRef === null) continue;
    const sale = sales.get(fact.saleIdRef);
    if (!sale) continue;
    if (fact.kind === 'delivery') sale.delivered = true;
    if (fact.kind === 'refund') sale.refunded = true;
  }

  const byPost = new Map<string, number>();
  for (const sale of sales.values()) {
    if (sale.postRef === null || !sale.delivered || sale.refunded) continue;
    if (sale.at.getTime() < windowStart.getTime() || sale.at.getTime() >= windowEnd.getTime()) continue;
    byPost.set(sale.postRef, (byPost.get(sale.postRef) ?? 0) + 1);
  }
  return byPost;
}

/** Clicks out per platform post, from the week's click-out facts. */
export function clicksByPost(
  facts: readonly { kind: string; postRef: string | null; at: Date }[],
  windowStart: Date,
  windowEnd: Date,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const fact of facts) {
    if (fact.kind !== 'click_out' || fact.postRef === null) continue;
    if (fact.at.getTime() < windowStart.getTime() || fact.at.getTime() >= windowEnd.getTime()) continue;
    out.set(fact.postRef, (out.get(fact.postRef) ?? 0) + 1);
  }
  return out;
}

/**
 * The week's posts, mapped to the platform ids their figures are keyed by. u2's
 * `publication` table is read only — this unit never writes it and never imports
 * u2's code.
 */
export async function weekPosts(
  db: Db,
  input: { weekStart: Date; weekEnd: Date },
): Promise<Result<PlaybookWeekPost[]>> {
  try {
    const rows = await db
      .select()
      .from(queueItems)
      .where(
        and(
          inArray(queueItems.kind, ['post', 'listing']),
          gte(queueItems.createdAt, input.weekStart),
          lt(queueItems.createdAt, input.weekEnd),
        ),
      );

    const ids = rows.map((row) => row.queueItemId);
    const posts =
      ids.length === 0
        ? []
        : await db
            .select({ queueItemId: publications.queueItemId, platformPostId: publications.platformPostId })
            .from(publications)
            .where(and(inArray(publications.queueItemId, ids), eq(publications.state, 'posted')));

    const platformByItem = new Map<string, string>();
    for (const post of posts) {
      if (post.platformPostId !== null && !platformByItem.has(post.queueItemId)) {
        platformByItem.set(post.queueItemId, post.platformPostId);
      }
    }

    return ok(
      rows.map((row) => ({
        queueItemId: row.queueItemId,
        kind: row.kind === 'listing' ? ('listing' as const) : ('post' as const),
        hashtags: row.hashtags,
        createdAt: row.createdAt,
        platformPostId: platformByItem.get(row.queueItemId) ?? null,
        price: row.listing?.price ?? null,
      })),
    );
  } catch {
    return failWith('DB_UNAVAILABLE', 'The week’s posts could not be read.', true);
  }
}

/**
 * Recompute the playbook for one week and write it. Called by the weekly read,
 * so the next run's angle reads figures rather than a hypothesis.
 */
export async function advancePlaybook(
  db: Db,
  input: { weekStart: Date; weekEnd: Date; now: Date },
): Promise<Result<{ entries: number }>> {
  const posts = await weekPosts(db, input);
  if (!posts.ok) return posts;

  const facts = await db
    .select({
      kind: salesFacts.kind,
      saleIdRef: salesFacts.saleIdRef,
      postRef: salesFacts.postRef,
      at: salesFacts.at,
    })
    .from(salesFacts)
    .where(gte(salesFacts.at, input.weekStart));

  const existing = await listPlaybook(db);
  if (!existing.ok) return existing;

  const writes = computePlaybookEntries({
    posts: posts.value,
    figures: {
      clicksByPost: clicksByPost(facts, input.weekStart, input.weekEnd),
      salesByPost: deliveredSalesByPost(facts, input.weekStart, input.weekEnd),
    },
    existing: existing.value,
    now: input.now,
  });

  for (const write of writes) {
    const saved = await upsertPlaybookEntry(db, write);
    if (!saved.ok) return saved;
  }

  return ok({ entries: writes.length });
}
