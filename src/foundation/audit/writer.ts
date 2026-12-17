/**
 * The audit writer (C2, BR1.11) — append, and nothing else.
 *
 * This module has no update and no delete, on purpose: the only way to change an
 * audit entry is to write a new one that supersedes it. The database agrees — a
 * trigger refuses UPDATE and DELETE on the table — so even a future module that
 * tried would be refused at the row, not merely at review.
 *
 * An append is never swallowed. Inside `withAudit` (./unit-of-work.ts) it runs in
 * the mutation's own transaction, so a refused append rolls the mutation back; a
 * caller outside a transaction that loses an append loses its own operation.
 */

import type { Db } from '../db/client';
import { auditEntries, type AuditActor } from '../db/schema';
import { scope, type ProjectId } from '../db/tenancy';

export type AuditEntryInput = {
  /** `null` only for a portfolio-level event (C2). A project event always names one. */
  projectId: ProjectId | null;
  actor: AuditActor;
  /** A stable verb, e.g. `project.created`. At most 80 characters. */
  action: string;
  subjectKind: string;
  subjectId: string;
  details?: Record<string, unknown>;
  /** The caller's clock, so a replayed import keeps the original time. */
  occurredAt?: Date;
};

/**
 * Appends one entry and returns its id.
 *
 * `details` is free-form by contract, so it must never carry a decrypted secret
 * (BR1.8): callers name what changed, never the value it changed to.
 */
export async function appendAudit(db: Db, entry: AuditEntryInput): Promise<string> {
  const projectId = entry.projectId === null ? null : scope(entry.projectId).projectId;

  const [row] = await db
    .insert(auditEntries)
    .values({
      projectId,
      actor: entry.actor,
      action: entry.action,
      subjectKind: entry.subjectKind,
      subjectId: entry.subjectId,
      details: entry.details ?? null,
      occurredAt: entry.occurredAt ?? new Date(),
    })
    .returning({ entryId: auditEntries.entryId });

  if (!row) {
    // An insert that returned no row is not a state this code can continue from.
    throw new Error('the audit append wrote no row');
  }
  return row.entryId;
}
