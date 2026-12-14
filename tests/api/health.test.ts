/**
 * GET /api/health — reachable without a session, and without a secret.
 *
 * The last case is the one that matters operationally: when the database is gone
 * the endpoint still answers, and it says so.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, openTestDb } from '../setup';
import { setDb, type Db } from '../../src/db/client';
import { GET } from '../../src/app/api/health/route';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
});

afterEach(() => {
  setDb(db);
});

describe('the health route', () => {
  it('says the app and the database are up while the database answers', async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { app: string; db: string; lastTickAt: string | null; version: string };
    expect(body.app).toBe('ok');
    expect(body.db).toBe('ok');
    expect(body.version).toBeTruthy();
    expect(typeof body.lastTickAt).toBe('string');
  });

  it('never includes a secret, a token or a connection string', async () => {
    const response = await GET();
    const text = await response.text();
    expect(text).not.toContain(process.env.TICK_SECRET ?? 'no-tick-secret');
    expect(text).not.toContain(process.env.SESSION_SECRET ?? 'no-session-secret');
    expect(text).not.toContain('postgres://');
    expect(Object.keys(JSON.parse(text) as Record<string, unknown>).sort()).toEqual(
      ['app', 'db', 'lastTickAt', 'version'].sort(),
    );
  });

  it('reports a database that is not there as not ok, without throwing', async () => {
    // Point the handle at a port nothing listens on, so the answer cannot depend
    // on whatever is running on this machine.
    const savedUrl = process.env.DATABASE_URL;
    const savedDriver = process.env.DATABASE_DRIVER;
    process.env.DATABASE_URL = 'postgres://nobody@127.0.0.1:1/nothing';
    delete process.env.DATABASE_DRIVER;

    try {
      setDb(null);
      const response = await GET();
      const body = (await response.json()) as { db: string; app: string };
      expect(body.db).toBe('fail');
      expect(body.app).toBe('ok');
      expect(response.status).toBe(503);
    } finally {
      process.env.DATABASE_URL = savedUrl;
      if (savedDriver !== undefined) process.env.DATABASE_DRIVER = savedDriver;
    }
  });
});
