/**
 * The database handle u1 uses, and the two things it adds to the shared one.
 *
 * There is **one** pool in the process. `src/db/client.ts` already opens it
 * (Postgres in production, PGlite in tests and the e2e build), so this module
 * re-exports that handle rather than opening a second one — two pools would mean
 * two connection budgets and two places for a transaction to be forgotten.
 *
 * What it adds:
 *
 * 1. `STATEMENT_TIMEOUT_MS` — 5 s. performance-design NFR1.1–1.5 budget every
 *    u1 call far below this; the timeout is the backstop that keeps a slow query
 *    from holding a request open. It is applied on the pool itself (see
 *    `src/db/client.ts`), so it covers every statement u1 issues, including ones
 *    written later. PGlite ignores it: there is no wall-clock to time out in an
 *    in-process engine, and the tests assert behaviour, not timing.
 * 2. `transaction(work)` — one unit of database work, in one statement call.
 *    Every mutation that also appends an audit entry goes through it (BR1.11),
 *    so "the mutation and its entry commit together" is the shape of the call
 *    rather than an instruction someone has to remember.
 */

import { getDb, withTransaction } from '../../db/client';
import type { Db, Tx } from '../../db/client';

export { closeDb, dbEngine, getDb, openDb, setDb, withTransaction } from '../../db/client';
export type { Db, Tx } from '../../db/client';

/** The longest a single statement may hold a connection (milliseconds). */
export const STATEMENT_TIMEOUT_MS = 5_000;

/**
 * Runs `work` inside one transaction against `db` (the process handle by
 * default). Commits when `work` resolves, rolls back when it throws — including
 * when an audit append inside it throws.
 */
export async function transaction<T>(work: (tx: Tx) => Promise<T>, db: Db = getDb()): Promise<T> {
  return withTransaction(db, work);
}
