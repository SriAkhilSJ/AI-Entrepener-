/**
 * Route dependency seam for u3-brain.
 *
 * The production route uses U2's ProviderHub and the default unmeasured C7
 * MetricsPort. Tests inject stubbed hub/metrics here so no route test ever
 * makes a live provider call.
 */

import { createProviderHub, type ProviderHub } from '../provider/hub';
import type { Db } from '../db/client';
import { unmeasuredMetricsPort, type MetricsPort } from './metricsPort';

export type BrainRouteDeps = {
  hub?: ProviderHub;
  metricsPort?: MetricsPort;
  now?: () => Date;
};

let testDeps: BrainRouteDeps | null = null;

/** Test seam only: replace the route's hub/metrics/clock; pass null to reset. */
export function configureBrainDepsForTests(deps: BrainRouteDeps | null): void {
  testDeps = deps;
}

export function resolveBrainDeps(db: Db): {
  hub: ProviderHub;
  metricsPort: MetricsPort;
  now: () => Date;
} {
  const now = testDeps?.now ?? (() => new Date());
  return {
    hub: testDeps?.hub ?? createProviderHub({ db, now }),
    metricsPort: testDeps?.metricsPort ?? unmeasuredMetricsPort(now),
    now,
  };
}
