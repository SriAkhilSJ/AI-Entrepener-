/**
 * Typed provider boundary (C4, NFR8.1).
 *
 * Provider keys are never part of a `ProviderCallRequest`; they travel only in
 * the call context so the HTTP client can put them in the Authorization header.
 */

import type { Capability } from '../db/u2-schema';

export type QualityTarget = 'best' | 'good';

export type QualityEvidence = {
  score: number;
  basis: string;
  evaluatedAt: string;
};

export type ProviderUsage = {
  inputTokens?: number;
  outputTokens?: number;
  units?: number;
  [key: string]: unknown;
};

export type HardLimit = {
  budgetMinor: number;
  maxTokens?: number;
  maxSeconds?: number;
  maxImages?: number;
  maxUnits?: number;
};

export type ProviderConfigEntry = {
  provider: string;
  model: string;
  estimateMinor: number;
  baseUrl?: string;
  supportsHardLimit: boolean;
};

export type ProviderCallRequest = {
  projectId: string;
  capability: Capability;
  operationRef: string;
  provider: string;
  model: string;
  input: unknown;
  qualityEvidence: QualityEvidence;
  hardLimit: HardLimit;
};

export type ProviderCallContext = {
  /** The decrypted key, held for the length of one call and never logged. */
  apiKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export type ProviderCallResult = {
  provider?: string;
  model?: string;
  output: unknown;
  costActualMinor: number;
  usage?: ProviderUsage;
  providerRef?: string;
};

export interface ProviderClient {
  readonly provider: string;
  readonly supportsHardLimit: boolean;
  call(request: ProviderCallRequest, context: ProviderCallContext): Promise<ProviderCallResult>;
}

export type ProviderErrorCode =
  | 'PROVIDER_UNAVAILABLE'
  | 'CAP_REACHED'
  | 'QUALITY_BELOW_TARGET'
  | 'QUALITY_OVERRIDE_REQUIRED'
  | 'RESERVATION_REQUIRED'
  | 'RESERVATION_CLOSED'
  | 'MONEY_EXCEPTION_OPEN'
  | 'COST_CEILING_NOT_SUPPORTED'
  | 'OVERAGE_UNACKNOWLEDGED'
  | 'PROVIDER_HOST_NOT_ALLOWED'
  | 'PROVIDER_REJECTED'
  | 'PROVIDER_CONFIRMED_NO_CHARGE'
  | 'COST_UNREADABLE'
  | 'NO_PROVIDER_CONFIGURED'
  | 'CONFIRMATION_STALE';

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly retryable: boolean;
  readonly provider?: string;
  readonly score?: number;
  readonly bestScore?: number;
  readonly candidateScore?: number;
  readonly capability?: Capability;
  readonly preSend?: boolean;
  readonly confirmedNoCharge?: boolean;
  readonly providerCode?: string;

  constructor(details: {
    code: ProviderErrorCode;
    message?: string;
    retryable?: boolean;
    provider?: string;
    score?: number;
    bestScore?: number;
    candidateScore?: number;
    capability?: Capability;
    preSend?: boolean;
    confirmedNoCharge?: boolean;
    providerCode?: string;
  }) {
    super(details.message ?? details.code);
    this.name = 'ProviderError';
    this.code = details.code;
    this.retryable = details.retryable ?? false;
    this.provider = details.provider;
    this.score = details.score;
    this.bestScore = details.bestScore;
    this.candidateScore = details.candidateScore;
    this.capability = details.capability;
    this.preSend = details.preSend;
    this.confirmedNoCharge = details.confirmedNoCharge;
    this.providerCode = details.providerCode;
  }
}
