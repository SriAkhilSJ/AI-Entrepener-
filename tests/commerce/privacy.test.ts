/** W7 retention policies, customer export and deletion. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { auditEntries } from '../../src/foundation/db/schema';
import {
  commerceBuyers,
  commerceDeliveries,
  commerceRefunds,
  commerceSales,
} from '../../src/foundation/db/u6-schema';
import { issueDelivery } from '../../src/foundation/commerce/delivery';
import {
  createDataRequestService,
  getRetentionPolicy,
  listDataRequestsService,
  listRetentionPoliciesService,
  processDataRequest,
  retrieveDataRequestExport,
  setRetentionPolicyService,
} from '../../src/foundation/commerce/privacy';
import { createRefundRow } from '../../src/foundation/commerce/repo';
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

describe('privacy', () => {
  it('keeps exactly one active retention policy per (project, dataType) and exposes getRetentionPolicy', async () => {
    const first = await setRetentionPolicyService(
      db,
      PROJECT_A,
      { dataType: 'buyer_contact', retentionDays: 90, action: 'anonymize' },
      { now: () => NOW },
    );
    const second = await setRetentionPolicyService(
      db,
      PROJECT_A,
      { dataType: 'buyer_contact', retentionDays: 30, action: 'delete' },
      { now: () => NOW },
    );
    expect(second.policyId).not.toBe(first.policyId);
    const active = await getRetentionPolicy(db, PROJECT_A, 'buyer_contact');
    expect(active).toMatchObject({ policyId: second.policyId, retentionDays: 30, action: 'delete' });
    const all = await listRetentionPoliciesService(db, PROJECT_A);
    expect(all.items.filter((p) => p.dataType === 'buyer_contact' && p.active)).toHaveLength(1);
    expect(await getRetentionPolicy(db, PROJECT_B, 'buyer_contact')).toBeNull();
    await expect(
      setRetentionPolicyService(db, PROJECT_A, {
        dataType: 'buyer_contact',
        retentionDays: 0,
        action: 'delete',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('validates DataRequest input: export needs json|csv, deletion carries no format', async () => {
    await expect(
      createDataRequestService(db, PROJECT_A, { kind: 'export', subjectRef: 'buyer-1', format: null }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      createDataRequestService(db, PROJECT_A, { kind: 'deletion', subjectRef: 'buyer-1', format: 'json' }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      createDataRequestService(db, PROJECT_A, { kind: 'export', subjectRef: ' ', format: 'csv' }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    const ok = await createDataRequestService(
      db,
      PROJECT_A,
      { kind: 'export', subjectRef: 'buyer-1', format: 'csv' },
      { now: () => NOW },
    );
    expect(ok.state).toBe('Requested');
    expect((await listDataRequestsService(db, PROJECT_A)).items).toHaveLength(1);
  });

  it('exports only the same project + subject in json/csv, sets ExportReady then Completed, and never logs the payload', async () => {
    const buyerRef = 'h:subject-export-1';
    const saleA = await seedPaidSale(db, fx, { projectId: PROJECT_A, buyerRef, amountMinor: 10_000 });
    await seedPaidSale(db, fx, { projectId: PROJECT_B, offerId: fx.offerB, buyerRef, amountMinor: 20_000 });
    const otherSubject = await seedPaidSale(db, fx, { projectId: PROJECT_A, buyerRef: 'h:someone-else', amountMinor: 5_000 });
    const { logger, lines } = captureLogger();
    const request = await createDataRequestService(
      db,
      PROJECT_A,
      { kind: 'export', subjectRef: buyerRef, format: 'json' },
      { now: () => NOW, logger },
    );
    const processed = await processDataRequest(db, PROJECT_A, request.requestId, {
      now: () => NOW,
      logger,
    });
    expect(processed.request.state).toBe('ExportReady');
    expect(processed.request.resultRef).toMatch(/^export:/);
    const data = processed.payload?.data as { sales: Array<{ saleId: string }> };
    expect(data.sales.map((s) => s.saleId)).toEqual([saleA.saleId]);
    expect(JSON.stringify(data)).not.toContain(otherSubject.saleId);
    expect(JSON.stringify(lines)).not.toContain(buyerRef);
    expect(JSON.stringify(lines)).not.toContain(saleA.saleId);
    // Once ExportReady, processing again is refused (only Requested is processable).
    await expect(
      processDataRequest(db, PROJECT_A, request.requestId, { now: () => NOW, logger }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    const retrieved = await retrieveDataRequestExport(db, PROJECT_A, request.requestId, {
      now: () => NOW,
      logger,
    });
    expect(retrieved.request.state).toBe('Completed');
    // A Completed request cannot be processed again either.
    await expect(
      processDataRequest(db, PROJECT_A, request.requestId, { now: () => NOW, logger }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    expect(retrieved.request.completedAt).not.toBeNull();
    expect(JSON.parse(retrieved.payload.body).sales[0].saleId).toBe(saleA.saleId);
    // CSV export also returns named format.
    const csvRequest = await createDataRequestService(
      db,
      PROJECT_A,
      { kind: 'export', subjectRef: buyerRef, format: 'csv' },
      { now: () => NOW },
    );
    const csvProcessed = await processDataRequest(db, PROJECT_A, csvRequest.requestId, { now: () => NOW });
    expect(csvProcessed.payload?.contentType).toContain('text/csv');
    expect(csvProcessed.payload?.body).toContain(saleA.saleId);
    expect(csvProcessed.payload?.body).not.toContain(otherSubject.saleId);
    // Foreign project cannot read the request.
    await expect(retrieveDataRequestExport(db, PROJECT_B, request.requestId)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('deletion anonymizes Buyer contact fields, revokes deliveries, keeps minimized financial records and audits without PII', async () => {
    const buyerRef = 'h:subject-delete-1';
    const mediaId = await createProductFile(db, PROJECT_A);
    const sale = await seedPaidSale(db, fx, { projectId: PROJECT_A, buyerRef, fileMediaId: mediaId, state: 'DeliveryPending' });
    const media = makeFakeMediaStore(db);
    await issueDelivery(db, PROJECT_A, sale.saleId, { now: () => NOW, mediaStore: media });
    await createRefundRow(db, {
      projectId: PROJECT_A,
      saleId: sale.saleId,
      provider: 'razorpay',
      amountMinor: 5_000,
      reason: 'partial',
      operationKey: 'u6r-privacy-op-0001',
      dispatchStartedAt: NOW,
      state: 'Processing',
      requestedAt: NOW,
      updatedAt: NOW,
    });
    const request = await createDataRequestService(
      db,
      PROJECT_A,
      { kind: 'deletion', subjectRef: buyerRef },
      { now: () => NOW },
    );
    const { logger, lines } = captureLogger();
    const processed = await processDataRequest(db, PROJECT_A, request.requestId, {
      now: () => NOW,
      logger,
    });
    expect(processed.request.state).toBe('Completed');
    const [buyer] = await db.select().from(commerceBuyers);
    expect(buyer?.anonymizedAt).not.toBeNull();
    expect(buyer?.buyerRef).not.toBe(buyerRef);
    expect(buyer?.emailMasked).toBeNull();
    expect(buyer?.nameMasked).toBeNull();
    const [delivery] = await db.select().from(commerceDeliveries);
    expect(delivery?.state).toBe('Revoked');
    // Financial rows retained minimized.
    expect(await db.select().from(commerceSales)).toHaveLength(1);
    expect(await db.select().from(commerceRefunds)).toHaveLength(1);
    expect(await db.select().from(commerceDeliveries)).toHaveLength(1);
    const audits = await db.select().from(auditEntries).where(eq(auditEntries.projectId, PROJECT_A));
    const deleted = audits.filter((row) => row.action === 'privacy.deleted');
    expect(deleted).toHaveLength(1);
    expect(deleted[0]?.details).toMatchObject({ requestId: request.requestId, kind: 'deletion' });
    expect(JSON.stringify(audits.map((row) => row.details))).not.toContain(buyerRef);
    expect(JSON.stringify(lines)).not.toContain(buyerRef);
  });

  it('rolls back on failure and marks the request Failed with DATA_REQUEST_FAILED', async () => {
    const buyerRef = 'h:subject-fail-1';
    await seedPaidSale(db, fx, { projectId: PROJECT_A, buyerRef });
    const request = await createDataRequestService(
      db,
      PROJECT_A,
      { kind: 'deletion', subjectRef: buyerRef },
      { now: () => NOW },
    );
    await expect(
      processDataRequest(db, PROJECT_A, request.requestId, {
        now: () => NOW,
        beforeCommit: () => {
          throw new Error('boom');
        },
      }),
    ).rejects.toMatchObject({ code: 'DATA_REQUEST_FAILED' });
    const [buyer] = await db.select().from(commerceBuyers);
    expect(buyer?.anonymizedAt).toBeNull();
    const [row] = await db
      .select()
      .from((await import('../../src/foundation/db/u6-schema')).commerceDataRequests)
      .where(eq((await import('../../src/foundation/db/u6-schema')).commerceDataRequests.requestId, request.requestId));
    expect(row).toMatchObject({ state: 'Failed', errorCode: 'DATA_REQUEST_FAILED' });
  });
});
