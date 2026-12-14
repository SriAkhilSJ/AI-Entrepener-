/**
 * The tenancy guard (BR1.1, AT32).
 *
 * Every project-scoped read and write in this unit goes through `scope()` first.
 * The guard is the only thing that can produce a `ProjectId`, and the only thing
 * that can produce the SQL predicate a query is filtered by — so "forgot the
 * project filter" is not a mistake a caller can make while still compiling: it
 * has no id to pass and no filter to forget.
 *
 * There is no ambient "current project". A missing, empty or malformed id is a
 * refusal (`MISSING_PROJECT_SCOPE`), never a fallback to some other project; an
 * id that is well formed but names no project is the repository's `NotFound`,
 * because that is a different fact.
 */

import { eq, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { PLAIN_MESSAGES } from '../../shared/errors';

/** C1's branded identifier: a string that has been through `scope()`. */
export type ProjectId = string & { readonly __brand: 'ProjectId' };

/** The shape the database's `uuid` column accepts, checked before it is cast. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The refusal C1 names. `detail` says which call was wrong, for the log; the
 * message is the sentence the owner reads.
 */
export class MissingProjectScope extends Error {
  readonly code = 'MISSING_PROJECT_SCOPE' as const;
  readonly retryable = false;
  readonly detail: string;

  constructor(detail: string) {
    super(PLAIN_MESSAGES.MISSING_PROJECT_SCOPE);
    this.name = 'MissingProjectScope';
    this.detail = detail;
  }
}

/** A table that carries `project_id` — the set the guard can filter. */
export type ProjectScopedTable = { projectId: PgColumn };

export type ProjectScope = {
  /** The validated id. The only way to obtain one inside a query. */
  readonly projectId: ProjectId;
  /** The predicate: `table.project_id = this project`. */
  where(table: ProjectScopedTable): SQL;
};

/**
 * Validates an untrusted id and returns the guard for it.
 *
 * Refuses when the value is absent, blank, or not a uuid — the three ways a call
 * can fail to name a project. It does **not** check that the project exists:
 * that is a read, and this module issues no query at all.
 */
export function scope(raw: unknown): ProjectScope {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (value === '') {
    throw new MissingProjectScope('the call named no project');
  }
  if (!UUID.test(value)) {
    throw new MissingProjectScope(`"${value}" is not a project id`);
  }
  const projectId = value as ProjectId;
  return {
    projectId,
    where: (table) => eq(table.projectId, projectId),
  };
}

/** Narrows a value that is already known to be a project id (a row's own column). */
export function asProjectId(value: string): ProjectId {
  return scope(value).projectId;
}
