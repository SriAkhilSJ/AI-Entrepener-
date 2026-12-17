/** Safe U8 Console view DTOs. No raw unit rows, secrets, tokens or customer PII. */

export type SectionResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      failedSection: string;
      message: string;
      retained?: boolean;
      lastUpdated?: string;
    };

export type CampaignRoiView = {
  available: boolean;
  rows: Array<{
    campaignId: string;
    name: string;
    revenueMinor: number;
    spendMinor: number;
    roi: number | null;
    unprofitable: boolean;
    attributionFacts: string[];
  }>;
};

export type ConnectionDisplayView = {
  state: 'connected' | 'not_connected' | 'reconnecting' | 'reconnect_failed' | 'token_expiring';
  banner: boolean;
  message: string;
  providerAccountId: string | null;
  username: string | null;
  tokenExpiry: null;
};

export type BudgetView = {
  portfolio: { limitMinor: number; spentMinor: number; reservedMinor: number; remainingMinor: number };
  daily: Array<{
    projectId: string;
    limitMinor: number;
    spentMinor: number;
    reservedMinor: number;
    remainingMinor: number;
  }>;
  pendingOverCap: Array<{
    authorizationId: string;
    owner: 'Owner';
    amountMinor: number;
    reason: string;
    operationRef: string;
    capKind: string;
    issuedAt: string;
    expiresAt: string | null;
    state: 'Active' | 'Consumed' | 'Expired';
  }>;
  asOf: string;
};

export type ProjectRowView = {
  projectId: string;
  name: string;
  niche: string;
  businessModel: string;
  lifecycle: string;
  lifecycleReason: string;
  autonomyMode: string;
  createdAt: string;
  connected: boolean;
  instagramUsername: string | null;
  followers: number | null;
  revenueMinor: number | null;
  growthPercent: number | null;
  sparkline: number[];
};

export type PortfolioView = {
  ownerName: string;
  dateLabel: string;
  projects: ProjectRowView[];
  summary: {
    monthRevenueMinor: number | null;
    lifetimeRevenueMinor: number | null;
    commissionsMinor: number | null;
    expensesMinor: number | null;
    profitMinor: number | null;
    moneyAvailable: boolean;
    activeCount: number | null;
    totalLeads: number | null;
  };
  signal: {
    reach: number | null;
    measured: boolean;
    weakestGate: { gate: string; numbers: Record<string, unknown> } | null;
    weakestGateSource: string;
    waitingCount: number | null;
  };
  charts: {
    revenue30d: number[];
    projectShare: Array<{ projectId: string; name: string; sharePercent: number }>;
  };
  campaignRoi: CampaignRoiView;
  /** Null when the caps read failed or no project exists to read caps for; never fabricated defaults. */
  budget: BudgetView | null;
  today: Array<{ action: string; occurredAt: string }>;
  upcoming: { waitingCount: number | null; pendingOverCapCount: number | null };
  sections: Record<string, SectionResult<unknown>>;
};

export type ApprovalCardView = {
  itemId: string;
  projectId: string;
  projectName: string;
  kind: string;
  subjectId: string;
  version: number;
  contentHash: string;
  state: string;
  held: boolean;
  preview: Record<string, unknown>;
  ageMs: number;
  createdAt: string;
  updatedAt: string;
  connectionState: string | null;
  pattern: { pattern: string; patternKey: string; confidence: string; outcome: string | null } | null;
};

export type ApprovalsView = {
  items: ApprovalCardView[];
  nextCursor: string | null;
  banners: { heldProjects: string[]; disconnectedProjects: string[] };
  empty: boolean;
  emptyMessage: string;
  sections: Record<string, SectionResult<unknown>>;
};

export type SalesPanelView = {
  available: boolean;
  confirmedRevenueMinor: number;
  confirmedCommissionsMinor: number;
  estimatedCommissionsMinor: number;
  confirmedExpensesMinor: number;
  profitMinor: number;
  roi: number | null;
  sales: Array<{
    saleId: string;
    listingId: string;
    amountMinor: number;
    currency: string;
    state: string;
    delivery: { state: string; expiresAt: string; downloadCount: number; maxDownloads: number } | null;
  }>;
  listings: Array<{
    listingId: string;
    title: string;
    priceMinor: number;
    currency: string;
    state: string;
    checkoutPath: string;
    whatBuyerReceives: string;
  }>;
  refunds: Array<{
    refundId: string;
    saleId: string;
    amountMinor: number;
    state: string;
    failureCode?: string;
    manualResolveRequired: boolean;
  }>;
  commissionSummary: {
    confirmedMinor: number;
    estimateMinor: number;
    confirmedCount: number;
    estimateCount: number;
  };
  contentDeals: Array<{
    dealId: string;
    title: string;
    clientRef: string;
    deliverables: Array<{ name: string; approvalState: string }>;
    state: string;
    paymentConfirmed: boolean;
    paymentConfirmedAt: string | null;
    amountMinor: number;
    currency: string;
  }>;
  retentionPolicies: Array<{ dataType: string; retentionDays: number; action: string; active: boolean }>;
  privacyRequests: Array<{
    requestId: string;
    kind: string;
    format: string | null;
    state: string;
    requestedAt: string;
    completedAt: string | null;
    errorCode: string | null;
  }>;
};

export type LearningPanelView = {
  available: boolean;
  message: string;
  analyses: Array<{
    analysisId: string;
    weekKey: string;
    state: string;
    weakestGate: string | null;
    patternSummary: string | null;
    ownerInputRequired: boolean;
    ownerQuestion: string | null;
  }>;
  playbook: Array<{
    entryId: string;
    pattern: string;
    patternKey: string;
    confidence: string;
    state: string;
    evidenceCount: number;
  }>;
  experiments: Array<{
    experimentId: string;
    hypothesis: string;
    gate: string;
    status: string;
    targetValue: number;
    resultValue: number | null;
  }>;
  planChanges: Array<{
    planChangeId: string;
    scope: string;
    current: string;
    proposed: string;
    attempt: number;
    state: string;
    reviewItemId: string;
  }>;
  openOwnerQuestion: { analysisId: string; question: string } | null;
};

export type ProjectView = {
  project: {
    projectId: string;
    name: string;
    niche: string;
    businessModel: string;
    lifecycle: string;
    lifecycleReason: string;
    autonomyMode: string;
    createdAt: string;
  };
  connection: SectionResult<ConnectionDisplayView>;
  budget: SectionResult<BudgetView>;
  providers: SectionResult<unknown>;
  brain: SectionResult<{
    reports: Array<{ reportId: string; niche: string; status: string; createdAt: string }>;
    strategy: { strategyId: string; niche: string; angle: string; offer: unknown } | null;
    latestDecision: {
      decisionId: string;
      objective: string;
      hypothesis: string;
      evidence: unknown[];
      expected: string;
      actual: string | null;
      evaluation: string | null;
      next: string | null;
      proposedChange: unknown;
    } | null;
  }>;
  queue: SectionResult<
    Array<{
      itemId: string;
      kind: string;
      state: string;
      version: number;
      contentHash: string;
      captionPreview: string;
      ageMs: number;
      preview: Record<string, unknown>;
    }>
  >;
  sales: SectionResult<SalesPanelView>;
  learning: SectionResult<LearningPanelView>;
  activity: SectionResult<Array<{ action: string; occurredAt: string; subjectKind: string }>>;
  sections: Record<string, SectionResult<unknown>>;
};

export type StudioItemView = {
  contentItemId: string;
  format: string;
  status: string;
  captionPreview: string;
  objective: string;
  reviewItemId: string | null;
  reviewState: string | null;
  renderStatus: string | null;
  failureReason: string | null;
  evaluation: { passed: boolean; quality: number; failureReasons: string[] } | null;
  openHref: string | null;
  /** Owner-authenticated preview URL for rendered reel video (null otherwise). */
  previewUrl: string | null;
  /** Safe summary of a persisted structured Reel plan. */
  reel: {
    hook: string;
    durationSec: number;
    scenes: number;
    disclosure: string | null;
  } | null;
};

export type StudioView = {
  project: { projectId: string; name: string; lifecycle: string };
  items: StudioItemView[];
  lastRunStatus: string | null;
  lastReelJob: { jobId: string; status: string; lastError: string | null } | null;
  canRun: boolean;
  banners: { paused: boolean; disconnected: boolean };
  sections: Record<string, SectionResult<unknown>>;
};

export type BrainSignal = {
  key: 'market' | 'content' | 'offer' | 'budget';
  label: string;
  value: string;
  measured: boolean;
  inputs: string;
  formula: string;
  window: string;
  source: string;
};

export type BrainView = {
  project: { projectId: string; name: string; niche: string; lifecycle: string };
  reports: Array<{ reportId: string; niche: string; status: string; createdAt: string }>;
  strategy: { strategyId: string; niche: string; angle: string; offer: unknown } | null;
  decisions: Array<{
    decisionId: string;
    objective: string;
    hypothesis: string;
    evidence: unknown[];
    expected: string;
    actual: string | null;
    evaluation: string | null;
    next: string | null;
    proposedChange: unknown;
  }>;
  latestDecision: BrainView['decisions'][number] | null;
  playbook: Array<{
    entryId: string;
    pattern: string;
    patternKey: string;
    confidence: string;
    state: string;
    evidence: Array<{ observed: string; expected: string; outcome: string | null }>;
  }>;
  signals: BrainSignal[];
  budget: SectionResult<BudgetView>;
  canPreparePlanChange: boolean;
  canPrepareReason: string | null;
  sections: Record<string, SectionResult<unknown>>;
};

export type SettingsView = {
  owner: { ownerId: string; email: string } | null;
  projects: Array<{
    projectId: string;
    name: string;
    niche: string;
    lifecycle: string;
    autonomyMode: string;
    businessModel: string;
  }>;
  caps: SectionResult<Array<{ projectId: string; budget: BudgetView }>>;
  providers: SectionResult<
    Array<{
      projectId: string;
      groups: Array<{
        capability: string;
        current: { provider: string; model: string; estimateMinor: number } | null;
        entries: Array<{ provider: string; model: string; estimateMinor: number }>;
        evaluations: Array<{ provider: string; score: number; basis: string; fresh: boolean }>;
      }>;
    }>
  >;
  instagram: SectionResult<Array<{ projectId: string; display: ConnectionDisplayView }>>;
  data: SectionResult<
    Array<{
      projectId: string;
      retentionPolicies: Array<{ dataType: string; retentionDays: number; action: string }>;
      privacyRequests: Array<{ requestId: string; kind: string; format: string | null; state: string }>;
    }>
  >;
  security: { email: string | null; sessionPolicy: string; rateLimitPolicy: string; auditNote: string };
  sections: Record<string, SectionResult<unknown>>;
};
