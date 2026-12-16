/**
 * Stable alert keys, closed issue bodies and deduped open/update/resolve.
 *
 * Key shape: `ops:<category>:<environment>[:<discriminator>]`.
 * Issue title: `[ops-alert] <category> <environment> <discriminator>`.
 * Labels: `ops-alert` + category. Body carries only closed fields.
 * Opening an incident once appends one `ops.alert_opened` audit; repeated
 * failures update the same issue with no second audit; resolution closes it
 * and appends one `ops.alert_resolved`.
 */

import { opsAlertAudit } from './audit';
import { emitOpsLog } from './log';
import { opsError } from './errors';
import {
  OPS_ALERT_CATEGORIES,
  OPS_ERROR_CODES,
  OpsError,
  type AuditSink,
  type OpsAlertCategory,
  type OpsAuditEntry,
  type OpsErrorCode,
  type OpsLogger,
} from './types';

const OPS_ERROR_MESSAGES_SET = new Set<string>(OPS_ERROR_CODES);

export type OpsEnvironment = Record<string, string | undefined>;

export function opsEnvironment(env: OpsEnvironment = process.env): string {
  const raw = env['OPS_ENVIRONMENT'];
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (value === '') return 'production';
  return /^[A-Za-z0-9_-]{1,40}$/.test(value) ? value : 'production';
}

function assertCategory(category: unknown): OpsAlertCategory {
  if (
    typeof category !== 'string' ||
    !(OPS_ALERT_CATEGORIES as readonly string[]).includes(category)
  ) {
    throw opsError('INVALID_INPUT', 'category');
  }
  return category as OpsAlertCategory;
}

function assertDiscriminator(discriminator: unknown): string | undefined {
  if (discriminator === undefined || discriminator === null) return undefined;
  if (typeof discriminator !== 'string' || !/^[A-Za-z0-9._-]{1,120}$/.test(discriminator)) {
    throw opsError('INVALID_INPUT', 'discriminator');
  }
  return discriminator;
}

export function alertKey(
  category: OpsAlertCategory,
  environment: string,
  discriminator?: string,
): string {
  const safeCategory = assertCategory(category);
  if (typeof environment !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(environment)) {
    throw opsError('INVALID_INPUT', 'environment');
  }
  const safeDiscriminator = assertDiscriminator(discriminator);
  return safeDiscriminator === undefined
    ? `ops:${safeCategory}:${environment}`
    : `ops:${safeCategory}:${environment}:${safeDiscriminator}`;
}

export type ParsedAlertKey = {
  key: string;
  category: OpsAlertCategory;
  environment: string;
  discriminator?: string;
};

export function parseAlertKey(key: string): ParsedAlertKey {
  if (typeof key !== 'string') throw opsError('INVALID_INPUT', 'key');
  const parts = key.split(':');
  if (parts.length !== 3 && parts.length !== 4) throw opsError('INVALID_INPUT', 'key');
  if (parts[0] !== 'ops') throw opsError('INVALID_INPUT', 'key');
  const category = assertCategory(parts[1]);
  const environment = parts[2] ?? '';
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(environment)) throw opsError('INVALID_INPUT', 'environment');
  const discriminator = parts.length === 4 ? assertDiscriminator(parts[3]) : undefined;
  return discriminator === undefined
    ? { key, category, environment }
    : { key, category, environment, discriminator };
}

export function issueTitle(key: string): string {
  const parsed = parseAlertKey(key);
  const tail = parsed.discriminator ? ` ${parsed.discriminator}` : '';
  return `[ops-alert] ${parsed.category} ${parsed.environment}${tail}`;
}

export function labelsFor(category: OpsAlertCategory): string[] {
  return ['ops-alert', assertCategory(category)];
}

export type OpsIssue = {
  id: string | number;
  number?: number;
  title: string;
  state: 'open' | 'closed';
  labels: string[];
  body?: string;
};

export type OpsIssueInput = {
  title: string;
  body: string;
  labels: string[];
};

export type OpsIssueUpdate = {
  title?: string;
  body?: string;
  labels?: string[];
  state?: 'open' | 'closed';
};

export type AlertIncident = {
  key: string;
  category: OpsAlertCategory;
  environment: string;
  snapshotId?: string;
  day?: string;
  time?: string;
  errorCode?: string;
};

export type AlertDeps = {
  listIssues: () => Promise<OpsIssue[]>;
  createIssue: (input: OpsIssueInput) => Promise<OpsIssue>;
  updateIssue: (issue: OpsIssue, input: OpsIssueUpdate) => Promise<OpsIssue | void>;
  closeIssue: (issue: OpsIssue) => Promise<void>;
  audit?: AuditSink;
  log?: OpsLogger;
  snapshots?: unknown;
};

export function opsAlertBody(incident: AlertIncident): string {
  const lines = [
    `category: ${incident.category}`,
    `environment: ${incident.environment}`,
  ];
  if (incident.snapshotId !== undefined) lines.push(`snapshotId: ${incident.snapshotId}`);
  if (incident.day !== undefined) lines.push(`day: ${incident.day}`);
  if (incident.time !== undefined) lines.push(`time: ${incident.time}`);
  if (incident.errorCode !== undefined) lines.push(`errorCode: ${incident.errorCode}`);
  return lines.join('\n');
}

async function githubCall<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof OpsError) throw error;
    throw opsError('STORAGE_FAILED', 'githubIssue');
  }
}

async function appendAuditEntry(audit: AuditSink | undefined, entry: OpsAuditEntry): Promise<void> {
  if (!audit) return;
  try {
    await audit.append(entry);
  } catch (error) {
    if (error instanceof OpsError && error.code === 'AUDIT_FAILED') throw error;
    throw opsError('AUDIT_FAILED');
  }
}

function asIncidentForResolve(incident: AlertIncident): AlertIncident {
  return {
    key: incident.key,
    category: incident.category,
    environment: incident.environment,
    ...(incident.snapshotId !== undefined ? { snapshotId: incident.snapshotId } : {}),
  };
}

export type ClaimResult = { issue: OpsIssue; key: string; opened: boolean };

/**
 * Creates or updates the single deduped issue for an incident. A first open
 * appends one `ops.alert_opened` audit and log; repeating the same key updates
 * the existing issue without a second audit or issue.
 */
export async function claimIssue(deps: AlertDeps, incident: AlertIncident): Promise<ClaimResult> {
  assertCategory(incident.category);
  const title = issueTitle(incident.key);
  const body = opsAlertBody(incident);
  const labels = labelsFor(incident.category);

  const issues = await githubCall(deps.listIssues);
  if (!Array.isArray(issues)) throw opsError('STORAGE_FAILED', 'githubIssue');
  const matching = issues.filter((issue) => issue.title === title);
  const open = matching.filter((issue) => issue.state === 'open');
  if (open.length > 1) throw opsError('STORAGE_FAILED', 'ambiguousIssue');

  if (open.length === 1) {
    const existing = open[0]!;
    const updated = await githubCall(() =>
      deps.updateIssue(existing, { title, body, labels, state: 'open' }),
    );
    return { issue: updated ?? existing, key: incident.key, opened: false };
  }

  const closed = matching.find((issue) => issue.state === 'closed');
  let issue: OpsIssue;
  if (closed) {
    const updated = await githubCall(() =>
      deps.updateIssue(closed, { title, body, labels, state: 'open' }),
    );
    issue = updated ?? { ...closed, state: 'open', body, labels };
  } else {
    const created = await githubCall(() => deps.createIssue({ title, body, labels }));
    if (created === null || typeof created !== 'object') {
      throw opsError('STORAGE_FAILED', 'githubIssue');
    }
    issue = created;
  }

  await appendAuditEntry(
    deps.audit,
    opsAlertAudit('opened', {
      key: incident.key,
      category: incident.category,
      environment: incident.environment,
      snapshotId: incident.snapshotId,
      errorCode: incident.errorCode,
    }),
  );
  emitOpsLog(deps.log, {
    event: 'ops.alert_opened',
    operation: 'alert',
    state: 'opened',
    ...(incident.snapshotId !== undefined && incident.snapshotId !== 'unauthorized'
      ? { snapshotId: incident.snapshotId }
      : {}),
    ...(incident.errorCode !== undefined && OPS_ERROR_MESSAGES_SET.has(incident.errorCode)
      ? { errorCode: incident.errorCode as OpsErrorCode }
      : {}),
  });
  return { issue, key: incident.key, opened: true };
}

export type ResolveResult = { issue: OpsIssue | null; key: string; resolved: boolean };

/** Closes the single open issue matching the key and appends one resolved audit. */
export async function resolveIncident(
  deps: AlertDeps,
  incident: AlertIncident,
): Promise<ResolveResult> {
  assertCategory(incident.category);
  const title = issueTitle(incident.key);
  const issues = await githubCall(deps.listIssues);
  if (!Array.isArray(issues)) throw opsError('STORAGE_FAILED', 'githubIssue');
  const open = issues.filter((issue) => issue.title === title && issue.state === 'open');
  if (open.length > 1) throw opsError('STORAGE_FAILED', 'ambiguousIssue');
  if (open.length === 0) return { issue: null, key: incident.key, resolved: false };

  const existing = open[0]!;
  await githubCall(() => deps.closeIssue(existing));
  const closed = { ...existing, state: 'closed' as const };
  await appendAuditEntry(
    deps.audit,
    opsAlertAudit('resolved', {
      key: incident.key,
      category: incident.category,
      environment: incident.environment,
      snapshotId: incident.snapshotId,
      errorCode: incident.errorCode,
    }),
  );
  emitOpsLog(deps.log, {
    event: 'ops.alert_resolved',
    operation: 'alert',
    state: 'resolved',
    ...(incident.snapshotId !== undefined && incident.snapshotId !== 'unauthorized'
      ? { snapshotId: incident.snapshotId }
      : {}),
  });
  return { issue: closed, key: incident.key, resolved: true };
}

/**
 * Closes every open incident for the given categories/environment (used when a
 * later backup/drill succeeds). Each closed incident appends one resolved audit.
 */
export async function resolveOpenIncidents(
  deps: AlertDeps,
  filter: { environment: string; categories: OpsAlertCategory[] },
): Promise<ResolveResult[]> {
  const issues = await githubCall(deps.listIssues);
  if (!Array.isArray(issues)) throw opsError('STORAGE_FAILED', 'githubIssue');
  const results: ResolveResult[] = [];
  const targets = issues.filter((issue) => {
    if (issue.state !== 'open') return false;
    if (!issue.title.startsWith('[ops-alert] ')) return false;
    const parts = issue.title.slice('[ops-alert] '.length).split(' ');
    const category = parts[0];
    const environment = parts[1];
    return (
      category !== undefined &&
      environment === filter.environment &&
      filter.categories.includes(category as OpsAlertCategory)
    );
  });
  const seen = new Set<string>();
  for (const issue of targets) {
    if (seen.has(issue.title)) continue;
    seen.add(issue.title);
    const parts = issue.title.slice('[ops-alert] '.length).split(' ');
    const category = assertCategory(parts[0]);
    const environment = parts[1] ?? filter.environment;
    const discriminator = parts.slice(2).join(' ') || undefined;
    const key = alertKey(category, environment, discriminator);
    results.push(await resolveIncident(deps, asIncidentForResolve({ key, category, environment })));
  }
  return results;
}
