import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, HOUR, NOW, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { heartbeats } from '../../src/db/schema';
import { append, heartbeatStatus, readActivity, recordHeartbeat } from '../../src/foundation/chronicle/append';

let db: Db;

async function clearHeartbeats(): Promise<void> {
  // The seed leaves one heartbeat behind; these tests need the ticker's own.
  await db.delete(heartbeats);
}

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
});

describe('the chronicle', () => {
  it('appends a line and leaves it exactly as it was', async () => {
    const written = await append(db, {
      at: NOW,
      actor: 'ai',
      action: 'drafted',
      itemRef: 'item-1',
      reason: 'wrote one post draft',
    });
    expect(written.ok).toBe(true);

    const read = await readActivity(db, { limit: 5 });
    const line = read.ok ? read.value.find((row) => row.itemRef === 'item-1') : undefined;
    expect(line?.reason).toBe('wrote one post draft');

    // And a second read returns the same bytes: nothing rewrote it.
    const again = await readActivity(db, { limit: 5 });
    const same = again.ok ? again.value.find((row) => row.itemRef === 'item-1') : undefined;
    expect(same?.entryId).toBe(line?.entryId);
    expect(same?.reason).toBe(line?.reason);
  });

  it('records a correction as a new line naming the old one', async () => {
    const first = await append(db, { at: NOW, actor: 'ai', action: 'drafted', reason: 'wrote a post' });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    await append(db, {
      at: new Date(NOW.getTime() + 60_000),
      actor: 'owner',
      action: 'corrected',
      reason: 'it was a reply, not a post',
      supersedesEntryId: first.value.entryId,
    });

    const read = await readActivity(db, { limit: 10 });
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const correction = read.value.find((row) => row.action === 'corrected');
    expect(correction?.supersedesEntryId).toBe(first.value.entryId);
    // The original is still there.
    expect(read.value.some((row) => row.entryId === first.value.entryId)).toBe(true);
  });

  it('offers no way to change or remove a line', async () => {
    const exported = Object.keys(
      await import('../../src/foundation/chronicle/append'),
    );
    expect(exported).not.toContain('update');
    expect(exported).not.toContain('remove');
    expect(exported).not.toContain('delete');
  });

  it('reads newest first', async () => {
    await append(db, { at: new Date(NOW.getTime() - 2 * HOUR), actor: 'ai', action: 'older' });
    await append(db, { at: NOW, actor: 'ai', action: 'newer' });

    const read = await readActivity(db, { limit: 10 });
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.value[0]?.action).toBe('newer');
  });

  it('writes one heartbeat row per tick, and reports the newest', async () => {
    await clearHeartbeats();
    await recordHeartbeat(db, new Date(NOW.getTime() - 2 * 60 * 60_000));
    await recordHeartbeat(db, new Date(NOW.getTime() - 20 * 60_000));

    const status = await heartbeatStatus(db, NOW);
    expect(status.ok).toBe(true);
    if (!status.ok) return;
    expect(status.value.healthy).toBe(true);
    expect(status.value.lastAt?.getTime()).toBe(NOW.getTime() - 20 * 60_000);
    expect(await db.select().from(heartbeats)).toHaveLength(2);
  });

  it('calls a ticker silent after 30 minutes', async () => {
    await clearHeartbeats();
    await recordHeartbeat(db, new Date(NOW.getTime() - 31 * 60_000));
    const status = await heartbeatStatus(db, NOW);
    expect(status.ok && status.value.healthy).toBe(false);
  });

  it('reports no heartbeat at all as unhealthy, not as an error', async () => {
    await clearHeartbeats();
    const status = await heartbeatStatus(db, NOW);
    expect(status.ok).toBe(true);
    if (!status.ok) return;
    expect(status.value.lastAt).toBeNull();
    expect(status.value.healthy).toBe(false);
  });
});
