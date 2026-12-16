/**
 * U5 connection guard: reads U1's InstagramConnection repository, never reads
 * the token itself, and exposes the owner-visible banner state.
 */

import { and, eq } from 'drizzle-orm';
import type { Db, Tx } from '../db/client';
import { instagramConnections, type ConnectionState, type InstagramConnectionRow } from '../db/schema';
import { scope } from '../db/tenancy';
import { AccountAlreadyBound, connect, getConnection, setConnectionState } from '../connection/store';
import { requireOwnedProject } from '../project/repo';
import { putSecret, removeSecret } from '../secret/store';
import { InstagramError } from './errors';

type Handle = Db | Tx;

export type ConnectionStatus = {
  projectId: string;
  state: ConnectionState | 'Disconnected';
  connected: boolean;
  banner: boolean;
  message: string;
  providerAccountId: string | null;
  username: string | null;
};

export async function findProjectByProviderAccountId(
  db: Handle,
  providerAccountId: string,
): Promise<InstagramConnectionRow | null> {
  const [row] = await db
    .select()
    .from(instagramConnections)
    .where(eq(instagramConnections.providerAccountId, providerAccountId))
    .limit(1);
  return row ?? null;
}

export async function requireConnected(
  db: Handle,
  rawProjectId: string,
): Promise<InstagramConnectionRow> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await db
    .select()
    .from(instagramConnections)
    .where(eq(instagramConnections.projectId, projectId))
    .limit(1);
  if (!row) {
    throw new InstagramError('CONNECTION_REQUIRED', 'Connect an Instagram account before publishing or sending.', {
      field: 'connection',
    });
  }
  if (row.state !== 'Connected') {
    throw new InstagramError('CONNECTION_REQUIRED', 'The Instagram connection is not connected. Reconnect it to continue.', {
      field: 'connection',
    });
  }
  return row;
}

export async function connectionBanner(db: Handle, rawProjectId: string): Promise<ConnectionStatus> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await db
    .select()
    .from(instagramConnections)
    .where(eq(instagramConnections.projectId, projectId))
    .limit(1);
  const state = row?.state ?? 'Disconnected';
  const connected = state === 'Connected';
  return {
    projectId,
    state,
    connected,
    banner: !connected,
    message: connected
      ? 'Instagram is connected.'
      : 'Instagram is not connected. Reconnect the account to resume publishing and replies.',
    providerAccountId: row?.providerAccountId ?? null,
    username: row?.username ?? null,
  };
}

export async function connectInstagramAccount(
  db: Db,
  input: { projectId: string; providerAccountId: string; username: string; now?: Date },
): Promise<ConnectionStatus> {
  const projectId = scope(input.projectId).projectId;
  const providerAccountId = input.providerAccountId?.trim() ?? '';
  const username = input.username?.trim() ?? '';
  if (providerAccountId === '' || username === '') {
    throw new InstagramError('INVALID_INPUT', 'A connection needs the provider account id and a username.', {
      field: 'connection',
    });
  }
  try {
    await connect(db, projectId, {
      providerAccountId,
      username,
      ...(input.now === undefined ? {} : { now: input.now }),
    });
  } catch (error) {
    if (error instanceof AccountAlreadyBound) {
      throw new InstagramError('ACCOUNT_ALREADY_BOUND', 'That Instagram account is already connected to another project.', {
        field: 'providerAccountId',
      });
    }
    throw error;
  }
  return connectionBanner(db, projectId);
}

export async function reconnectInstagramAccount(
  db: Db,
  input: { projectId: string; now?: Date; reason?: string },
): Promise<ConnectionStatus> {
  const projectId = scope(input.projectId).projectId;
  const row = await getConnection(db, projectId);
  if (!row) {
    throw new InstagramError('CONNECTION_REQUIRED', 'No Instagram connection exists for this project.', {
      field: 'connection',
    });
  }
  if (row.state !== 'Connected') {
    // Revoked/Error -> Connected is a valid re-authorisation; Disconnected connects via connect route.
    await setConnectionState(db, projectId, 'Connected', {
      ...(input.now === undefined ? {} : { now: input.now }),
      ...(input.reason === undefined ? {} : { reason: input.reason }),
    });
  }
  return connectionBanner(db, projectId);
}

export async function getConnectedOrThrowForCall(
  db: Handle,
  projectId: string,
): Promise<{ state: ConnectionState; providerAccountId: string; username: string }> {
  const row = await requireConnected(db, projectId);
  return { state: row.state, providerAccountId: row.providerAccountId, username: row.username };
}

/* -------------------------------------------------------------------------- *
 * Additive U8 Console connection ports (display, token-storing connect,
 * disconnect). Tokens are stored only through U1's secret store and are never
 * returned, logged, or persisted in the response DTO.
 * -------------------------------------------------------------------------- */

export type ConnectionDisplayState =
  | 'connected'
  | 'not_connected'
  | 'reconnecting'
  | 'reconnect_failed'
  | 'token_expiring';

export type ConnectionDisplay = {
  state: ConnectionDisplayState;
  banner: boolean;
  message: string;
  providerAccountId: string | null;
  username: string | null;
  tokenExpiry: null;
};

export async function readConnectionDisplay(
  db: Db | Tx,
  rawProjectId: string,
): Promise<ConnectionDisplay> {
  const status = await connectionBanner(db, rawProjectId);
  const state: ConnectionDisplayState =
    status.state === 'Connected'
      ? 'connected'
      : status.state === 'Revoked' || status.state === 'Error'
        ? 'reconnect_failed'
        : 'not_connected';
  return {
    state,
    banner: status.banner,
    message: status.message,
    providerAccountId: status.providerAccountId,
    username: status.username,
    tokenExpiry: null,
  };
}

export async function connectInstagramWithToken(
  db: Db,
  ownerId: string,
  input: { projectId: string; providerAccountId: string; username: string; token: string },
  options: { now?: Date } = {},
): Promise<ConnectionDisplay> {
  const projectId = await requireOwnedProject(db, ownerId, input.projectId);
  const providerAccountId = typeof input.providerAccountId === 'string' ? input.providerAccountId.trim() : '';
  const username = typeof input.username === 'string' ? input.username.trim() : '';
  const token = typeof input.token === 'string' ? input.token.trim() : '';
  if (providerAccountId === '' || username === '' || token === '') {
    throw new InstagramError(
      'INVALID_INPUT',
      'A connection needs the provider account id, username and token.',
      { field: providerAccountId === '' ? 'providerAccountId' : username === '' ? 'username' : 'token' },
    );
  }
  await putSecret(
    db,
    { ownerId, projectId },
    'instagram_token',
    token,
    options.now ? { now: options.now } : {},
  );
  try {
    await connectInstagramAccount(db, {
      projectId,
      providerAccountId,
      username,
      ...(options.now ? { now: options.now } : {}),
    });
  } catch (error) {
    try {
      await removeSecret(
        db,
        { ownerId, projectId },
        'instagram_token',
        options.now ? { now: options.now } : {},
      );
    } catch {
      // best-effort cleanup: the original refusal is the one surfaced
    }
    throw error;
  }
  return readConnectionDisplay(db, projectId);
}

export async function disconnectInstagram(
  db: Db,
  ownerId: string,
  input: { projectId: string },
  options: { now?: Date } = {},
): Promise<ConnectionDisplay> {
  const projectId = await requireOwnedProject(db, ownerId, input.projectId);
  await removeSecret(
    db,
    { ownerId, projectId },
    'instagram_token',
    options.now ? { now: options.now } : {},
  );
  const row = await getConnection(db, projectId);
  if (row && row.state !== 'Disconnected') {
    const opts = {
      ...(options.now ? { now: options.now } : {}),
      reason: 'owner_disconnected',
    };
    if (row.state === 'Connected') {
      await setConnectionState(db, projectId, 'Revoked', opts);
    }
    await setConnectionState(db, projectId, 'Disconnected', opts);
  }
  return readConnectionDisplay(db, projectId);
}

export async function revokeForTokenFailure(db: Handle, rawProjectId: string, now: Date): Promise<void> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await db
    .select()
    .from(instagramConnections)
    .where(and(eq(instagramConnections.projectId, projectId), eq(instagramConnections.state, 'Connected')))
    .limit(1);
  if (!row) return;
  await db
    .update(instagramConnections)
    .set({ state: 'Revoked', lastCheckedAt: now })
    .where(eq(instagramConnections.projectId, projectId));
}
