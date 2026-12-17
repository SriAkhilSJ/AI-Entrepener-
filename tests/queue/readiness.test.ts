/**
 * Readiness before publish (§5b): each kind is held with a sentence when the one
 * thing it cannot publish without is missing.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { comments, products, queueItems } from '../../src/db/schema';
import { checkReadiness, databaseReadinessPorts } from '../../src/foundation/queue/readiness';
import { recordProduct } from '../../src/foundation/queue/take';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
});

const ports = () => databaseReadinessPorts(db);

describe('readiness', () => {
  it('holds a post with no image, and says which thing is missing', async () => {
    const result = await checkReadiness({ queueItemId: 'any', kind: 'post', imageRef: null }, ports());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toBe('This post needs an image.');
  });

  it('lets a post with an image through', async () => {
    const result = await checkReadiness({ queueItemId: 'any', kind: 'post', imageRef: 'r2://x.png' }, ports());
    expect(result.ok).toBe(true);
  });

  it('holds a listing with no product record, then lets it through once the buy link exists', async () => {
    const [item] = await db
      .insert(queueItems)
      .values({ kind: 'listing', state: 'approved', body: 'the kit', claims: [] })
      .returning({ id: queueItems.queueItemId });
    const id = item!.id;

    const before = await checkReadiness({ queueItemId: id, kind: 'listing' }, ports());
    expect(before.ok).toBe(false);
    if (!before.ok) expect(before.error.message).toBe("The buy link isn't ready.");

    await recordProduct(db, {
      queueItemId: id,
      productId: 'prod-1',
      fileRef: 'r2://kit.pdf',
      buyUrl: 'https://example.org/buy/kit',
      title: 'The Friday Invoice Kit',
      format: 'prompt_pack',
      price: 9900,
      guardrailPassed: true,
    });

    const after = await checkReadiness({ queueItemId: id, kind: 'listing' }, ports());
    expect(after.ok).toBe(true);
    expect(await db.select().from(products)).toHaveLength(1);
  });

  it('holds a reply whose comment cannot be found', async () => {
    const missing = await checkReadiness({ queueItemId: 'any', kind: 'reply', commentRef: 'nope' }, ports());
    expect(missing.ok).toBe(false);

    const [comment] = await db
      .insert(comments)
      .values({
        eventId: 'evt-comment-ready',
        platformCommentId: 'ig-77',
        postRef: 'post-1',
        author: '@a',
        body: 'hello',
        seenAt: new Date(),
      })
      .returning({ id: comments.commentId });

    const found = await checkReadiness(
      { queueItemId: 'any', kind: 'reply', commentRef: comment!.id },
      ports(),
    );
    expect(found.ok).toBe(true);
  });

  it('holds a reply with no comment reference at all', async () => {
    const result = await checkReadiness({ queueItemId: 'any', kind: 'reply', commentRef: null }, ports());
    expect(result.ok).toBe(false);
  });

  it('holds an incomplete affiliate link', async () => {
    const incomplete = await checkReadiness(
      { queueItemId: 'any', kind: 'link', link: { url: '', platform: 'amazon' } },
      ports(),
    );
    expect(incomplete.ok).toBe(false);

    const complete = await checkReadiness(
      { queueItemId: 'any', kind: 'link', link: { url: 'https://example.org/x', platform: 'amazon' } },
      ports(),
    );
    expect(complete.ok).toBe(true);
  });

  it('holds a kind it cannot publish', async () => {
    const result = await checkReadiness({ queueItemId: 'any', kind: 'plan_change' }, ports());
    expect(result.ok).toBe(false);
  });

  it('records a product once, and says so the second time', async () => {
    const [item] = await db
      .insert(queueItems)
      .values({ kind: 'listing', state: 'approved', body: 'the kit', claims: [] })
      .returning({ id: queueItems.queueItemId });

    const input = {
      queueItemId: item!.id,
      productId: 'prod-2',
      fileRef: 'r2://kit-2.pdf',
      buyUrl: 'https://example.org/buy/kit-2',
      title: 'Another kit',
      format: 'ebook',
      price: 14900,
      guardrailPassed: true,
    };
    const first = await recordProduct(db, input);
    const second = await recordProduct(db, input);
    expect(first.ok && first.value.recorded).toBe(true);
    expect(second.ok && second.value.recorded).toBe(false);
  });
});
