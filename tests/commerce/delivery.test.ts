/** W3 private delivery: 7 days / 5 downloads, timeout 503, refusals, C6 delete guard. */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { auditEntries } from '../../src/foundation/db/schema';
import { commerceDeliveries, commerceSales } from '../../src/foundation/db/u6-schema';
import { downloadDelivery, issueDelivery } from '../../src/foundation/commerce/delivery';
import { updateDelivery } from '../../src/foundation/commerce/repo';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  PROJECT_A,
  PROJECT_B,
  captureLogger,
  createProductFile,
  makeFakeMediaStore,
  seedCommerce,
  seedPaidSale,
  type CommerceFixture,
} from './helpers';

let db: Db;
let fx: CommerceFixture;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  fx = await seedCommerce(db);
});

describe('delivery', () => {
  it('issues one private 7-day / 5-download delivery through MediaStore and moves the sale to Delivered', async () => {
    const mediaId = await createProductFile(db, PROJECT_A);
    const sale = await seedPaidSale(db, fx, { fileMediaId: mediaId, state: 'DeliveryPending' });
    const media = makeFakeMediaStore(db);
    const { logger, lines } = captureLogger();
    const result = await issueDelivery(db, PROJECT_A, sale.saleId, {
      now: () => NOW,
      logger,
      mediaStore: media,
    });
    expect(result.existing).toBe(false);
    expect(result.downloadUrl).toContain(`/api/commerce/delivery/${result.deliveryId}?t=`);
    expect(result.maxDownloads).toBe(5);
    expect(new Date(result.expiresAt).getTime()).toBe(NOW.getTime() + 7 * 24 * 60 * 60 * 1000);
    expect(media.deliveryLinkCalls).toHaveLength(1);
    const [row] = await db.select().from(commerceDeliveries);
    expect(row).toMatchObject({ state: 'Issued', downloadCount: 0, maxDownloads: 5, mediaId });
    const [updatedSale] = await db.select().from(commerceSales).where(eq(commerceSales.saleId, sale.saleId));
    expect(updatedSale?.state).toBe('Delivered');
    const event = lines.find((l) => l.event === 'shop.delivery');
    expect(Object.keys(event?.fields ?? {}).sort()).toEqual(
      ['deliveryId', 'downloadCount', 'expired', 'maxDownloads', 'projectId', 'reasonCode', 'saleId', 'state'].sort(),
    );
    // The link token is never logged or audited.
    expect(JSON.stringify(lines)).not.toMatch(/\?t=/);
    const audits = await db.select().from(auditEntries).where(eq(auditEntries.projectId, PROJECT_A));
    expect(JSON.stringify(audits.map((a) => a.details))).not.toMatch(/\?t=/);
  });

  it('returns the existing delivery without minting another link or row', async () => {
    const mediaId = await createProductFile(db, PROJECT_A);
    const sale = await seedPaidSale(db, fx, { fileMediaId: mediaId, state: 'DeliveryPending' });
    const media = makeFakeMediaStore(db);
    const first = await issueDelivery(db, PROJECT_A, sale.saleId, { now: () => NOW, mediaStore: media });
    const second = await issueDelivery(db, PROJECT_A, sale.saleId, { now: () => NOW, mediaStore: media });
    expect(second.existing).toBe(true);
    expect(second.deliveryId).toBe(first.deliveryId);
    expect(second.downloadUrl).toBeNull();
    expect(media.deliveryLinkCalls).toHaveLength(1);
    expect(await db.select().from(commerceDeliveries)).toHaveLength(1);
  });

  it('media store timeout at 60 s returns DELIVERY_UNAVAILABLE with no delivery row, sale still DeliveryPending, audit/log no PII', async () => {
    const mediaId = await createProductFile(db, PROJECT_A);
    const sale = await seedPaidSale(db, fx, { fileMediaId: mediaId, state: 'DeliveryPending' });
    const media = makeFakeMediaStore(db);
    media.setDeliveryLinkBehavior('hang');
    const { logger, lines } = captureLogger();
    vi.useFakeTimers();
    try {
      const promise = issueDelivery(db, PROJECT_A, sale.saleId, { now: () => NOW, logger, mediaStore: media });
      const assertion = expect(promise).rejects.toMatchObject({ code: 'DELIVERY_UNAVAILABLE' });
      await vi.advanceTimersByTimeAsync(60_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
    expect(await db.select().from(commerceDeliveries)).toHaveLength(0);
    const [freshSale] = await db.select().from(commerceSales).where(eq(commerceSales.saleId, sale.saleId));
    expect(freshSale?.state).toBe('DeliveryPending');
    const audits = await db.select().from(auditEntries).where(eq(auditEntries.projectId, PROJECT_A));
    expect(
      audits.some(
        (row) =>
          row.action === 'delivery.link_failed' && row.details?.['reasonCode'] === 'DELIVERY_UNAVAILABLE',
      ),
    ).toBe(true);
    expect(lines.some((l) => l.event === 'shop.delivery' && l.fields['reasonCode'] === 'DELIVERY_UNAVAILABLE')).toBe(true);
    expect(JSON.stringify(lines)).not.toContain('tok_');
  });

  it('media store error returns DELIVERY_UNAVAILABLE without mutation', async () => {
    const mediaId = await createProductFile(db, PROJECT_A);
    const sale = await seedPaidSale(db, fx, { fileMediaId: mediaId, state: 'DeliveryPending' });
    const media = makeFakeMediaStore(db);
    media.setDeliveryLinkBehavior('throw');
    await expect(
      issueDelivery(db, PROJECT_A, sale.saleId, { now: () => NOW, mediaStore: media }),
    ).rejects.toMatchObject({ code: 'DELIVERY_UNAVAILABLE' });
    expect(await db.select().from(commerceDeliveries)).toHaveLength(0);
  });

  it('downloads increment atomically to 5, mark Exhausted and refuse the 6th with DOWNLOAD_LIMIT', async () => {
    const mediaId = await createProductFile(db, PROJECT_A);
    const sale = await seedPaidSale(db, fx, { fileMediaId: mediaId, state: 'DeliveryPending' });
    const media = makeFakeMediaStore(db);
    const issued = await issueDelivery(db, PROJECT_A, sale.saleId, { now: () => NOW, mediaStore: media });
    const token = new URL(`http://x${issued.downloadUrl}`).searchParams.get('t') as string;
    for (let i = 1; i <= 4; i += 1) {
      const res = await downloadDelivery(db, issued.deliveryId, token, {
        now: () => new Date(NOW.getTime() + i * 1000),
        mediaStore: media,
      });
      expect(res.delivery.downloadCount).toBe(i);
      expect(res.delivery.state).toBe('Downloaded');
      expect(res.bytes.byteLength).toBeGreaterThan(0);
    }
    const fifth = await downloadDelivery(db, issued.deliveryId, token, {
      now: () => new Date(NOW.getTime() + 5000),
      mediaStore: media,
    });
    expect(fifth.delivery.downloadCount).toBe(5);
    expect(fifth.delivery.state).toBe('Exhausted');
    const callsBefore = media.readDeliveryCalls.length;
    await expect(
      downloadDelivery(db, issued.deliveryId, token, {
        now: () => new Date(NOW.getTime() + 6000),
        mediaStore: media,
      }),
    ).rejects.toMatchObject({ code: 'DOWNLOAD_LIMIT' });
    expect(media.readDeliveryCalls.length).toBe(callsBefore);
  });

  it('refuses at/after expiry marking Expired, refuses Revoked, and invalid/unknown token without count change', async () => {
    const mediaId = await createProductFile(db, PROJECT_A);
    const sale = await seedPaidSale(db, fx, { fileMediaId: mediaId, state: 'DeliveryPending' });
    const media = makeFakeMediaStore(db);
    const issued = await issueDelivery(db, PROJECT_A, sale.saleId, { now: () => NOW, mediaStore: media });
    const token = new URL(`http://x${issued.downloadUrl}`).searchParams.get('t') as string;
    // Invalid/unknown token refused with no count change.
    await expect(
      downloadDelivery(db, issued.deliveryId, 'not-a-token', { now: () => NOW, mediaStore: media }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    let [row] = await db.select().from(commerceDeliveries);
    expect(row?.downloadCount).toBe(0);
    // At expiry marks Expired.
    const sevenDays = NOW.getTime() + 7 * 24 * 60 * 60 * 1000;
    await expect(
      downloadDelivery(db, issued.deliveryId, token, { now: () => new Date(sevenDays), mediaStore: media }),
    ).rejects.toMatchObject({ code: 'DELIVERY_EXPIRED' });
    [row] = await db.select().from(commerceDeliveries);
    expect(row?.state).toBe('Expired');
    // Revoked refuses.
    await updateDelivery(db, PROJECT_A, issued.deliveryId, { state: 'Revoked' });
    await expect(
      downloadDelivery(db, issued.deliveryId, token, { now: () => NOW, mediaStore: media }),
    ).rejects.toMatchObject({ code: 'DELIVERY_REVOKED' });
  });

  it('C6 refuses deleting a product_file referenced by a delivered sale', async () => {
    const mediaId = await createProductFile(db, PROJECT_A);
    const sale = await seedPaidSale(db, fx, { fileMediaId: mediaId, state: 'DeliveryPending' });
    const media = makeFakeMediaStore(db);
    await issueDelivery(db, PROJECT_A, sale.saleId, { now: () => NOW, mediaStore: media });
    await expect(media.delete(PROJECT_A, mediaId)).rejects.toMatchObject({
      code: 'PRODUCT_FILE_HAS_DELIVERED_SALE',
    });
  });

  it('refuses delivery for a sale whose project/media do not match', async () => {
    const mediaId = await createProductFile(db, PROJECT_A);
    const sale = await seedPaidSale(db, fx, { fileMediaId: mediaId, state: 'DeliveryPending' });
    const media = makeFakeMediaStore(db);
    await expect(issueDelivery(db, PROJECT_B, sale.saleId, { now: () => NOW, mediaStore: media })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(await db.select().from(commerceDeliveries)).toHaveLength(0);
  });
});
