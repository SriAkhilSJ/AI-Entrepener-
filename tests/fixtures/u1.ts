/**
 * Fixtures for the u1 tests: a clean store, an owner, a project, and a clock.
 *
 * `resetU1` has to disable the audit table's two triggers before it truncates, and
 * that is not a workaround — it is the proof they are real. `audit_entry` refuses
 * UPDATE, DELETE **and TRUNCATE** (the statement-level trigger), so the ordinary
 * `DELETE FROM` a fixture would use is impossible; a reset has to say out loud that
 * it is the reset. Nothing in the application can do this: the triggers are enabled
 * again immediately, and no route, repository or store has a truncate path at all.
 */

import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';

import type { Db } from '../../src/db/client';
import { auditEntries, type AuditEntryRow } from '../../src/foundation/db/schema';
import { projectRepo, type CreateProjectInput, type Project } from '../../src/foundation/project/repo';

/** A fixed "now", so no assertion depends on the wall clock. */
export const NOW = new Date('2026-12-10T09:00:00.000Z');

/** The triggers `drizzle/0001_u1_foundation.sql` puts on the audit table. */
const AUDIT_TRIGGERS = ['audit_entry_write_once', 'audit_entry_no_truncate'];

/** The seven u1 tables, emptied in one statement. Test fixtures only. */
export async function resetU1(db: Db): Promise<void> {
  for (const trigger of AUDIT_TRIGGERS) {
    await db.execute(sql.raw(`ALTER TABLE "audit_entry" DISABLE TRIGGER "${trigger}"`));
  }
  try {
    await db.execute(
      sql`TRUNCATE TABLE audit_entry, secret, instagram_connection, owner_session, lifecycle_state, project_settings, project CASCADE`,
    );
  } finally {
    for (const trigger of AUDIT_TRIGGERS) {
      await db.execute(sql.raw(`ALTER TABLE "audit_entry" ENABLE TRIGGER "${trigger}"`));
    }
  }
}

/** A fresh owner id. The credential row lives in the AccessGate; u1 needs only the id. */
export function anOwner(): string {
  return randomUUID();
}

/**
 * A clock that moves forward one minute per call, so `createdAt` ordering is a
 * fact rather than a race.
 */
export function stepClock(start: Date = NOW, stepMs = 60_000): () => Date {
  let at = start.getTime();
  return () => {
    const value = new Date(at);
    at += stepMs;
    return value;
  };
}

/** A project created the way the app creates one, so its defaults are the real ones. */
export async function aProject(
  db: Db,
  ownerId: string,
  overrides: Partial<CreateProjectInput> = {},
  now: () => Date = () => NOW,
): Promise<Project> {
  return projectRepo(ownerId, { db, now }).create({
    name: 'Niche Notes',
    niche: 'Personal finance for salaried Indians',
    businessModel: 'content',
    ...overrides,
  });
}

/** Every audit row, oldest first, optionally narrowed to one project. */
export async function auditRows(db: Db, projectId?: string): Promise<AuditEntryRow[]> {
  const query = db.select().from(auditEntries);
  const rows = await (projectId ? query.where(eq(auditEntries.projectId, projectId)) : query);
  return rows.sort((a, b) => {
    const byTime = a.occurredAt.getTime() - b.occurredAt.getTime();
    return byTime !== 0 ? byTime : a.entryId.localeCompare(b.entryId);
  });
}

/**
 * Asserts that a call was refused and returns everything the error said, cause
 * chain included.
 *
 * The driver wraps a refused statement in a "Failed query: …" error, with the
 * database's own message — the constraint or trigger name — hanging off `cause`.
 * Matching against the whole chain is what lets a test name the exact rule that
 * refused the call instead of settling for "something threw".
 */
export async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const parts: string[] = [];
    let current: unknown = error;
    for (let depth = 0; current instanceof Error && depth < 6; depth += 1) {
      parts.push(current.message);
      current = (current as { cause?: unknown }).cause;
    }
    return parts.join(' | ');
  }
  throw new Error('expected the database to refuse, but the call succeeded');
}
