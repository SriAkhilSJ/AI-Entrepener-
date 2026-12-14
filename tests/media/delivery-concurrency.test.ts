import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import {
  MediaError,
  deliveryLink,
  putMedia,
  readDelivery,
} from '../../src/foundation/media/store';
import { createMemoryMediaStorage, type MemoryMediaStorage } from '../../src/foundation/media/storage';
import { deliveryGrants } from '../../src/foundation/db/u2-schema';
import { NOW, PROJECT_A, seedU2 } from '../fixtures/u2';

let db: Db;
let storage: MemoryMediaStorage;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await seedU2(db);
  storage = createMemoryMediaStorage();
});

const SECRET = 'test-session-secret-0123456789abcdef';
const META = { contentType: 'image/png', ownerKind: 'post', ownerId: 'post-1' };

async function seedLink(maxDownloads: number): Promise<{ token: string; grantId: string }> {
  const media = await putMedia(db, PROJECT_A, 'image', new Uint8Array([1, 2]), META, { storage });
  const link = await deliveryLink(db, PROJECT_A, media.mediaId, {
    now: () => NOW,
    maxDownloads,
    secret: SECRET,
  });
  return { token: link.token, grantId: link.grantId };
}

describe('delivery concurrency', () => {
  it('two concurrent reads at the final download: exactly one receives the file, count never exceeds max', async () => {
    const { token, grantId } = await seedLink(5);

    // Spend the first four downloads.
    for (let i = 0; i < 4; i += 1) {
      const content = await readDelivery(db, token, { now: () => NOW, secret: SECRET, storage });
      expect(content.grant.downloads).toBe(i + 1);
    }

    const results = await Promise.allSettled([
      readDelivery(db, token, { now: () => NOW, secret: SECRET, storage }),
      readDelivery(db, token, { now: () => NOW, secret: SECRET, storage }),
    ]);

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    if (rejected[0]?.status === 'rejected') {
      expect(rejected[0].reason).toBeInstanceOf(MediaError);
      expect((rejected[0].reason as MediaError).code).toBe('LINK_USED');
    }
    if (fulfilled[0]?.status === 'fulfilled') {
      expect(Array.from(fulfilled[0].value.bytes)).toEqual([1, 2]);
      expect(fulfilled[0].value.grant.downloads).toBe(5);
    }

    const [row] = await db
      .select()
      .from(deliveryGrants)
      .where(eq(deliveryGrants.grantId, grantId));
    expect(row?.downloads).toBe(5);
    expect(row!.downloads).toBeLessThanOrEqual(row!.maxDownloads);
  });

  it('two concurrent reads on a maxDownloads=1 link: exactly one succeeds', async () => {
    const { token, grantId } = await seedLink(1);

    const results = await Promise.allSettled([
      readDelivery(db, token, { now: () => NOW, secret: SECRET, storage }),
      readDelivery(db, token, { now: () => NOW, secret: SECRET, storage }),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);

    const [row] = await db
      .select()
      .from(deliveryGrants)
      .where(eq(deliveryGrants.grantId, grantId));
    expect(row?.downloads).toBe(1);
  });
});
