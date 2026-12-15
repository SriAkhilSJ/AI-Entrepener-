/** Connection guard edge tests (kept separate from repo tests for clarity). */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { instagramConnections } from '../../src/foundation/db/schema';
import {
  connectInstagramAccount,
  connectionBanner,
  requireConnected,
} from '../../src/foundation/instagram/connection';
import { InstagramError } from '../../src/foundation/instagram/errors';
import { closeTestDb, openTestDb } from '../setup';
import { NOW, PROJECT_A, PROJECT_B, seedInstagram, type InstagramFixture } from './helpers';

let db: Db;
let fx: InstagramFixture;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  fx = await seedInstagram(db);
});

describe('u5 connection', () => {
  it('refuses publishing calls when connection is missing or not Connected', async () => {
    await db.delete(instagramConnections).where(eq(instagramConnections.projectId, PROJECT_A));
    await expect(requireConnected(db, PROJECT_A)).rejects.toMatchObject({ code: 'CONNECTION_REQUIRED' });
    await db.update(instagramConnections).set({ state: 'Error' }).where(eq(instagramConnections.projectId, PROJECT_B));
    await expect(requireConnected(db, PROJECT_B)).rejects.toMatchObject({ code: 'CONNECTION_REQUIRED' });
  });

  it('connects an unbound project and reports a banner state without token data', async () => {
    await db.delete(instagramConnections).where(eq(instagramConnections.projectId, PROJECT_B));
    const before = await connectionBanner(db, PROJECT_B);
    expect(before).toMatchObject({ state: 'Disconnected', connected: false, banner: true });
    const after = await connectInstagramAccount(db, {
      projectId: PROJECT_B,
      providerAccountId: fx.providerAccountB,
      username: 'beta-new',
      now: NOW,
    });
    expect(after).toMatchObject({ state: 'Connected', connected: true, banner: false, username: 'beta-new' });
    const row = await db
      .select()
      .from(instagramConnections)
      .where(eq(instagramConnections.projectId, PROJECT_B));
    expect(row[0]?.providerAccountId).toBe(fx.providerAccountB);
    expect(JSON.stringify(after)).not.toContain('token');
  });

  it('rejects empty connect input and already-bound accounts', async () => {
    await expect(
      connectInstagramAccount(db, { projectId: PROJECT_B, providerAccountId: ' ', username: 'x', now: NOW }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    try {
      await connectInstagramAccount(db, {
        projectId: PROJECT_B,
        providerAccountId: fx.providerAccountA,
        username: 'other',
        now: NOW,
      });
      expect.fail('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(InstagramError);
      expect((error as InstagramError).code).toBe('ACCOUNT_ALREADY_BOUND');
    }
  });
});
