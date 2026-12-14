#!/usr/bin/env node
/**
 * `npm run ops -- status` — the checkpoint read-out (plan Step 11).
 *
 * Prints, for every project: its lifecycle state and reason, its Instagram
 * connection state and username, and the last 20 audit entries. Read-only: every
 * statement below is a SELECT, and the file contains no INSERT, UPDATE or DELETE
 * at all — so running it against the owner's store cannot change it.
 *
 * It refuses to guess. With no `DATABASE_URL` and no injected query function it
 * says so and exits 1 rather than printing an empty report that looks like "no
 * projects". The same is true of a database it cannot reach.
 *
 * The database is a seam (`createQuery`) so the suite can drive this exact script
 * against the in-process Postgres the tests already use, without a server.
 *
 * Plain `.mjs` and plain SQL on purpose: this runs on a box where the app may not
 * be built, and needing TypeScript compiled first would make it useless in the one
 * situation it exists for.
 */

import { pathToFileURL } from 'node:url';

const PROJECTS_SQL = `
  SELECT p.project_id,
         p.name,
         p.business_model::text AS business_model,
         p.autonomy_mode::text AS autonomy_mode,
         COALESCE(l.state::text, 'Not Started') AS lifecycle,
         COALESCE(l.reason, '') AS lifecycle_reason,
         c.state::text AS connection_state,
         c.username AS connection_username
    FROM project p
    LEFT JOIN lifecycle_state l ON l.project_id = p.project_id
    LEFT JOIN instagram_connection c ON c.project_id = p.project_id
   ORDER BY p.created_at, p.name
`;

/**
 * The last 20 entries per project in one round trip. A window function rather than
 * one query per project, so the report stays one pass however many projects exist.
 */
const AUDIT_SQL = `
  SELECT project_id, actor, action, subject_kind, subject_id, occurred_at
    FROM (
      SELECT project_id,
             actor::text AS actor,
             action,
             subject_kind,
             subject_id,
             occurred_at,
             row_number() OVER (
               PARTITION BY project_id
               ORDER BY occurred_at DESC, entry_id DESC
             ) AS rn
        FROM audit_entry
       WHERE project_id IS NOT NULL
    ) ranked
   WHERE rn <= 20
   ORDER BY project_id, occurred_at DESC, rn
`;

/** u2-runtime's cost lines: both caps, open exceptions, and recent provider calls. */
const CAPS_SQL = `
  SELECT scope::text AS scope,
         project_id,
         day,
         limit_minor,
         spent_minor,
         reserved_minor
    FROM cap_state
   ORDER BY CASE scope WHEN 'portfolio' THEN 0 ELSE 1 END, day NULLS FIRST, project_id NULLS FIRST
`;

const OPEN_EXCEPTIONS_SQL = `
  SELECT project_id, operation_ref, opened_at
    FROM money_exception
   WHERE resolved_at IS NULL
   ORDER BY opened_at, exception_id
`;

const PROVIDER_CALLS_SQL = `
  SELECT o.project_id,
         o.operation_ref,
         o.provider,
         o.model,
         o.state::text AS state,
         o.dispatched_at,
         s.actual_minor,
         s.overage_minor,
         s.settled_at
    FROM operation o
    LEFT JOIN settlement s
           ON s.project_id = o.project_id
          AND s.operation_ref = o.operation_ref
   ORDER BY o.dispatched_at DESC, o.operation_ref
   LIMIT 20
`;

function iso(value) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function isoOrNull(value) {
  return value === null || value === undefined ? null : iso(value);
}

/**
 * Reads the report. `query(text)` resolves to `{ rows }` — the shape both `pg` and
 * this project's in-process Postgres return.
 */
export async function statusReport({ query, now = new Date() } = {}) {
  if (typeof query !== 'function') throw new TypeError('statusReport needs a query function');

  const projectResult = await query(PROJECTS_SQL);
  const auditResult = await query(AUDIT_SQL);
  const capResult = await query(CAPS_SQL);
  const exceptionResult = await query(OPEN_EXCEPTIONS_SQL);
  const providerCallResult = await query(PROVIDER_CALLS_SQL);

  const auditByProject = new Map();
  for (const row of auditResult.rows ?? []) {
    const list = auditByProject.get(row.project_id) ?? [];
    list.push({
      actor: row.actor,
      action: row.action,
      subjectKind: row.subject_kind,
      subjectId: row.subject_id,
      occurredAt: iso(row.occurred_at),
    });
    auditByProject.set(row.project_id, list);
  }

  const projects = (projectResult.rows ?? []).map((row) => ({
    projectId: row.project_id,
    name: row.name,
    businessModel: row.business_model,
    autonomyMode: row.autonomy_mode,
    lifecycle: row.lifecycle,
    lifecycleReason: row.lifecycle_reason ?? '',
    connection:
      row.connection_state === null || row.connection_state === undefined
        ? null
        : { state: row.connection_state, username: row.connection_username },
    audit: auditByProject.get(row.project_id) ?? [],
  }));

  const costLines = {
    caps: (capResult.rows ?? []).map((row) => ({
      scope: row.scope,
      projectId: row.project_id ?? null,
      day: row.day ?? null,
      limitMinor: Number(row.limit_minor),
      spentMinor: Number(row.spent_minor),
      reservedMinor: Number(row.reserved_minor),
    })),
    openExceptions: (exceptionResult.rows ?? []).map((row) => ({
      projectId: row.project_id,
      operationRef: row.operation_ref,
      openedAt: iso(row.opened_at),
    })),
    providerCalls: (providerCallResult.rows ?? []).map((row) => ({
      projectId: row.project_id,
      operationRef: row.operation_ref,
      provider: row.provider,
      model: row.model ?? null,
      state: row.state,
      dispatchedAt: iso(row.dispatched_at),
      actualMinor: row.actual_minor === null || row.actual_minor === undefined ? null : Number(row.actual_minor),
      overageMinor: row.overage_minor === null || row.overage_minor === undefined ? null : Number(row.overage_minor),
      settledAt: isoOrNull(row.settled_at),
    })),
  };

  return { generatedAt: now.toISOString(), projects, costLines };
}

/** The report as plain lines. No secret can appear: none is read. */
export function renderReport(report) {
  const lines = [`u1-foundation status — ${report.generatedAt}`, ''];

  if (report.projects.length === 0) {
    lines.push('No projects yet.');
  } else {
    lines.push(`${report.projects.length} project${report.projects.length === 1 ? '' : 's'}`, '');
  }

  report.projects.forEach((project, index) => {
    lines.push(`${index + 1}. ${project.name}`);
    lines.push(
      `   lifecycle: ${project.lifecycle}${project.lifecycleReason === '' ? '' : ` — ${project.lifecycleReason}`}`,
    );
    lines.push(
      project.connection === null
        ? '   instagram: not connected'
        : `   instagram: ${project.connection.state} (@${String(project.connection.username).replace(/^@/, '')})`,
    );
    if (project.audit.length === 0) {
      lines.push('   audit: no entries');
    } else {
      lines.push(`   audit (last ${project.audit.length}, newest first):`);
      for (const entry of project.audit) {
        lines.push(`     ${entry.occurredAt}  ${entry.actor.padEnd(6)} ${entry.action}  ${entry.subjectKind}`);
      }
    }
    lines.push('');
  });

  const costLines = report.costLines ?? { caps: [], openExceptions: [], providerCalls: [] };
  lines.push('', 'u2-runtime cost lines', '');

  if (costLines.caps.length === 0) {
    lines.push('   caps: none yet');
  } else {
    for (const cap of costLines.caps) {
      const who =
        cap.scope === 'portfolio'
          ? 'portfolio'
          : `project ${cap.projectId ?? '?'}${cap.day ? ` ${cap.day}` : ''}`;
      lines.push(
        `   cap ${who}: limit ${cap.limitMinor} spent ${cap.spentMinor} reserved ${cap.reservedMinor}`,
      );
    }
  }

  if (costLines.openExceptions.length === 0) {
    lines.push('   open money exceptions: none');
  } else {
    for (const exception of costLines.openExceptions) {
      lines.push(
        `   !! open money exception: project ${exception.projectId} operation ${exception.operationRef} opened ${exception.openedAt}`,
      );
    }
  }

  if (costLines.providerCalls.length === 0) {
    lines.push('   provider calls: none');
  } else {
    lines.push(`   provider calls (last ${costLines.providerCalls.length}, newest first):`);
    for (const call of costLines.providerCalls) {
      lines.push(
        `     ${call.dispatchedAt}  ${call.provider}/${call.model ?? '-'}  ${call.state}  actual ${
          call.actualMinor === null ? 'unsettled' : call.actualMinor
        }`,
      );
    }
  }

  return lines;
}

async function postgresQuery(env) {
  const { Pool } = await import('pg');
  const pool = new Pool({
    connectionString: env.DATABASE_URL,
    max: 1,
    statement_timeout: 5_000,
  });
  return {
    query: (text) => pool.query(text),
    close: () => pool.end(),
  };
}

/**
 * The command itself. Returns the process exit code: 0 read, 1 no database or a
 * database that would not answer, 2 an unknown verb.
 */
export async function runStatus(options = {}) {
  const {
    argv = [],
    env = process.env,
    createQuery,
    write = (line) => console.log(line),
    writeErr = (line) => console.error(line),
    now = new Date(),
  } = options;

  const command = argv[0] ?? 'status';
  if (command !== 'status') {
    writeErr('usage: npm run ops -- status');
    return 2;
  }

  const configured = typeof env.DATABASE_URL === 'string' && env.DATABASE_URL.trim() !== '';
  if (!configured && typeof createQuery !== 'function') {
    writeErr('u1-foundation status — no database is configured. Set DATABASE_URL and try again.');
    return 1;
  }

  let handle;
  try {
    handle = await (createQuery ?? (() => postgresQuery(env)))();
  } catch (error) {
    writeErr(`u1-foundation status — the database could not be opened: ${error?.message ?? String(error)}`);
    return 1;
  }

  try {
    const report = await statusReport({ query: handle.query, now });
    for (const line of renderReport(report)) write(line);
    return 0;
  } catch (error) {
    writeErr(`u1-foundation status — the database could not be read: ${error?.message ?? String(error)}`);
    return 1;
  } finally {
    if (typeof handle.close === 'function') await handle.close();
  }
}

/** `node scripts/ops.mjs status` */
export async function main(argv = process.argv.slice(2)) {
  return runStatus({ argv });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const code = await main();
  process.exitCode = code;
}
