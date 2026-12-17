/**
 * C7 MetricsPort — the typed metrics boundary U3 reads through.
 *
 * U2 does not yet ship the C7 reader, so U3 defines the contract shape here
 * and accepts an injected port. The default port answers `measured: false`
 * (honest "not measured yet" until U7 implements the reader). U3 never reads
 * InsightSnapshot, Publication, Sale or Ledger tables directly.
 */

import type { ProjectId } from '../db/tenancy';

export type MetricsFactKind =
  | 'impression'
  | 'reach'
  | 'click'
  | 'sale'
  | 'spend'
  | 'comment'
  | 'dm';

export type MetricsFact = {
  factId: string;
  projectId: ProjectId;
  kind: MetricsFactKind;
  occurredAt: string;
  payload: Record<string, unknown>;
};

export type MetricsRange = {
  from: string;
  to: string;
};

export type MetricsTotals = {
  impressions: number;
  reach: number;
  clicks: number;
  sales: number;
  revenueMinor: number;
};

export type MetricsDaily = {
  date: string;
  impressions: number;
  clicks: number;
  sales: number;
  revenueMinor: number;
};

export type MetricsView = {
  asOf: string;
  /** false = nothing recorded yet, never zero. */
  measured: boolean;
  totals: MetricsTotals;
  daily: MetricsDaily[];
};

/** C7 MetricsPort, exact shape. */
export interface MetricsPort {
  recordFact(fact: MetricsFact): Promise<void>;
  readMetrics(projectId: ProjectId, range: MetricsRange): Promise<MetricsView>;
}

export function emptyMetricsTotals(): MetricsTotals {
  return {
    impressions: 0,
    reach: 0,
    clicks: 0,
    sales: 0,
    revenueMinor: 0,
  };
}

/** The default port until U7 ships the real reader: nothing measured yet. */
export function unmeasuredMetricsPort(now: () => Date = () => new Date()): MetricsPort {
  return {
    async recordFact() {
      // no-op: U7 owns fact recording
    },
    async readMetrics() {
      return {
        asOf: now().toISOString(),
        measured: false,
        totals: emptyMetricsTotals(),
        daily: [],
      };
    },
  };
}
