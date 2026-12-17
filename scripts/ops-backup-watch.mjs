#!/usr/bin/env node
/**
 * Missed-backup watchdog (U9 Operations, NFR46.2/NFR48.3).
 * Plain Node 22 ESM; all external I/O is injected for tests.
 */

import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createAuditSinkFromClient, createQuery } from './ops-runtime.mjs';

export function istParts(now) {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const year = ist.getUTCFullYear();
  const month = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const day = String(ist.getUTCDate()).padStart(2, '0');
  return {
    date: `${year}-${month}-${day}`,
    weekday: ist.getUTCDay(),
    dayOfMonth: ist.getUTCDate(),
  };
}

export function istDateString(now) {
  return istParts(now).date;
}

export function alertKey(category, environment, discriminator) {
  return discriminator ? `ops:${category}:${environment}:${discriminator}` : `ops:${category}:${environment}`;
}

export function issueTitle(key) {
  return `[ops-alert] ${key.replace(/^ops:/, '').replace(/:/g, ' ')}`;
}

function closedAuditEntry(state, key, environment, day, errorCode) {
  return {
    projectId: null,
    actor: 'system',
    action: state === 'opened' ? 'ops.alert_opened' : 'ops.alert_resolved',
    subjectKind: 'ops',
    subjectId: key,
    details: {
      operation: 'alert',
      category: 'backup-missed',
      environment,
      state,
      ...(day ? { day } : {}),
      ...(errorCode ? { errorCode } : {}),
    },
  };
}

function closedLog(logger, event, fields) {
  if (!logger) return;
  const clean = {
    event,
    operation: 'alert',
    state: fields.state,
    ...(fields.errorCode ? { errorCode: fields.errorCode } : {}),
    ...(fields.durationMs !== undefined ? { durationMs: fields.durationMs } : {}),
  };
  (event === 'ops.alert_opened' ? (logger.warn ?? logger.info) : (logger.info ?? logger.warn))?.(event, clean);
}

function issueBody(environment, date, errorCode) {
  return [
    'category: backup-missed',
    `environment: ${environment}`,
    `day: ${date}`,
    ...(errorCode ? [`errorCode: ${errorCode}`] : []),
  ].join('\n');
}

/**
 * Checks today's IST `backup-daily-<date>` artifact. Present -> exit 0 and
 * resolve any open missed-backup issue. Absent/expired -> open/update one deduped
 * `ops-alert` issue and exit 1.
 */
export async function runBackupWatch(options = {}) {
  const started = Date.now();
  const now = options.now instanceof Date ? options.now : new Date(options.now ?? Date.now());
  const env = options.environment ?? options.env?.OPS_ENVIRONMENT ?? 'production';
  const date = istDateString(now);
  const artifactName = `backup-daily-${date}`;
  const key = alertKey('backup-missed', env, date);
  const title = issueTitle(key);
  const log = options.logger;

  let artifacts;
  try {
    if (typeof options.listArtifacts === 'function') {
      artifacts = await options.listArtifacts({ name: artifactName });
    } else if (Array.isArray(options.artifacts)) {
      artifacts = options.artifacts;
    } else {
      throw new Error('no artifact listing seam');
    }
  } catch {
    closedLog(log, 'ops.alert_opened', { state: 'opened', errorCode: 'STORAGE_FAILED', durationMs: Date.now() - started });
    return { ok: false, exitCode: 1, errorCode: 'STORAGE_FAILED', date, artifactName };
  }

  const present = (artifacts ?? []).some((a) => a && a.name === artifactName && a.expired !== true);
  const issues = options.issues;
  const audit = options.audit;

  if (present) {
    let resolved = false;
    try {
      if (issues?.listIssues) {
        const open = (await issues.listIssues({ title })).filter((issue) => issue && issue.state === 'open' && (issue.title === title || issue.title?.includes(key)));
        for (const issue of open) {
          await issues.closeIssue({ id: issue.id });
          resolved = true;
        }
      }
      if (resolved && audit?.append) {
        await audit.append(closedAuditEntry('resolved', key, env, date));
      }
    } catch {
      closedLog(log, 'ops.alert_opened', { state: 'opened', errorCode: 'STORAGE_FAILED', durationMs: Date.now() - started });
      return { ok: false, exitCode: 1, errorCode: 'STORAGE_FAILED', date, artifactName };
    }
    closedLog(log, 'ops.alert_resolved', { state: 'resolved', durationMs: Date.now() - started });
    return { ok: true, exitCode: 0, date, artifactName, resolved };
  }

  let openedNow = false;
  try {
    if (issues?.listIssues) {
      const existing = await issues.listIssues({ title });
      const openMatch = existing.find((issue) => issue && issue.state === 'open' && issue.title === title);
      if (openMatch) {
        await issues.updateIssue({ id: openMatch.id, body: issueBody(env, date, 'BACKUP_MISSED') });
      } else {
        await issues.createIssue({
          title,
          body: issueBody(env, date, 'BACKUP_MISSED'),
          labels: ['ops-alert', 'backup-missed'],
        });
        openedNow = true;
      }
    } else {
      openedNow = true;
    }
    if (openedNow && audit?.append) {
      await audit.append(closedAuditEntry('opened', key, env, date, 'BACKUP_MISSED'));
    }
  } catch {
    closedLog(log, 'ops.alert_opened', { state: 'opened', errorCode: 'STORAGE_FAILED', durationMs: Date.now() - started });
    return { ok: false, exitCode: 1, errorCode: 'STORAGE_FAILED', date, artifactName };
  }
  if (openedNow) {
    closedLog(log, 'ops.alert_opened', { state: 'opened', errorCode: 'BACKUP_MISSED', durationMs: Date.now() - started });
  } else {
    closedLog(log, 'ops.monitor_check', { state: 'failed', errorCode: 'BACKUP_MISSED', durationMs: Date.now() - started });
  }
  return { ok: false, exitCode: 1, date, artifactName, openedNow, key, title };
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  const api = (process.env.GITHUB_API_URL ?? 'https://api.github.com').replace(/\/$/, '');
  if (!token || !repo) {
    console.error('ops-backup-watch: GITHUB_TOKEN and GITHUB_REPOSITORY are required');
    process.exitCode = 1;
    return;
  }
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };
  let auditClient;
  let audit = {
    async append() {
      throw Object.assign(new Error('audit database unavailable'), { code: 'AUDIT_FAILED' });
    },
  };
  if (process.env.DATABASE_URL) {
    try {
      auditClient = await createQuery(process.env);
      audit = createAuditSinkFromClient(auditClient);
    } catch {
      // Keep the failing audit sink above so the watch exits non-zero.
    }
  }
  const result = await runBackupWatch({
    now: new Date(),
    env: process.env,
    listArtifacts: async ({ name }) => {
      const res = await fetch(`${api}/repos/${repo}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=100`, { headers });
      if (!res.ok) throw new Error('artifact list failed');
      const body = await res.json();
      return body.artifacts ?? [];
    },
    issues: {
      listIssues: async ({ title }) => {
        const res = await fetch(`${api}/repos/${repo}/issues?state=all&labels=ops-alert&per_page=100`, { headers });
        if (!res.ok) throw new Error('issue list failed');
        const list = await res.json();
        return list.filter((issue) => issue.title === title || issue.title === title.replace('[ops-alert] ', '[ops-alert] '));
      },
      createIssue: async ({ title, body, labels }) => {
        const res = await fetch(`${api}/repos/${repo}/issues`, { method: 'POST', headers, body: JSON.stringify({ title, body, labels }) });
        if (!res.ok) throw new Error('issue create failed');
        return res.json();
      },
      updateIssue: async ({ id, body }) => {
        const res = await fetch(`${api}/repos/${repo}/issues/${id}`, { method: 'PATCH', headers, body: JSON.stringify({ body }) });
        if (!res.ok) throw new Error('issue update failed');
        return res.json();
      },
      closeIssue: async ({ id }) => {
        const res = await fetch(`${api}/repos/${repo}/issues/${id}`, { method: 'PATCH', headers, body: JSON.stringify({ state: 'closed' }) });
        if (!res.ok) throw new Error('issue close failed');
        return res.json();
      },
    },
    logger: console,
    audit,
  });
  await auditClient?.close?.().catch(() => undefined);
  process.exitCode = result.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    process.exitCode = 1;
  });
}

export function contentDigest(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}
