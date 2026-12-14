/**
 * One mutation, one audit entry, one transaction (BR1.11, C2).
 *
 * The rule is "the mutation rolls back rather than committing unaudited". Making
 * that true by instruction would depend on every future caller remembering it;
 * making it true by shape costs one wrapper and cannot be forgotten. So:
 *
 * - the work and the append run on the same transaction handle;
 * - the wrapper refuses a transaction that appended nothing (an unaudited
 *   mutation) and one that appended twice (two entries for one change) — both are
 *   programming errors, and both roll back;
 * - if the append itself is refused by the database — a check constraint, a
 *   foreign key — the exception leaves the transaction, and the mutation goes
 *   with it.
 */

import { transaction, type Db, type Tx } from '../db/client';
import { appendAudit, type AuditEntryInput } from './writer';

export type AuditScribe = (entry: AuditEntryInput) => Promise<string>;

/** Raised when a wrapped mutation does not append exactly one entry. */
export class AuditContractViolation extends Error {
  readonly code = 'REFUSED' as const;
  readonly retryable = false;

  constructor(detail: string) {
    super(`The change was refused to keep the audit complete: ${detail}`);
    this.name = 'AuditContractViolation';
  }
}

/**
 * Runs `work` in one transaction, handing it the transaction handle and the
 * scribe that appends into it. Resolves with `work`'s value once both the change
 * and its single entry have committed.
 */
export async function withAudit<T>(
  db: Db,
  work: (tx: Tx, audit: AuditScribe) => Promise<T>,
): Promise<T> {
  return transaction(async (tx) => {
    let appended = 0;
    const audit: AuditScribe = async (entry) => {
      if (appended > 0) {
        throw new AuditContractViolation('one mutation appends exactly one entry');
      }
      appended += 1;
      return appendAudit(tx, entry);
    };

    const value = await work(tx, audit);

    if (appended === 0) {
      throw new AuditContractViolation('the mutation did not append its entry');
    }
    return value;
  }, db);
}
