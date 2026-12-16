/**
 * Deterministic pure helpers for U7 Learning (BR7.3, BR7.4, BR7.5, BR7.8,
 * BR7.9). No model text, no network, no unit imports: numbers and sentences are
 * derived only from recorded facts and evidence.
 */

import type {
  LearningConfidence,
  LearningEvidenceOutcome,
  LearningGate,
  LearningGateNumbers,
  LearningPatternKind,
  LearningPlanScope,
  LearningPlanState,
} from '../db/u7-schema';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export type FactLike = {
  kind: string;
  payload: Record<string, unknown> | null | undefined;
};

function numericValue(payload: Record<string, unknown> | null | undefined): number | null {
  if (!payload) return null;
  const value = payload['value'];
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
  return null;
}

/**
 * ISO week key `YYYY-Www` of the instant in IST (UTC+05:30). Example:
 * 2026-12-10T09:00:00+05:30 -> 2026-W50.
 */
export function weekKeyFor(now: Date): string {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const target = new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()),
  );
  const dayNumber = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNumber + 3);
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  const firstDayNumber = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNumber + 3);
  const week = 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * DAY_MS));
  return `${target.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** The C7 default rolling 7-day window: [windowStart, windowEnd) = [now-7d, now). */
export function rollingWindow(now: Date): { windowStart: Date; windowEnd: Date } {
  return {
    windowStart: new Date(now.getTime() - 7 * DAY_MS),
    windowEnd: new Date(now.getTime()),
  };
}

export function gateNumbersFromFacts(facts: readonly FactLike[]): LearningGateNumbers {
  let reach = 0;
  let engagement = 0;
  let clicks = 0;
  let sales = 0;
  for (const fact of facts) {
    const value = numericValue(fact.payload);
    switch (fact.kind) {
      case 'reach':
        reach += value ?? 1;
        break;
      case 'comment':
      case 'dm':
        engagement += value ?? 1;
        break;
      case 'click':
        clicks += value ?? 1;
        break;
      case 'sale':
        sales += 1;
        break;
      default:
        break;
    }
  }
  return buildGateNumbers(reach, engagement, clicks, sales, facts.length);
}

export function buildGateNumbers(
  reach: number,
  engagement: number,
  clicks: number,
  sales: number,
  factsUsed: number,
): LearningGateNumbers {
  return {
    reach,
    engagement,
    clicks,
    sales,
    rates: {
      engagement: reach > 0 ? engagement / reach : 0,
      clicks: engagement > 0 ? clicks / engagement : 0,
      sales: clicks > 0 ? sales / clicks : 0,
    },
    factsUsed,
  };
}

/** Parses a stored `gate_numbers` JSON object back into the typed shape. */
export function extractGateNumbers(raw: Record<string, unknown> | null | undefined): LearningGateNumbers {
  const record = raw ?? {};
  const rawRates = record['rates'];
  const rates =
    rawRates !== null && typeof rawRates === 'object' && !Array.isArray(rawRates)
      ? (rawRates as Record<string, unknown>)
      : {};
  const num = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return {
    reach: num(record['reach']),
    engagement: num(record['engagement']),
    clicks: num(record['clicks']),
    sales: num(record['sales']),
    rates: {
      engagement: num(rates['engagement']),
      clicks: num(rates['clicks']),
      sales: num(rates['sales']),
    },
    factsUsed: num(record['factsUsed']),
  };
}

export function revenueMinorFromFacts(facts: readonly FactLike[]): number {
  let total = 0;
  for (const fact of facts) {
    if (fact.kind !== 'sale' || !fact.payload) continue;
    const revenue = fact.payload['revenueMinor'];
    const amount = fact.payload['amountMinor'];
    if (typeof revenue === 'number' && Number.isSafeInteger(revenue)) total += revenue;
    else if (typeof amount === 'number' && Number.isSafeInteger(amount)) total += amount;
  }
  return total;
}

/**
 * The weakest gate: smallest rate among conversion gates with a positive
 * denominator, ties resolved engagement -> clicks -> sales; else `reach`.
 */
export function weakestGate(gateNumbers: LearningGateNumbers): LearningGate {
  const candidates: Array<{ gate: LearningGate; rate: number; denominator: number }> = [
    {
      gate: 'engagement',
      rate: gateNumbers.rates.engagement,
      denominator: gateNumbers.reach,
    },
    {
      gate: 'clicks',
      rate: gateNumbers.rates.clicks,
      denominator: gateNumbers.engagement,
    },
    {
      gate: 'sales',
      rate: gateNumbers.rates.sales,
      denominator: gateNumbers.clicks,
    },
  ];
  let best: { gate: LearningGate; rate: number } | null = null;
  for (const candidate of candidates) {
    if (candidate.denominator <= 0) continue;
    if (best === null || candidate.rate < best.rate) {
      best = { gate: candidate.gate, rate: candidate.rate };
    }
  }
  return best === null ? 'reach' : best.gate;
}

/** The experiment gate value: reach count for reach, matching conversion rate otherwise. */
export function experimentGateValue(gate: LearningGate, gateNumbers: LearningGateNumbers): number {
  if (gate === 'reach') return gateNumbers.reach;
  return gateNumbers.rates[gate];
}

/** Usable gate data: at least one fact and (for conversion gates) a positive denominator. */
export function isGateUsable(gate: LearningGate, gateNumbers: LearningGateNumbers): boolean {
  if (gateNumbers.factsUsed <= 0) return false;
  if (gate === 'reach') return true;
  if (gate === 'engagement') return gateNumbers.reach > 0;
  if (gate === 'clicks') return gateNumbers.engagement > 0;
  return gateNumbers.clicks > 0;
}

/** target = baseline > 0 ? baseline * 1.2 : (gate === 'reach' ? 1 : 0.01). */
export function targetValue(gate: LearningGate, baseline: number): number {
  return baseline > 0 ? baseline * 1.2 : gate === 'reach' ? 1 : 0.01;
}

/** One change per failure: offer -> format -> angle -> offer; niche -> offer. */
export function nextPivotScope(scope: LearningPlanScope): LearningPlanScope {
  switch (scope) {
    case 'offer':
      return 'format';
    case 'format':
      return 'angle';
    case 'angle':
      return 'offer';
    case 'niche':
      return 'offer';
  }
}

export type PatternEvidenceOutcome = {
  outcome: LearningEvidenceOutcome | null;
};

/**
 * Deterministic confidence over the full evidence rows: S = improved count,
 * N = worse count, net = S - N; high when net >= 2, medium when net === 1,
 * low when net <= 0. Neutral/null outcomes do not change net.
 */
export function confidenceFromEvidence(evidence: readonly PatternEvidenceOutcome[]): LearningConfidence {
  let supportive = 0;
  let negative = 0;
  for (const item of evidence) {
    if (item.outcome === 'improved') supportive += 1;
    else if (item.outcome === 'worse') negative += 1;
  }
  const net = supportive - negative;
  if (net >= 2) return 'high';
  if (net === 1) return 'medium';
  return 'low';
}

export function weakGatePatternKey(gate: LearningGate): string {
  return `weak-gate:${gate}`;
}

export function pivotPatternKey(scope: LearningPlanScope, gate: LearningGate): string {
  return `pivot:${scope}:${gate}`;
}

export function weakGatePatternKind(): LearningPatternKind {
  return 'weak_gate';
}

export function weakGatePatternText(gate: LearningGate): string {
  return `Weakest gate is ${gate}; focus one change on improving it.`;
}

export function buildPatternSummary(
  gate: LearningGate,
  patternKey: string,
  pattern: string,
): string {
  return `Weakest gate is ${gate}. Pattern ${patternKey}: ${pattern}`;
}

export function pivotProposalText(input: {
  nextScope: LearningPlanScope;
  failedScope: LearningPlanScope;
  weakestGate: LearningGate;
  resultValue: number;
  targetValue: number;
}): string {
  return `Change ${input.nextScope} after the ${input.failedScope} change missed its target: weakest gate ${input.weakestGate} measured ${input.resultValue} against target ${input.targetValue}.`;
}

export function ownerQuestionText(gate: LearningGate): string {
  return `Three changes did not improve the weakest gate (${gate}). What should change next?`;
}

export type PlanStreakItem = { state: LearningPlanState; createdAt: string };

/**
 * Counts consecutive Failed PlanChanges since the last Succeeded PlanChange or
 * owner answer (owner answer resets the streak for the next proposal).
 */
export function consecutiveFailedStreak(
  plans: readonly PlanStreakItem[],
  lastOwnerAnswerAt: Date | null,
): number {
  const ordered = [...plans].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  let streak = 0;
  for (const plan of ordered) {
    if (lastOwnerAnswerAt !== null) {
      const createdAt = Date.parse(plan.createdAt);
      if (!Number.isNaN(createdAt) && createdAt <= lastOwnerAnswerAt.getTime()) {
        streak = 0;
        continue;
      }
    }
    if (plan.state === 'Succeeded') streak = 0;
    else if (plan.state === 'Failed') streak += 1;
  }
  return streak;
}
