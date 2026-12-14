/**
 * The owner's sessions, in the database (S4, BR1.2).
 *
 * A session is a row, not a token with a signature the server has to trust: the
 * cookie carries only the id, and every request re-reads the row. That is what
 * makes "expired or revoked authenticates nothing" an immediate fact rather than
 * a wait for a token to lapse — `revoke` writes one timestamp and the next
 * request finds nothing.
 *
 * The lifetime is 30 days and it slides: a session in use keeps moving its expiry
 * forward, one that is idle lapses. `slide` never resurrects an expired row, so a
 * stolen id cannot be revived by being presented late.
 */

import { randomUUID } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';

import { getDb, type Db } from '../db/client';
import { ownerSessions, type OwnerSessionRow } from '../db/schema';

/** Thirty days, in milliseconds. */
export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export type SessionRecord = {
  sessionId: string;
  ownerId: string;
  issuedAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
};

export interface SessionStore {
  /**
   * Mints a live session. `sessionId` is normally generated; a caller that has to
   * mirror an existing row (the sign-in route keeps one cookie for both the
   * AccessGate's row and this one) may supply it.
   */
  issue(ownerId: string, options?: { now?: Date; sessionId?: string }): Promise<SessionRecord>;
  /** The row, only when it is live at `now`. `null` for missing, expired or revoked. */
  verify(sessionId: string | null | undefined, now?: Date): Promise<SessionRecord | null>;
  /** Extends a live session. `null` when there was nothing live to extend. */
  slide(sessionId: string | null | undefined, now?: Date): Promise<SessionRecord | null>;
  /** Immediate, and idempotent: revoking twice is the same as revoking once. */
  revoke(sessionId: string, now?: Date): Promise<void>;
}

function toRecord(row: OwnerSessionRow): SessionRecord {
  return {
    sessionId: row.sessionId,
    ownerId: row.ownerId,
    issuedAt: row.issuedAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
  };
}

export function sessionStore(db: Db = getDb()): SessionStore {
  return {
    async issue(ownerId, options = {}) {
      if (typeof ownerId !== 'string' || ownerId.trim() === '') {
        throw new Error('A session needs an owner.');
      }
      const now = options.now ?? new Date();
      const [row] = await db
        .insert(ownerSessions)
        .values({
          sessionId: options.sessionId ?? randomUUID(),
          ownerId: ownerId.trim(),
          issuedAt: now,
          expiresAt: new Date(now.getTime() + SESSION_LIFETIME_MS),
        })
        .returning();
      if (!row) throw new Error('the session insert wrote no row');
      return toRecord(row);
    },

    async verify(sessionId, now = new Date()) {
      const id = typeof sessionId === 'string' ? sessionId.trim() : '';
      if (id === '') return null;
      const [row] = await db
        .select()
        .from(ownerSessions)
        .where(
          and(
            eq(ownerSessions.sessionId, id),
            isNull(ownerSessions.revokedAt),
            gt(ownerSessions.expiresAt, now),
          ),
        )
        .limit(1);
      return row ? toRecord(row) : null;
    },

    async slide(sessionId, now = new Date()) {
      const id = typeof sessionId === 'string' ? sessionId.trim() : '';
      if (id === '') return null;
      const [row] = await db
        .update(ownerSessions)
        .set({ expiresAt: new Date(now.getTime() + SESSION_LIFETIME_MS) })
        .where(
          and(
            eq(ownerSessions.sessionId, id),
            isNull(ownerSessions.revokedAt),
            gt(ownerSessions.expiresAt, now),
          ),
        )
        .returning();
      return row ? toRecord(row) : null;
    },

    async revoke(sessionId, now = new Date()) {
      const id = typeof sessionId === 'string' ? sessionId.trim() : '';
      if (id === '') return;
      await db
        .update(ownerSessions)
        .set({ revokedAt: now })
        .where(and(eq(ownerSessions.sessionId, id), isNull(ownerSessions.revokedAt)));
    },
  };
}
