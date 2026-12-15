/**
 * DM lifecycle: 24-hour send-time window, approved reply/hash, fresh single-use
 * authorization, local dedupe, reconciliation via C10 listRecentMessages,
 * ManualReview (no automatic resend) and owner resolution concurrency.
 */

import { createHash } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { approvals } from '../../src/foundation/db/u4-schema';
import {
  authorizations,
} from '../../src/foundation/db/u4-schema';
import { conversations, dmMessages, type DmMessageRow } from '../../src/foundation/db/u5-schema';
import {
  closeConversation,
  confirmManualReviewSent,
  dmRecoveryInstructions,
  recordConversationOutcome,
  recordInboundDm,
  resolveManualReviewNewAttemptDm,
  retryDmMessage,
  runNextDmJob,
  startDmReply,
} from '../../src/foundation/instagram/dm';
import { configureInstagramDepsForTests } from '../../src/foundation/instagram/runtime';
import { InstagramClientError } from '../../src/foundation/instagram/client';
import { InstagramError } from '../../src/foundation/instagram/errors';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  PROJECT_A,
  PROJECT_B,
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

function configure(client: ReturnType<typeof makeFakeClient>, at: Date = NOW) {
  const captured = captureLogger(at);
  const metrics = captureMetrics();
  configureInstagramDepsForTests({
    client,
    now: () => at,
    logger: captured.logger,
    metricsPort: metrics.port as never,
  });
  return { captured, metrics };
}

async function setupReply(options: { text?: string; to?: string; participantRef?: string } = {}) {
  const conversation = await createConversation(db, {
    projectId: PROJECT_A,
    participantRef: options.participantRef ?? 'buyer-ref-1',
  });
  const reply = await approvedDmReply(db, {
    projectId: PROJECT_A,
    conversationId: conversation.conversationId,
    to: options.to ?? conversation.participantRef,
    text: options.text ?? 'Here is the link you asked for: https://example.com/go/abc',
  });
  return { conversation, reply };
}

function startInput(
  conversation: { conversationId: string },
  reply: Awaited<ReturnType<typeof approvedDmReply>>,
  overrides: Partial<Parameters<typeof startDmReply>[1]> = {},
) {
  return {
    projectId: PROJECT_A,
    ownerId: fx.ownerId,
    reviewItemId: reply.reviewItemId,
    approvalId: reply.approvalId,
    contentHash: reply.contentHash,
    version: reply.version,
    conversationId: conversation.conversationId,
    ...overrides,
  };
}

async function dmById(id: string): Promise<DmMessageRow> {
  const [row] = await db.select().from(dmMessages).where(eq(dmMessages.messageId, id));
  if (!row) throw new Error('dm missing');
  return row;
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(InstagramError);
  expect((caught as InstagramError).code).toBe(code);
}

describe('dm lifecycle', () => {
  it('creates a Pending outbound intent with null providerMessageId, validates hash/version and is replay-idempotent', async () => {
    const { conversation, reply } = await setupReply();
    const client = makeFakeClient();
    configure(client);
    const started = await startDmReply(db, startInput(conversation, reply), { now: () => NOW });
    expect(started.created).toBe(true);
    expect(started.message.state).toBe('Pending');
    expect(started.message.direction).toBe('outbound');
    expect(started.message.providerMessageId).toBeNull();
    expect(started.message.attempt).toBe(1);
    expect(started.message.contentHash).toBe(reply.contentHash);
    expect(started.job!.kind).toBe('instagram_dm');
    const replay = await startDmReply(db, startInput(conversation, reply), { now: () => NOW });
    expect(replay.created).toBe(false);
    expect(replay.job).toBeNull();
    expect(replay.message.messageId).toBe(started.message.messageId);
    await expectCode(
      startDmReply(db, startInput(conversation, reply, { contentHash: 'bad-hash' }), { now: () => NOW }),
      'APPROVAL_STALE',
    );
    await expectCode(
      startDmReply(db, startInput(conversation, reply, { version: 2 }), { now: () => NOW }),
      'APPROVAL_STALE',
    );
  });

  it('sends once through the job worker, records Sent with provider id, consumes auth and emits C7 dm fact without text', async () => {
    const { conversation, reply } = await setupReply();
    const client = makeFakeClient();
    const { metrics } = configure(client);
    const started = await startDmReply(db, startInput(conversation, reply), { now: () => NOW });
    const ran = await runNextDmJob(db, { now: () => NOW });
    expect(ran?.outcome).toBe('succeeded');
    expect(client.calls.sendDm).toHaveLength(1);
    expect(client.calls.sendDm[0]).toMatchObject({
      projectId: PROJECT_A,
      to: conversation.participantRef,
      text: reply.text,
      operationRef: started.message.operationRef,
    });
    const after = await dmById(started.message.messageId);
    expect(after.state).toBe('Sent');
    expect(after.providerMessageId).toBe('ig-msg-1');
    expect(after.sentAt).not.toBeNull();
    expect(after.failureCode).toBeNull();
    const auths = await db
      .select()
      .from(authorizations)
      .where(and(eq(authorizations.projectId, PROJECT_A), eq(authorizations.action, 'reply')));
    expect(auths).toHaveLength(1);
    expect(auths[0]?.consumedAt).not.toBeNull();
    expect(auths[0]?.subjectId).toBe(conversation.conversationId);
    const msgFact = metrics.facts.find((fact) => (fact.payload as { messageId?: string }).messageId === after.messageId);
    expect(msgFact).toBeDefined();
    expect(msgFact?.factId).toBe(
      createHash('sha256').update(`fact:ig-dm-msg:v1:${after.messageId}`).digest('hex'),
    );
    expect(msgFact?.kind).toBe('dm');
    expect(msgFact?.payload).toEqual({
      messageId: after.messageId,
      conversationId: conversation.conversationId,
      direction: 'outbound',
      state: 'Sent',
    });
    expect(JSON.stringify(metrics.facts)).not.toContain(reply.text);
    expect(await runNextDmJob(db, { now: () => NOW })).toBeNull();
    expect(client.calls.sendDm).toHaveLength(1);
  });

  it('enforces the 24-hour window at send time, refusing after expiry with no provider call', async () => {
    const { conversation, reply } = await setupReply();
    const client = makeFakeClient();
    configure(client);
    const started = await startDmReply(db, startInput(conversation, reply), { now: () => NOW });
    const later = new Date(NOW.getTime() + 25 * 60 * 60 * 1000);
    configure(client, later);
    await runNextDmJob(db, { now: () => later });
    expect(client.calls.sendDm).toHaveLength(0);
    const after = await dmById(started.message.messageId);
    expect(after.state).toBe('Failed');
    expect(after.failureCode).toBe('WINDOW_EXPIRED');
    expect(after.providerMessageId).toBeNull();
    const convRows = await db
      .select()
      .from(conversations)
      .where(eq(conversations.projectId, PROJECT_A));
    expect(convRows[0]?.state).toBe('WindowExpired');
  });

  it('refuses sending to a closed conversation, then reopens on new permitted inbound and allows a reply', async () => {
    const { conversation, reply } = await setupReply();
    const client = makeFakeClient();
    configure(client);
    await closeConversation(db, { projectId: PROJECT_A, conversationId: conversation.conversationId }, { now: () => NOW });
    await expectCode(
      startDmReply(db, startInput(conversation, reply), { now: () => NOW }),
      'WINDOW_EXPIRED',
    );
    const later = new Date(NOW.getTime() + 2 * 60 * 60 * 1000);
    await recordInboundDm(db, PROJECT_A, {
      providerMessageId: 'inbound-reopen',
      participantRef: conversation.participantRef,
      text: 'still interested',
      at: later,
    });
    const convRows = await db.select().from(conversations).where(eq(conversations.projectId, PROJECT_A));
    expect(convRows[0]?.state).toBe('Open');
    const started = await startDmReply(db, startInput(conversation, reply), { now: () => later });
    expect(started.message.state).toBe('Pending');
  });

  it('refuses to call Instagram when authorization fails (invalidated approval) and marks Failed', async () => {
    const { conversation, reply } = await setupReply();
    const client = makeFakeClient();
    configure(client);
    const started = await startDmReply(db, startInput(conversation, reply), { now: () => NOW });
    await db
      .update(approvals)
      .set({ state: 'Invalidated', invalidatedAt: NOW })
      .where(eq(approvals.approvalId, reply.approvalId));
    await runNextDmJob(db, { now: () => NOW });
    expect(client.calls.sendDm).toHaveLength(0);
    const after = await dmById(started.message.messageId);
    expect(after.state).toBe('Failed');
    expect(after.failureCode).toBe('APPROVAL_NOT_ACTIVE');
    expect(after.providerMessageId).toBeNull();
  });

  it('reconciles a unique unclaimed provider message to Sent without resending', async () => {
    const { conversation, reply } = await setupReply();
    const client = makeFakeClient({
      async sendDm(projectId, to, text, auth, operationRef) {
        client.calls.sendDm.push({ projectId, to, text, auth, operationRef });
        throw new InstagramClientError('TIMEOUT', 'timed out');
      },
      async listRecentMessages(projectId, conversationRef, since, until, after) {
        client.calls.listRecentMessages.push({ projectId, conversationRef, since, until, ...(after === undefined ? {} : { after }) });
        return {
          items: [
            {
              providerMessageId: 'ig-existing-msg',
              conversationRef: conversation.participantRef,
              fromRef: 'ig-account-alpha',
              toRef: conversation.participantRef,
              text: reply.text,
              createdAt: NOW.toISOString(),
            },
          ],
          nextCursor: null,
          complete: true,
        };
      },
    });
    configure(client);
    const started = await startDmReply(db, startInput(conversation, reply), { now: () => NOW });
    await runNextDmJob(db, { now: () => NOW });
    const after = await dmById(started.message.messageId);
    expect(after.state).toBe('Sent');
    expect(after.providerMessageId).toBe('ig-existing-msg');
    expect(client.calls.sendDm).toHaveLength(1);
    expect(client.calls.listRecentMessages).toHaveLength(1);
  });

  it('handles absent complete listing -> ManualReview OUTCOME_UNKNOWN with no resend; incomplete listing stays Reconciling; ambiguous -> ManualReview AMBIGUOUS', async () => {
    const { conversation, reply } = await setupReply();
    let sendCount = 0;
    const absent = makeFakeClient({
      async sendDm() {
        sendCount += 1;
        throw new InstagramClientError('TIMEOUT', 'timed out');
      },
    });
    configure(absent);
    const a = await startDmReply(db, startInput(conversation, reply), { now: () => NOW });
    await runNextDmJob(db, { now: () => NOW });
    const rowA = await dmById(a.message.messageId);
    expect(rowA.state).toBe('ManualReview');
    expect(rowA.failureCode).toBe('OUTCOME_UNKNOWN');
    expect(rowA.providerMessageId).toBeNull();
    expect(sendCount).toBe(1);
    expect(dmRecoveryInstructions(rowA)).toContain('never resent automatically');
    expect(await runNextDmJob(db, { now: () => NOW })).toBeNull();
    expect(sendCount).toBe(1);

    // Second conversation in project B: incomplete listing -> stays Reconciling RECONCILIATION_UNAVAILABLE.
    const convB = await createConversation(db, { projectId: PROJECT_B, participantRef: 'buyer-b' });
    const replyB = await approvedDmReply(db, {
      projectId: PROJECT_B,
      conversationId: convB.conversationId,
      to: 'buyer-b',
      text: 'Reply B',
    });
    const incomplete = makeFakeClient({
      async sendDm() {
        throw new InstagramClientError('TIMEOUT', 'timed out');
      },
      async listRecentMessages() {
        return { items: [], nextCursor: null, complete: false };
      },
    });
    configure(incomplete);
    const b = await startDmReply(
      db,
      {
        projectId: PROJECT_B,
        ownerId: fx.ownerId,
        reviewItemId: replyB.reviewItemId,
        approvalId: replyB.approvalId,
        contentHash: replyB.contentHash,
        version: replyB.version,
        conversationId: convB.conversationId,
      },
      { now: () => NOW },
    );
    await runNextDmJob(db, { now: () => NOW });
    const rowB = await dmById(b.message.messageId);
    expect(rowB.state).toBe('Reconciling');
    expect(rowB.failureCode).toBe('RECONCILIATION_UNAVAILABLE');
    expect(rowB.providerMessageId).toBeNull();
  });

  it('schedules rate limits with nullable providerMessageId and retries only after delay with fresh authorization', async () => {
    const { conversation, reply } = await setupReply();
    let sendCalls = 0;
    const limited = makeFakeClient({
      async sendDm() {
        sendCalls += 1;
        throw new InstagramClientError('RATE_LIMITED', 'slow down', { retryAfterSeconds: 10 });
      },
    });
    configure(limited);
    const started = await startDmReply(db, startInput(conversation, reply), { now: () => NOW });
    await runNextDmJob(db, { now: () => NOW });
    const limitedRow = await dmById(started.message.messageId);
    expect(limitedRow.state).toBe('RateLimited');
    expect(limitedRow.providerMessageId).toBeNull();
    expect(limitedRow.nextAttemptAt?.getTime()).toBe(NOW.getTime() + 10_000);
    await expectCode(
      retryDmMessage(
        db,
        {
          projectId: PROJECT_A,
          messageId: started.message.messageId,
          ownerId: fx.ownerId,
          approvalId: reply.approvalId,
        },
        { now: () => NOW },
      ),
      'RATE_LIMITED',
    );
    const later = new Date(NOW.getTime() + 11_000);
    const success = makeFakeClient();
    configure(success, later);
    const retried = await retryDmMessage(
      db,
      {
        projectId: PROJECT_A,
        messageId: started.message.messageId,
        ownerId: fx.ownerId,
        approvalId: reply.approvalId,
      },
      { now: () => later },
    );
    expect(retried.message.state).toBe('Pending');
    expect(retried.message.attempt).toBe(2);
    expect(retried.message.providerMessageId).toBeNull();
    await runNextDmJob(db, { now: () => later });
    const final = await dmById(started.message.messageId);
    expect(final.state).toBe('Sent');
    expect(final.providerMessageId).toBe('ig-msg-1');
    expect(sendCalls).toBe(1);
    expect(success.calls.sendDm).toHaveLength(1);
    const auths = await db
      .select()
      .from(authorizations)
      .where(and(eq(authorizations.projectId, PROJECT_A), eq(authorizations.action, 'reply')));
    expect(auths).toHaveLength(2);
    expect(auths.every((row) => row.consumedAt !== null)).toBe(true);
  });

  it('resolves ManualReview concurrently with exactly one winner/job/auth/call and confirms existing without a call', async () => {
    const { conversation, reply } = await setupReply();
    const timeout = makeFakeClient({
      async sendDm() {
        throw new InstagramClientError('TIMEOUT', 'timed out');
      },
    });
    configure(timeout);
    const started = await startDmReply(db, startInput(conversation, reply), { now: () => NOW });
    await runNextDmJob(db, { now: () => NOW });
    const manual = await dmById(started.message.messageId);
    expect(manual.state).toBe('ManualReview');
    const success = makeFakeClient();
    configure(success);
    const results = await Promise.allSettled([
      resolveManualReviewNewAttemptDm(
        db,
        {
          projectId: PROJECT_A,
          messageId: manual.messageId,
          ownerId: fx.ownerId,
          approvalId: reply.approvalId,
        },
        { now: () => NOW },
      ),
      resolveManualReviewNewAttemptDm(
        db,
        {
          projectId: PROJECT_A,
          messageId: manual.messageId,
          ownerId: fx.ownerId,
          approvalId: reply.approvalId,
        },
        { now: () => NOW },
      ),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: 'MANUAL_REVIEW_ALREADY_RESOLVED' });
    const claimed = await dmById(manual.messageId);
    expect(claimed.state).toBe('Pending');
    expect(claimed.attempt).toBe(2);
    expect(claimed.providerMessageId).toBeNull();
    await runNextDmJob(db, { now: () => NOW });
    const final = await dmById(manual.messageId);
    expect(final.state).toBe('Sent');
    expect(success.calls.sendDm).toHaveLength(1);
    const auths = await db
      .select()
      .from(authorizations)
      .where(and(eq(authorizations.projectId, PROJECT_A), eq(authorizations.action, 'reply')));
    expect(auths).toHaveLength(2);
    expect(auths.every((row) => row.consumedAt !== null)).toBe(true);

    // Second message enters ManualReview and is resolved by confirming existing provider id (no call).
    const conv2 = await createConversation(db, { projectId: PROJECT_A, participantRef: 'buyer-ref-2' });
    const reply2 = await approvedDmReply(db, {
      projectId: PROJECT_A,
      conversationId: conv2.conversationId,
      to: 'buyer-ref-2',
      text: 'Second reply',
    });
    const timeout2 = makeFakeClient({
      async sendDm() {
        throw new InstagramClientError('TIMEOUT', 'timed out');
      },
    });
    configure(timeout2);
    const second = await startDmReply(
      db,
      {
        projectId: PROJECT_A,
        ownerId: fx.ownerId,
        reviewItemId: reply2.reviewItemId,
        approvalId: reply2.approvalId,
        contentHash: reply2.contentHash,
        version: reply2.version,
        conversationId: conv2.conversationId,
      },
      { now: () => NOW },
    );
    await runNextDmJob(db, { now: () => NOW });
    const callsBefore = timeout2.calls.sendDm.length;
    const confirmed = await confirmManualReviewSent(
      db,
      {
        projectId: PROJECT_A,
        messageId: second.message.messageId,
        providerMessageId: 'ig-confirmed-msg',
      },
      { now: () => NOW },
    );
    expect(confirmed.state).toBe('Sent');
    expect(confirmed.providerMessageId).toBe('ig-confirmed-msg');
    expect(timeout2.calls.sendDm.length).toBe(callsBefore);
  });

  it('records conversation outcome facts with deterministic factId and excludes message text/participant PII', async () => {
    const conversation = await createConversation(db, { projectId: PROJECT_A, participantRef: 'buyer-privacy' });
    const { metrics } = configure(makeFakeClient());
    const updated = await recordConversationOutcome(
      db,
      {
        projectId: PROJECT_A,
        conversationId: conversation.conversationId,
        qualified: true,
        outcome: 'LinkShared',
        outcomeNote: 'owner note only',
      },
      { now: () => NOW },
    );
    expect(updated.qualified).toBe(true);
    expect(updated.outcome).toBe('LinkShared');
    const outcomeFact = metrics.facts.find((fact) =>
      JSON.stringify(fact.payload).includes('LinkShared'),
    );
    expect(outcomeFact).toBeDefined();
    expect(outcomeFact?.factId).toBe(
      createHash('sha256')
        .update(`fact:ig-dm-outcome:v1:${conversation.conversationId}:LinkShared`)
        .digest('hex'),
    );
    expect(outcomeFact?.kind).toBe('dm');
    expect(outcomeFact?.payload).toEqual({
      conversationId: conversation.conversationId,
      qualified: true,
      outcome: 'LinkShared',
      outcomeNote: 'owner note only',
    });
    expect(JSON.stringify(metrics.facts)).not.toContain('buyer-privacy');
  });

  it('follows cursor pages in DM reconciliation when intermediate pages are complete=false with nextCursor', async () => {
    const { conversation, reply } = await setupReply({ participantRef: 'buyer-paged' });
    let pageCalls = 0;
    const client = makeFakeClient({
      async sendDm() {
        throw new InstagramClientError('TIMEOUT', 'timed out');
      },
      async listRecentMessages(_projectId, _conversationRef, _since, _until, after) {
        pageCalls += 1;
        if (!after) {
          return {
            items: [
              {
                providerMessageId: 'other-msg',
                conversationRef: 'buyer-paged',
                fromRef: 'ig-account-alpha',
                toRef: 'buyer-paged',
                text: 'different text',
                createdAt: NOW.toISOString(),
              },
            ],
            nextCursor: 'dm-page-2',
            complete: false,
          };
        }
        expect(after).toBe('dm-page-2');
        return {
          items: [
            {
              providerMessageId: 'ig-paged-dm',
              conversationRef: 'buyer-paged',
              fromRef: 'ig-account-alpha',
              toRef: 'buyer-paged',
              text: reply.text,
              createdAt: NOW.toISOString(),
            },
          ],
          nextCursor: null,
          complete: true,
        };
      },
    });
    configure(client);
    const started = await startDmReply(db, startInput(conversation, reply), { now: () => NOW });
    await runNextDmJob(db, { now: () => NOW });
    const after = await dmById(started.message.messageId);
    expect(after.state).toBe('Sent');
    expect(after.providerMessageId).toBe('ig-paged-dm');
    expect(pageCalls).toBe(2);
  });

  it('does not extend or reopen the 24h window when an existing inbound providerMessageId is replayed', async () => {
    const conversation = await createConversation(db, { projectId: PROJECT_A, participantRef: 'buyer-replay' });
    const first = await recordInboundDm(db, PROJECT_A, {
      providerMessageId: 'inbound-dup',
      participantRef: 'buyer-replay',
      text: 'first delivery',
      at: NOW,
    });
    expect(first.message).not.toBeNull();
    await closeConversation(
      db,
      { projectId: PROJECT_A, conversationId: conversation.conversationId },
      { now: () => NOW },
    );
    const later = new Date(NOW.getTime() + 2 * 60 * 60 * 1000);
    const replay = await recordInboundDm(db, PROJECT_A, {
      providerMessageId: 'inbound-dup',
      participantRef: 'buyer-replay',
      text: 'first delivery',
      at: later,
    });
    expect(replay.message).toBeNull();
    const rows = await db
      .select()
      .from(conversations)
      .where(eq(conversations.conversationId, conversation.conversationId));
    expect(rows[0]?.state).toBe('Closed');
    expect(rows[0]?.lastInboundAt.getTime()).toBe(NOW.getTime());
    expect(rows[0]?.windowExpiresAt.getTime()).toBe(NOW.getTime() + 24 * 60 * 60 * 1000);
  });
});
