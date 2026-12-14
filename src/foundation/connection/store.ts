/**
 * The Instagram connection record (BR1.9, BR1.10, functional-spec §W5).
 *
 * Two facts live here and nowhere else: which account is bound to which project,
 * and whether that binding is currently usable. The token itself is a `Secret`
 * (see `../secret/store.ts`) — this module never reads it, so opening the console
 * cannot decrypt a credential.
 *
 * `providerAccountId` is globally unique in the database, so "one account, one
 * project" is a fact the engine enforces. The check below exists to turn that into
 * a sentence the owner can read instead of a constraint violation, and to catch the
 * race where two projects connect the same account at once.
 */

import { and, eq, ne } from 'drizzle-orm';

import type { Db } from '../db/client';
import {
  connectionStateValue,
  instagramConnections,
  type ConnectionState,
  type InstagramConnectionRow,
} from '../db/schema';
import { scope } from '../db/tenancy';
import { PLAIN_MESSAGES } from '../../shared/errors';
import { withAudit } from '../audit/unit-of-work';

export const CONNECTION_STATES: readonly ConnectionState[] = connectionStateValue.enumValues;

/**
 * §W5's diagram, as data: a disconnected project connects, a connected one revokes
 * or errors, and a revoked or errored one goes back to connected (re-authorise) or
 * to disconnected (the owner disconnects).
 */
export const CONNECTION_TRANSITIONS: Record<ConnectionState, readonly ConnectionState[]> = {
  Disconnected: ['Connected'],
  Connected: ['Revoked', 'Error'],
  Revoked: ['Connected', 'Disconnected'],
  Error: ['Connected', 'Disconnected'],
};

/** One Instagram account belongs to exactly one project (BR1.9). */
export class AccountAlreadyBound extends Error {
  readonly code = 'ACCOUNT_ALREADY_BOUND' as const;
  readonly retryable = false;
  readonly providerAccountId: string;

  constructor(providerAccountId: string) {
    super(PLAIN_MESSAGES.ACCOUNT_ALREADY_BOUND);
    this.name = 'AccountAlreadyBound';
    this.providerAccountId = providerAccountId;
  }
}

/** A connection row this project does not have. */
export class ConnectionMissing extends Error {
  readonly code = 'NOT_FOUND' as const;
  readonly retryable = false;

  constructor(projectId: string) {
    super(PLAIN_MESSAGES.NOT_FOUND);
    this.name = 'ConnectionMissing';
    this.detail = projectId;
  }

  readonly detail: string;
}

/** A move the §W5 diagram does not allow. */
export class ConnectionTransitionRefused extends Error {
  readonly code = 'ILLEGAL_TRANSITION' as const;
  readonly retryable = false;
  readonly from: ConnectionState;
  readonly to: ConnectionState;

  constructor(from: ConnectionState, to: ConnectionState) {
    super(PLAIN_MESSAGES.ILLEGAL_TRANSITION);
    this.name = 'ConnectionTransitionRefused';
    this.from = from;
    this.to = to;
  }
}

/** The connection this project holds, if any. */
export async function getConnection(db: Db, projectId: string): Promise<InstagramConnectionRow | null> {
  const guard = scope(projectId);
  const [row] = await db
    .select()
    .from(instagramConnections)
    .where(guard.where(instagramConnections))
    .limit(1);
  return row ?? null;
}

function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string; cause?: { code?: string } })?.code
    ?? (error as { cause?: { code?: string } })?.cause?.code;
  return code === '23505';
}

/**
 * Binds an account to this project and marks it `Connected`, in one transaction
 * with one audit entry. An account already bound elsewhere is refused with
 * `ACCOUNT_ALREADY_BOUND` and nothing is written.
 */
export async function connect(
  db: Db,
  projectId: string,
  input: { providerAccountId: string; username: string; now?: Date },
): Promise<InstagramConnectionRow> {
  const guard = scope(projectId);
  const providerAccountId = input.providerAccountId?.trim() ?? '';
  const username = input.username?.trim() ?? '';
  if (providerAccountId === '' || username === '') {
    throw new TypeError('A connection needs the provider account id and a username.');
  }
  const at = input.now ?? new Date();

  const [bound] = await db
    .select({ projectId: instagramConnections.projectId })
    .from(instagramConnections)
    .where(
      and(
        eq(instagramConnections.providerAccountId, providerAccountId),
        ne(instagramConnections.projectId, guard.projectId),
      ),
    )
    .limit(1);
  if (bound) throw new AccountAlreadyBound(providerAccountId);

  try {
    return await withAudit(db, async (tx, audit) => {
      const [row] = await tx
        .insert(instagramConnections)
        .values({
          projectId: guard.projectId,
          providerAccountId,
          username,
          state: 'Connected',
          connectedAt: at,
          lastCheckedAt: at,
        })
        .onConflictDoUpdate({
          target: instagramConnections.projectId,
          set: {
            providerAccountId,
            username,
            state: 'Connected',
            connectedAt: at,
            lastCheckedAt: at,
          },
        })
        .returning();
      if (!row) throw new Error('the connection upsert wrote no row');

      await audit({
        projectId: guard.projectId,
        actor: 'owner',
        action: 'connection.connected',
        subjectKind: 'instagram_connection',
        subjectId: providerAccountId,
        details: { providerAccountId, username },
        occurredAt: at,
      });
      return row;
    });
  } catch (error) {
    // The unique index is the real guard; the check above only makes it readable.
    if (isUniqueViolation(error)) throw new AccountAlreadyBound(providerAccountId);
    throw error;
  }
}

/**
 * Moves the connection to a new state (revoked, error, disconnected), auditing the
 * move with what it came from. `Connected` here is a re-authorisation, so it stamps
 * `connectedAt` when there was none.
 */
export async function setConnectionState(
  db: Db,
  projectId: string,
  state: ConnectionState,
  options: { now?: Date; reason?: string } = {},
): Promise<InstagramConnectionRow> {
  const guard = scope(projectId);
  if (!CONNECTION_STATES.includes(state)) {
    throw new TypeError(`"${String(state)}" is not a connection state.`);
  }
  const at = options.now ?? new Date();

  return withAudit(db, async (tx, audit) => {
    const [existing] = await tx
      .select()
      .from(instagramConnections)
      .where(guard.where(instagramConnections))
      .limit(1);
    if (!existing) throw new ConnectionMissing(guard.projectId);

    if (!CONNECTION_TRANSITIONS[existing.state].includes(state)) {
      throw new ConnectionTransitionRefused(existing.state, state);
    }

    const [row] = await tx
      .update(instagramConnections)
      .set({
        state,
        connectedAt: state === 'Connected' ? existing.connectedAt ?? at : existing.connectedAt,
        lastCheckedAt: at,
      })
      .where(guard.where(instagramConnections))
      .returning();
    if (!row) throw new ConnectionMissing(guard.projectId);

    await audit({
      projectId: guard.projectId,
      actor: 'system',
      action: 'connection.state_changed',
      subjectKind: 'instagram_connection',
      subjectId: row.providerAccountId,
      details: { from: existing.state, to: state, reason: options.reason ?? null },
      occurredAt: at,
    });
    return row;
  });
}

/**
 * BR1.10: publishing is refused before any provider call while the state is not
 * `Connected`. A project with no connection row is not connected either.
 */
export function publishBlocked(state: ConnectionState | null | undefined): boolean {
  return state !== 'Connected';
}
