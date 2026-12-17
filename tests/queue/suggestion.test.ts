/**
 * The suggested posting time (§4, A16).
 *
 * It has to be computed from the facts — the hours that drew the most engagement
 * per view — with a 18:00–20:00 fallback under five posts of history, and it has
 * to learn from the times the owner actually picked.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearFacts, closeTestDb, freshDb, HOUR, MINUTE, NOW, openTestDb, ownerSession } from '../setup';
import type { Db } from '../../src/db/client';
import { reachSnapshots, salesFacts, visitFacts } from '../../src/db/schema';
import { approve } from '../../src/foundation/queue/decide';
import { queueItems } from '../../src/db/schema';
import {
  bestHistoryHour,
  FALLBACK_HOUR,
  istHourOf,
  mostChosenHour,
  nextOccurrenceOfHour,
  suggestedSlot,
} from '../../src/foundation/queue/suggestion';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearFacts(db);
  await db.delete(queueItems);
});

/** One post with its reach reading, its click-outs and its visits. */
async function aPost(postRef: string, hourIst: number, views: number, clicks: number, visits = 0): Promise<void> {
  const capturedAt = new Date(Date.UTC(2026, 11, 8, hourIst, 0) - 5.5 * HOUR);
  await db.insert(reachSnapshots).values({
    eventId: `reach-${postRef}`,
    capturedAt,
    postRef,
    views,
    likes: 1,
    commentsCount: 0,
    follows: 0,
    clicks,
    saves: 0,
  });
  for (let index = 0; index < clicks; index += 1) {
    await db.insert(salesFacts).values({
      eventId: `click-${postRef}-${index}`,
      kind: 'click_out',
      postRef,
      platform: 'amazon',
      amount: 0,
      at: capturedAt,
    });
  }
  if (visits > 0) {
    await db.insert(visitFacts).values({
      eventId: `visit-${postRef}`,
      postRef,
      visits,
      at: capturedAt,
    });
  }
}

describe('the fallback (§4)', () => {
  it('suggests 18:00 IST off five posts or fewer', async () => {
    await aPost('a', 11, 100, 20);
    await aPost('b', 11, 100, 20);
    await aPost('c', 11, 100, 20);
    await aPost('d', 11, 100, 20);

    const result = await suggestedSlot(db, NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.basis).toBe('fallback');
    expect(result.value.hour).toBe(FALLBACK_HOUR);
    expect(result.value.posts).toBe(4);
    // 09:00 IST now, so 18:00 today.
    expect(result.value.at.getTime()).toBe(
      new Date(Date.UTC(2026, 11, 10, FALLBACK_HOUR, 0) - 5.5 * HOUR).getTime(),
    );
  });

  it('suggests the fallback on an empty fact store', async () => {
    const result = await suggestedSlot(db, NOW);
    expect(result.ok && result.value.basis).toBe('fallback');
    expect(result.ok && result.value.posts).toBe(0);
  });

  it('moves to tomorrow once the hour has gone', async () => {
    const result = await suggestedSlot(db, new Date('2026-12-10T20:30:00.000+05:30'));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.at.getTime()).toBe(
      new Date(Date.UTC(2026, 11, 11, FALLBACK_HOUR, 0) - 5.5 * HOUR).getTime(),
    );
  });
});

describe('the history (§4)', () => {
  it('picks the hour that drew the most engagement per view', async () => {
    // Five posts is enough history. Three went out at 19:00 and did far better
    // per view than the two at 09:00.
    await aPost('evening-1', 19, 100, 30);
    await aPost('evening-2', 19, 100, 25);
    await aPost('evening-3', 19, 100, 20);
    await aPost('morning-1', 9, 100, 2);
    await aPost('morning-2', 9, 400, 4);

    const result = await suggestedSlot(db, NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.basis).toBe('history');
    expect(result.value.hour).toBe(19);
    expect(result.value.posts).toBe(5);
  });

  it('counts visits as engagement, not only clicks', async () => {
    await aPost('quiet-1', 19, 100, 1);
    await aPost('quiet-2', 19, 100, 1);
    await aPost('quiet-3', 19, 100, 1);
    // These three drew no clicks but plenty of visits at 07:00.
    await aPost('visited-1', 7, 100, 0, 40);
    await aPost('visited-2', 7, 100, 0, 30);

    const result = await suggestedSlot(db, NOW);
    expect(result.ok && result.value.hour).toBe(7);
  });

  it('scales by reach, so a small post that did well beats a big flat one', async () => {
    await aPost('small-1', 8, 10, 5);
    await aPost('small-2', 8, 10, 4);
    await aPost('small-3', 8, 10, 6);
    await aPost('big-1', 20, 10_000, 100);
    await aPost('big-2', 20, 10_000, 100);

    const result = await suggestedSlot(db, NOW);
    expect(result.ok && result.value.hour).toBe(8);
  });
});

describe('the owner’s choice (§4)', () => {
  async function anOwnerChoice(hourIst: number, offsetMinutes = 0): Promise<void> {
    const owner = await ownerSession(db);
    const [row] = await db
      .insert(queueItems)
      .values({ kind: 'post', state: 'waiting', body: 'a draft', imageRef: 'r2://x.png', claims: [] })
      .returning({ id: queueItems.queueItemId });

    // `approve` refuses a time that has passed, so an hour behind the clock is
    // chosen for tomorrow — the same hour of the owner's day either way.
    const today = new Date(Date.UTC(2026, 11, 10, hourIst, 30) - 5.5 * HOUR);
    const at = today.getTime() > NOW.getTime() ? today : new Date(today.getTime() + 24 * HOUR);

    const approved = await approve(db, {
      session: owner,
      queueItemId: row!.id,
      scheduledFor: new Date(at.getTime() + offsetMinutes * MINUTE),
      now: NOW,
    });
    expect(approved.ok).toBe(true);
  }

  it('is not yet evidence after one choice', async () => {
    await anOwnerChoice(21);
    const result = await suggestedSlot(db, NOW);
    expect(result.ok && result.value.basis).toBe('fallback');
  });

  it('wins once the owner has chosen twice', async () => {
    await anOwnerChoice(21);
    await anOwnerChoice(21, 5);

    const result = await suggestedSlot(db, NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.basis).toBe('owner');
    expect(result.value.hour).toBe(21);
  });

  it('gives the latest choice the tie when two hours are chosen equally often', async () => {
    await anOwnerChoice(21);
    await anOwnerChoice(9, 5);
    await anOwnerChoice(21, 10);
    await anOwnerChoice(9, 15);

    const result = await suggestedSlot(db, NOW);
    expect(result.ok && result.value.hour).toBe(9);
  });

  it('beats the account’s history when the two disagree', async () => {
    await aPost('evening-1', 19, 100, 30);
    await aPost('evening-2', 19, 100, 25);
    await aPost('evening-3', 19, 100, 20);
    await aPost('evening-4', 19, 100, 20);
    await aPost('evening-5', 19, 100, 20);
    await anOwnerChoice(7);
    await anOwnerChoice(7, 5);

    const result = await suggestedSlot(db, NOW);
    expect(result.ok && result.value.basis).toBe('owner');
    expect(result.ok && result.value.hour).toBe(7);
  });
});

describe('the folds, on their own', () => {
  it('picks the highest mean score per hour, earliest hour on a tie', () => {
    expect(bestHistoryHour([{ hour: 9, score: 0.1 }, { hour: 19, score: 0.2 }])).toBe(19);
    expect(bestHistoryHour([{ hour: 9, score: 0.2 }, { hour: 19, score: 0.2 }])).toBe(9);
    expect(bestHistoryHour([])).toBeNull();
  });

  it('averages within an hour rather than summing', () => {
    // Two posts at 09:00 averaging 0.1 lose to one post at 19:00 at 0.15.
    expect(bestHistoryHour([{ hour: 9, score: 0.1 }, { hour: 9, score: 0.1 }, { hour: 19, score: 0.15 }])).toBe(19);
  });

  it('reads the hour on the owner’s clock, not UTC', () => {
    // 19:00 IST is 13:30 UTC.
    expect(istHourOf(new Date('2026-12-10T13:30:00.000Z'))).toBe(19);
  });

  it('counts the most chosen hour, and takes the latest on a tie', () => {
    const chosen = [
      new Date('2026-12-10T21:00:00.000+05:30'),
      new Date('2026-12-10T09:00:00.000+05:30'),
    ];
    expect(mostChosenHour(chosen)?.hour).toBe(9);
    expect(mostChosenHour([])).toBeNull();
    expect(mostChosenHour([new Date('2026-12-10T21:00:00.000+05:30')])?.hour).toBe(21);
  });

  it('given an hour, answers the next time it comes round', () => {
    const morning = new Date('2026-12-10T09:00:00.000+05:30');
    expect(nextOccurrenceOfHour(18, morning).toISOString()).toBe('2026-12-10T12:30:00.000Z');
    const night = new Date('2026-12-10T20:00:00.000+05:30');
    expect(nextOccurrenceOfHour(18, night).toISOString()).toBe('2026-12-11T12:30:00.000Z');
  });
});
