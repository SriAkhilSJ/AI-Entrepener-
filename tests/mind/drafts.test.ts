/**
 * The drafts (u3-mind, plan Step 8; BR1.1, BR2.1–BR2.4, C11).
 *
 * Every drop rule has a sample that fails it, and every drop is asserted to leave
 * the queue untouched — a draft that is dropped is dropped, never queued and never
 * half-queued. The limits are the model's own order: the first allowed number are
 * kept, the rest are counted as a defect.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { clearFacts, clearQueue, closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { decisions, queueItems } from '../../src/db/schema';
import { ok } from '../../src/shared/result';
import {
  LIMITS,
  PRICE_LADDER_PAISE,
  checkDraft,
  completenessFailure,
  isSafeAffiliateUrl,
  priceForFormat,
  queueDraft,
  toEnqueueInput,
  trimToLimits,
  type CheckedDraft,
} from '../../src/foundation/mind/drafts';
import { parseModelAnswer, type ModelDraft } from '../../src/foundation/mind/model/shapes';
import { runOnce } from '../../src/foundation/mind/run';
import {
  aClaim,
  aLink,
  aListing,
  aPost,
  aReply,
  answerWith,
  stubModel,
} from './stub-model';
import { NOW, addComment, clearMind, imageStore, mindContext, refusingSourceCheck, setDailyCap, sourceCheck } from './helpers';
import { SOURCE_ANSWERS, createSourceStub } from './sources.fixture';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearMind(db);
});

function draftOf(raw: Record<string, unknown>): ModelDraft {
  const parsed = parseModelAnswer(answerWith([raw]));
  if (parsed === null || parsed.drafts.length === 0) throw new Error('the fixture is not a draft');
  return parsed.drafts[0]!;
}

async function queueCount(): Promise<number> {
  const rows = await db.select({ id: queueItems.queueItemId }).from(queueItems);
  return rows.length;
}

describe('the limits (BR1.1)', () => {
  it('keeps the first three of five posts and counts the other two', () => {
    const drafts = Array.from({ length: 5 }, (_, index) => draftOf(aPost({ caption: `post number ${['a', 'b', 'c', 'd', 'e'][index]}` })));
    const trimmed = trimToLimits(drafts);

    expect(trimmed.kept).toHaveLength(LIMITS.posts);
    expect(trimmed.excess).toBe(2);
  });

  it('applies each limit on its own kind', () => {
    const drafts = [
      ...Array.from({ length: 6 }, () => draftOf(aReply('comment-1'))),
      draftOf(aListing()),
      draftOf(aListing()),
      draftOf(aLink()),
      draftOf(aLink()),
    ];
    const trimmed = trimToLimits(drafts);

    const counts = trimmed.kept.reduce<Record<string, number>>((tally, draft) => {
      tally[draft.kind] = (tally[draft.kind] ?? 0) + 1;
      return tally;
    }, {});
    expect(counts.reply).toBe(LIMITS.replies);
    expect(counts.listing).toBe(LIMITS.listings);
    // Links have no ceiling in version one; the model's list is kept whole.
    expect(counts.link).toBe(2);
    // Five of six replies fit, and one of two listings fits.
    expect(trimmed.excess).toBe(2);
  });

  it('keeps everything when the model stayed inside the limits', () => {
    const trimmed = trimToLimits([draftOf(aPost()), draftOf(aReply('comment-1'))]);
    expect(trimmed.kept).toHaveLength(2);
    expect(trimmed.excess).toBe(0);
  });
});

describe('completeness (BR2.1–BR2.4)', () => {
  it('drops a draft that does not say why it exists', () => {
    expect(completenessFailure(draftOf(aPost({ reason: '  ' })), [])).toEqual({
      code: 'NO_REASON',
      sentence: 'I dropped a draft that did not say why it exists.',
    });
  });

  it('drops a post with no caption', () => {
    expect(completenessFailure(draftOf(aPost({ caption: '' })), [])?.code).toBe('NO_CAPTION');
  });

  it('drops a post with no hashtags', () => {
    expect(completenessFailure(draftOf(aPost({ hashtags: [] })), [])?.code).toBe('NO_HASHTAGS');
  });

  it('drops a post with no image brief', () => {
    expect(completenessFailure(draftOf(aPost({ imageBrief: '   ' })), [])?.code).toBe('NO_IMAGE_BRIEF');
  });

  it('drops a reply that does not name the comment it answers', () => {
    expect(completenessFailure(draftOf(aReply('')), [])?.code).toBe('NO_COMMENT');
    expect(completenessFailure(draftOf(aReply('a-comment-that-is-not-in-the-week')), ['comment-1'])?.code).toBe(
      'NO_COMMENT',
    );
  });

  it('drops a listing with nothing for the buyer to receive', () => {
    // A non-positive price never reaches this check: the shape refuses it first
    // (`shapes.test.ts` covers that), so completeness is about the text.
    expect(completenessFailure(draftOf(aListing({ title: '' })), [])?.code).toBe('LISTING_INCOMPLETE');
    expect(completenessFailure(draftOf(aListing({ brief: '' })), [])?.code).toBe('LISTING_INCOMPLETE');
    expect(completenessFailure(draftOf(aListing({ body: '' })), [])?.code).toBe('LISTING_INCOMPLETE');
    expect(completenessFailure(draftOf(aListing({ caption: '' })), [])?.code).toBe('LISTING_INCOMPLETE');
  });

  it('drops an affiliate item that does not name who pays', () => {
    expect(completenessFailure(draftOf(aLink({ payer: '' })), [])?.code).toBe('PAYER_MISSING');
  });

  it('passes a complete draft of every kind', () => {
    expect(completenessFailure(draftOf(aPost()), [])).toBeNull();
    expect(completenessFailure(draftOf(aListing()), [])).toBeNull();
    expect(completenessFailure(draftOf(aLink()), [])).toBeNull();
    expect(completenessFailure(draftOf(aReply('comment-1')), ['comment-1'])).toBeNull();
  });
});

describe('the draft moment of C11', () => {
  it('drops a draft in a prohibited area, and the sentence names the area', async () => {
    const commentId = await addComment(db);
    const draft = draftOf(aPost({ caption: 'The election result changes what a freelancer can plan for.', hashtags: ['#news'] }));

    const before = await queueCount();
    const checked = await checkDraft(draft, {
      db,
      now: NOW,
      commentIds: [commentId],
      checkSource: sourceCheck(),
    });

    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(checked.error.code).toBe('PROHIBITED');
    expect(checked.error.sentence).toContain('politics or religion');
    // Nothing reached the queue: the refusal happened before C4.
    expect(await queueCount()).toBe(before);
  });

  it('drops a claim whose source cannot be opened, and names the claim', async () => {
    const commentId = await addComment(db);
    const draft = draftOf(
      aPost({
        caption: 'Indian freelancers lose eleven hours a month to invoices.',
        claims: [aClaim()],
      }),
    );

    const checked = await checkDraft(draft, {
      db,
      now: NOW,
      commentIds: [commentId],
      checkSource: refusingSourceCheck(),
    });

    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(checked.error.code).toBe('MISSING_SOURCE');
    expect(checked.error.sentence).toContain('The claim was: “Indian freelancers lose eleven hours');
  });

  it('passes a draft whose claim has an allowlisted source, and carries the publisher and link', async () => {
    const draft = draftOf(
      aPost({
        caption: 'Indian freelancers lose eleven hours a month to invoices.',
        claims: [aClaim()],
      }),
    );

    const checked = await checkDraft(draft, { db, now: NOW, commentIds: [], checkSource: sourceCheck() });
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;

    expect(checked.value.claims).toHaveLength(1);
    expect(checked.value.claims[0]?.sourceRef).toBe('The Hindu — https://www.thehindu.com/business/invoicing');
    expect(checked.value.enqueue.kind).toBe('post');
  });
});

describe('queueing one draft (C4)', () => {
  async function checkedOk(draft: ModelDraft, commentIds: string[] = []): Promise<CheckedDraft> {
    const checked = await checkDraft(draft, { db, now: NOW, commentIds, checkSource: sourceCheck() });
    if (!checked.ok) throw new Error(`the fixture was dropped: ${checked.error.sentence}`);
    return checked.value;
  }

  it('stores the rendered image on the post, and never queues one without it', async () => {
    // The seed leaves the queue at its ceiling; this test needs room in it.
    await clearQueue(db);
    const store = imageStore();
    const checked = await checkedOk(draftOf(aPost()));

    const queued = await queueDraft(checked, {
      db,
      now: NOW,
      basis: { kind: 'new' },
      renderFor: async () => ok({ imageRef: 'r2://posts/abc123.jpg' }),
    });

    expect('queued' in queued).toBe(true);
    if (!('queued' in queued)) return;

    const [row] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, queued.queued.queueItemId));
    expect(row?.imageRef).toBe('r2://posts/abc123.jpg');
    expect(row?.state).toBe('waiting');
    expect(row?.claims).toHaveLength(0);

    // The reason travels with the enqueue decision, which is where u1 stores it.
    const [decision] = await db.select().from(decisions).where(eq(decisions.queueItemId, queued.queued.queueItemId));
    expect(decision?.reason).toBe('Friday invoicing performs best for this account.');
    expect(store.names).toHaveLength(0);
  });

  it('drops a post whose image could not be made, and writes nothing', async () => {
    const before = await queueCount();
    const checked = await checkedOk(draftOf(aPost()));

    const queued = await queueDraft(checked, {
      db,
      now: NOW,
      basis: { kind: 'new' },
      renderFor: async () => ({
        ok: false,
        error: { code: 'IMAGE_RENDER_FAILED', message: 'The image could not be made, so the post was not queued.', retryable: false },
      }),
    });

    expect('dropped' in queued).toBe(true);
    if (!('dropped' in queued)) return;
    expect(queued.dropped.code).toBe('RENDER_FAILED');
    expect(await queueCount()).toBe(before);
  });

  it('queues a reply with the comment it answers, and renders no image for it', async () => {
    await clearQueue(db);
    const commentId = await addComment(db);
    const checked = await checkedOk(draftOf(aReply(commentId)), [commentId]);

    let rendered = 0;
    const queued = await queueDraft(checked, {
      db,
      now: NOW,
      basis: { kind: 'new' },
      renderFor: async () => {
        rendered += 1;
        return ok({ imageRef: 'r2://posts/never.jpg' });
      },
    });

    expect('queued' in queued).toBe(true);
    expect(rendered).toBe(0);
    if (!('queued' in queued)) return;

    const [row] = await db.select().from(queueItems).where(eq(queueItems.queueItemId, queued.queued.queueItemId));
    expect(row?.commentRef).toBe(commentId);
    expect(row?.imageRef).toBeNull();
  });

  it('turns a full queue into one sentence rather than an error', async () => {
    // The seed leaves ten waiting items, which is the ceiling (Q1).
    const checked = await checkedOk(draftOf(aReply('11111111-1111-4111-8111-111111111101')), [
      '11111111-1111-4111-8111-111111111101',
    ]);

    const queued = await queueDraft(checked, {
      db,
      now: NOW,
      basis: { kind: 'new' },
      renderFor: async () => ok({ imageRef: 'r2://posts/abc.jpg' }),
    });

    expect('dropped' in queued).toBe(true);
    if (!('dropped' in queued)) return;
    expect(queued.dropped.code).toBe('QUEUE_FULL');
    expect(queued.dropped.sentence).toContain('queue is full');
  });

  it('builds the C4 payload for each kind, with the reason on every one', () => {
    const post = toEnqueueInput(draftOf(aPost()), []);
    expect(post.kind).toBe('post');
    expect(post.reason).not.toBe('');

    const listing = toEnqueueInput(draftOf(aListing()), []);
    expect(listing.kind).toBe('listing');
    expect(listing.listing?.format).toBe('prompt_pack');
    // The rung, from the product kind — not a number the model wrote.
    expect(listing.listing?.price).toBe(PRICE_LADDER_PAISE.prompt_pack);

    const link = toEnqueueInput(draftOf(aLink()), []);
    expect(link.kind).toBe('link');
    expect(link.link?.platform).toBe('amazon');

    const reply = toEnqueueInput(draftOf(aReply('comment-1')), []);
    expect(reply.kind).toBe('reply');
    expect(reply.commentRef).toBe('comment-1');
  });
});

describe('a cleared queue', () => {
  it('accepts a post once the ceiling has room', async () => {
    await clearQueue(db);
    const checked = await checkDraft(draftOf(aPost()), { db, now: NOW, commentIds: [], checkSource: sourceCheck() });
    if (!checked.ok) throw new Error('the fixture was dropped');

    const queued = await queueDraft(checked.value, {
      db,
      now: NOW,
      basis: { kind: 'playbook', playbookEntryId: '00000000-0000-4000-8000-000000000001' },
      renderFor: async () => ok({ imageRef: 'r2://posts/abc123.jpg' }),
    });

    expect('queued' in queued).toBe(true);
    const [row] = await db
      .select()
      .from(queueItems)
      .where(and(eq(queueItems.kind, 'post'), eq(queueItems.imageRef, 'r2://posts/abc123.jpg')));
    expect(row?.state).toBe('waiting');
  });
});

describe('the price is code’s, not the model’s (S32, repair finding 1)', () => {
  it('gives each product kind its own fixed rung, and no two kinds share one', () => {
    expect(PRICE_LADDER_PAISE).toEqual({
      pdf_guide: 9_900,
      ebook: 19_900,
      prompt_pack: 29_900,
      course: 49_900,
    });
    expect(new Set(Object.values(PRICE_LADDER_PAISE)).size).toBe(4);
    expect(priceForFormat('pdf_guide')).toBe(9_900);
    expect(priceForFormat('course')).toBe(49_900);
  });

  it('reads the price off the format, and puts that rung in the queue item', () => {
    for (const format of ['pdf_guide', 'ebook', 'prompt_pack', 'course'] as const) {
      const input = toEnqueueInput(draftOf(aListing({ format })), []);
      expect(input.listing?.price).toBe(PRICE_LADDER_PAISE[format]);
      expect(input.listing?.format).toBe(format);
    }
  });

  it('ignores a price the model wrote, because the shape no longer has one', () => {
    const parsed = parseModelAnswer(answerWith([aListing({ format: 'ebook', price: 1 })]));
    if (parsed === null) throw new Error('the fixture is not a draft');

    const draft = parsed.drafts[0]!;
    expect(Object.keys(draft)).not.toContain('price');
    expect(toEnqueueInput(draft, []).listing?.price).toBe(19_900);
  });
});

describe('an affiliate link (S32, repair finding 1)', () => {
  it('must be an https address, or the draft is dropped', () => {
    expect(isSafeAffiliateUrl('https://shop.example.test/kit')).toBe(true);
    expect(isSafeAffiliateUrl('http://shop.example.test/kit')).toBe(false);
    expect(isSafeAffiliateUrl('not a url')).toBe(false);
    expect(isSafeAffiliateUrl('https://user:pass@shop.example.test/kit')).toBe(false);
    expect(isSafeAffiliateUrl('https://shop.example.test:8443/kit')).toBe(false);
    expect(isSafeAffiliateUrl('')).toBe(false);

    expect(completenessFailure(draftOf(aLink({ url: 'http://shop.example.test/kit' })), [])).toEqual({
      code: 'UNSAFE_LINK',
      sentence: 'I dropped an affiliate item whose link is not a safe https address.',
    });
    expect(completenessFailure(draftOf(aLink({ url: 'shop dot example dot test' })), [])?.code).toBe('UNSAFE_LINK');
  });

  it('still requires who pays, before it looks at the link', () => {
    const failure = completenessFailure(draftOf(aLink({ payer: '', url: 'http://shop.example.test/kit' })), []);
    expect(failure?.code).toBe('PAYER_MISSING');
  });

  it('is never the subject of a fetch, even when a whole run queues it', async () => {
    await clearQueue(db);
    await clearFacts(db);
    await setDailyCap(db, 200_000);
    const stub = createSourceStub(SOURCE_ANSWERS.ok);
    // The widest possible net: not just the source checker, but every fetch the
    // process could make while the run drafts, checks and queues a link item.
    const spy = vi.spyOn(globalThis, 'fetch');

    try {
      const model = stubModel(answerWith([aLink()]));
      const result = await runOnce(mindContext(db, { model, sourceFetch: stub.fetch }), 'daily');

      expect(result.ok).toBe(true);
      // u3 holds no code that opens an affiliate link: the item is text, the url
      // is validated as a shape, and nothing requests it — not the recorded source
      // fetcher and not the process's own `fetch`.
      expect(spy).not.toHaveBeenCalled();
      expect(stub.requests).toHaveLength(0);
    } finally {
      spy.mockRestore();
    }

    const rows = await db.select().from(queueItems);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.kind).toBe('link');
    expect(rows[0]?.link?.url).toBe('https://example.org/accounting');
    expect(rows[0]?.link?.platform).toBe('amazon');
  });
});
