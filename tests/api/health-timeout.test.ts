import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { setDb } from '../../src/db/client';
import { GET } from '../../src/app/api/health/route';
import { setHealthTimeoutMsForTest } from '../../src/foundation/operations/health-config';
import { middleware } from '../../src/middleware';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  setDb(db);
  setHealthTimeoutMsForTest(null);
});

describe('GET /api/health timeout hardening', () => {
  it('returns the frozen four-key 200 body when the database answers', async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['app', 'db', 'lastTickAt', 'version']);
    expect(body.app).toBe('ok');
    expect(body.db).toBe('ok');
  });

  it('returns the frozen four-key 503 body without a status key on hard timeout', async () => {
    const hanging = {
      select: () => ({
        from: () => ({
          orderBy: () => ({
            limit: () => new Promise(() => undefined),
          }),
        }),
      }),
    } as unknown as Db;
    setDb(hanging);
    setHealthTimeoutMsForTest(15);
    const response = await GET();
    expect(response.status).toBe(503);
    const text = await response.text();
    const body = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['app', 'db', 'lastTickAt', 'version']);
    expect(body).toMatchObject({ app: 'ok', db: 'fail', lastTickAt: null });
    expect(body).not.toHaveProperty('status');
    expect(text).not.toContain('sk_test');
  });

  it('middleware keeps /api/health and /api/ready public without session or rate-limit lockout', async () => {
    for (const path of ['/api/health', '/api/ready']) {
      const response = await middleware(new NextRequest(`http://127.0.0.1:3100${path}`));
      expect(response.status).toBe(200);
      expect(response.headers.get('x-middleware-next')).toBe('1');
    }
  });
});
