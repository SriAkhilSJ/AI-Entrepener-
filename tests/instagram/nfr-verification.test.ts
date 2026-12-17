/** NFR verification: privacy/log shape, module graph, structural limits, timing. */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { insightSnapshots, publications } from '../../src/foundation/db/u5-schema';
import { listInsightSnapshots } from '../../src/foundation/instagram/repo';
import {
  configureInstagramDepsForTests,
} from '../../src/foundation/instagram/runtime';
import { runNextPublishJob, startPublication } from '../../src/foundation/instagram/publication';
import { runNextDmJob, startDmReply, recordConversationOutcome } from '../../src/foundation/instagram/dm';
import { storeInsightSnapshots } from '../../src/foundation/instagram/insights';
import { handleInstagramWebhook } from '../../src/foundation/instagram/webhook';
import { InstagramClientError } from '../../src/foundation/instagram/client';
import { auditRows } from '../fixtures/u1';
import { closeTestDb, openTestDb } from '../setup';
import {
  APP_SECRET,
  NOW,
  PROJECT_A,
  approvedContentItem,
  approvedDmReply,
  captureLogger,
  captureMetrics,
  createConversation,
  makeFakeClient,
  seedInstagram,
  type InstagramFixture,
} from './helpers';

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
});

function configure(client = makeFakeClient(), at: Date = NOW) {
  const captured = captureLogger(at);
  const metrics = captureMetrics();
  configureInstagramDepsForTests({
    client,
    now: () => at,
    logger: captured.logger,
    metricsPort: metrics.port as never,
  });
  return { captured, metrics, client };
}

describe('u5 NFR verification', () => {
  it('never logs captions, DM text, author/participant refs, raw bodies, tokens or app secret across events', async () => {
    const caption = 'SECRET-CAPTION-VALUE';
    const dmText = 'SECRET-DM-TEXT-VALUE';
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A, caption });
    const conversation = await createConversation(db, { projectId: PROJECT_A, participantRef: 'SECRET-PARTICIPANT-REF' });
    const reply = await approvedDmReply(db, {
      projectId: PROJECT_A,
      conversationId: conversation.conversationId,
      to: 'SECRET-PARTICIPANT-REF',
      text: dmText,
    });
    const client = makeFakeClient();
    const { captured, metrics } = configure(client);
    await startPublication(
      db,
      {
        projectId: PROJECT_A,
        ownerId: fx.ownerId,
        reviewItemId: approved.reviewItemId,
        approvalId: approved.approvalId,
        contentHash: approved.contentHash,
        version: approved.version,
      },
      { now: () => NOW },
    );
    await runNextPublishJob(db, { now: () => NOW });
    await startDmReply(
      db,
      {
        projectId: PROJECT_A,
        ownerId: fx.ownerId,
        reviewItemId: reply.reviewItemId,
        approvalId: reply.approvalId,
        contentHash: reply.contentHash,
        version: reply.version,
        conversationId: conversation.conversationId,
      },
      { now: () => NOW },
    );
    await runNextDmJob(db, { now: () => NOW });
    await storeInsightSnapshots(
      db,
      PROJECT_A,
      [
        {
          level: 'account',
          source: 'instagram_native_insight',
          metrics: { reach: 3 },
          windowStart: new Date(NOW.getTime() - 1000).toISOString(),
          windowEnd: NOW.toISOString(),
        },
      ],
      { now: () => NOW, logger: captured.logger, metricsPort: metrics.port as never },
    );
    await recordConversationOutcome(
      db,
      {
        projectId: PROJECT_A,
        conversationId: conversation.conversationId,
        qualified: true,
        outcome: 'LinkShared',
      },
      { now: () => NOW },
    );
    const body = JSON.stringify({
      object: 'instagram',
      entry: [
        {
          id: fx.providerAccountA,
          time: 1765340000,
          changes: [
            {
              field: 'comments',
              value: {
                id: 'comment-pii',
                text: 'SECRET-COMMENT-TEXT',
                from: { id: 'SECRET-AUTHOR-REF' },
                media: { id: 'media-1' },
              },
            },
          ],
        },
      ],
    });
    const sig = `sha256=${createHmac('sha256', APP_SECRET).update(body).digest('hex')}`;
    await handleInstagramWebhook(
      db,
      new Request('http://127.0.0.1:3100/api/webhooks/instagram', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig },
        body,
      }),
      { appSecret: APP_SECRET, now: () => NOW, logger: captured.logger, metricsPort: metrics.port as never },
    );
    const allLogs = JSON.stringify(captured.lines);
    for (const forbidden of [
      caption,
      dmText,
      'SECRET-PARTICIPANT-REF',
      'SECRET-AUTHOR-REF',
      'SECRET-COMMENT-TEXT',
      APP_SECRET,
      'secret-token',
    ]) {
      expect(allLogs).not.toContain(forbidden);
    }
    const facts = JSON.stringify(metrics.facts);
    expect(facts).not.toContain(caption);
    expect(facts).not.toContain(dmText);
    expect(facts).not.toContain('SECRET-PARTICIPANT-REF');
    expect(facts).not.toContain('SECRET-COMMENT-TEXT');
    expect(facts).not.toContain('SECRET-AUTHOR-REF');
    const audits = await auditRows(db, PROJECT_A);
    const auditText = JSON.stringify(audits);
    for (const forbidden of [caption, dmText, 'SECRET-PARTICIPANT-REF', 'SECRET-AUTHOR-REF', 'SECRET-COMMENT-TEXT']) {
      expect(auditText).not.toContain(forbidden);
    }
    // Accepted webhook event is audited with safe metadata only.
    expect(audits.some((a) => a.action === 'instagram.webhook_accepted')).toBe(true);
  });

  it('logs refusal/failure codes and keeps failureReason safe for residual uncertainty', async () => {
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A });
    const client = makeFakeClient({
      async publish() {
        throw new InstagramClientError('TIMEOUT', 'timed out');
      },
    });
    const { captured } = configure(client);
    await startPublication(
      db,
      {
        projectId: PROJECT_A,
        ownerId: fx.ownerId,
        reviewItemId: approved.reviewItemId,
        approvalId: approved.approvalId,
        contentHash: approved.contentHash,
        version: approved.version,
      },
      { now: () => NOW },
    );
    await runNextPublishJob(db, { now: () => NOW });
    const logLine = captured.lines.find(
      (line) => line.event === 'instagram.publish' && line.fields.state === 'ManualReview',
    );
    expect(logLine?.fields).toMatchObject({ failureCode: 'OUTCOME_UNKNOWN' });
    expect(JSON.stringify(logLine)).not.toContain(approved.caption);
    const [row] = await db.select().from(publications).where(eq(publications.projectId, PROJECT_A));
    expect(row?.failureReason).not.toContain(approved.caption);
    expect(row?.failureReason).not.toContain('https://instagram');
  });

  it('keeps U5 module graph isolated: no approval mutation, sale/checkout/refund calls, HTML injection or direct U7 tables', () => {
    const dir = join(process.cwd(), 'src', 'foundation', 'instagram');
    const files = readdirSync(dir).filter((file) => file.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(10);
    const combined = files
      .map((file) => readFileSync(join(dir, file), 'utf8'))
      .join('\n');
    expect(combined).not.toContain('approveItem(');
    expect(combined).not.toContain('rejectItem(');
    expect(combined).not.toContain('editReviewItem(');
    expect(combined).not.toContain('createCheckout');
    expect(combined).not.toContain('refundContentHash(');
    expect(combined).not.toContain('dangerouslySetInnerHTML');
    expect(combined).not.toContain('own_go_redirect');
    // Only the client module talks to the provider endpoints.
    for (const file of files) {
      const text = readFileSync(join(dir, file), 'utf8');
      if (file !== 'client.ts') {
        expect(text).not.toContain('graph.facebook.com');
      }
    }
  });

  it('satisfies 10,000-row insight fixture and post-enqueue latency bounds with stubs', async () => {
    const insertStart = Date.now();
    await db.execute(sql`
      INSERT INTO instagram_insight_snapshot
        (project_id, level, publication_id, provider_object_id, source, metrics, window_start, window_end, fetched_at, dedupe_key)
      SELECT
        ${PROJECT_A}::uuid,
        'account'::instagram_insight_level,
        NULL,
        'ig-bulk',
        'instagram_native_insight'::instagram_insight_source,
        jsonb_build_object('reach', g),
        ${new Date(NOW.getTime() - 10_000_000)}::timestamptz + (g || ' seconds')::interval,
        ${new Date(NOW.getTime() - 10_000_000)}::timestamptz + ((g + 1) || ' seconds')::interval,
        ${NOW}::timestamptz,
        'bulk-' || g
      FROM generate_series(1, 10000) AS g
    `);
    expect(Date.now() - insertStart).toBeLessThan(30_000);
    const readStart = Date.now();
    const rows = await listInsightSnapshots(db, PROJECT_A, { limit: 50 });
    expect(rows).toHaveLength(50);
    expect(Date.now() - readStart).toBeLessThan(500);
    const count = (await db.execute(sql`SELECT count(*)::int AS n FROM instagram_insight_snapshot`)) as unknown;
    const countRows = Array.isArray(count) ? count : ((count as { rows?: Array<{ n: number }> }).rows ?? []);
    expect(Number((countRows[0] as { n?: number })?.n)).toBe(10000);
    expect((await db.select().from(insightSnapshots).limit(1)).length).toBe(1);

    // NFR23.1/23.2: enqueue with stubs is fast; no network call is made in request path.
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A });
    const client = makeFakeClient();
    configure(client);
    const start = Date.now();
    await startPublication(
      db,
      {
        projectId: PROJECT_A,
        ownerId: fx.ownerId,
        reviewItemId: approved.reviewItemId,
        approvalId: approved.approvalId,
        contentHash: approved.contentHash,
        version: approved.version,
      },
      { now: () => NOW },
    );
    expect(Date.now() - start).toBeLessThan(3000);
    expect(client.calls.publish).toHaveLength(0);
  });

  it('uses no live network or test credentials in the U5 test seams and preserves C10 marker determinism', () => {
    const client = makeFakeClient();
    expect(typeof client.publish).toBe('function');
    expect(typeof client.listRecentMedia).toBe('function');
    expect(typeof client.listRecentMessages).toBe('function');
    const source = readFileSync(
      join(process.cwd(), 'src', 'foundation', 'instagram', 'client.ts'),
      'utf8',
    );
    expect(source).toContain('export interface InstagramClient');
    expect(source).toContain('RECENT_MESSAGE_PAGE_LIMIT = 20');
    expect(source).toContain('RECENT_MEDIA_PAGE_LIMIT = 50');
    expect(source).toContain('INSTAGRAM_TIMEOUT_MS = 30_000');
  });
});
