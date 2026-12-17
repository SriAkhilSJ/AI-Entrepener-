import { HEALTH_TIMEOUT_MS } from './types';

let overrideMs: number | null = null;

/** Test seam for the /api/health hard timeout; kept out of the route's exports. */
export function setHealthTimeoutMsForTest(ms: number | null): void {
  overrideMs = ms;
}

export function healthTimeoutMs(): number {
  return overrideMs ?? HEALTH_TIMEOUT_MS;
}
