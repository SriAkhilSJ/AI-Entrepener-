import { describe, expect, it } from 'vitest';
import {
  ageLabel,
  formatDelta,
  formatPaise,
  formatPercent,
  greetingForIst,
  growthWord,
  IST_RESET_LABEL,
  istDateLabel,
  istDateTimeLabel,
  istParts,
  pluralize,
  truncatePreview,
} from '../../src/foundation/console/format';

describe('console formatting', () => {
  it('formats paise as INR integers, negatives, zero and large values', () => {
    expect(formatPaise(0)).toBe('₹0');
    expect(formatPaise(49900)).toBe('₹499');
    expect(formatPaise(14950)).toBe('₹149.50');
    expect(formatPaise(-49900)).toBe('-₹499');
    expect(formatPaise(12345678900)).toBe('₹12,34,56,789');
  });

  it('formats percentages, deltas, growth words', () => {
    expect(formatPercent(12.5, 1)).toBe('12.5%');
    expect(formatPercent(Number.NaN)).toBe('0%');
    expect(formatDelta(4.25)).toBe('+4.3%');
    expect(formatDelta(-1)).toBe('-1.0%');
    expect(formatDelta(0)).toBe('0%');
    expect(growthWord(2)).toBe('Growing');
    expect(growthWord(-2)).toBe('Falling');
    expect(growthWord(0)).toBe('Flat');
    expect(growthWord(null)).toBe('No data');
  });

  it('computes IST date/time/reset/greeting around boundaries', () => {
    expect(IST_RESET_LABEL).toBe('00:00 IST');
    // 18:30 UTC on Dec 9 = 00:00 IST on Dec 10
    const midnightIst = new Date('2026-12-09T18:30:00.000Z');
    expect(istParts(midnightIst)).toMatchObject({ year: 2026, month: 12, day: 10, hour: 0, minute: 0 });
    expect(istDateLabel(midnightIst)).toBe('Thursday, 10 December 2026');
    expect(istDateTimeLabel(midnightIst)).toBe('2026-12-10 00:00 IST');
    expect(greetingForIst(midnightIst)).toBe('Good morning');
    expect(greetingForIst(new Date('2026-12-10T06:29:00.000Z'))).toBe('Good morning'); // 11:59 IST
    expect(greetingForIst(new Date('2026-12-10T06:30:00.000Z'))).toBe('Good afternoon'); // 12:00 IST
    expect(greetingForIst(new Date('2026-12-10T11:00:00.000Z'))).toBe('Good afternoon'); // 16:30
    expect(greetingForIst(new Date('2026-12-10T11:30:00.000Z'))).toBe('Good evening'); // 17:00
  });

  it('pluralizes, truncates previews and labels ages', () => {
    expect(pluralize(1, 'project')).toBe('1 project');
    expect(pluralize(3, 'project')).toBe('3 projects');
    expect(pluralize(2, 'entry', 'entries')).toBe('2 entries');
    expect(truncatePreview('short text')).toBe('short text');
    expect(truncatePreview('a'.repeat(200), 20)).toHaveLength(20);
    expect(truncatePreview('a'.repeat(200), 20).endsWith('…')).toBe(true);
    expect(ageLabel(0)).toBe('0 minutes ago');
    expect(ageLabel(61_000)).toBe('1 minute ago');
    expect(ageLabel(2 * 3_600_000)).toBe('2 hours ago');
    expect(ageLabel(3 * 86_400_000)).toBe('3 days ago');
  });
});
