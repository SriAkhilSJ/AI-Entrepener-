import { describe, expect, it } from 'vitest';

import {
  checkGrounding,
  GROUNDING_REFUSAL_CODE,
  NOT_MEASURED_ANSWER,
  type GroundingMetrics,
  type GroundingSource,
} from '../../src/foundation/brain/grounding';

const SOURCES: GroundingSource[] = [
  {
    sourceId: 'src-1',
    url: 'https://example.org/freelance-report',
    title: 'Freelance Report',
    accessedAt: '2026-12-01T00:00:00.000Z',
  },
];

const MEASURED: GroundingMetrics = {
  asOf: '2026-12-10T00:00:00.000Z',
  measured: true,
  totals: { impressions: 1200, reach: 900, clicks: 12, sales: 2, revenueMinor: 19800 },
  daily: [{ date: '2026-12-09', impressions: 1200, clicks: 12, sales: 2, revenueMinor: 19800 }],
};

describe('grounding check', () => {
  it('passes a measured figure that comes from the metrics', () => {
    const result = checkGrounding('Your posts recorded 12 clicks this week.', SOURCES, MEASURED);
    expect(result.ok).toBe(true);
    expect(result.refused).toBe(false);
    expect(result.rewritten).toContain('12 clicks');
  });

  it('fails an unsourced number that is not in the metrics', () => {
    const result = checkGrounding('Revenue grew to 999 sales this week.', SOURCES, MEASURED);
    expect(result.ok).toBe(false);
    expect(result.refused).toBe(true);
    expect(result.reasons).toContain('UNSOURCED_NUMBER');
    expect(result.reasons).toContain(GROUNDING_REFUSAL_CODE);
  });

  it('passes a sourced fact and lets any number in that sentence stand on its source', () => {
    const result = checkGrounding(
      'The report says 42% of freelancers invoice weekly [src-1].',
      SOURCES,
      MEASURED,
    );
    expect(result.ok).toBe(true);
    expect(result.refused).toBe(false);
    expect(result.rewritten).toBe('The report says 42% of freelancers invoice weekly [src-1].');
  });

  it('passes an estimate that states a range', () => {
    const result = checkGrounding(
      'Estimate: expect a 10–20% lift, assuming three posts a week.',
      SOURCES,
      MEASURED,
    );
    expect(result.ok).toBe(true);
    expect(result.refused).toBe(false);
  });

  it('fails an estimate with a number but no range', () => {
    const result = checkGrounding('Estimate: expect 15 sales from this change.', SOURCES, MEASURED);
    expect(result.ok).toBe(false);
    expect(result.refused).toBe(true);
    expect(result.reasons).toContain('ESTIMATE_MISSING_RANGE');
  });

  it('fails an estimate with a range but no stated assumptions', () => {
    const result = checkGrounding(
      'Estimate: expect a 10-20% lift this month.',
      SOURCES,
      MEASURED,
    );
    expect(result.ok).toBe(false);
    expect(result.refused).toBe(true);
    expect(result.reasons).toContain('ESTIMATE_MISSING_ASSUMPTIONS');
  });

  it('fails an unlabelled hypothesis', () => {
    const result = checkGrounding('Maybe the audience will love this format.', SOURCES, MEASURED);
    expect(result.ok).toBe(false);
    expect(result.refused).toBe(true);
    expect(result.reasons).toContain('UNLABELLED_HYPOTHESIS');
  });

  it('passes a hypothesis that is labelled as one', () => {
    const result = checkGrounding(
      'Hypothesis: maybe the audience will love this format.',
      SOURCES,
      MEASURED,
    );
    expect(result.ok).toBe(true);
    expect(result.refused).toBe(false);
  });

  it('refuses an answer with no grounded sentence with UNGROUNDED_ANSWER', () => {
    const result = checkGrounding('We made 777 sales on day one.', [], MEASURED);
    expect(result.ok).toBe(false);
    expect(result.refused).toBe(true);
    expect(result.rewritten).toBe('');
    expect(result.reasons).toContain(GROUNDING_REFUSAL_CODE);
  });

  it('rewrites a mixed answer by dropping only the ungrounded sentence', () => {
    const result = checkGrounding(
      'Your posts recorded 12 clicks this week. Revenue grew to 999 sales this week.',
      SOURCES,
      MEASURED,
    );
    expect(result.ok).toBe(true);
    expect(result.refused).toBe(false);
    expect(result.rewritten).toBe('Your posts recorded 12 clicks this week.');
    expect(result.reasons).toContain('UNSOURCED_NUMBER');
  });

  it('answers "not measured yet" and never a number when measured is false', () => {
    const result = checkGrounding(
      'You have 999 clicks this week.',
      SOURCES,
      { measured: false, totals: { clicks: 999 } },
    );
    expect(result.ok).toBe(true);
    expect(result.refused).toBe(false);
    expect(result.rewritten).toBe(NOT_MEASURED_ANSWER);
    expect(result.rewritten.toLowerCase()).toContain('not measured yet');
    expect(result.rewritten).not.toMatch(/\d/);
    expect(result.reasons).toContain('NOT_MEASURED');
  });

  it('answers temporarily unavailable and never a number when the metrics call threw', () => {
    const thrown = new Error('metrics timed out');
    const result = checkGrounding('You have 999 clicks this week.', SOURCES, thrown);
    expect(result.ok).toBe(true);
    expect(result.refused).toBe(false);
    expect(result.rewritten.toLowerCase()).toContain('temporarily unavailable');
    expect(result.rewritten).not.toMatch(/\d/);
    expect(result.reasons).toContain('METRICS_UNAVAILABLE');

    const wrapped = checkGrounding('You have 12 clicks this week.', SOURCES, { error: thrown });
    expect(wrapped.rewritten).not.toMatch(/\d/);
    expect(wrapped.reasons).toContain('METRICS_UNAVAILABLE');
  });
});
