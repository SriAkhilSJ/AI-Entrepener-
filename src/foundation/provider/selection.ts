/**
 * Quality-first provider selection (BR2.12, W7).
 *
 * The configured order is walked, each provider's latest score is read, and a
 * score older than 30 days (or past its own expiresAt) is treated as unknown —
 * never as a stale winner. Among providers tied at the best available score the
 * cheapest that fits the caller's ceiling wins; a tie keeps configured order.
 * A lower-scoring provider is never silently chosen. If the best available
 * provider exceeds the ceiling the caller gets QUALITY_BELOW_TARGET.
 */

import { and, desc, eq } from 'drizzle-orm';

import type { Db } from '../db/client';
import {
  providerConfigs,
  qualityEvaluations,
  type Capability,
} from '../db/u2-schema';
import {
  ProviderError,
  type ProviderConfigEntry,
  type QualityEvidence,
  type QualityTarget,
} from './types';

const DAY_MS = 24 * 60 * 60 * 1000;
export const QUALITY_SCORE_MAX_AGE_MS = 30 * DAY_MS;
export const GOOD_QUALITY_FLOOR = 0.7;

export type QualityOverrideApproval =
  | boolean
  | {
      approved: boolean;
      approvalId?: string;
      contentHash?: string;
      approvedBy?: string;
      reason?: string;
      [key: string]: unknown;
    };

function overrideApproved(override: QualityOverrideApproval | null | undefined): boolean {
  if (override === true) return true;
  if (override && typeof override === 'object') return override.approved === true;
  return false;
}

function normalizeProvider(raw: unknown, index: number): ProviderConfigEntry {
  if (typeof raw === 'string') {
    return {
      provider: raw,
      model: raw,
      estimateMinor: 0,
      supportsHardLimit: true,
    };
  }
  if (raw === null || typeof raw !== 'object') {
    throw new ProviderError({
      code: 'NO_PROVIDER_CONFIGURED',
      message: `Provider entry ${index} is not a provider name or object.`,
      retryable: false,
    });
  }
  const entry = raw as Record<string, unknown>;
  const name = entry['provider'] ?? entry['name'] ?? entry['id'];
  if (typeof name !== 'string' || name.trim() === '') {
    throw new ProviderError({
      code: 'NO_PROVIDER_CONFIGURED',
      message: `Provider entry ${index} has no provider name.`,
      retryable: false,
    });
  }
  const rawEstimate = entry['estimateMinor'] ?? entry['estimate'] ?? entry['costMinor'] ?? 0;
  const estimate =
    typeof rawEstimate === 'number' && Number.isFinite(rawEstimate) && rawEstimate >= 0
      ? Math.trunc(rawEstimate)
      : 0;
  const model =
    typeof entry['model'] === 'string' && entry['model'].trim() !== ''
      ? entry['model']
      : name;
  return {
    provider: name,
    model,
    estimateMinor: estimate,
    ...(typeof entry['baseUrl'] === 'string' ? { baseUrl: entry['baseUrl'] } : {}),
    supportsHardLimit: entry['supportsHardLimit'] !== false,
  };
}

export type SelectionRequest = {
  projectId: string;
  capability: Capability;
  costCeilingMinor: number;
  qualityTarget?: QualityTarget;
  now?: Date;
  override?: QualityOverrideApproval | null;
};

export type Selection = {
  provider: string;
  model: string;
  estimateMinor: number;
  qualityEvidence: QualityEvidence;
  coldStart: boolean;
  config: ProviderConfigEntry;
};

type ScoredProvider = {
  entry: ProviderConfigEntry;
  index: number;
  score: number | null;
  basis: string | null;
  evaluatedAt: Date | null;
};

function freshScore(
  row: { score: number; basis: string; evaluatedAt: Date; expiresAt: Date } | undefined,
  now: Date,
): { score: number; basis: string; evaluatedAt: Date } | null {
  if (!row) return null;
  const evaluatedAt = row.evaluatedAt instanceof Date ? row.evaluatedAt : new Date(row.evaluatedAt);
  const expiresAt = row.expiresAt instanceof Date ? row.expiresAt : new Date(row.expiresAt);
  if (now.getTime() >= expiresAt.getTime()) return null;
  if (now.getTime() - evaluatedAt.getTime() > QUALITY_SCORE_MAX_AGE_MS) return null;
  return { score: row.score, basis: row.basis, evaluatedAt };
}

export async function choose(db: Db, request: SelectionRequest): Promise<Selection> {
  const now = request.now ?? new Date();
  const qualityTarget: QualityTarget = request.qualityTarget ?? 'best';
  if (!Number.isInteger(request.costCeilingMinor) || request.costCeilingMinor < 0) {
    throw new ProviderError({
      code: 'PROVIDER_REJECTED',
      message: 'costCeilingMinor must be a non-negative integer in paise.',
      retryable: false,
    });
  }

  const configRows = await db
    .select()
    .from(providerConfigs)
    .where(
      and(
        eq(providerConfigs.projectId, request.projectId),
        eq(providerConfigs.capability, request.capability),
      ),
    )
    .limit(1);
  const config = configRows[0];
  if (!config || !Array.isArray(config.providers) || config.providers.length === 0) {
    throw new ProviderError({
      code: 'NO_PROVIDER_CONFIGURED',
      message: `No provider is configured for ${request.capability}.`,
      retryable: false,
      capability: request.capability,
    });
  }

  const entries = config.providers.map((raw, index) => normalizeProvider(raw, index));

  const evaluationRows = await db
    .select()
    .from(qualityEvaluations)
    .where(eq(qualityEvaluations.capability, request.capability))
    .orderBy(desc(qualityEvaluations.evaluatedAt), desc(qualityEvaluations.evaluationId));

  const latestByProvider = new Map<string, (typeof evaluationRows)[number]>();
  for (const row of evaluationRows) {
    if (!latestByProvider.has(row.provider)) latestByProvider.set(row.provider, row);
  }

  const scored: ScoredProvider[] = entries.map((entry, index) => {
    const fresh = freshScore(latestByProvider.get(entry.provider), now);
    return {
      entry,
      index,
      score: fresh?.score ?? null,
      basis: fresh?.basis ?? null,
      evaluatedAt: fresh?.evaluatedAt ?? null,
    };
  });

  const fresh = scored.filter((candidate) => candidate.score !== null) as Array<
    ScoredProvider & { score: number; basis: string; evaluatedAt: Date }
  >;

  const coldEvidence = (): QualityEvidence => ({
    score: 0,
    basis: 'cold start — configured order',
    evaluatedAt: now.toISOString(),
  });

  const result = (candidate: ScoredProvider, coldStart: boolean): Selection => ({
    provider: candidate.entry.provider,
    model: candidate.entry.model,
    estimateMinor: candidate.entry.estimateMinor,
    qualityEvidence:
      !coldStart && candidate.score !== null && candidate.basis !== null && candidate.evaluatedAt !== null
        ? {
            score: candidate.score,
            basis: candidate.basis,
            evaluatedAt: candidate.evaluatedAt.toISOString(),
          }
        : coldEvidence(),
    coldStart,
    config: candidate.entry,
  });

  if (qualityTarget === 'good') {
    const candidates = fresh
      .filter((candidate) => candidate.score >= GOOD_QUALITY_FLOOR)
      .sort((a, b) => a.index - b.index);
    if (candidates.length === 0) {
      const bestAvailable = fresh.reduce<number | null>(
        (max, candidate) => (max === null || candidate.score > max ? candidate.score : max),
        null,
      );
      throw new ProviderError({
        code: 'QUALITY_BELOW_TARGET',
        message: 'No configured provider reaches the good quality floor.',
        retryable: false,
        provider: entries[0]?.provider,
        score: bestAvailable ?? 0,
        capability: request.capability,
      });
    }

    const candidate = candidates[0]!;
    const bestScore = fresh.reduce((max, entry) => (entry.score > max ? entry.score : max), 0);
    if (
      fresh.length > 0 &&
      candidate.score < bestScore &&
      !overrideApproved(request.override)
    ) {
      throw new ProviderError({
        code: 'QUALITY_OVERRIDE_REQUIRED',
        message: 'Choosing a lower-scoring provider needs an owner quality_override.',
        retryable: false,
        provider: candidate.entry.provider,
        bestScore,
        candidateScore: candidate.score,
        capability: request.capability,
      });
    }

    if (candidate.entry.estimateMinor > request.costCeilingMinor) {
      throw new ProviderError({
        code: 'QUALITY_BELOW_TARGET',
        message: 'The chosen provider estimate exceeds the cost ceiling; a lower scorer will not be substituted.',
        retryable: false,
        provider: candidate.entry.provider,
        score: candidate.score,
        capability: request.capability,
      });
    }

    return result(candidate, false);
  }

  if (fresh.length > 0) {
    const bestScore = fresh.reduce((max, candidate) => (candidate.score > max ? candidate.score : max), fresh[0]!.score);
    const tied = scored
      .filter((candidate) => candidate.score !== null && candidate.score === bestScore)
      .sort((a, b) => a.index - b.index);
    const fitting = tied.filter(
      (candidate) => candidate.entry.estimateMinor <= request.costCeilingMinor,
    );
    if (fitting.length === 0) {
      const first = tied[0]!;
      throw new ProviderError({
        code: 'QUALITY_BELOW_TARGET',
        message: 'The best available provider exceeds the cost ceiling; a lower scorer will not be substituted.',
        retryable: false,
        provider: first.entry.provider,
        score: bestScore,
        capability: request.capability,
      });
    }
    fitting.sort((a, b) => {
      const byCost = a.entry.estimateMinor - b.entry.estimateMinor;
      return byCost !== 0 ? byCost : a.index - b.index;
    });
    const chosen = fitting[0]!;
    // Tied candidates always have a fresh score by construction.
    return result(chosen, false);
  }

  // Cold start: all scores are unknown, so the configured order decides.
  const fittingInOrder = scored.filter(
    (candidate) => candidate.entry.estimateMinor <= request.costCeilingMinor,
  );
  if (fittingInOrder.length === 0) {
    const first = scored[0]!;
    throw new ProviderError({
      code: 'QUALITY_BELOW_TARGET',
      message: 'The configured provider estimate exceeds the cost ceiling.',
      retryable: false,
      provider: first.entry.provider,
      score: 0,
      capability: request.capability,
    });
  }
  return result(fittingInOrder[0]!, true);
}
