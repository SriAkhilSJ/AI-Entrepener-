import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import {
  DEFAULT_LINK_TTL_SECONDS,
  DEFAULT_MAX_DOWNLOADS,
  MediaError,
  deliveryLink,
  putMedia,
  readDelivery,
} from '../../src/foundation/media/store';
import { createMemoryMediaStorage, type MemoryMediaStorage } from '../../src/foundation/media/storage';
import { deliveryGrants } from '../../src/foundation/db/u2-schema';
import { HOUR_MS, NOW, PROJECT_A, seedU2 } from '../fixtures/u2';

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
const BYTES = new Uint8Array([10, 20, 30]);

async function seedMedia(): Promise<string> {
  const media = await putMedia(db, PROJECT_A, 'image', BYTES, META, { storage });
  return media.mediaId;
}

function makeClock(start: Date = NOW) {
  let current = new Date(start.getTime());
  return {
    now: () => new Date(current.getTime()),
    set: (at: Date) => {
      current = new Date(at.getTime());
    },
  };
}

describe('delivery links', () => {
  it('defaults to 7 days and 5 downloads, and refuses the sixth download', async () => {
    const mediaId = await seedMedia();
    const link = await deliveryLink(db, PROJECT_A, mediaId, {
      now: () => NOW,
      secret: SECRET,
    });

    expect(link.expiresAt).toBe(
      new Date(NOW.getTime() + DEFAULT_LINK_TTL_SECONDS * 1000).toISOString(),
    );
    expect(link.expiresAt).toBe(new Date(NOW.getTime() + 7 * 24 * HOUR_MS).toISOString());
    expect(link.maxDownloads).toBe(DEFAULT_MAX_DOWNLOADS);
    expect(link.maxDownloads).toBe(5);
    expect(link.downloads).toBe(0);
    expect(link.token).not.toBe('');

    const clock = makeClock();
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const content = await readDelivery(db, link.token, {
        now: clock.now,
        secret: SECRET,
        storage,
      });
      expect(Array.from(content.bytes)).toEqual([10, 20, 30]);
      expect(content.grant.downloads).toBe(attempt);
      expect(content.media.mediaId).toBe(mediaId);
    }

    let refusal: unknown;
    try {
      await readDelivery(db, link.token, { now: clock.now, secret: SECRET, storage });
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(MediaError);
    expect((refusal as MediaError).code).toBe('LINK_USED');

    const [row] = await db
      .select()
      .from(deliveryGrants)
      .where(eq(deliveryGrants.grantId, link.grantId));
    expect(row?.downloads).toBe(5);
    expect(row!.downloads).toBeLessThanOrEqual(row!.maxDownloads);
  });

  it('expires at exactly the 7-day boundary', async () => {
    const mediaId = await seedMedia();
    const naturalExpiryLink = await deliveryLink(db, PROJECT_A, mediaId, {
      now: () => NOW,
      secret: SECRET,
    });
    const expiresAt = new Date(naturalExpiryLink.expiresAt);

    // Strictly before the boundary: accepted.
    const before = await readDelivery(db, naturalExpiryLink.token, {
      now: () => new Date(expiresAt.getTime() - 1),
      secret: SECRET,
      storage,
    });
    expect(before.grant.downloads).toBe(1);

    // At the boundary: refused as expired.
    await expect(
      readDelivery(db, naturalExpiryLink.token, {
        now: () => expiresAt,
        secret: SECRET,
        storage,
      }),
    ).rejects.toMatchObject({ code: 'LINK_EXPIRED' });

    // A custom short link expires the same way.
    const shortLink = await deliveryLink(db, PROJECT_A, mediaId, {
      now: () => NOW,
      expiresInSeconds: 60,
      maxDownloads: 2,
      secret: SECRET,
    });
    const shortExpiry = new Date(shortLink.expiresAt);
    expect(shortExpiry.getTime()).toBe(NOW.getTime() + 60_000);
    await expect(
      readDelivery(db, shortLink.token, {
        now: () => new Date(shortExpiry.getTime() + 1),
        secret: SECRET,
        storage,
      }),
    ).rejects.toMatchObject({ code: 'LINK_EXPIRED' });
  });

  it('refuses a tampered token and books nothing', async () => {
    const mediaId = await seedMedia();
    const link = await deliveryLink(db, PROJECT_A, mediaId, {
      now: () => NOW,
      secret: SECRET,
    });

    const [payloadPart, signaturePart] = link.token.split('.');
    expect(payloadPart).toBeDefined();
    expect(signaturePart).toBeDefined();

    // Flip the signature.
    const flippedSig = signaturePart!.startsWith('A')
      ? `B${signaturePart!.slice(1)}`
      : `A${signaturePart!.slice(1)}`;
    await expect(
      readDelivery(db, `${payloadPart}.${flippedSig}`, { now: () => NOW, secret: SECRET, storage }),
    ).rejects.toMatchObject({ code: 'INVALID_TOKEN' });

    // Change the signed payload (maxDownloads) without re-signing.
    const payload = JSON.parse(Buffer.from(payloadPart!, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    payload['maxDownloads'] = 999;
    const tamperedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    await expect(
      readDelivery(db, `${tamperedPayload}.${signaturePart}`, {
        now: () => NOW,
        secret: SECRET,
        storage,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_TOKEN' });

    // A token signed with a different secret is refused too.
    await expect(
      readDelivery(db, link.token, { now: () => NOW, secret: 'another-secret-0123456789', storage }),
    ).rejects.toMatchObject({ code: 'INVALID_TOKEN' });

    const [row] = await db
      .select()
      .from(deliveryGrants)
      .where(eq(deliveryGrants.grantId, link.grantId));
    expect(row?.downloads).toBe(0);
  });
});
