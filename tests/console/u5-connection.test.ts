import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Db } from '../../src/db/client';
import { projectRepo, ProjectNotFound } from '../../src/foundation/project/repo';
import { getSecret, listSecrets } from '../../src/foundation/secret/store';
import {
  connectInstagramWithToken,
  disconnectInstagram,
  readConnectionDisplay,
} from '../../src/foundation/instagram/connection';
import { instagramConnections } from '../../src/foundation/db/schema';
import { eq } from 'drizzle-orm';
import { closeTestDb, openTestDb, NOW } from '../setup';
import { freshConsoleDb, type ConsoleFixture } from './helpers';

let db: Db;
let fx: ConsoleFixture;

const FAKE_TOKEN = 'ig_fixture_token_SECRET_PLANT';

beforeAll(async () => {
  db = await openTestDb();
  fx = await freshConsoleDb(db);
});

afterAll(async () => {
  await closeTestDb();
});

describe('U5 additive connection ports', () => {
  it('connectInstagramWithToken stores the token via U1 secret store and returns a safe display', async () => {
    const display = await connectInstagramWithToken(
      db,
      fx.ownerId,
      {
        projectId: fx.projectId,
        providerAccountId: 'ig-account-1',
        username: '@alpha.studio',
        token: FAKE_TOKEN,
      },
      { now: NOW },
    );
    expect(display).toEqual({
      state: 'connected',
      banner: false,
      message: 'Instagram is connected.',
      providerAccountId: 'ig-account-1',
      username: '@alpha.studio',
      tokenExpiry: null,
    });
    expect(JSON.stringify(display)).not.toContain(FAKE_TOKEN);
    const secret = await getSecret(
      db,
      { ownerId: fx.ownerId, projectId: fx.projectId },
      'instagram_token',
    );
    expect(secret.reveal()).toBe(FAKE_TOKEN);
    const summaries = await listSecrets(db, { ownerId: fx.ownerId, projectId: fx.projectId });
    expect(summaries.map((s) => s.kind)).toContain('instagram_token');
    expect(JSON.stringify(summaries)).not.toContain(FAKE_TOKEN);
  });

  it('connect failure (account already bound elsewhere) removes the stored token best-effort', async () => {
    await expect(
      connectInstagramWithToken(
        db,
        fx.secondOwnerId,
        {
          projectId: fx.secondProjectId,
          providerAccountId: 'ig-account-1',
          username: '@beta.studio',
          token: 'second_fake_token',
        },
        { now: NOW },
      ),
    ).rejects.toMatchObject({ code: 'ACCOUNT_ALREADY_BOUND' });
    const summaries = await listSecrets(db, {
      ownerId: fx.secondOwnerId,
      projectId: fx.secondProjectId,
    });
    expect(summaries.find((s) => s.kind === 'instagram_token')).toBeUndefined();
  });

  it('readConnectionDisplay maps connected / not connected / reconnect failed and never returns a token', async () => {
    const connected = await readConnectionDisplay(db, fx.projectId);
    expect(connected.state).toBe('connected');
    const notConnected = await readConnectionDisplay(db, fx.secondProjectId);
    expect(notConnected.state).toBe('not_connected');
    expect(notConnected.tokenExpiry).toBeNull();
    expect(JSON.stringify(notConnected)).not.toContain('token=');
    await db
      .update(instagramConnections)
      .set({ state: 'Error' })
      .where(eq(instagramConnections.projectId, fx.projectId));
    const failed = await readConnectionDisplay(db, fx.projectId);
    expect(failed.state).toBe('reconnect_failed');
  });

  it('disconnectInstagram removes the token idempotently, moves state to Disconnected and leaves history untouched', async () => {
    const first = await disconnectInstagram(db, fx.ownerId, { projectId: fx.projectId }, { now: NOW });
    expect(first.state).toBe('not_connected');
    expect(first.username).toBe('@alpha.studio');
    expect(JSON.stringify(first)).not.toContain(FAKE_TOKEN);
    const summaries = await listSecrets(db, { ownerId: fx.ownerId, projectId: fx.projectId });
    expect(summaries.find((s) => s.kind === 'instagram_token')).toBeUndefined();
    const row = await db
      .select()
      .from(instagramConnections)
      .where(eq(instagramConnections.projectId, fx.projectId));
    expect(row[0]?.state).toBe('Disconnected');
    const second = await disconnectInstagram(db, fx.ownerId, { projectId: fx.projectId }, { now: NOW });
    expect(second.state).toBe('not_connected');
  });

  it('refuses foreign or unknown projects and invalid input', async () => {
    await expect(readConnectionDisplay(db, 'not-a-uuid')).rejects.toThrow();
    await expect(
      connectInstagramWithToken(
        db,
        fx.secondOwnerId,
        {
          projectId: fx.projectId,
          providerAccountId: 'ig-other',
          username: '@x',
          token: 'tok',
        },
        { now: NOW },
      ),
    ).rejects.toBeInstanceOf(ProjectNotFound);
    await expect(
      connectInstagramWithToken(
        db,
        fx.ownerId,
        { projectId: fx.projectId, providerAccountId: '', username: '@x', token: 'tok' },
        { now: NOW },
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      disconnectInstagram(db, fx.secondOwnerId, { projectId: fx.projectId }, { now: NOW }),
    ).rejects.toBeInstanceOf(ProjectNotFound);
    const project = await projectRepo(fx.ownerId, { db }).get(fx.projectId as never);
    expect(project).not.toBeNull();
  });
});
