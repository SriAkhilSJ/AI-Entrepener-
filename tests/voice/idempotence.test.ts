/**
 * Idempotence (u2-voice, BR2.2) — the test that matters most.
 *
 * A second platform call for one attempt is a second post, and a second post is
 * worse than any error this app can show. So the count of recorded requests is the
 * assertion, not a mock's "was called" flag: one attempt, one call, one recorded
 * answer, however many times the handler or the report arrives.
 */

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, NOW, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { activityEntries, decisions, publications } from '../../src/db/schema';
import { publishItem } from '../../src/foundation/voice/publish';
import { recordPublishResult } from '../../src/foundation/queue/take';
import { clearVoice, approvedItem, connectLink, jobPayload, voiceContext } from './helpers';
import { container, createStub, imageOk, published, type Stub, type StubRoute } from './platform/stub';

let db: Db;
let stub: Stub | null = null;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  stub?.restore();
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearVoice(db);
  stub?.restore();
  stub = null;
});

const happy: StubRoute = (request) => {
  if (request.url.includes('/media_publish')) return published('ig-post-1');
  if (request.url.includes('/media')) return container('container-1');
  return undefined;
};

const happyWithImage: StubRoute = (request) => {
  if (request.method === 'HEAD') return imageOk();
  return happy(request);
};

describe('one attempt, one call', () => {
  it('makes exactly one platform call for two deliveries of the same attempt', async () => {
    await connectLink(db);
    const local = createStub(happy);
    stub = local;
    const ctx = voiceContext(db, local);
    const fixture = await approvedItem(db);

    const first = await publishItem(ctx, jobPayload(fixture));
    const afterFirst = local.requests.length;
    expect(afterFirst).toBe(2); // container, then publish — and nothing else

    const second = await publishItem(ctx, jobPayload(fixture));
    expect(first.ok && first.value.ok).toBe(true);
    expect(second.ok && second.value.ok).toBe(true);
    expect(local.requests.length).toBe(afterFirst);

    const rows = await db.select().from(publications);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.platformPostId).toBe('ig-post-1');
  });

  it('makes no second call and no second image check for one attempt', async () => {
    await connectLink(db);
    const local = createStub(happyWithImage);
    stub = local;
    const ctx = voiceContext(db, local);
    const fixture = await approvedItem(db, { imageRef: 'r2://posts/abc123.jpg' });

    await publishItem(ctx, jobPayload(fixture));
    const afterFirst = local.requests.length;
    const headsAfterFirst = local.requests.filter((request) => request.method === 'HEAD').length;
    expect(headsAfterFirst).toBe(1);
    expect(afterFirst).toBe(3); // image HEAD, container, publish

    await publishItem(ctx, jobPayload(fixture));

    // Not one request more — in particular no second image check, which is what
    // the idempotence guard (before the pre-call checks) buys (BR2.2).
    expect(local.requests.length).toBe(afterFirst);
    expect(local.requests.filter((request) => request.method === 'HEAD').length).toBe(headsAfterFirst);
  });

  it('absorbs a duplicate result report: changed false, one activity line', async () => {
    await connectLink(db);
    const local = createStub(happy);
    stub = local;
    const fixture = await approvedItem(db);

    await publishItem(voiceContext(db, local), jobPayload(fixture));

    const duplicate = await recordPublishResult(db, {
      queueItemId: fixture.queueItemId,
      attemptId: fixture.attemptId,
      ok: true,
      platformPostId: 'ig-post-1',
      at: new Date(NOW.getTime() + 60_000),
    });
    expect(duplicate.ok && duplicate.value.changed).toBe(false);

    const lines = await db.select().from(activityEntries).where(eq(activityEntries.action, 'publish_ok'));
    expect(lines).toHaveLength(1);

    const okDecisions = await db
      .select()
      .from(decisions)
      .where(eq(decisions.queueItemId, fixture.queueItemId));
    expect(okDecisions.filter((row) => row.action === 'publish_ok')).toHaveLength(1);
    expect(local.requests.length).toBe(2);
  });

  it('does not re-send once the stored outcome is a failure', async () => {
    await connectLink(db);
    const local = createStub((request) => {
      if (request.url.includes('/media')) return { status: 403, body: { error: { message: 'Not allowed.' } } };
      return undefined;
    });
    stub = local;
    const ctx = voiceContext(db, local);
    const fixture = await approvedItem(db);

    await publishItem(ctx, jobPayload(fixture));
    const afterFirst = local.requests.length;
    await publishItem(ctx, jobPayload(fixture));

    expect(local.requests.length).toBe(afterFirst);
    const rows = await db.select().from(publications);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.state).toBe('failed');
  });

  it('does not re-check or re-send after a refusal before the call', async () => {
    await connectLink(db);
    const local = createStub(happy);
    stub = local;
    const ctx = voiceContext(db, local);
    const fixture = await approvedItem(db, { hashtags: ['#outside'] });

    await publishItem(ctx, jobPayload(fixture));
    expect(local.requests).toHaveLength(0);

    await publishItem(ctx, jobPayload(fixture));
    expect(local.requests).toHaveLength(0);
    const rows = await db.select().from(publications);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.state).toBe('failed');
  });

  it('reports nothing new for an attempt already closed as unknown', async () => {
    await connectLink(db);
    const local = createStub(() => ({ throwName: 'TimeoutError' }));
    stub = local;
    const ctx = voiceContext(db, local);
    const fixture = await approvedItem(db);

    const first = await publishItem(ctx, jobPayload(fixture));
    expect(first.ok && first.value.ok).toBe(false);

    // u1 closes the attempt as unknown, as the tick does on a handler that gave no answer.
    await recordPublishResult(db, {
      queueItemId: fixture.queueItemId,
      attemptId: fixture.attemptId,
      ok: false,
      failure: { code: 'UNKNOWN_OUTCOME', message: "We don't know whether that posted.", retryable: false },
      at: NOW,
    });

    const second = await publishItem(ctx, jobPayload(fixture));
    expect(second.ok && second.value.ok).toBe(true);
    expect(local.requests).toHaveLength(1);
  });
});
