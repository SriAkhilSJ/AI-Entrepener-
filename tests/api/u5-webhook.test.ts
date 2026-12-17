/** /api/webhooks/instagram route: C12 public ingress, no cookie required. */

import { createHmac } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/client';
import { POST as webhookPost } from '../../src/app/api/webhooks/instagram/route';
import { configureInstagramDepsForTests } from '../../src/foundation/instagram/runtime';
import { comments, dmMessages, webhookEvents } from '../../src/foundation/db/u5-schema';
import { closeTestDb, openTestDb } from '../setup';
import {
  APP_SECRET,
  NOW,
  captureLogger,
  captureMetrics,
  seedInstagram,
  type InstagramFixture,
} from '../instagram/helpers';

let db: Db;
let fx: InstagramFixture;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  configureInstagramDepsForTests(null);
  await closeTestDb();
});
afterEach(() => {
  configureInstagramDepsForTests(null);
});
beforeEach(async () => {
  fx = await seedInstagram(db);
  const { logger } = captureLogger();
  const metrics = captureMetrics();
  configureInstagramDepsForTests({
    appSecret: APP_SECRET,
    now: () => NOW,
    logger,
    metricsPort: metrics.port as never,
  });
});

function signedRequest(payload: unknown, secret: string = APP_SECRET): Request {
  const raw = JSON.stringify(payload);
  const sig = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
  return new Request('http://127.0.0.1:3100/api/webhooks/instagram', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig },
    body: raw,
  });
}

const commentPayload = (id = 'comment-route-1') => ({
  object: 'instagram',
  entry: [
    {
      id: fx.providerAccountA,
      time: 1765340000,
      changes: [{ field: 'comments', value: { id, text: 'hi', from: { id: 'author' }, media: { id: 'm' } } }],
    },
  ],
});

const messagePayload = (id = 'msg-route-1') => ({
  object: 'instagram',
  entry: [
    {
      id: fx.providerAccountA,
      time: 1765340000,
      changes: [{ field: 'messages', value: { id, text: 'hey', from: { id: 'buyer-route' } } }],
    },
  ],
});

describe('/api/webhooks/instagram', () => {
  it('refuses invalid signature with 401 and writes nothing', async () => {
    const response = await webhookPost(signedRequest(commentPayload(), 'wrong-secret'));
    expect(response.status).toBe(401);
    const body = (await response.json()) as { ok: boolean; error: { code: string } };
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('BAD_SIGNATURE');
    expect(await db.select().from(webhookEvents)).toHaveLength(0);
    expect(await db.select().from(comments)).toHaveLength(0);
  });

  it('refuses unknown account with 404', async () => {
    const payload = {
      object: 'instagram',
      entry: [
        {
          id: 'ig-unknown',
          time: 1765340000,
          changes: [{ field: 'comments', value: { id: 'c', text: 'x', from: { id: 'a' } } }],
        },
      ],
    };
    const response = await webhookPost(signedRequest(payload));
    expect(response.status).toBe(404);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('UNKNOWN_ACCOUNT');
    expect(await db.select().from(webhookEvents)).toHaveLength(0);
  });

  it('accepts verified comment/message events without any owner cookie and returns 200', async () => {
    const first = await webhookPost(signedRequest(commentPayload()));
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as { ok: boolean; processed: number; duplicates: number };
    expect(firstBody).toMatchObject({ ok: true, processed: 1, duplicates: 0 });
    // No cookie was sent; comment stored.
    expect(await db.select().from(comments)).toHaveLength(1);

    const duplicate = await webhookPost(signedRequest(commentPayload()));
    expect(duplicate.status).toBe(200);
    const dupBody = (await duplicate.json()) as { processed: number; duplicates: number };
    expect(dupBody).toMatchObject({ processed: 0, duplicates: 1 });
    expect(await db.select().from(comments)).toHaveLength(1);

    const msg = await webhookPost(signedRequest(messagePayload()));
    expect(msg.status).toBe(200);
    const msgs = await db.select().from(dmMessages);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ direction: 'inbound', providerMessageId: 'msg-route-1', state: 'Received' });
  });

  it('refuses unpermitted field with 400 and writes no domain rows for that event', async () => {
    const payload = {
      object: 'instagram',
      entry: [
        {
          id: fx.providerAccountA,
          time: 1765340000,
          changes: [{ field: 'story_likes', value: { id: 'x' } }],
        },
      ],
    };
    const response = await webhookPost(signedRequest(payload));
    expect(response.status).toBe(400);
    expect(await db.select().from(webhookEvents)).toHaveLength(0);
  });

  it('handles malformed JSON with 400 even with a valid signature', async () => {
    const raw = '{not json';
    const sig = `sha256=${createHmac('sha256', APP_SECRET).update(raw).digest('hex')}`;
    const req = new Request('http://127.0.0.1:3100/api/webhooks/instagram', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig },
      body: raw,
    });
    const response = await webhookPost(req);
    expect(response.status).toBe(400);
  });
});
