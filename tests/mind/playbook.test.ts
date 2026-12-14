/**
 * The playbook (u3-mind, plan Step 8; BR4.4).
 *
 * Arithmetic over the week's figures, never the model's opinion: uses, wins,
 * confidence, an evidence sentence a person could check, and a pattern that did
 * worse retired rather than deleted. A retired pattern that wins again comes back.
 */

import { describe, expect, it } from 'vitest';
import type { PlaybookEntryRow } from '../../src/db/schema';
import {
  clicksByPost,
  computePlaybookEntries,
  confidenceFor,
  deliveredSalesByPost,
  patternsFor,
} from '../../src/foundation/mind/playbook';
import { NOW } from './helpers';

const HOUR = 60 * 60 * 1000;

function post(overrides: Partial<Parameters<typeof patternsFor>[0][number]> = {}) {
  return {
    queueItemId: 'queue-1',
    kind: 'post' as const,
    hashtags: ['#invoices'],
    // 09:00 IST.
    createdAt: new Date('2026-12-02T03:30:00.000Z'),
    platformPostId: 'post-12',
    price: null as number | null,
    ...overrides,
  };
}

function entry(overrides: Partial<PlaybookEntryRow> = {}): PlaybookEntryRow {
  return {
    playbookEntryId: '00000000-0000-4000-8000-000000000001',
    pattern: 'the topic #invoices',
    kind: 'topic',
    evidencePostRefs: ['post-12'],
    evidenceSummary: '3 posts, 2 clicks, 0 sales',
    confidence: 'moderate',
    uses: 3,
    wins: 2,
    firstSeenAt: new Date(NOW.getTime() - 7 * 24 * HOUR),
    lastUsedAt: new Date(NOW.getTime() - 24 * HOUR),
    retiredAt: null,
    ...overrides,
  } as PlaybookEntryRow;
}

describe('confidence', () => {
  it('starts weak and has to earn strong', () => {
    expect(confidenceFor(1, 0)).toBe('weak');
    expect(confidenceFor(2, 2)).toBe('weak');
    expect(confidenceFor(3, 0)).toBe('moderate');
    expect(confidenceFor(4, 1)).toBe('moderate');
    expect(confidenceFor(5, 1)).toBe('moderate');
    expect(confidenceFor(5, 2)).toBe('strong');
    expect(confidenceFor(9, 5)).toBe('strong');
  });
});

describe('the patterns a week carries', () => {
  it('reads hashtags, the format and the time of day', () => {
    const patterns = patternsFor([post({ hashtags: ['#Invoices', 'freelance'] })]);
    const labels = patterns.map((group) => `${group.kind}:${group.pattern}`).sort();

    expect(labels).toEqual([
      'format:a single post',
      'timing:posting in the morning',
      'topic:the topic #freelance',
      'topic:the topic #invoices',
    ]);
  });

  it('reads a listing’s price band, and a posting after noon as the afternoon', () => {
    const patterns = patternsFor([
      post({
        kind: 'listing',
        hashtags: [],
        price: 9_900,
        createdAt: new Date('2026-12-02T09:00:00.000Z'), // 14:30 IST
      }),
    ]);
    const labels = patterns.map((group) => group.pattern);

    expect(labels).toContain('a product listing');
    expect(labels).toContain('a price under Rs 100');
    expect(labels).toContain('posting in the afternoon');
  });

  it('puts an evening post in the evening, and a 30,000-paise listing above Rs 300', () => {
    const patterns = patternsFor([
      post({ kind: 'listing', hashtags: [], price: 30_000, createdAt: new Date('2026-12-02T15:00:00.000Z') }),
    ]);
    const labels = patterns.map((group) => group.pattern);

    expect(labels).toContain('posting in the evening');
    expect(labels).toContain('a price above Rs 300');
  });

  it('groups two posts carrying the same pattern into one row', () => {
    const patterns = patternsFor([post(), post({ queueItemId: 'queue-2', platformPostId: 'post-9' })]);
    const invoices = patterns.find((group) => group.pattern === 'the topic #invoices');
    expect(invoices?.posts).toHaveLength(2);
  });
});

describe('what the week says about a pattern', () => {
  const figures = {
    clicksByPost: new Map([
      ['post-12', 2],
      ['post-9', 0],
    ]),
    salesByPost: new Map<string, number>(),
  };

  it('counts the posts that carried it and the ones that produced a click', () => {
    const writes = computePlaybookEntries({
      posts: [post(), post({ queueItemId: 'queue-2', platformPostId: 'post-9' })],
      figures,
      existing: [],
      now: NOW,
    });

    const invoices = writes.find((write) => write.pattern === 'the topic #invoices');
    expect(invoices?.uses).toBe(2);
    expect(invoices?.wins).toBe(1);
    expect(invoices?.evidenceSummary).toBe('2 posts, 2 clicks, 0 sales');
    expect(invoices?.confidence).toBe('weak');
    expect(invoices?.evidencePostRefs).toEqual(['post-12', 'post-9']);
  });

  it('counts a delivered sale as a win even with no click recorded', () => {
    const writes = computePlaybookEntries({
      posts: [post()],
      figures: { clicksByPost: new Map(), salesByPost: new Map([['post-12', 1]]) },
      existing: [],
      now: NOW,
    });

    const invoices = writes.find((write) => write.pattern === 'the topic #invoices');
    expect(invoices?.wins).toBe(1);
    expect(invoices?.evidenceSummary).toBe('1 post, 0 clicks, 1 sale');
  });

  it('retires a pattern that used to win and now wins nothing, keeping the row', () => {
    const writes = computePlaybookEntries({
      posts: [post()],
      figures: { clicksByPost: new Map(), salesByPost: new Map() },
      existing: [entry({ wins: 3 })],
      now: NOW,
    });

    const invoices = writes.find((write) => write.pattern === 'the topic #invoices');
    expect(invoices?.retiredAt).toEqual(NOW);
    expect(invoices?.firstSeenAt).toEqual(entry().firstSeenAt);
  });

  it('brings a retired pattern back when it wins again', () => {
    const writes = computePlaybookEntries({
      posts: [post()],
      figures: { clicksByPost: new Map([['post-12', 1]]), salesByPost: new Map() },
      existing: [entry({ retiredAt: new Date(NOW.getTime() - 24 * HOUR), wins: 0 })],
      now: NOW,
    });

    const invoices = writes.find((write) => write.pattern === 'the topic #invoices');
    expect(invoices?.retiredAt).toBeNull();
  });

  it('leaves an already-retired pattern retired when it still wins nothing', () => {
    const retiredAt = new Date(NOW.getTime() - 48 * HOUR);
    const writes = computePlaybookEntries({
      posts: [post()],
      figures: { clicksByPost: new Map(), salesByPost: new Map() },
      existing: [entry({ retiredAt, wins: 0 })],
      now: NOW,
    });

    const invoices = writes.find((write) => write.pattern === 'the topic #invoices');
    expect(invoices?.retiredAt).toEqual(retiredAt);
  });
});

describe('the figures the pattern is judged on', () => {
  const start = new Date('2026-11-30T00:00:00.000+05:30');
  const end = new Date('2026-12-07T00:00:00.000+05:30');

  it('counts clicks out inside the window only', () => {
    const clicks = clicksByPost(
      [
        { kind: 'click_out', postRef: 'post-12', at: new Date('2026-12-02T10:00:00.000+05:30') },
        { kind: 'click_out', postRef: 'post-12', at: new Date('2026-12-03T10:00:00.000+05:30') },
        { kind: 'click_out', postRef: 'post-12', at: new Date('2026-12-09T10:00:00.000+05:30') },
        { kind: 'sale', postRef: 'post-12', at: new Date('2026-12-02T10:00:00.000+05:30') },
        { kind: 'click_out', postRef: null, at: new Date('2026-12-02T10:00:00.000+05:30') },
      ],
      start,
      end,
    );

    expect(clicks.get('post-12')).toBe(2);
  });

  it('counts a delivered, non-refunded sale per post, and nothing else', () => {
    const sales = deliveredSalesByPost(
      [
        { kind: 'sale', saleIdRef: 'sale-1', postRef: 'post-12', at: new Date('2026-12-02T10:00:00.000+05:30') },
        { kind: 'delivery', saleIdRef: 'sale-1', postRef: null, at: new Date('2026-12-02T10:01:00.000+05:30') },
        { kind: 'sale', saleIdRef: 'sale-2', postRef: 'post-9', at: new Date('2026-12-02T10:00:00.000+05:30') },
        { kind: 'delivery', saleIdRef: 'sale-2', postRef: null, at: new Date('2026-12-02T10:01:00.000+05:30') },
        { kind: 'refund', saleIdRef: 'sale-2', postRef: null, at: new Date('2026-12-02T10:02:00.000+05:30') },
        { kind: 'sale', saleIdRef: 'sale-3', postRef: 'post-4', at: new Date('2026-12-09T10:00:00.000+05:30') },
        { kind: 'delivery', saleIdRef: 'sale-3', postRef: null, at: new Date('2026-12-09T10:01:00.000+05:30') },
      ],
      start,
      end,
    );

    expect(sales.get('post-12')).toBe(1);
    expect(sales.get('post-9')).toBeUndefined();
    expect(sales.get('post-4')).toBeUndefined();
  });
});
