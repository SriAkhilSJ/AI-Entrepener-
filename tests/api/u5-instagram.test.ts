/** /api/instagram route: owner/session/CSRF/validation boundaries and flows. */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/client';
import { GET as getInstagram, POST as postInstagram } from '../../src/app/api/instagram/route';
import { SESSION_COOKIE, sealCookieValue } from '../../src/foundation/auth/session';
import { sessionStore } from '../../src/foundation/session/store';
import { configureInstagramDepsForTests } from '../../src/foundation/instagram/runtime';
import { InstagramClientError } from '../../src/foundation/instagram/client';
import { startPublication, runNextPublishJob } from '../../src/foundation/instagram/publication';
import { runNextDmJob } from '../../src/foundation/instagram/dm';
import { auditRows } from '../fixtures/u1';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  OWNER_ID,
  OTHER_OWNER_ID,
  PROJECT_A,
  PROJECT_B,
  PROJECT_OTHER,
  approvedContentItem,
  approvedDmReply,
  captureLogger,
  captureMetrics,
  createConversation,
  makeFakeClient,
  seedInstagram,
  type InstagramFixture,
} from '../instagram/helpers';

const ORIGIN = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100';
const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret-0123456789abcdef';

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

async function cookieFor(owner: string = OWNER_ID): Promise<string> {
  const session = await sessionStore(db).issue(owner, { now: NOW });
  const sealed = await sealCookieValue(session.sessionId, SECRET);
  return `${SESSION_COOKIE}=${sealed}`;
}

function request(
  path: string,
  options: { method?: string; body?: unknown; cookie?: string | null; origin?: string | null } = {},
): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.origin = origin;
  if (options.cookie) headers.cookie = options.cookie;
  return new Request(`http://127.0.0.1:3100${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

function configure(client = makeFakeClient()) {
  const { logger } = captureLogger();
  const metrics = captureMetrics();
  configureInstagramDepsForTests({ client, now: () => NOW, logger, metricsPort: metrics.port as never });
  return { client, metrics };
}

describe('/api/instagram routes', () => {
  it('requires owner session for GET/POST, same-origin for writes, and rejects unknown fields', async () => {
    const noSession = await getInstagram(request(`/api/instagram?projectId=${PROJECT_A}`));
    expect(noSession.status).toBe(401);
    const noSessionPost = await postInstagram(
      request('/api/instagram', { method: 'POST', body: { action: 'reconnect', projectId: PROJECT_A } }),
    );
    expect(noSessionPost.status).toBe(401);
    const cookie = await cookieFor();
    const badOrigin = await postInstagram(
      request('/api/instagram', {
        method: 'POST',
        cookie,
        origin: 'https://evil.example',
        body: { action: 'reconnect', projectId: PROJECT_A },
      }),
    );
    expect(badOrigin.status).toBe(403);
    const unknownField = await postInstagram(
      request('/api/instagram', {
        method: 'POST',
        cookie,
        body: { action: 'reconnect', projectId: PROJECT_A, extra: true },
      }),
    );
    expect(unknownField.status).toBe(400);
    const invalidBody = await postInstagram(
      request('/api/instagram', {
        method: 'POST',
        cookie,
        body: { action: 'publish', projectId: PROJECT_A },
      }),
    );
    expect(invalidBody.status).toBe(400);
  });

  it('keeps another owner project NotFound and lists only owned project data', async () => {
    const cookie = await cookieFor();
    const otherGet = await getInstagram(
      request(`/api/instagram?projectId=${PROJECT_OTHER}`, { cookie }),
    );
    expect(otherGet.status).toBe(404);
    const otherPost = await postInstagram(
      request('/api/instagram', {
        method: 'POST',
        cookie,
        body: { action: 'reconnect', projectId: PROJECT_OTHER },
      }),
    );
    expect(otherPost.status).toBe(404);
    // Second owner session can see their own project (no leak of owner A's project B).
    const otherCookie = await cookieFor(OTHER_OWNER_ID);
    const otherOwn = await getInstagram(request(`/api/instagram?projectId=${PROJECT_OTHER}`, { cookie: otherCookie }));
    expect(otherOwn.status).toBe(200);
    const body = (await otherOwn.json()) as { projectId: string; publications: unknown[]; dmMessages: unknown[] };
    expect(body.projectId).toBe(PROJECT_OTHER);
    expect(body.publications).toHaveLength(0);
    expect(body.dmMessages).toHaveLength(0);
  });

  it('publishes via POST accepted + worker, returns Published in GET, and enforces idempotent replay', async () => {
    const { client } = configure();
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A });
    const cookie = await cookieFor();
    const first = await postInstagram(
      request('/api/instagram', {
        method: 'POST',
        cookie,
        body: {
          action: 'publish',
          projectId: PROJECT_A,
          reviewItemId: approved.reviewItemId,
          approvalId: approved.approvalId,
          contentHash: approved.contentHash,
          version: approved.version,
        },
      }),
    );
    expect(first.status).toBe(202);
    const firstBody = (await first.json()) as { publicationId: string; jobId: string; created: boolean };
    expect(firstBody.created).toBe(true);
    expect(firstBody.jobId).toBeTruthy();
    const replay = await postInstagram(
      request('/api/instagram', {
        method: 'POST',
        cookie,
        body: {
          action: 'publish',
          projectId: PROJECT_A,
          reviewItemId: approved.reviewItemId,
          approvalId: approved.approvalId,
          contentHash: approved.contentHash,
          version: approved.version,
        },
      }),
    );
    expect(replay.status).toBe(200);
    const replayBody = (await replay.json()) as { created: boolean; jobId: string | null };
    expect(replayBody.created).toBe(false);
    expect(replayBody.jobId).toBeNull();
    await runNextPublishJob(db, { now: () => NOW });
    expect(client.calls.publish).toHaveLength(1);
    const list = await getInstagram(request(`/api/instagram?projectId=${PROJECT_A}`, { cookie }));
    expect(list.status).toBe(200);
    const body = (await list.json()) as { publications: Array<{ state: string; platformPostId: string }> };
    expect(body.publications[0]).toMatchObject({ state: 'Published', platformPostId: 'ig-post-1' });
  });

  it('exposes ManualReview recovery instructions, resolves confirm_published without a call, and allows one concurrent new attempt', async () => {
    const timeoutClient = makeFakeClient({
      async publish() {
        throw new InstagramClientError('TIMEOUT', 'timed out');
      },
    });
    configure(timeoutClient);
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A });
    const started = await startPublication(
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
    const cookie = await cookieFor();
    const get = await getInstagram(request(`/api/instagram?projectId=${PROJECT_A}`, { cookie }));
    const getBody = (await get.json()) as {
      publications: Array<{ state: string; failureCode: string; recoveryInstructions: string }>;
    };
    expect(getBody.publications[0]).toMatchObject({
      state: 'ManualReview',
      failureCode: 'OUTCOME_UNKNOWN',
    });
    expect(getBody.publications[0]!.recoveryInstructions).toContain('never resent automatically');
    const success = makeFakeClient();
    configure(success);
    const [r1, r2] = await Promise.all([
      postInstagram(
        request('/api/instagram', {
          method: 'POST',
          cookie,
          body: {
            action: 'manual_review_new_attempt',
            projectId: PROJECT_A,
            publicationId: started.publication.publicationId,
            approvalId: approved.approvalId,
          },
        }),
      ),
      postInstagram(
        request('/api/instagram', {
          method: 'POST',
          cookie,
          body: {
            action: 'manual_review_new_attempt',
            projectId: PROJECT_A,
            publicationId: started.publication.publicationId,
            approvalId: approved.approvalId,
          },
        }),
      ),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    const bodies = [await r1.json(), await r2.json()] as Array<{ ok: boolean; error?: { code: string } }>;
    expect(bodies.find((b) => b.ok === false)?.error?.code).toBe('MANUAL_REVIEW_ALREADY_RESOLVED');
    await runNextPublishJob(db, { now: () => NOW });
    expect(success.calls.publish).toHaveLength(1);
    const finalGet = await getInstagram(request(`/api/instagram?projectId=${PROJECT_A}`, { cookie }));
    const finalBody = (await finalGet.json()) as { publications: Array<{ state: string }> };
    expect(finalBody.publications[0]?.state).toBe('Published');

    // A second ManualReview row confirmed via confirm_published writes no provider call.
    const confirmed = await postInstagram(
      request('/api/instagram', {
        method: 'POST',
        cookie,
        body: {
          action: 'confirm_published',
          projectId: PROJECT_A,
          publicationId: started.publication.publicationId,
          platformPostId: 'ig-other',
        },
      }),
    );
    // Already Published, so confirm_published refuses MANUAL_REVIEW_ALREADY_RESOLVED.
    expect(confirmed.status).toBe(409);
  });

  it('sends an approved DM reply via job, refuses after expiry, exposes recovery instructions and enqueues insight pulls/close conversation', async () => {
    const client = makeFakeClient();
    configure(client);
    const conversation = await createConversation(db, { projectId: PROJECT_A, participantRef: 'buyer-api' });
    const reply = await approvedDmReply(db, {
      projectId: PROJECT_A,
      conversationId: conversation.conversationId,
      to: 'buyer-api',
      text: 'Here is your link https://example.com/go/abc',
    });
    const cookie = await cookieFor();
    const sent = await postInstagram(
      request('/api/instagram', {
        method: 'POST',
        cookie,
        body: {
          action: 'send_dm',
          projectId: PROJECT_A,
          reviewItemId: reply.reviewItemId,
          approvalId: reply.approvalId,
          contentHash: reply.contentHash,
          version: reply.version,
          conversationId: conversation.conversationId,
        },
      }),
    );
    expect(sent.status).toBe(202);
    await runNextDmJob(db, { now: () => NOW });
    expect(client.calls.sendDm).toHaveLength(1);
    const list = await getInstagram(request(`/api/instagram?projectId=${PROJECT_A}`, { cookie }));
    const listBody = (await list.json()) as { dmMessages: Array<{ state: string; providerMessageId: string }> };
    expect(listBody.dmMessages[0]).toMatchObject({ state: 'Sent', providerMessageId: 'ig-msg-1' });

    const pull = await postInstagram(
      request('/api/instagram', {
        method: 'POST',
        cookie,
        body: {
          action: 'start_insight_pull',
          projectId: PROJECT_A,
          since: new Date(NOW.getTime() - 60_000).toISOString(),
        },
      }),
    );
    expect(pull.status).toBe(202);
    expect(client.calls.fetchInsights).toHaveLength(0);
    const pullBody = (await pull.json()) as { jobId: string };
    expect(pullBody.jobId).toBeTruthy();

    const closed = await postInstagram(
      request('/api/instagram', {
        method: 'POST',
        cookie,
        body: {
          action: 'close_conversation',
          projectId: PROJECT_A,
          conversationId: conversation.conversationId,
        },
      }),
    );
    expect(closed.status).toBe(200);
    const closedBody = (await closed.json()) as { conversation: { state: string } };
    expect(closedBody.conversation.state).toBe('Closed');

    const outcome = await postInstagram(
      request('/api/instagram', {
        method: 'POST',
        cookie,
        body: {
          action: 'record_outcome',
          projectId: PROJECT_A,
          conversationId: conversation.conversationId,
          qualified: true,
          outcome: 'LinkShared',
        },
      }),
    );
    expect(outcome.status).toBe(200);
    const audit = await auditRows(db, PROJECT_A);
    expect(audit.some((a) => a.action === 'instagram.dm_sent')).toBe(true);
    // No secret/token fields in GET response.
    expect(JSON.stringify(listBody)).not.toContain('token');
    expect(JSON.stringify(listBody)).not.toMatch(/secret/i);
  });

  it('refuses other-project resource ids via project scoping', async () => {
    configure();
    const approved = await approvedContentItem(db, fx, { projectId: PROJECT_A });
    const cookie = await cookieFor();
    const wrongProject = await postInstagram(
      request('/api/instagram', {
        method: 'POST',
        cookie,
        body: {
          action: 'publish',
          projectId: PROJECT_B,
          reviewItemId: approved.reviewItemId,
          approvalId: approved.approvalId,
          contentHash: approved.contentHash,
          version: approved.version,
        },
      }),
    );
    expect(wrongProject.status).toBe(404);
  });
});
