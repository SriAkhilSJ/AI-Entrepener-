/**
 * W7 — Retention policies, customer data export and deletion (BR6.9, BR6.10,
 * NFR31.6, NFR32.6). Export requires json|csv and only returns same-project +
 * subject data; deletion anonymizes buyer contact, revokes deliveries and
 * retains minimized Sale/Refund/Delivery financial rows with one audit entry.
 * Export payloads stay in memory/owner response and are never logged.
 */

import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client';
import { transaction } from '../db/client';
import {
  commerceBuyers,
  commerceDeliveries,
  commerceRefunds,
  commerceSales,
  type DataRequestRow,
  type RetentionAction,
  type RetentionDataType,
} from '../db/u6-schema';
import { sha256Hex } from '../../shared/contracts/v1';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import { CommerceError } from './errors';
import {
  anonymizeBuyer,
  appendCommerceAudit,
  createDataRequest,
  findBuyerByRef,
  getActiveRetentionPolicy,
  getDataRequest,
  listRetentionPolicies,
  saveRetentionPolicy,
  updateDataRequest,
} from './repo';

export const RETENTION_DATA_TYPES: readonly RetentionDataType[] = [
  'buyer_contact',
  'dm_conversation',
  'comment_author',
  'click_meta',
  'sale_record',
  'refund_record',
  'delivery_record',
];
export const RETENTION_ACTIONS: readonly RetentionAction[] = ['delete', 'anonymize', 'retain_financial'];

export type PrivacyServiceOptions = {
  now?: () => Date;
  logger?: Logger;
  /** Optional transaction hook (e.g. cross-unit checks or failure-injection tests). */
  beforeCommit?: () => Promise<void> | void;
};

export async function setRetentionPolicyService(
  db: Db,
  projectId: string,
  input: { dataType: RetentionDataType; retentionDays: number; action: RetentionAction },
  options: PrivacyServiceOptions = {},
) {
  const now = options.now ?? (() => new Date());
  if (!RETENTION_DATA_TYPES.includes(input.dataType)) {
    throw new CommerceError('INVALID_INPUT', 'Unknown retention data type.', { field: 'dataType' });
  }
  if (!RETENTION_ACTIONS.includes(input.action)) {
    throw new CommerceError('INVALID_INPUT', 'Unknown retention action.', { field: 'action' });
  }
  if (!Number.isInteger(input.retentionDays) || input.retentionDays < 1) {
    throw new CommerceError('INVALID_INPUT', 'retentionDays must be an integer >= 1.', {
      field: 'retentionDays',
    });
  }
  const at = now();
  const row = await transaction(async (tx) => {
    const saved = await saveRetentionPolicy(tx, projectId, {
      dataType: input.dataType,
      retentionDays: input.retentionDays,
      action: input.action,
      at,
    });
    await appendCommerceAudit(tx, {
      projectId,
      actor: 'owner',
      action: 'privacy.policy_updated',
      reasonCode: null,
      subjectKind: 'retention_policy',
      subjectId: saved.policyId,
      details: {
        policyId: saved.policyId,
        dataType: saved.dataType,
        retentionDays: saved.retentionDays,
        action: saved.action,
      },
      occurredAt: at,
    });
    return saved;
  }, db);
  return row;
}

export async function listRetentionPoliciesService(
  db: Db,
  projectId: string,
  options: { limit?: number; cursor?: string } = {},
) {
  return listRetentionPolicies(db, projectId, options);
}

/** Read-only retention-policy port for U5 (never writes instagram_* tables). */
export async function getRetentionPolicy(
  db: Db,
  projectId: string,
  dataType: RetentionDataType,
) {
  return getActiveRetentionPolicy(db, projectId, dataType);
}

export async function createDataRequestService(
  db: Db,
  projectId: string,
  input: { kind: 'export' | 'deletion'; subjectRef: string; format?: 'json' | 'csv' | null },
  options: PrivacyServiceOptions = {},
) {
  const now = options.now ?? (() => new Date());
  const logger = options.logger ?? sharedLogger;
  if (input.kind !== 'export' && input.kind !== 'deletion') {
    throw new CommerceError('INVALID_INPUT', 'kind must be export or deletion.', { field: 'kind' });
  }
  const subjectRef = typeof input.subjectRef === 'string' ? input.subjectRef.trim() : '';
  if (subjectRef === '') {
    throw new CommerceError('INVALID_INPUT', 'subjectRef is required.', { field: 'subjectRef' });
  }
  let format: 'json' | 'csv' | null = null;
  if (input.kind === 'export') {
    if (input.format !== 'json' && input.format !== 'csv') {
      throw new CommerceError('INVALID_INPUT', 'An export requires format json or csv.', {
        field: 'format',
      });
    }
    format = input.format;
  } else if (input.format !== undefined && input.format !== null) {
    throw new CommerceError('INVALID_INPUT', 'A deletion request carries no format.', {
      field: 'format',
    });
  }
  const at = now();
  const row = await transaction(async (tx) => {
    const created = await createDataRequest(tx, {
      projectId,
      kind: input.kind,
      subjectRef,
      format,
      state: 'Requested',
      at,
    });
    await appendCommerceAudit(tx, {
      projectId,
      actor: 'owner',
      action: 'privacy.requested',
      reasonCode: null,
      subjectKind: 'data_request',
      subjectId: created.requestId,
      details: { requestId: created.requestId, kind: created.kind, format: created.format },
      occurredAt: at,
    });
    return created;
  }, db);
  logger.info('privacy.request', {
    projectId: row.projectId,
    requestId: row.requestId,
    kind: row.kind,
    format: row.format ?? null,
    state: row.state,
  });
  return row;
}

export async function listDataRequestsService(
  db: Db,
  projectId: string,
  options: { limit?: number; cursor?: string } = {},
) {
  const { listDataRequests } = await import('./repo');
  return listDataRequests(db, projectId, options);
}

export type ExportPayload = { contentType: string; body: string; data: Record<string, unknown> };

async function gatherSubjectData(db: Db, projectId: string, subjectRef: string) {
  const buyer = await findBuyerByRef(db, projectId, subjectRef);
  if (!buyer) {
    return { buyer: null, sales: [], refunds: [], deliveries: [] };
  }
  const sales = await db
    .select()
    .from(commerceSales)
    .where(and(eq(commerceSales.projectId, projectId), eq(commerceSales.buyerId, buyer.buyerId)));
  const saleIds = sales.map((s) => s.saleId);
  const refunds =
    saleIds.length === 0
      ? []
      : await db
          .select()
          .from(commerceRefunds)
          .where(
            and(eq(commerceRefunds.projectId, projectId), inArray(commerceRefunds.saleId, saleIds)),
          );
  const deliveries =
    saleIds.length === 0
      ? []
      : await db
          .select()
          .from(commerceDeliveries)
          .where(
            and(
              eq(commerceDeliveries.projectId, projectId),
              inArray(commerceDeliveries.saleId, saleIds),
            ),
          );
  return { buyer, sales, refunds, deliveries };
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

function buildExportPayload(
  format: 'json' | 'csv',
  projectId: string,
  subjectRef: string,
  at: Date,
  data: Awaited<ReturnType<typeof gatherSubjectData>>,
): ExportPayload {
  const envelope = {
    projectId,
    subjectRef,
    exportedAt: at.toISOString(),
    buyer: data.buyer
      ? {
          buyerId: data.buyer.buyerId,
          buyerRef: data.buyer.buyerRef,
          emailMasked: data.buyer.emailMasked,
          nameMasked: data.buyer.nameMasked,
          createdAt: data.buyer.createdAt.toISOString(),
          anonymizedAt: data.buyer.anonymizedAt ? data.buyer.anonymizedAt.toISOString() : null,
        }
      : null,
    sales: data.sales.map((s) => ({
      saleId: s.saleId,
      checkoutId: s.checkoutId,
      listingId: s.listingId,
      state: s.state,
      amountMinor: s.amountMinor,
      currency: s.currency,
      refundedMinor: s.refundedMinor,
      paidAt: s.paidAt ? s.paidAt.toISOString() : null,
      createdAt: s.createdAt.toISOString(),
    })),
    refunds: data.refunds.map((r) => ({
      refundId: r.refundId,
      saleId: r.saleId,
      state: r.state,
      amountMinor: r.amountMinor,
      requestedAt: r.requestedAt.toISOString(),
      completedAt: r.completedAt ? r.completedAt.toISOString() : null,
    })),
    deliveries: data.deliveries.map((d) => ({
      deliveryId: d.deliveryId,
      saleId: d.saleId,
      state: d.state,
      expiresAt: d.expiresAt.toISOString(),
      maxDownloads: d.maxDownloads,
      downloadCount: d.downloadCount,
    })),
  };
  if (format === 'json') {
    return {
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(envelope),
      data: envelope,
    };
  }
  const lines: string[] = [];
  lines.push('recordType,id,parentId,state,amountMinor,currency,createdAt');
  if (data.buyer) {
    lines.push(
      ['buyer', data.buyer.buyerId, '', data.buyer.anonymizedAt ? 'anonymized' : 'active', '', '', data.buyer.createdAt.toISOString()]
        .map(csvCell)
        .join(','),
    );
  }
  for (const s of data.sales) {
    lines.push(
      ['sale', s.saleId, s.checkoutId, s.state, s.amountMinor, s.currency, s.createdAt.toISOString()]
        .map(csvCell)
        .join(','),
    );
  }
  for (const r of data.refunds) {
    lines.push(
      ['refund', r.refundId, r.saleId, r.state, r.amountMinor, '', r.requestedAt.toISOString()]
        .map(csvCell)
        .join(','),
    );
  }
  for (const d of data.deliveries) {
    lines.push(
      ['delivery', d.deliveryId, d.saleId, d.state, '', '', d.issuedAt.toISOString()]
        .map(csvCell)
        .join(','),
    );
  }
  return { contentType: 'text/csv; charset=utf-8', body: lines.join('\r\n'), data: envelope };
}

export async function processDataRequest(
  db: Db,
  projectId: string,
  requestId: string,
  options: PrivacyServiceOptions = {},
): Promise<{ request: DataRequestRow; payload?: ExportPayload }> {
  const now = options.now ?? (() => new Date());
  const logger = options.logger ?? sharedLogger;
  const request = await getDataRequest(db, projectId, requestId);
  if (request.state !== 'Requested') {
    throw new CommerceError(
      'INVALID_STATE_TRANSITION',
      'Only a Requested data request can be processed.',
    );
  }
  const at = now();
  const failRequest = async (): Promise<never> => {
    await updateDataRequest(db, projectId, request.requestId, {
      state: 'Failed',
      errorCode: 'DATA_REQUEST_FAILED',
      updatedAt: now(),
    });
    await appendCommerceAudit(db, {
      projectId,
      actor: 'owner',
      action: 'privacy.request',
      reasonCode: 'DATA_REQUEST_FAILED',
      subjectKind: 'data_request',
      subjectId: request.requestId,
      details: { requestId: request.requestId, kind: request.kind },
      occurredAt: now(),
    });
    logger.info('privacy.request', {
      projectId,
      requestId: request.requestId,
      kind: request.kind,
      format: request.format ?? null,
      state: 'Failed',
    });
    throw new CommerceError('DATA_REQUEST_FAILED', 'The data request could not be completed.');
  };
  if (request.kind === 'export') {
    if (request.format !== 'json' && request.format !== 'csv') return failRequest();
    try {
      const data = await gatherSubjectData(db, projectId, request.subjectRef);
      const payload = buildExportPayload(request.format, projectId, request.subjectRef, at, data);
      const resultRef = `export:${request.requestId}:${sha256Hex(payload.body).slice(0, 16)}`;
      const updated = await transaction(async (tx) => {
        const row = await updateDataRequest(tx, projectId, request.requestId, {
          state: 'ExportReady',
          resultRef,
          updatedAt: at,
        });
        await appendCommerceAudit(tx, {
          projectId,
          actor: 'owner',
          action: 'privacy.exported',
          reasonCode: null,
          subjectKind: 'data_request',
          subjectId: row.requestId,
          details: { requestId: row.requestId, kind: 'export', format: row.format, resultRef },
          occurredAt: at,
        });
        if (options.beforeCommit) await options.beforeCommit();
        return row;
      }, db);
      logger.info('privacy.request', {
        projectId,
        requestId: updated.requestId,
        kind: updated.kind,
        format: updated.format ?? null,
        state: updated.state,
      });
      return { request: updated, payload };
    } catch {
      return failRequest();
    }
  }
  if (request.kind === 'deletion') {
    try {
      const updated = await transaction(async (tx) => {
        const buyer = await findBuyerByRef(tx, projectId, request.subjectRef);
        if (buyer) {
          await anonymizeBuyer(tx, projectId, buyer.buyerId, at);
          const sales = await tx
            .select({ saleId: commerceSales.saleId })
            .from(commerceSales)
            .where(
              and(
                eq(commerceSales.projectId, projectId),
                eq(commerceSales.buyerId, buyer.buyerId),
              ),
            );
          const saleIds = sales.map((s) => s.saleId);
          if (saleIds.length > 0) {
            await tx
              .update(commerceDeliveries)
              .set({ state: 'Revoked' })
              .where(
                and(
                  eq(commerceDeliveries.projectId, projectId),
                  inArray(commerceDeliveries.saleId, saleIds),
                ),
              );
          }
        }
        const row = await updateDataRequest(tx, projectId, request.requestId, {
          state: 'Completed',
          resultRef: null,
          completedAt: at,
          updatedAt: at,
        });
        await appendCommerceAudit(tx, {
          projectId,
          actor: 'owner',
          action: 'privacy.deleted',
          reasonCode: null,
          subjectKind: 'data_request',
          subjectId: row.requestId,
          details: { requestId: row.requestId, kind: 'deletion' },
          occurredAt: at,
        });
        if (options.beforeCommit) await options.beforeCommit();
        return row;
      }, db);
      logger.info('privacy.request', {
        projectId,
        requestId: updated.requestId,
        kind: updated.kind,
        format: updated.format ?? null,
        state: updated.state,
      });
      return { request: updated };
    } catch {
      return failRequest();
    }
  }
  return failRequest();
}

export async function retrieveDataRequestExport(
  db: Db,
  projectId: string,
  requestId: string,
  options: PrivacyServiceOptions = {},
): Promise<{ request: DataRequestRow; payload: ExportPayload }> {
  const now = options.now ?? (() => new Date());
  const logger = options.logger ?? sharedLogger;
  const request = await getDataRequest(db, projectId, requestId);
  if (request.kind !== 'export' || (request.format !== 'json' && request.format !== 'csv')) {
    throw new CommerceError('INVALID_INPUT', 'That request is not an export.');
  }
  if (request.state === 'Failed') {
    throw new CommerceError('DATA_REQUEST_FAILED', 'That export failed.');
  }
  const at = now();
  const data = await gatherSubjectData(db, projectId, request.subjectRef);
  const payload = buildExportPayload(request.format, projectId, request.subjectRef, at, data);
  const resultRef = `export:${request.requestId}:${sha256Hex(payload.body).slice(0, 16)}`;
  const updated = await transaction(async (tx) => {
    const row = await updateDataRequest(tx, projectId, request.requestId, {
      state: 'Completed',
      resultRef,
      completedAt: at,
      updatedAt: at,
    });
    await appendCommerceAudit(tx, {
      projectId,
      actor: 'owner',
      action: 'privacy.exported',
      reasonCode: null,
      subjectKind: 'data_request',
      subjectId: row.requestId,
      details: { requestId: row.requestId, kind: 'export', format: row.format, resultRef },
      occurredAt: at,
    });
    return row;
  }, db);
  logger.info('privacy.request', {
    projectId,
    requestId: updated.requestId,
    kind: updated.kind,
    format: updated.format ?? null,
    state: updated.state,
  });
  return { request: updated, payload };
}

export { commerceBuyers };
export const setRetentionPolicy = setRetentionPolicyService;
export const listRetentionPoliciesForProject = listRetentionPoliciesService;
export const createPrivacyRequest = createDataRequestService;
export const listPrivacyRequestsForProject = listDataRequestsService;
export const retrieveExport = retrieveDataRequestExport;
