import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import {
  MediaNotFound,
  createMediaStore,
  deleteMedia,
  deliveryLink,
  getMedia,
  putMedia,
} from '../../src/foundation/media/store';
import { createMemoryMediaStorage } from '../../src/foundation/media/storage';
import { deliveryGrants } from '../../src/foundation/db/u2-schema';
import { NOW, PROJECT_A, PROJECT_B, seedU2 } from '../fixtures/u2';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await seedU2(db);
});

const SECRET = 'test-session-secret-0123456789abcdef';
const META = { contentType: 'image/png', ownerKind: 'post', ownerId: 'post-1' };

describe('media isolation', () => {
  it('stores an object under projects/<projectId>/<kind>/<mediaId> and reads its bytes back', async () => {
    const storage = createMemoryMediaStorage();
    const bytes = new Uint8Array([1, 2, 3, 4, 5]);

    const media = await putMedia(db, PROJECT_A, 'image', bytes, META, { storage });
    expect(media.projectId).toBe(PROJECT_A);
    expect(media.kind).toBe('image');
    expect(media.key).toBe(`projects/${PROJECT_A}/image/${media.mediaId}`);
    expect(media.bytes).toBe(5);
    expect(media.contentType).toBe('image/png');
    expect(storage.keys()).toEqual([media.key]);

    const read = await getMedia(db, PROJECT_A, media.mediaId, { storage });
    expect(read.media.mediaId).toBe(media.mediaId);
    expect(Array.from(read.bytes)).toEqual([1, 2, 3, 4, 5]);
  });

  it('another project reads NotFound', async () => {
    const storage = createMemoryMediaStorage();
    const media = await putMedia(db, PROJECT_A, 'image', new Uint8Array([9]), META, { storage });

    await expect(getMedia(db, PROJECT_B, media.mediaId, { storage })).rejects.toBeInstanceOf(
      MediaNotFound,
    );
    await expect(getMedia(db, PROJECT_B, media.mediaId, { storage })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(deleteMedia(db, PROJECT_B, media.mediaId, { storage })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    // The owning project still has it and storage was untouched by the refusals.
    const read = await getMedia(db, PROJECT_A, media.mediaId, { storage });
    expect(read.media.mediaId).toBe(media.mediaId);
    expect(storage.has(media.key)).toBe(true);
  });

  it('refuses creating a DeliveryGrant for another project media before a token exists', async () => {
    const storage = createMemoryMediaStorage();
    const media = await putMedia(db, PROJECT_A, 'reel', new Uint8Array([7, 8]), META, { storage });

    let refusal: unknown;
    try {
      await deliveryLink(db, PROJECT_B, media.mediaId, {
        now: () => NOW,
        secret: SECRET,
      });
    } catch (error) {
      refusal = error;
    }

    expect(refusal).toBeInstanceOf(MediaNotFound);
    expect((refusal as MediaNotFound).code).toBe('NOT_FOUND');
    expect(await db.select().from(deliveryGrants)).toHaveLength(0);
  });

  it('delete removes the row and the stored object', async () => {
    const storage = createMemoryMediaStorage();
    const media = await putMedia(db, PROJECT_A, 'image', new Uint8Array([4, 4]), META, { storage });

    const deleted = await deleteMedia(db, PROJECT_A, media.mediaId, { storage });
    expect(deleted.deleted).toBe(true);
    expect(storage.has(media.key)).toBe(false);
    await expect(getMedia(db, PROJECT_A, media.mediaId, { storage })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('the bound media store applies the same isolation', async () => {
    const storage = createMemoryMediaStorage();
    const store = createMediaStore({ db, storage, secret: SECRET, now: () => NOW });
    const media = await store.put(PROJECT_A, 'carousel_slide', new Uint8Array([3]), META);

    await expect(store.get(PROJECT_B, media.mediaId)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(store.deliveryLink(PROJECT_B, media.mediaId)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(await db.select().from(deliveryGrants)).toHaveLength(0);
    expect((await store.get(PROJECT_A, media.mediaId)).media.mediaId).toBe(media.mediaId);
  });
});
