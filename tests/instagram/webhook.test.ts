/** C12 webhook signature, project resolution, event key and atomic dedupe. */

import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import {
  comments,
  conversations,
  dmMessages,
  webhookEvents,
} from '../../src/foundation/db/u5-schema';
import {
  handleInstagramWebhook,
  verifyInstagramSignature,
  webhookEventKey,
} from '../../src/foundation/instagram/webhook';
import { closeConversation } from '../../src/foundation/instagram/dm';
import { auditRows } from '../fixtures/u1';
import { closeTestDb, openTestDb } from '../setup';
import {
  APP_SECRET,
  NOW,
  PROJECT_A,
  PROJECT_B,
  captureLogger,
  captureMetrics,
  seedInstagram,
  type InstagramFixture,
} from './helpers';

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

function sign(body: string, secret: string = APP_SECRET): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

function webhookRequest(
  payload: unknown,
  options: { signature?: string | null } = {},
): Request {
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const sig = options.signature === undefined ? sign(raw) : options.signature;
  if (sig !== null) headers['x-hub-signature-256'] = sig;
  return new Request('http://127.0.0.1:3100/api/webhooks/instagram', {
    method: 'POST',
    headers,
    body: raw,
  });
}

function commentBody(overrides: { id?: string; time?: number; text?: string; verb?: string; account?: string } = {}) {
  const value: Record<string, unknown> = {
    id: overrides.id ?? 'comment-1',
    text: overrides.text ?? 'Nice post',
    from: { id: 'author-1', username: 'viewer' },
    media: { id: 'media-1' },
  };
  if (overrides.verb !== undefined) value.verb = overrides.verb;
  return {
    object: 'instagram',
    entry: [
      {
        id: overrides.account ?? fx.providerAccountA,
        time: overrides.time ?? 1765340000,
        changes: [{ field: 'comments', value }],
      },
    ],
  };
}

function messageBody(overrides: { id?: string; time?: number; text?: string; from?: string } = {}) {
  return {
    object: 'instagram',
    entry: [
      {
        id: fx.providerAccountA,
        time: overrides.time ?? 1765340000,
        changes: [
          {
            field: 'messages',
            value: {
              id: overrides.id ?? 'msg-1',
              text: overrides.text ?? 'Is this available?',
              from: { id: overrides.from ?? 'buyer-1' },
            },
          },
        ],
      },
    ],
  };
}

describe('u5 webhook', () => {
  it('verifies HMAC signatures with timing-safe comparison semantics', () => {
    const raw = '{"hello":"world"}';
    expect(verifyInstagramSignature(raw, sign(raw), APP_SECRET)).toBe(true);
    expect(verifyInstagramSignature(raw, sign(raw, 'wrong'), APP_SECRET)).toBe(false);
    expect(verifyInstagramSignature(raw, null, APP_SECRET)).toBe(false);
    expect(verifyInstagramSignature(raw, 'sha256=short', APP_SECRET)).toBe(false);
    expect(verifyInstagramSignature(raw, sign(raw), '')).toBe(false);
  });

  it('refuses invalid/missing signature 401, audits portfolio-level only and writes no domain rows', async () => {
    const captured = captureLogger();
    const result = await handleInstagramWebhook(db, webhookRequest(commentBody(), { signature: null }), {
      appSecret: APP_SECRET,
      now: () => NOW,
      logger: captured.logger,
    });
    expect(result.status).toBe(401);
    expect(result.outcome).toBe('bad_signature');
    expect(await db.select().from(webhookEvents)).toHaveLength(0);
    expect(await db.select().from(comments)).toHaveLength(0);
    const audits = await auditRows(db);
    expect(audits.some((a) => a.action === 'instagram.webhook_refused' && a.subjectId === 'signature_failure')).toBe(true);
    expect(JSON.stringify(captured.lines)).not.toContain('secret');
  });

  it('refuses unknown account 404 with portfolio audit and no domain rows', async () => {
    const result = await handleInstagramWebhook(
      db,
      webhookRequest(commentBody({ account: 'ig-unknown-account' })),
      { appSecret: APP_SECRET, now: () => NOW, logger: captureLogger().logger },
    );
    expect(result.status).toBe(404);
    expect(result.outcome).toBe('unknown_account');
    expect(await db.select().from(webhookEvents)).toHaveLength(0);
    expect(await db.select().from(comments)).toHaveLength(0);
    const audits = await auditRows(db);
    const audit = audits.find((a) => a.action === 'instagram.webhook_refused' && (a.subjectId ?? '').startsWith('unknown_account:'));
    expect(audit).toBeTruthy();
    // No raw account id in audit details.
    expect(JSON.stringify(audit)).not.toContain('ig-unknown-account');
  });

  it('accepts a verified comment event once, dedupes identical replay and emits comment fact', async () => {
    const captured = captureLogger();
    const metrics = captureMetrics();
    const payload = commentBody();
    const first = await handleInstagramWebhook(db, webhookRequest(payload), {
      appSecret: APP_SECRET,
      now: () => NOW,
      logger: captured.logger,
      metricsPort: metrics.port as never,
    });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ processed: 1, duplicates: 0 });
    const commentRows = await db.select().from(comments);
    expect(commentRows).toHaveLength(1);
    expect(commentRows[0]).toMatchObject({
      projectId: PROJECT_A,
      providerCommentId: 'comment-1',
      kind: 'comment',
      state: 'New',
      text: 'Nice post',
    });
    expect(metrics.facts).toHaveLength(1);
    expect(metrics.facts[0]).toMatchObject({ kind: 'comment' });
    expect(JSON.stringify(metrics.facts)).not.toContain('Nice post');
    const events = await db.select().from(webhookEvents);
    expect(events).toHaveLength(1);
    expect(events[0]?.processedAt).not.toBeNull();

    const replay = await handleInstagramWebhook(db, webhookRequest(payload), {
      appSecret: APP_SECRET,
      now: () => NOW,
      logger: captured.logger,
    });
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({ processed: 0, duplicates: 1 });
    expect(await db.select().from(webhookEvents)).toHaveLength(1);
    expect(await db.select().from(comments)).toHaveLength(1);
  });

  it('treats a distinct later event for the same provider object as a new event key (not a duplicate)', async () => {
    const firstBody = commentBody({ time: 1765340000, verb: 'add', text: 'first' });
    const secondBody = commentBody({ time: 1765340030, verb: 'edit', text: 'edited' });
    const key1 = webhookEventKey({
      projectId: PROJECT_A,
      entryId: fx.providerAccountA,
      field: 'comments',
      value: { id: 'comment-1', text: 'first', from: { id: 'author-1' }, media: { id: 'media-1' }, verb: 'add' },
      entryTime: 1765340000,
    });
    const key2 = webhookEventKey({
      projectId: PROJECT_A,
      entryId: fx.providerAccountA,
      field: 'comments',
      value: { id: 'comment-1', text: 'edited', from: { id: 'author-1' }, media: { id: 'media-1' }, verb: 'edit' },
      entryTime: 1765340030,
    });
    expect(key1).not.toBe(key2);
    const logger = captureLogger().logger;
    expect((await handleInstagramWebhook(db, webhookRequest(firstBody), { appSecret: APP_SECRET, now: () => NOW, logger })).status).toBe(200);
    const second = await handleInstagramWebhook(db, webhookRequest(secondBody), { appSecret: APP_SECRET, now: () => NOW, logger });
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ processed: 1, duplicates: 0 });
    expect(await db.select().from(webhookEvents)).toHaveLength(2);
    // Same providerCommentId is still one comment row.
    expect(await db.select().from(comments)).toHaveLength(1);
  });

  it('ingests messages, upserts the 24h conversation window, dedupes inbound messages and reopens a closed conversation', async () => {
    const logger = captureLogger().logger;
    const first = await handleInstagramWebhook(db, webhookRequest(messageBody({ id: 'msg-1', from: 'buyer-1' })), {
      appSecret: APP_SECRET,
      now: () => NOW,
      logger,
    });
    expect(first.status).toBe(200);
    const convRows = await db.select().from(conversations);
    expect(convRows).toHaveLength(1);
    expect(convRows[0]).toMatchObject({ projectId: PROJECT_A, participantRef: 'buyer-1', state: 'Open' });
    expect(convRows[0]!.windowExpiresAt.getTime() - convRows[0]!.lastInboundAt.getTime()).toBe(24 * 60 * 60 * 1000);
    const msgs = await db.select().from(dmMessages);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({
      direction: 'inbound',
      providerMessageId: 'msg-1',
      state: 'Received',
      conversationId: convRows[0]!.conversationId,
    });
    // Replay same message event -> duplicate.
    const replay = await handleInstagramWebhook(db, webhookRequest(messageBody({ id: 'msg-1', from: 'buyer-1' })), {
      appSecret: APP_SECRET,
      now: () => NOW,
      logger,
    });
    expect(replay.body).toMatchObject({ processed: 0, duplicates: 1 });
    expect(await db.select().from(dmMessages)).toHaveLength(1);
    // Close then a new permitted inbound message reopens Open with a fresh 24h window.
    await closeConversation(db, { projectId: PROJECT_A, conversationId: convRows[0]!.conversationId }, { now: () => NOW });
    const later = new Date(NOW.getTime() + 30 * 60 * 60 * 1000);
    const reopened = await handleInstagramWebhook(
      db,
      webhookRequest(messageBody({ id: 'msg-2', from: 'buyer-1', time: 1765450000 })),
      { appSecret: APP_SECRET, now: () => later, logger },
    );
    expect(reopened.status).toBe(200);
    const convAfter = await db.select().from(conversations);
    expect(convAfter[0]?.state).toBe('Open');
    expect(convAfter[0]!.windowExpiresAt.getTime() - convAfter[0]!.lastInboundAt.getTime()).toBe(24 * 60 * 60 * 1000);
    expect(await db.select().from(dmMessages)).toHaveLength(2);
  });

  it('refuses unpermitted fields and malformed value ids without writing domain rows', async () => {
    const logger = captureLogger().logger;
    const unpermitted = {
      object: 'instagram',
      entry: [
        {
          id: fx.providerAccountA,
          time: 1765340000,
          changes: [{ field: 'stories', value: { id: 'x' } }],
        },
      ],
    };
    const res1 = await handleInstagramWebhook(db, webhookRequest(unpermitted), { appSecret: APP_SECRET, now: () => NOW, logger });
    expect(res1.status).toBe(400);
    expect(res1.outcome).toBe('unpermitted');
    const malformed = {
      object: 'instagram',
      entry: [{ id: fx.providerAccountA, time: 1765340000, changes: [{ field: 'comments', value: {} }] }],
    };
    const res2 = await handleInstagramWebhook(db, webhookRequest(malformed), { appSecret: APP_SECRET, now: () => NOW, logger });
    expect(res2.status).toBe(400);
    expect(res2.outcome).toBe('invalid_body');
    expect(await db.select().from(webhookEvents)).toHaveLength(0);
    expect(await db.select().from(comments)).toHaveLength(0);
  });

  it('handles concurrent duplicate deliveries atomically: one accepted, one duplicate, no duplicate domain rows', async () => {
    const logger = captureLogger().logger;
    const body = commentBody({ id: 'comment-concurrent' });
    const results = await Promise.all([
      handleInstagramWebhook(db, webhookRequest(body), { appSecret: APP_SECRET, now: () => NOW, logger }),
      handleInstagramWebhook(db, webhookRequest(body), { appSecret: APP_SECRET, now: () => NOW, logger }),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    const processed = results.map((r) => Number(r.body.processed ?? 0));
    const duplicates = results.map((r) => Number(r.body.duplicates ?? 0));
    expect(processed.sort()).toEqual([0, 1]);
    expect(duplicates.sort()).toEqual([0, 1]);
    expect(await db.select().from(webhookEvents)).toHaveLength(1);
    expect(await db.select().from(comments).where(eq(comments.providerCommentId, 'comment-concurrent'))).toHaveLength(1);
  });
});
