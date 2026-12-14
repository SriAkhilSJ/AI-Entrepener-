/**
 * Deterministic grounding check for a Brain answer (BR3.6, BR3.7, NFR13.2, NFR13.3).
 *
 * Pure functions only:
 *   - every numeric token in a sentence must match measured metrics, carry a
 *     source reference, or sit inside an estimate that states a range;
 *   - a sentence with a hypothesis word is accepted only when labelled as a
 *     hypothesis;
 *   - a failing sentence is dropped (a safe rewrite); if no grounded sentence
 *     remains, the answer is refused with UNGROUNDED_ANSWER;
 *   - `measured=false` answers "not measured yet"; a metrics failure answers
 *     "temporarily unavailable" — never a number.
 */

export const GROUNDING_REFUSAL_CODE = 'UNGROUNDED_ANSWER' as const;

export const NOT_MEASURED_ANSWER =
  'Not measured yet. No metrics have been recorded for this period; record reach, clicks or sales first so the next answer can use measured figures.';

export const METRICS_UNAVAILABLE_ANSWER =
  'Metrics are temporarily unavailable. This answer is not presented as measured; try again in a moment.';

export type GroundingSource = {
  sourceId?: string;
  id?: string;
  url: string;
  title?: string;
  accessedAt?: string | Date;
};

export type GroundingMetricsView = {
  asOf?: string;
  measured: boolean;
  totals?: Record<string, unknown>;
  daily?: Array<Record<string, unknown>>;
};

export type GroundingMetrics =
  | GroundingMetricsView
  | { error: unknown }
  | { unavailable: true }
  | Error
  | null
  | undefined;

export type GroundingResult = {
  ok: boolean;
  rewritten: string;
  refused: boolean;
  reasons: string[];
};

const HYPOTHESIS_WORD =
  /\b(maybe|perhaps|possibly|could|might|imagine|what\s+if|guess|suppose)\b/i;
const HYPOTHESIS_LABEL = /\bhypothesis\b/i;
const ESTIMATE_WORD = /\bestimate(?:d|s)?\b/i;
const ASSUMPTION_WORD = /\b(assuming|assumption|assumptions|assumes|assumed|based on|given that)\b/i;
const RANGE =
  /(?:₹|\$|€|£)?\s*\d[\d,]*(?:\.\d+)?\s*%?\s*(?:-|–|—|\bto\b|\band\b)\s*(?:₹|\$|€|£)?\s*\d[\d,]*(?:\.\d+)?\s*%?/i;
const NUMBER = /(?<![A-Za-z0-9_])(\d[\d,]*(?:\.\d+)?)/g;

function splitSentences(answer: string): string[] {
  const sentences: string[] = [];
  for (const line of answer.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    for (const piece of trimmed.split(/(?<=[.!?])\s+/)) {
      const sentence = piece.trim();
      if (sentence !== '') sentences.push(sentence);
    }
  }
  return sentences;
}

function numbersIn(text: string): number[] {
  const values: number[] = [];
  NUMBER.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = NUMBER.exec(text)) !== null) {
    const raw = match[1];
    if (raw === undefined) continue;
    const value = Number(raw.replaceAll(',', ''));
    if (Number.isFinite(value)) values.push(value);
  }
  return values;
}

function collectMetricNumbers(metrics: GroundingMetricsView): Set<number> {
  const values = new Set<number>();
  const visit = (value: unknown): void => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      values.add(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
      return;
    }
    if (value !== null && typeof value === 'object') {
      for (const entry of Object.values(value as Record<string, unknown>)) visit(entry);
    }
  };
  visit(metrics.totals);
  visit(metrics.daily);
  return values;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasSourceReference(sentence: string, sources: GroundingSource[]): boolean {
  const haystack = sentence.toLowerCase();
  for (const source of sources) {
    if (typeof source.url === 'string' && source.url.trim() !== '') {
      const url = source.url.trim().toLowerCase();
      if (haystack.includes(url)) return true;
      try {
        const host = new URL(url).hostname.toLowerCase();
        if (host !== '' && haystack.includes(host)) return true;
      } catch {
        // Not a parseable URL; the literal substring check above still applies.
      }
    }
    for (const identifier of [source.sourceId, source.id]) {
      if (typeof identifier !== 'string' || identifier.trim() === '') continue;
      const pattern = new RegExp(
        `(^|[^A-Za-z0-9_-])${escapeRegex(identifier.trim())}([^A-Za-z0-9_-]|$)`,
        'i',
      );
      if (pattern.test(sentence)) return true;
    }
  }
  return false;
}

function classifyMetrics(metrics: GroundingMetrics):
  | { kind: 'measured'; values: Set<number> }
  | { kind: 'not_measured' }
  | { kind: 'unavailable' } {
  if (metrics === null || metrics === undefined) return { kind: 'unavailable' };
  if (metrics instanceof Error) return { kind: 'unavailable' };
  if (typeof metrics !== 'object') return { kind: 'unavailable' };
  if ('unavailable' in metrics && metrics.unavailable === true) return { kind: 'unavailable' };
  if ('error' in metrics) return { kind: 'unavailable' };
  if (!('measured' in metrics) || typeof metrics.measured !== 'boolean') {
    return { kind: 'unavailable' };
  }
  if (!metrics.measured) return { kind: 'not_measured' };
  return { kind: 'measured', values: collectMetricNumbers(metrics as GroundingMetricsView) };
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

/**
 * Checks an answer against the sources and metrics it may use.
 *
 * Returns `ok=false, refused=true` with `UNGROUNDED_ANSWER` in `reasons` when no
 * grounded sentence remains. A partially grounded answer is returned with its
 * failing sentences dropped.
 */
export function checkGrounding(
  answer: string,
  sources: GroundingSource[],
  metrics: GroundingMetrics,
): GroundingResult {
  const state = classifyMetrics(metrics);
  if (state.kind === 'not_measured') {
    return {
      ok: true,
      rewritten: NOT_MEASURED_ANSWER,
      refused: false,
      reasons: ['NOT_MEASURED'],
    };
  }
  if (state.kind === 'unavailable') {
    return {
      ok: true,
      rewritten: METRICS_UNAVAILABLE_ANSWER,
      refused: false,
      reasons: ['METRICS_UNAVAILABLE'],
    };
  }

  const sentences = splitSentences(answer);
  if (sentences.length === 0) {
    return {
      ok: false,
      rewritten: '',
      refused: true,
      reasons: [GROUNDING_REFUSAL_CODE],
    };
  }

  const kept: string[] = [];
  const reasons: string[] = [];

  for (const sentence of sentences) {
    const failures: string[] = [];
    const numeric = numbersIn(sentence);
    const carriesSource = hasSourceReference(sentence, sources);
    const saysEstimate = ESTIMATE_WORD.test(sentence);
    const hasRange = RANGE.test(sentence);
    const hasAssumption = ASSUMPTION_WORD.test(sentence);

    if (numeric.length > 0 && !carriesSource) {
      if (saysEstimate) {
        if (!hasRange) failures.push('ESTIMATE_MISSING_RANGE');
        if (!hasAssumption) failures.push('ESTIMATE_MISSING_ASSUMPTIONS');
      } else if (!numeric.every((value) => state.values.has(value))) {
        failures.push('UNSOURCED_NUMBER');
      }
    }

    if (HYPOTHESIS_WORD.test(sentence) && !HYPOTHESIS_LABEL.test(sentence)) {
      failures.push('UNLABELLED_HYPOTHESIS');
    }

    if (failures.length === 0) {
      kept.push(sentence);
    } else {
      reasons.push(...failures);
    }
  }

  if (kept.length === 0) {
    return {
      ok: false,
      rewritten: '',
      refused: true,
      reasons: unique([...reasons, GROUNDING_REFUSAL_CODE]),
    };
  }

  const rewritten = kept.join(' ');
  return {
    ok: true,
    rewritten,
    refused: false,
    reasons: unique(reasons),
  };
}
