/**
 * Types for `ops.mjs` — a plain Node script, so it ships a hand-written declaration
 * rather than being compiled. The suite imports the same functions the CLI runs.
 */

export type StatusAuditEntry = {
  actor: string;
  action: string;
  subjectKind: string;
  subjectId: string;
  occurredAt: string;
};

export type StatusProject = {
  projectId: string;
  name: string;
  businessModel: string;
  autonomyMode: string;
  lifecycle: string;
  lifecycleReason: string;
  connection: { state: string; username: string } | null;
  audit: StatusAuditEntry[];
};

export type StatusCapLine = {
  scope: string;
  projectId: string | null;
  day: string | null;
  limitMinor: number;
  spentMinor: number;
  reservedMinor: number;
};

export type StatusOpenException = {
  projectId: string;
  operationRef: string;
  openedAt: string;
};

export type StatusProviderCall = {
  projectId: string;
  operationRef: string;
  provider: string;
  model: string | null;
  state: string;
  dispatchedAt: string;
  actualMinor: number | null;
  overageMinor: number | null;
  settledAt: string | null;
};

export type StatusCostLines = {
  caps: StatusCapLine[];
  openExceptions: StatusOpenException[];
  providerCalls: StatusProviderCall[];
};

export type StatusReport = {
  generatedAt: string;
  projects: StatusProject[];
  costLines: StatusCostLines;
};

export type QueryResult = { rows: Record<string, unknown>[] };
export type Query = (text: string) => Promise<QueryResult>;

export type QueryHandle = { query: Query; close?: () => Promise<unknown> };

export declare function statusReport(options: { query: Query; now?: Date }): Promise<StatusReport>;

export declare function renderReport(report: StatusReport): string[];

export declare function runStatus(options?: {
  argv?: string[];
  env?: Record<string, string | undefined>;
  createQuery?: () => QueryHandle | Promise<QueryHandle>;
  write?: (line: string) => void;
  writeErr?: (line: string) => void;
  now?: Date;
}): Promise<number>;

export declare function main(argv?: string[]): Promise<number>;
