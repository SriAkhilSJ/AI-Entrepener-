/**
 * Reading the audit (BR1.11, BR1.14, functional-spec §W7, NFR1.4).
 *
 * The writer is insert-only; this is the only read, and it is keyset-paginated on
 * `(occurred_at, entry_id)` — the exact column order of
 * `audit_entry_project_occurred_idx`. No OFFSET: a page costs one index range scan
 * and never re-reads the rows before it, so page two is as cheap as page one and a
 * new entry arriving mid-read cannot shift a row onto two pages.
 *
 * The read is scoped to the owner as well as the project, in the same statement. A
 * project id from another owner answers an empty page, exactly as AT32 requires —
 * and there is no second query a caller could forget (BR1.14).
 *
 * Newest first, because that is the order the console shows.
 */

import { and, desc, eq, getTableColumns, lt, or } from 'drizzle-orm';

import type { Db } from '../db/client';
import { auditEntries, projects, type AuditEntryRow } from '../db/schema';
import { scope } from '../db/tenancy';

export const AUDIT_PAGE_DEFAULT = 20;
export const AUDIT_PAGE_MAX = 50;

/** Where a page ended: the last row's position. */
export type AuditCursor = { occurredAt: Date; entryId: string };

export type AuditPageOptions = {
  /** The signed-in owner. A project belonging to anyone else reads as empty. */
  ownerId: string;
  limit?: number;
  /** Omit for the first page; pass the last row of the previous page otherwise. */
  before?: AuditCursor | null;
};

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return AUDIT_PAGE_DEFAULT;
  return Math.min(Math.max(Math.trunc(limit), 1), AUDIT_PAGE_MAX);
}

/** One project's entries, newest first. A project with no entries is an empty page. */
export async function auditPage(
  db: Db,
  projectId: string,
  options: AuditPageOptions,
): Promise<AuditEntryRow[]> {
  const guard = scope(projectId);
  const limit = clampLimit(options.limit);
  const before = options.before ?? null;

  const conditions = [guard.where(auditEntries), eq(projects.ownerId, options.ownerId)];
  if (before) {
    const cursor = or(
      lt(auditEntries.occurredAt, before.occurredAt),
      and(eq(auditEntries.occurredAt, before.occurredAt), lt(auditEntries.entryId, before.entryId)),
    );
    if (cursor) conditions.push(cursor);
  }

  return db
    .select(getTableColumns(auditEntries))
    .from(auditEntries)
    .innerJoin(projects, eq(projects.projectId, auditEntries.projectId))
    .where(and(...conditions))
    .orderBy(desc(auditEntries.occurredAt), desc(auditEntries.entryId))
    .limit(limit);
}
