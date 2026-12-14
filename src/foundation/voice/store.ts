/**
 * The store for this unit's three tables (u2-voice): `AccountLink`, `Publication`
 * and `ConnectionCheck`.
 *
 * Reads and writes only. Every decision — is this attempt already published, is
 * the connection connected, may this row be closed — belongs to `publish.ts`,
 * `read.ts` and `connection.ts`. Keeping that line sharp is what lets the
 * idempotence rule be tested on its own.
 */

import { and, asc, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import type { Db } from '../../db/client';
import {
  accountLinks,
  connectionChecks,
  publications,
  type AccountLinkRow,
  type AccountLinkState,
  type ConnectionCheckRow,
  type PublicationRow,
  type PublicationStateValue,
} from '../../db/schema';
import { failWith, ok, type Result } from '../../shared/result';

type Handle = Db;

const PLAIN_DB = 'The connection could not be saved. Try again in a moment.';

/** The one connection row, or `null` when nothing is connected yet. */
export async function getAccountLink(db: Handle): Promise<Result<AccountLinkRow | null>> {
  try {
    const [row] = await db
      .select()
      .from(accountLinks)
      .orderBy(asc(accountLinks.createdAt))
      .limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The connection could not be read.', true);
  }
}

export type ConnectionWrite = {
  accountRef: string;
  displayName?: string;
  tokenCiphertext: string;
  tokenExpiresAt: Date;
  now: Date;
};

/**
 * Writes the token onto the single row: insert on first connect, update on
 * re-authorise. The database's own checks refuse a half-connection, so this
 * cannot leave a token without an expiry or a `connected` state without a token.
 */
export async function saveConnection(db: Handle, input: ConnectionWrite): Promise<Result<AccountLinkRow>> {
  try {
    const existing = await getAccountLink(db);
    if (!existing.ok) return existing;

    if (existing.value === null) {
      const [row] = await db
        .insert(accountLinks)
        .values({
          platform: 'instagram',
          accountRef: input.accountRef,
          displayName: input.displayName ?? null,
          tokenCiphertext: input.tokenCiphertext,
          tokenExpiresAt: input.tokenExpiresAt,
          state: 'connected',
          lastCheckedAt: input.now,
          createdAt: input.now,
          updatedAt: input.now,
        })
        .returning();
      if (!row) return failWith('DB_UNAVAILABLE', PLAIN_DB, true);
      return ok(row);
    }

    const [row] = await db
      .update(accountLinks)
      .set({
        accountRef: input.accountRef,
        displayName: input.displayName ?? existing.value.displayName,
        tokenCiphertext: input.tokenCiphertext,
        tokenExpiresAt: input.tokenExpiresAt,
        state: 'connected',
        lastCheckedAt: input.now,
        updatedAt: input.now,
      })
      .where(eq(accountLinks.accountLinkId, existing.value.accountLinkId))
      .returning();
    if (!row) return failWith('DB_UNAVAILABLE', PLAIN_DB, true);
    return ok(row);
  } catch {
    return failWith('DB_UNAVAILABLE', PLAIN_DB, true);
  }
}

export async function setAccountState(
  db: Handle,
  input: { accountLinkId: string; state: AccountLinkState; now: Date },
): Promise<Result<{ changed: boolean }>> {
  try {
    await db
      .update(accountLinks)
      .set({ state: input.state, lastCheckedAt: input.now, updatedAt: input.now })
      .where(eq(accountLinks.accountLinkId, input.accountLinkId));
    return ok({ changed: true });
  } catch {
    return failWith('DB_UNAVAILABLE', PLAIN_DB, true);
  }
}

/** Disconnect: both token columns become empty together, and the state returns. */
export async function clearCredentials(
  db: Handle,
  input: { accountLinkId: string; now: Date },
): Promise<Result<{ changed: boolean }>> {
  try {
    await db
      .update(accountLinks)
      .set({
        tokenCiphertext: null,
        tokenExpiresAt: null,
        state: 'not_connected',
        lastCheckedAt: input.now,
        updatedAt: input.now,
      })
      .where(eq(accountLinks.accountLinkId, input.accountLinkId));
    return ok({ changed: true });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The connection could not be disconnected.', true);
  }
}

export async function saveCommentCursor(
  db: Handle,
  input: { accountLinkId: string; at: Date },
): Promise<Result<{ saved: boolean }>> {
  try {
    await db
      .update(accountLinks)
      .set({ lastCommentReadAt: input.at, updatedAt: new Date() })
      .where(eq(accountLinks.accountLinkId, input.accountLinkId));
    return ok({ saved: true });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The read position could not be saved.', true);
  }
}

export async function recordConnectionCheck(
  db: Handle,
  input: { accountLinkId: string; outcome: ConnectionCheckRow['outcome']; detail?: string; checkedAt: Date },
): Promise<Result<{ connectionCheckId: string }>> {
  try {
    const [row] = await db
      .insert(connectionChecks)
      .values({
        accountLinkId: input.accountLinkId,
        outcome: input.outcome,
        detail: input.detail ?? null,
        checkedAt: input.checkedAt,
      })
      .returning({ connectionCheckId: connectionChecks.connectionCheckId });
    if (!row) return failWith('DB_UNAVAILABLE', 'The connection check could not be saved.', true);
    return ok(row);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The connection check could not be saved.', true);
  }
}

export async function latestConnectionCheck(db: Handle, accountLinkId: string): Promise<Result<ConnectionCheckRow | null>> {
  try {
    const [row] = await db
      .select()
      .from(connectionChecks)
      .where(eq(connectionChecks.accountLinkId, accountLinkId))
      .orderBy(desc(connectionChecks.checkedAt))
      .limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The connection history could not be read.', true);
  }
}

/** The last five checks, newest first — what the history list shows. */
export async function recentConnectionChecks(
  db: Handle,
  accountLinkId: string,
  limit = 5,
): Promise<Result<ConnectionCheckRow[]>> {
  try {
    const rows = await db
      .select()
      .from(connectionChecks)
      .where(eq(connectionChecks.accountLinkId, accountLinkId))
      .orderBy(desc(connectionChecks.checkedAt))
      .limit(limit);
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The connection history could not be read.', true);
  }
}

export async function findPublicationByAttempt(db: Handle, attemptId: string): Promise<Result<PublicationRow | null>> {
  try {
    const [row] = await db.select().from(publications).where(eq(publications.attemptId, attemptId)).limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The publish record could not be read.', true);
  }
}

export type PublicationWrite = {
  queueItemId: string;
  attemptId: string;
  accountLinkId: string | null;
  kind: PublicationRow['kind'];
  platformCommentId?: string;
  state: PublicationStateValue;
  failureReason?: string;
  attemptedAt: Date;
};

/**
 * One row per attempt. The unique `attempt_id` is the guard: a second insert for
 * the same attempt returns `PUBLICATION_EXISTS` rather than a second row.
 */
export async function insertPublication(db: Handle, input: PublicationWrite): Promise<Result<PublicationRow>> {
  try {
    const [row] = await db
      .insert(publications)
      .values({
        queueItemId: input.queueItemId,
        attemptId: input.attemptId,
        accountLinkId: input.accountLinkId,
        kind: input.kind,
        platformCommentId: input.platformCommentId ?? null,
        state: input.state,
        failureReason: input.failureReason ?? null,
        attemptedAt: input.attemptedAt,
      })
      .onConflictDoNothing({ target: publications.attemptId })
      .returning();
    if (!row) {
      return failWith('PUBLICATION_EXISTS', 'This attempt already has a publish record.', false);
    }
    return ok(row);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The publish record could not be written.', true);
  }
}

export async function markPublicationPosted(
  db: Handle,
  input: { publicationId: string; platformPostId: string; resolvedAt: Date },
): Promise<Result<{ changed: boolean }>> {
  try {
    await db
      .update(publications)
      .set({ state: 'posted', platformPostId: input.platformPostId, failureReason: null, resolvedAt: input.resolvedAt })
      .where(eq(publications.publicationId, input.publicationId));
    return ok({ changed: true });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The publish record could not be updated.', true);
  }
}

export async function markPublicationFailed(
  db: Handle,
  input: { publicationId: string; failureReason: string; resolvedAt: Date },
): Promise<Result<{ changed: boolean }>> {
  try {
    await db
      .update(publications)
      .set({ state: 'failed', failureReason: input.failureReason, resolvedAt: input.resolvedAt })
      .where(eq(publications.publicationId, input.publicationId));
    return ok({ changed: true });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The publish record could not be updated.', true);
  }
}

export async function markPublicationUnknown(
  db: Handle,
  input: { publicationId: string; failureReason: string; resolvedAt: Date; confirmedByOwner?: boolean },
): Promise<Result<{ changed: boolean }>> {
  try {
    await db
      .update(publications)
      .set({
        state: 'unknown',
        failureReason: input.failureReason,
        resolvedAt: input.resolvedAt,
        ...(input.confirmedByOwner === true ? { confirmedByOwner: true } : {}),
      })
      .where(eq(publications.publicationId, input.publicationId));
    return ok({ changed: true });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The publish record could not be updated.', true);
  }
}

/** The reconciliation pass reads these; a `pending` row is never left unclosed (BR2.6). */
export async function listPendingPublications(db: Handle): Promise<Result<PublicationRow[]>> {
  try {
    const rows = await db
      .select()
      .from(publications)
      .where(eq(publications.state, 'pending'))
      .orderBy(asc(publications.attemptedAt));
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'Pending publish records could not be read.', true);
  }
}

/** One item's rows still waiting for the owner's answer ("did it post?"). */
export async function listUnknownPublicationsForItem(
  db: Handle,
  queueItemId: string,
): Promise<Result<PublicationRow[]>> {
  try {
    const rows = await db
      .select()
      .from(publications)
      .where(and(eq(publications.queueItemId, queueItemId), eq(publications.state, 'unknown')))
      .orderBy(asc(publications.attemptedAt));
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The publish records for that item could not be read.', true);
  }
}

/**
 * Writes the owner's answer down before anything tries to apply it. The row keeps
 * the answer until it has actually reached the state, so a failure to apply is a
 * delay, never a lost answer (repair finding 4).
 */
export async function recordOwnerAnswer(
  db: Handle,
  input: { queueItemId: string; posted: boolean },
): Promise<Result<{ recorded: number }>> {
  try {
    const rows = await db
      .update(publications)
      .set({ ownerAnswer: input.posted ? 'posted' : 'not_posted' })
      .where(
        and(
          eq(publications.queueItemId, input.queueItemId),
          inArray(publications.state, ['unknown', 'pending']),
        ),
      )
      .returning({ publicationId: publications.publicationId });
    return ok({ recorded: rows.length });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The answer could not be recorded.', true);
  }
}

/** Rows carrying an owner's answer that has not reached their state yet. */
export async function listAwaitingOwnerAnswer(
  db: Handle,
  queueItemId?: string,
): Promise<Result<PublicationRow[]>> {
  try {
    const filters = [
      inArray(publications.state, ['unknown', 'pending']),
      isNotNull(publications.ownerAnswer),
    ];
    if (queueItemId !== undefined) filters.push(eq(publications.queueItemId, queueItemId));
    const rows = await db
      .select()
      .from(publications)
      .where(and(...filters))
      .orderBy(asc(publications.attemptedAt));
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The answers waiting to be applied could not be read.', true);
  }
}

/** Posts whose figures may be due; the cadence itself is `read.ts`'s decision. */
export async function listPostedForReach(db: Handle, limit = 20): Promise<Result<PublicationRow[]>> {
  try {
    const rows = await db
      .select()
      .from(publications)
      .where(eq(publications.state, 'posted'))
      .orderBy(asc(publications.lastReachReadAt))
      .limit(limit);
    return ok(rows.filter((row) => row.platformPostId !== null && !row.confirmedByOwner));
  } catch {
    return failWith('DB_UNAVAILABLE', 'Published posts could not be read.', true);
  }
}

export async function markReachRead(
  db: Handle,
  input: { publicationId: string; at: Date },
): Promise<Result<{ changed: boolean }>> {
  try {
    const [row] = await db.select().from(publications).where(eq(publications.publicationId, input.publicationId)).limit(1);
    if (!row) return failWith('NOT_FOUND', 'That post is no longer here.');
    await db
      .update(publications)
      .set({ lastReachReadAt: input.at, reachReads: row.reachReads + 1 })
      .where(eq(publications.publicationId, input.publicationId));
    return ok({ changed: true });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The reach position could not be saved.', true);
  }
}

/** Owner answered "it posted": posted, confirmed, no platform id, and reads skip it. */
export async function confirmPostedByOwner(
  db: Handle,
  input: { publicationId: string; resolvedAt: Date },
): Promise<Result<{ changed: boolean }>> {
  try {
    await db
      .update(publications)
      .set({
        state: 'posted',
        confirmedByOwner: true,
        platformPostId: null,
        failureReason: null,
        ownerAnswer: null,
        resolvedAt: input.resolvedAt,
      })
      .where(eq(publications.publicationId, input.publicationId));
    return ok({ changed: true });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The publish record could not be updated.', true);
  }
}

/** Owner answered "it didn't post": failed, with the owner's own words kept. */
export async function confirmFailedByOwner(
  db: Handle,
  input: { publicationId: string; failureReason: string; resolvedAt: Date },
): Promise<Result<{ changed: boolean }>> {
  try {
    await db
      .update(publications)
      .set({
        state: 'failed',
        confirmedByOwner: false,
        failureReason: input.failureReason,
        ownerAnswer: null,
        resolvedAt: input.resolvedAt,
      })
      .where(eq(publications.publicationId, input.publicationId));
    return ok({ changed: true });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The publish record could not be updated.', true);
  }
}

/** Posts still waiting for an answer: what the queue's count badge is built from. */
export async function countUnknownPublications(db: Handle): Promise<Result<number>> {
  try {
    const rows = await db.select({ id: publications.publicationId }).from(publications).where(eq(publications.state, 'unknown'));
    return ok(rows.length);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The publish records could not be read.', true);
  }
}
