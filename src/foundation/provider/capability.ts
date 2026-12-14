/**
 * Capability timeouts and the reservation window (BR2.10, C4).
 *
 * The hub computes expiresAt — the ledger has no capability knowledge:
 *   now + capabilityTimeout × (maxAttempts + 1) + 5 minutes
 * Video (600 s) with maxAttempts = 2 is 600 × 3 + 300 = 2100 s.
 */

import type { Capability } from '../db/u2-schema';

export const CAPABILITY_TIMEOUT_SECONDS: Record<Capability, number> = {
  reasoning: 120,
  copy: 120,
  image: 180,
  video: 600,
  search: 20,
  render: 300,
};

/** Maximum retries after the first attempt; every retry reuses the same operationRef. */
export const MAX_ATTEMPTS = 2;

/** The five-minute grace on top of the worst-case call sequence (BR2.10). */
export const RESERVATION_GRACE_SECONDS = 5 * 60;

export function capabilityTimeoutMs(capability: Capability): number {
  return CAPABILITY_TIMEOUT_SECONDS[capability] * 1_000;
}

export function computeWindowSeconds(
  capability: Capability,
  maxAttempts: number = MAX_ATTEMPTS,
): number {
  return CAPABILITY_TIMEOUT_SECONDS[capability] * (maxAttempts + 1) + RESERVATION_GRACE_SECONDS;
}

export function reservationWindowSeconds(capability: Capability): number {
  return computeWindowSeconds(capability, MAX_ATTEMPTS);
}

export function reservationWindowMs(capability: Capability): number {
  return reservationWindowSeconds(capability) * 1_000;
}

export function reservationExpiresAt(
  capability: Capability,
  now: Date | string | number = new Date(),
): Date {
  const at = now instanceof Date ? now : new Date(now);
  return new Date(at.getTime() + reservationWindowMs(capability));
}
