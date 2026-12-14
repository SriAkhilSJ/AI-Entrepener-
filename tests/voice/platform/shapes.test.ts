/**
 * The platform shapes (u2-voice): what an answer is allowed to contain, and what
 * we do when it contains something else.
 *
 * Two pure functions carry the behaviour: the metric reader turns the platform's
 * named readings into six counts, and the sentence trimmer makes anything the
 * platform says safe to show on a card. Both have branches that a stub-only test
 * would never reach — a missing reading, a negative count, a sentence that is
 * only a URL — so they are tested here directly.
 */

import { describe, expect, it } from 'vitest';
import { countsFromInsights, plainPlatformSentence } from '../../../src/foundation/voice/platform/shapes';

describe('reading the platform metrics', () => {
  it('maps every metric the fact store keeps, taking the latest reading', () => {
    const counts = countsFromInsights({
      data: [
        { name: 'impressions', values: [{ value: 500 }, { value: 980 }] },
        { name: 'like_count', values: [{ value: 54 }] },
        { name: 'comments_count', values: [{ value: 6 }] },
        { name: 'follows', values: [{ value: 9 }] },
        { name: 'saves', values: [{ value: 11 }] },
        { name: 'clicks', values: [{ value: 7 }] },
      ],
    });

    expect(counts).toEqual({ views: 980, likes: 54, comments: 6, follows: 9, clicks: 7, saves: 11 });
  });

  it('reads a number the platform sent as text', () => {
    const counts = countsFromInsights({
      data: [{ name: 'impressions', values: [{ value: '1200' }] }],
    });
    expect(counts.views).toBe(1200);
  });

  it('ignores a metric this unit does not keep', () => {
    const counts = countsFromInsights({
      data: [{ name: 'profile_activity', values: [{ value: 42 }] }],
    });
    expect(counts).toEqual({ views: 0, likes: 0, comments: 0, follows: 0, clicks: 0, saves: 0 });
  });

  it('ignores a negative or unreadable count rather than storing it', () => {
    const counts = countsFromInsights({
      data: [
        { name: 'impressions', values: [{ value: -5 }] },
        { name: 'saves', values: [{ value: 'not a number' }] },
      ],
    });
    expect(counts.views).toBe(0);
    expect(counts.saves).toBe(0);
  });

  it('returns zeroes when a metric arrives with no readings at all', () => {
    const counts = countsFromInsights({ data: [{ name: 'impressions', values: [] }] });
    expect(counts.views).toBe(0);
  });
});

describe('trimming a platform sentence', () => {
  it('falls back when there is no sentence', () => {
    expect(plainPlatformSentence(undefined, 'Instagram refused this.')).toBe('Instagram refused this.');
    expect(plainPlatformSentence('   ', 'Instagram refused this.')).toBe('Instagram refused this.');
  });

  it('removes a URL from a platform sentence, leaving no host behind', () => {
    const trimmed = plainPlatformSentence(
      'see https://platform.example/oauth/error?token=abc',
      'Instagram refused this.',
    );
    // The control is that the URL (and anything in it) never survives; the rest
    // of the sentence is kept as said.
    expect(trimmed).not.toContain('platform.example');
    expect(trimmed).not.toContain('token=');
    expect(trimmed).toBe('see');
  });

  it('falls back when the sentence was only a URL', () => {
    expect(plainPlatformSentence('https://platform.example/oauth/error', 'Instagram refused this.')).toBe(
      'Instagram refused this.',
    );
  });

  it('collapses whitespace and cuts a long sentence to a card-sized one', () => {
    const long = `A very long reason ${'x'.repeat(200)}`;
    const trimmed = plainPlatformSentence(`A very   long\nreason ${'x'.repeat(200)}`, 'fallback');
    expect(trimmed.length).toBeLessThanOrEqual(160);
    expect(trimmed.endsWith('…')).toBe(true);
    expect(trimmed).not.toContain('\n');
    expect(long.length).toBeGreaterThan(160);
  });

  it('keeps a short sentence exactly as said', () => {
    expect(plainPlatformSentence('The caption needs a media file.', 'fallback')).toBe(
      'The caption needs a media file.',
    );
  });
});
