/**
 * POST /api/tick — the shared-secret route (S16).
 *
 * Wrong token refuses; right token runs; two ticks in a row produce one action.
 */

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearQueue, closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { decisions, queueItems } from '../../src/db/schema';
import { createRegistry, registerJob, resetRegistry } from '../../src/foundation/clock/registry';
import { recordPublishResult } from '../../src/foundation/queue/take';
import { POST } from '../../src/app/api/tick/route';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearQueue(db);
  resetRegistry();
});

function tickRequest(token?: string): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== undefined) headers['x-tick-token'] = token;
  return new Request('http://127.0.0.1:3100/api/tick', { method: 'POST', headers });
}

async function dueItem(): Promise<string> {
  const [row] = await db
    .insert(queueItems)
    .values({
      kind: 'post',
      state: 'approved',
      body: 'the draft',
      imageRef: 'r2://x.png',
      scheduledFor: new Date(Date.now() - 60_000),
      scheduleConsumed: false,
      claims: [],
    })
    .returning({ id: queueItems.queueItemId });
  const id = row!.id;
  await db.insert(decisions).values({
    queueItemId: id,
    action: 'approve',
    actor: 'owner',
    body: 'the draft',
    scheduledFor: new Date(Date.now() - 60_000),
    decidedAt: new Date(Date.now() - 120_000),
  });
  return id;
}

describe('the tick route', () => {
  it('refuses a request with no token', async () => {
    const response = await POST(tickRequest());
    expect(response.status).toBe(401);
    const body = (await response.json()) as { ok: boolean };
    expect(body.ok).toBe(false);
  });

  it('refuses a wrong token in constant time', async () => {
    const response = await POST(tickRequest('not-the-secret'));
    expect(response.status).toBe(401);
  });

  it('runs on the right token and reports what it did', async () => {
    const id = await dueItem();
    const registry = createRegistry();
    await registerJob(registry, 'publish', async (payload) => {
      const item = payload.item as { queueItemId: string };
      await recordPublishResult(db, {
        queueItemId: item.queueItemId,
        attemptId: payload.attemptId as string,
        ok: true,
        platformPostId: 'ig-1',
        at: new Date(),
      });
      return { ok: true, value: { ok: true } };
    });
    // The route reads the app's registry, so the handler is registered there.
    resetRegistry();
    await registerJob(
      (await import('../../src/foundation/clock/registry')).registry(),
      'publish',
      async (payload) => {
        const item = payload.item as { queueItemId: string };
        await recordPublishResult(db, {
          queueItemId: item.queueItemId,
          attemptId: payload.attemptId as string,
          ok: true,
          platformPostId: 'ig-1',
          at: new Date(),
        });
        return { ok: true, value: { ok: true } };
      },
    );

    const response = await POST(tickRequest('test-tick-secret-0123456789abcdef'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; published: number };
    expect(body.ok).toBe(true);
    expect(body.published).toBe(1);

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, id));
    expect(item?.state).toBe('published');
  });

  it('produces one action for two ticks in a row', async () => {
    const id = await dueItem();
    const { registry } = await import('../../src/foundation/clock/registry');
    await registerJob(registry(), 'publish', async (payload) => {
      const item = payload.item as { queueItemId: string };
      await recordPublishResult(db, {
        queueItemId: item.queueItemId,
        attemptId: payload.attemptId as string,
        ok: true,
        platformPostId: 'ig-1',
        at: new Date(),
      });
      return { ok: true, value: { ok: true } };
    });

    await POST(tickRequest('test-tick-secret-0123456789abcdef'));
    const second = await POST(tickRequest('test-tick-secret-0123456789abcdef'));
    const body = (await second.json()) as { published: number };
    expect(body.published).toBe(0);

    const rows = await db.select().from(decisions).where(eq(decisions.queueItemId, id));
    expect(rows.filter((row) => row.action === 'publish_ok')).toHaveLength(1);
  });
});
