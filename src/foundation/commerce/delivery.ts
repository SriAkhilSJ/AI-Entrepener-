/**
 * Private delivery (W3, BR6.4, NFR32.4).
 *
 * A paid own-product sale gets one Delivery: expiresAt = issuedAt + 7 days,
 * maxDownloads = 5, downloadCount 0. The link token comes only from U2
 * MediaStore.deliveryLink under a 60 s timeout; timeout/error refuses with 503
 * DELIVERY_UNAVAILABLE and mutates nothing. Downloads atomically increment the
 * counter under CHECK download_count <= max_downloads.
 */

import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { transaction } from '../db/client';
import { commerceDeliveries, type CommerceDeliveryState, type DeliveryRow } from '../db/u6-schema';
import { MediaError } from '../media/store';
import type { Logger } from '../../shared/logger';
import { CommerceError } from './errors';
import { resolveCommerceRuntime } from './runtime';
import {
  appendCommerceAudit,
  createDelivery,
  findDeliveryBySale,
  findDeliveryById,
  getListing,
  getSale,
  updateDelivery,
  updateSale,
} from './repo';

export const DELIVERY_TTL_DAYS = 7;
export const DELIVERY_TTL_SECONDS = DELIVERY_TTL_DAYS * 24 * 60 * 60;
export const DELIVERY_TTL_MS = DELIVERY_TTL_DAYS * 24 * 60 * 60 * 1000;
export const DELIVERY_MAX_DOWNLOADS = 5;
export const MEDIA_CALL_TIMEOUT_MS = 60_000;

export type DeliveryOptions = {
  now?: () => Date;
  logger?: Logger;
  mediaStore?: import('../media/store').MediaStore;
  actor?: 'owner' | 'worker' | 'system';
  wallNow?: () => number;
};

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(label)), Math.max(1, timeoutMs));
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function logState(state: CommerceDeliveryState): CommerceDeliveryState {
  return state;
}

function emitDeliveryLog(
  logger: Logger,
  fields: {
    projectId: string;
    deliveryId: string | null;
    saleId: string;
    state: CommerceDeliveryState | null;
    downloadCount: number;
    maxDownloads: number;
    expired: boolean;
    reasonCode: string | null;
  },
): void {
  logger.info('shop.delivery', {
    projectId: fields.projectId,
    deliveryId: fields.deliveryId,
    saleId: fields.saleId,
    state: fields.state,
    downloadCount: fields.downloadCount,
    maxDownloads: fields.maxDownloads,
    expired: fields.expired,
    reasonCode: fields.reasonCode,
  });
}

export type IssueDeliveryResult = {
  deliveryId: string;
  downloadUrl: string | null;
  expiresAt: string;
  maxDownloads: number;
  existing: boolean;
};

export async function issueDelivery(
  db: Db,
  projectId: string,
  saleId: string,
  options: DeliveryOptions = {},
): Promise<IssueDeliveryResult> {
  const runtime = resolveCommerceRuntime(db);
  const now = options.now ?? runtime.now;
  const logger = options.logger ?? runtime.logger;
  const mediaStore = options.mediaStore ?? runtime.mediaStore;
  const actor = options.actor ?? 'owner';
  const sale = await getSale(db, projectId, saleId);
  const existing = await findDeliveryBySale(db, projectId, saleId);
  if (existing) {
    return {
      deliveryId: existing.deliveryId,
      downloadUrl: null,
      expiresAt: existing.expiresAt.toISOString(),
      maxDownloads: existing.maxDownloads,
      existing: true,
    };
  }
  if (sale.state !== 'Paid' && sale.state !== 'DeliveryPending') {
    throw new CommerceError(
      'INVALID_STATE_TRANSITION',
      `A delivery cannot be issued for a sale in ${sale.state}.`,
    );
  }
  const listing = await getListing(db, projectId, sale.listingId);
  if (!listing.fileMediaId) {
    throw new CommerceError(
      'INVALID_STATE_TRANSITION',
      'This listing has no product file to deliver.',
    );
  }
  const at = now();
  let link: { token: string; expiresAt: string; maxDownloads: number };
  try {
    const result = await withTimeout(
      mediaStore.deliveryLink(projectId, listing.fileMediaId, {
        expiresInSeconds: DELIVERY_TTL_SECONDS,
        maxDownloads: DELIVERY_MAX_DOWNLOADS,
        now,
      }),
      MEDIA_CALL_TIMEOUT_MS,
      'MEDIA_TIMEOUT',
    );
    link = {
      token: result.token,
      expiresAt: result.expiresAt,
      maxDownloads: result.maxDownloads,
    };
  } catch {
    const reasonCode = 'DELIVERY_UNAVAILABLE';
    await appendCommerceAudit(db, {
      projectId,
      actor,
      action: 'delivery.link_failed',
      reasonCode,
      subjectKind: 'sale',
      subjectId: sale.saleId,
      details: { saleId: sale.saleId, listingId: listing.listingId },
      occurredAt: at,
    });
    emitDeliveryLog(logger, {
      projectId,
      deliveryId: null,
      saleId: sale.saleId,
      state: null,
      downloadCount: 0,
      maxDownloads: DELIVERY_MAX_DOWNLOADS,
      expired: false,
      reasonCode,
    });
    throw new CommerceError('DELIVERY_UNAVAILABLE', 'The delivery link could not be made right now.', {
      retryable: true,
    });
  }
  const expiresAt = new Date(at.getTime() + DELIVERY_TTL_MS);
  const created = await transaction(async (tx) => {
    const row = await createDelivery(tx, {
      projectId,
      saleId: sale.saleId,
      mediaId: listing.fileMediaId!,
      expiresAt,
      maxDownloads: link.maxDownloads,
      downloadCount: 0,
      state: 'Issued',
      issuedAt: at,
    });
    if (sale.state === 'Paid' || sale.state === 'DeliveryPending') {
      await updateSale(tx, projectId, sale.saleId, { state: 'Delivered', updatedAt: at });
    }
    await appendCommerceAudit(tx, {
      projectId,
      actor,
      action: 'delivery.issued',
      reasonCode: null,
      subjectKind: 'delivery',
      subjectId: row.deliveryId,
      details: { deliveryId: row.deliveryId, saleId: sale.saleId, mediaId: row.mediaId },
      occurredAt: at,
    });
    return row;
  }, db);
  emitDeliveryLog(logger, {
    projectId,
    deliveryId: created.deliveryId,
    saleId: sale.saleId,
    state: created.state,
    downloadCount: created.downloadCount,
    maxDownloads: created.maxDownloads,
    expired: false,
    reasonCode: null,
  });
  return {
    deliveryId: created.deliveryId,
    downloadUrl: `/api/commerce/delivery/${created.deliveryId}?t=${encodeURIComponent(link.token)}`,
    expiresAt: created.expiresAt.toISOString(),
    maxDownloads: created.maxDownloads,
    existing: false,
  };
}

async function refuseDelivery(
  db: Db,
  delivery: DeliveryRow,
  code: 'DELIVERY_EXPIRED' | 'DOWNLOAD_LIMIT' | 'DELIVERY_REVOKED' | 'NOT_FOUND' | 'DELIVERY_UNAVAILABLE',
  options: DeliveryOptions,
  patch?: { state?: CommerceDeliveryState },
): Promise<never> {
  const runtime = resolveCommerceRuntime(db);
  const now = options.now ?? runtime.now;
  const logger = options.logger ?? runtime.logger;
  let row: DeliveryRow = delivery;
  if (patch) {
    await transaction(async (tx) => {
      row = await updateDelivery(tx, delivery.projectId, delivery.deliveryId, patch);
    }, db);
  }
  await appendCommerceAudit(db, {
    projectId: delivery.projectId,
    actor: 'system',
    action: 'delivery.refused',
    reasonCode: code,
    subjectKind: 'delivery',
    subjectId: delivery.deliveryId,
    details: { deliveryId: delivery.deliveryId, saleId: delivery.saleId },
    occurredAt: now(),
  });
  emitDeliveryLog(logger, {
    projectId: delivery.projectId,
    deliveryId: row.deliveryId,
    saleId: row.saleId,
    state: logState(row.state),
    downloadCount: row.downloadCount,
    maxDownloads: row.maxDownloads,
    expired: row.state === 'Expired',
    reasonCode: code,
  });
  throw new CommerceError(code);
}

export type DownloadDeliveryResult = {
  delivery: DeliveryRow;
  bytes: Uint8Array;
  contentType: string;
  fileName: string;
};

export async function downloadDelivery(
  db: Db,
  deliveryId: string,
  token: string,
  options: DeliveryOptions = {},
): Promise<DownloadDeliveryResult> {
  const runtime = resolveCommerceRuntime(db);
  const now = options.now ?? runtime.now;
  const logger = options.logger ?? runtime.logger;
  const mediaStore = options.mediaStore ?? runtime.mediaStore;
  const delivery = await findDeliveryById(db, deliveryId);
  if (!delivery) throw new CommerceError('NOT_FOUND', 'That delivery was not found.');
  if (typeof token !== 'string' || token.trim() === '') {
    throw new CommerceError('NOT_FOUND', 'That delivery link is not valid.');
  }
  if (delivery.state === 'Revoked') {
    return refuseDelivery(db, delivery, 'DELIVERY_REVOKED', options);
  }
  if (delivery.state === 'Exhausted' || delivery.downloadCount >= delivery.maxDownloads) {
    return refuseDelivery(
      db,
      delivery,
      'DOWNLOAD_LIMIT',
      options,
      delivery.state === 'Exhausted' ? undefined : { state: 'Exhausted' },
    );
  }
  if (delivery.state === 'Expired') {
    return refuseDelivery(db, delivery, 'DELIVERY_EXPIRED', options);
  }
  const at = now();
  if (at.getTime() >= delivery.expiresAt.getTime()) {
    return refuseDelivery(db, delivery, 'DELIVERY_EXPIRED', options, { state: 'Expired' });
  }
  let content: Awaited<ReturnType<typeof mediaStore.readDelivery>>;
  try {
    content = await withTimeout(
      mediaStore.readDelivery(token, { now: () => at }),
      MEDIA_CALL_TIMEOUT_MS,
      'MEDIA_TIMEOUT',
    );
  } catch (error) {
    if (error instanceof MediaError) {
      if (error.code === 'INVALID_TOKEN' || error.code === 'NOT_FOUND') {
        return refuseDelivery(db, delivery, 'NOT_FOUND', options);
      }
      if (error.code === 'LINK_EXPIRED') {
        return refuseDelivery(db, delivery, 'DELIVERY_EXPIRED', options, { state: 'Expired' });
      }
      if (error.code === 'LINK_USED') {
        return refuseDelivery(db, delivery, 'DOWNLOAD_LIMIT', options, { state: 'Exhausted' });
      }
    }
    return refuseDelivery(db, delivery, 'DELIVERY_UNAVAILABLE', options);
  }
  if (
    content.media.mediaId !== delivery.mediaId ||
    content.media.projectId !== delivery.projectId
  ) {
    return refuseDelivery(db, delivery, 'NOT_FOUND', options);
  }
  const updated = await transaction(async (tx) => {
    const [row] = await tx
      .update(commerceDeliveries)
      .set({
        downloadCount: sql`${commerceDeliveries.downloadCount} + 1`,
        lastDownloadAt: at,
        state: sql`CASE WHEN ${commerceDeliveries.downloadCount} + 1 >= ${commerceDeliveries.maxDownloads} THEN 'Exhausted'::commerce_delivery_state ELSE 'Downloaded'::commerce_delivery_state END`,
      })
      .where(
        and(
          eq(commerceDeliveries.projectId, delivery.projectId),
          eq(commerceDeliveries.deliveryId, delivery.deliveryId),
          inArray(commerceDeliveries.state, ['Issued', 'Downloaded']),
          sql`${commerceDeliveries.downloadCount} < ${commerceDeliveries.maxDownloads}`,
          sql`${commerceDeliveries.expiresAt} > ${at}`,
        ),
      )
      .returning();
    if (!row) return null;
    await appendCommerceAudit(tx, {
      projectId: row.projectId,
      actor: 'system',
      action: 'delivery.downloaded',
      reasonCode: null,
      subjectKind: 'delivery',
      subjectId: row.deliveryId,
      details: {
        deliveryId: row.deliveryId,
        saleId: row.saleId,
        downloadCount: row.downloadCount,
        state: row.state,
      },
      occurredAt: at,
    });
    return row;
  }, db);
  if (!updated) {
    const latest = (await findDeliveryById(db, deliveryId)) ?? delivery;
    if (latest.state === 'Revoked') return refuseDelivery(db, latest, 'DELIVERY_REVOKED', options);
    if (now().getTime() >= latest.expiresAt.getTime() || latest.state === 'Expired') {
      return refuseDelivery(db, latest, 'DELIVERY_EXPIRED', options, latest.state === 'Expired' ? undefined : { state: 'Expired' });
    }
    if (latest.downloadCount >= latest.maxDownloads || latest.state === 'Exhausted') {
      return refuseDelivery(db, latest, 'DOWNLOAD_LIMIT', options, latest.state === 'Exhausted' ? undefined : { state: 'Exhausted' });
    }
    return refuseDelivery(db, latest, 'DELIVERY_UNAVAILABLE', options);
  }
  emitDeliveryLog(logger, {
    projectId: updated.projectId,
    deliveryId: updated.deliveryId,
    saleId: updated.saleId,
    state: updated.state,
    downloadCount: updated.downloadCount,
    maxDownloads: updated.maxDownloads,
    expired: false,
    reasonCode: null,
  });
  return {
    delivery: updated,
    bytes: content.bytes,
    contentType: content.media.contentType || 'application/octet-stream',
    fileName: `product-${updated.deliveryId}`,
  };
}


