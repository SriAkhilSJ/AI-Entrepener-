/**
 * The publish boundary (u2-voice, functional-spec §2).
 *
 * Every case here is one row of the outcome table: success, a refusal, an
 * unreachable platform, no answer at all, and the four pre-call refusals. Each
 * asserts what was sent (often: nothing), what the owner sees, and where the item
 * ended up — because "held with a reason" and "sent anyway" are the two outcomes
 * this unit exists to keep apart.
 */

import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { activityEntries, attempts, publications, queueItems } from '../../src/db/schema';
import { publishItem, VOICE_SENTENCES } from '../../src/foundation/voice/publish';
import { clearVoice, approvedItem, connectLink, jobPayload, voiceContext } from './helpers';
import {
  container,
  createStub,
  imageOk,
  platformError,
  published,
  PUBLIC_IMAGE_URL,
  type Stub,
  type StubRoute,
} from './platform/stub';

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

/** The happy route: a container, then a publish. */
function happyRoute(): StubRoute {
  return (request) => {
    if (request.method === 'HEAD') return imageOk();
    if (request.url.includes('/media_publish')) return published('ig-post-1');
    if (request.url.includes('/media')) return container('container-1');
    return undefined;
  };
}

async function stateOfItem(queueItemId: string): Promise<string | undefined> {
  const [row] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, queueItemId));
  return row?.state;
}

describe('publishing one approved item', () => {
  it('sends it once, records the platform id, and writes one activity line', async () => {
    await connectLink(db);
    const local = createStub(happyRoute());
    stub = local;
    const ctx = voiceContext(db, local);
    const fixture = await approvedItem(db);

    const result = await publishItem(ctx, jobPayload(fixture));
    expect(result.ok && result.value.ok).toBe(true);

    // A post is two HTTP calls by design: the container, then the publish.
    expect(local.platformCalls().map((call) => call.method)).toEqual(['POST', 'POST']);
    expect(local.calls('/media_publish')).toHaveLength(1);

    const [publication] = await db.select().from(publications);
    expect(publication?.state).toBe('posted');
    expect(publication?.platformPostId).toBe('ig-post-1');
    expect(publication?.attemptId).toBe(fixture.attemptId);
    expect(publication?.resolvedAt).toBeInstanceOf(Date);
    expect(await stateOfItem(fixture.queueItemId)).toBe('published');

    const lines = await db
      .select()
      .from(activityEntries)
      .where(and(eq(activityEntries.itemRef, fixture.queueItemId), eq(activityEntries.action, 'publish_ok')));
    expect(lines).toHaveLength(1);
    expect(lines[0]?.reason).toContain('Posted');

    const [attempt] = await db.select().from(attempts).where(eq(attempts.attemptId, fixture.attemptId));
    expect(attempt?.state).toBe('closed');
  });

  it('holds the item with one sentence when the platform refuses it', async () => {
    await connectLink(db);
    const local = createStub((request) => {
      if (request.url.includes('/media')) return platformError('The caption needs a media file.', 403);
      return undefined;
    });
    stub = local;
    const fixture = await approvedItem(db);

    const result = await publishItem(voiceContext(db, local), jobPayload(fixture));
    expect(result.ok).toBe(true);

    expect(await stateOfItem(fixture.queueItemId)).toBe('held');
    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, fixture.queueItemId));
    expect(item?.errorMessage).toBe('The caption needs a media file.');

    const [publication] = await db.select().from(publications);
    expect(publication?.state).toBe('failed');
    expect(publication?.failureReason).toBe('The caption needs a media file.');

    // No retry: one attempt, one call.
    expect(local.calls('/media')).toHaveLength(1);
    const [attempt] = await db.select().from(attempts).where(eq(attempts.attemptId, fixture.attemptId));
    expect(attempt?.state).toBe('closed');
  });

  it('holds the item while the platform is unreachable, and never retries on a timer', async () => {
    await connectLink(db);
    const local = createStub(() => ({ throwName: 'TypeError', throwCode: 'ECONNREFUSED' }));
    stub = local;
    const fixture = await approvedItem(db);

    await publishItem(voiceContext(db, local), jobPayload(fixture));

    expect(await stateOfItem(fixture.queueItemId)).toBe('held');
    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, fixture.queueItemId));
    expect(item?.errorMessage).toBe(VOICE_SENTENCES.unreachable);

    const [publication] = await db.select().from(publications);
    expect(publication?.state).toBe('failed');
    expect(local.platformCalls()).toHaveLength(1);
  });

  it('reports nothing when there is no answer, leaving the row pending for "did it post?"', async () => {
    await connectLink(db);
    const local = createStub(() => ({ throwName: 'TimeoutError' }));
    stub = local;
    const fixture = await approvedItem(db);

    const result = await publishItem(voiceContext(db, local), jobPayload(fixture));
    // `ok:false` is how the handler says "I did not resolve this". u1 records unknown.
    expect(result.ok && result.value.ok).toBe(false);

    const [publication] = await db.select().from(publications);
    expect(publication?.state).toBe('pending');
    expect(await stateOfItem(fixture.queueItemId)).toBe('publishing');

    // Nothing was retried and nothing was invented.
    expect(local.platformCalls()).toHaveLength(1);
    const failedLines = await db.select().from(activityEntries).where(eq(activityEntries.action, 'publish_failed'));
    expect(failedLines).toHaveLength(0);
  });

  it('sends nothing when the text differs from what was approved', async () => {
    await connectLink(db);
    const local = createStub(happyRoute());
    stub = local;
    const fixture = await approvedItem(db, { body: 'the text that would go out', approvedBody: 'the text the owner approved' });

    await publishItem(voiceContext(db, local), jobPayload(fixture));

    expect(local.requests).toHaveLength(0);
    expect(await stateOfItem(fixture.queueItemId)).toBe('held');
    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, fixture.queueItemId));
    expect(item?.errorMessage).toBe(VOICE_SENTENCES.textChanged);

    const [publication] = await db.select().from(publications);
    expect(publication?.state).toBe('failed');
  });

  it('sends nothing when hashtags arrive outside the approved text', async () => {
    await connectLink(db);
    const local = createStub(happyRoute());
    stub = local;
    const fixture = await approvedItem(db, { body: 'A post with no tags.', hashtags: ['#cashflow'] });

    await publishItem(voiceContext(db, local), jobPayload(fixture));

    expect(local.requests).toHaveLength(0);
    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, fixture.queueItemId));
    expect(item?.state).toBe('held');
    expect(item?.errorMessage).toBe(VOICE_SENTENCES.hashtagsOutside);
  });

  it('sends nothing when the image link answers 404', async () => {
    await connectLink(db);
    const local = createStub((request) => {
      if (request.method === 'HEAD') return { status: 404 };
      if (request.url.includes('/media')) return container('container-1');
      return undefined;
    });
    stub = local;
    const fixture = await approvedItem(db, { imageRef: 'r2://posts/abc123.jpg' });

    await publishItem(voiceContext(db, local), jobPayload(fixture));

    expect(local.calls(PUBLIC_IMAGE_URL)).toHaveLength(1);
    // The HEAD happened; no platform call did.
    expect(local.platformCalls()).toHaveLength(0);

    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, fixture.queueItemId));
    expect(item?.state).toBe('held');
    expect(item?.errorMessage).toBe(VOICE_SENTENCES.imageUnreachable);

    const [publication] = await db.select().from(publications);
    expect(publication?.state).toBe('failed');
  });

  it('sends nothing for a listing whose caption lacks its buy link', async () => {
    await connectLink(db);
    const local = createStub(happyRoute());
    stub = local;
    // The approved text and the caption are the same thing; it simply has no link.
    const fixture = await approvedItem(db, {
      kind: 'listing',
      body: 'The invoice kit, available now.',
      caption: 'The invoice kit, available now.',
      buyUrl: 'https://shop.example.test/kit',
    });

    await publishItem(voiceContext(db, local), jobPayload(fixture));

    expect(local.requests).toHaveLength(0);
    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, fixture.queueItemId));
    expect(item?.state).toBe('held');
    expect(item?.errorMessage).toBe(VOICE_SENTENCES.buyLinkMissing);
  });

  it('sends nothing when a listing caption differs from the approved text', async () => {
    await connectLink(db);
    const local = createStub(happyRoute());
    stub = local;
    const buyUrl = 'https://shop.example.test/kit';
    // The approval body says one thing; the caption that would be posted says
    // another. Until now this posted, because only `item.body` was compared —
    // with the approval it already came from.
    const fixture = await approvedItem(db, {
      kind: 'listing',
      body: `The Friday invoice kit. ${buyUrl}`,
      caption: `Something else entirely, with a link. ${buyUrl}`,
      buyUrl,
    });

    await publishItem(voiceContext(db, local), jobPayload(fixture));

    expect(local.requests).toHaveLength(0);
    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, fixture.queueItemId));
    expect(item?.state).toBe('held');
    expect(item?.errorMessage).toBe(VOICE_SENTENCES.captionChanged);

    const [publication] = await db.select().from(publications);
    expect(publication?.state).toBe('failed');
    expect(publication?.failureReason).toBe(VOICE_SENTENCES.captionChanged);
  });

  it('sends nothing while the connection is not connected', async () => {
    const local = createStub(happyRoute());
    stub = local;
    const fixture = await approvedItem(db);

    await publishItem(voiceContext(db, local), jobPayload(fixture));

    expect(local.requests).toHaveLength(0);
    const [item] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, fixture.queueItemId));
    expect(item?.state).toBe('held');
    expect(item?.errorMessage).toBe(VOICE_SENTENCES.notConnected);
  });

  it('puts the approved caption on a listing, buy link included', async () => {
    await connectLink(db);
    const local = createStub(happyRoute());
    stub = local;
    const buyUrl = 'https://shop.example.test/kit';
    const caption = `The invoice kit I use every Friday. ${buyUrl}`;
    const fixture = await approvedItem(db, {
      kind: 'listing',
      body: caption,
      caption,
      buyUrl,
    });

    await publishItem(voiceContext(db, local), jobPayload(fixture));

    const [first] = local.calls('/media');
    expect(first?.body).toContain(encodeURIComponent(buyUrl));
    expect(await stateOfItem(fixture.queueItemId)).toBe('published');
  });

  it('posts a reply under the comment it answers', async () => {
    await connectLink(db);
    const { aComment } = await import('./helpers');
    const commentId = await aComment(db);
    const local = createStub((request) => {
      if (request.url.includes('/replies')) return published('ig-reply-1');
      return undefined;
    });
    stub = local;
    const fixture = await approvedItem(db, {
      kind: 'reply',
      body: 'Start with the outcome you deliver, then price the hours it takes.',
      commentRef: commentId,
    });

    await publishItem(voiceContext(db, local), jobPayload(fixture));

    const calls = local.platformCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain('/ig-comment-42/replies');
    const [publication] = await db.select().from(publications);
    expect(publication?.state).toBe('posted');
    expect(publication?.platformCommentId).toBe('ig-comment-42');
  });
});
