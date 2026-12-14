/**
 * The budget (u3-mind, plan Step 8; BR6.1, CO3–CO5).
 *
 * `budgetRefusal` is pure, so every branch is reachable: the estimate that would
 * pass today's cap, the estimate that would pass the lifetime cap, and the two
 * that fit. The boundary matters — one token over is a refusal, exactly at the cap
 * is not — because a cap that is off by its own rounding is not a cap.
 */

import { describe, expect, it } from 'vitest';
import { budgetRefusal, RUN_SENTENCES } from '../../src/foundation/mind/run';
import { ESTIMATE_TOKENS_PER_RUN } from '../../src/foundation/mind/drafts';
import { LIFETIME_CAP_PAISE, PAISE_PER_1000_TOKENS, dateKeyInIst, estimateCost } from '../../src/foundation/facts/fold';

const DAILY = 4_000;

describe('the daily cap', () => {
  it('refuses when this run’s own estimate would pass the cap, and names the cap', () => {
    const refusal = budgetRefusal({
      usedTokensToday: DAILY - ESTIMATE_TOKENS_PER_RUN + 1,
      dailyCap: DAILY,
      lifetimePaise: 0,
    });

    expect(refusal?.code).toBe('DAILY_CAP');
    expect(refusal?.sentence).toBe(RUN_SENTENCES.dailyCap(DAILY));
  });

  it('allows a run that lands exactly on the cap', () => {
    const refusal = budgetRefusal({
      usedTokensToday: DAILY - ESTIMATE_TOKENS_PER_RUN,
      dailyCap: DAILY,
      lifetimePaise: 0,
    });
    expect(refusal).toBeNull();
  });

  it('allows a fresh day', () => {
    expect(budgetRefusal({ usedTokensToday: 0, dailyCap: DAILY, lifetimePaise: 0 })).toBeNull();
  });

  it('honours a different estimate, so the check is one function not two', () => {
    const refused = budgetRefusal({ usedTokensToday: 3_000, dailyCap: DAILY, lifetimePaise: 0, estimateTokens: 1_500 });
    expect(refused?.code).toBe('DAILY_CAP');

    const allowed = budgetRefusal({ usedTokensToday: 3_000, dailyCap: DAILY, lifetimePaise: 0, estimateTokens: 500 });
    expect(allowed).toBeNull();
  });
});

describe('the lifetime cap', () => {
  it('refuses when the next run would carry the total past ₹500, and says so plainly', () => {
    const refusal = budgetRefusal({
      usedTokensToday: 0,
      dailyCap: 1_000_000,
      lifetimePaise: LIFETIME_CAP_PAISE - estimateCost(ESTIMATE_TOKENS_PER_RUN),
    });

    expect(refusal?.code).toBe('LIFETIME_CAP');
    expect(refusal?.sentence).toBe(RUN_SENTENCES.lifetimeCap);
    expect(refusal?.sentence).toContain('Rs 500');
  });

  it('allows the run that is one paisa of headroom short of that', () => {
    const refusal = budgetRefusal({
      usedTokensToday: 0,
      dailyCap: 1_000_000,
      lifetimePaise: LIFETIME_CAP_PAISE - estimateCost(ESTIMATE_TOKENS_PER_RUN) - 1,
    });
    expect(refusal).toBeNull();
  });

  it('is ₹500, at the per-thousand rate the estimate uses', () => {
    expect(LIFETIME_CAP_PAISE).toBe(50_000);
    expect(PAISE_PER_1000_TOKENS).toBe(25);
    expect(estimateCost(1_000)).toBe(25);
    expect(estimateCost(0)).toBe(0);
    expect(estimateCost(ESTIMATE_TOKENS_PER_RUN)).toBe(50);
  });

  it('checks the daily cap first, so the sentence names the nearer limit', () => {
    const refusal = budgetRefusal({
      usedTokensToday: DAILY,
      dailyCap: DAILY,
      lifetimePaise: LIFETIME_CAP_PAISE,
    });
    expect(refusal?.code).toBe('DAILY_CAP');
  });
});

describe('the IST day and month', () => {
  it('puts 18:40 UTC on the next IST day', () => {
    expect(dateKeyInIst(new Date('2026-12-10T18:40:00.000Z'), 'day')).toBe('2026-12-11');
    expect(dateKeyInIst(new Date('2026-12-10T18:20:00.000Z'), 'day')).toBe('2026-12-10');
  });

  it('keys the month the same way', () => {
    expect(dateKeyInIst(new Date('2026-12-31T19:00:00.000Z'), 'month')).toBe('2027-01');
    expect(dateKeyInIst(new Date('2026-12-10T09:00:00.000Z'), 'month')).toBe('2026-12');
  });
});
