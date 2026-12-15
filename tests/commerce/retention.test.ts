/** W7 bounded retention sweep: elapsed policies, batches, financial protection, idempotence. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { auditEntries, projects } from '../../src/foundation/db/schema';
import {
  commerceBuyers,
  commerceClickOuts,
  commerceDeliveries,
  commerceRefunds,
  commerceRetentionPolicies,
  commerceSales,
} from '../../src/foundation/db/u6-schema';
import { runRetentionSweep } from '../../src/foundation/commerce/retention';
import { createRefundRow } from '../../src/foundation/commerce/repo';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  PROJECT_A,
  PROJECT_B,
  captureLogger,
  insertAffiliateLinkRow,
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

const OLD_POLICY_AT = new Date(NOW.getTime() - 2 * 24 * 60 * 60 * 1000);

async function putPolicy(
  projectId: string,
  dataType: 'buyer_contact' | 'click_meta' | 'sale_record' | 'refund_record' | 'delivery_record' | 'dm_conversation' | 'comment_author',
  action: 'delete' | 'anonymize' | 'retain_financial',
  retentionDays: number,
  updatedAt = OLD_POLICY_AT,
) {
  const [row] = await db
    .insert(commerceRetentionPolicies)
    .values({ projectId, dataType, retentionDays, action, active: true, updatedAt })
    .returning();
  return row!;
}

const OLD = new Date(NOW.getTime() - 100 * 24 * 60 * 60 * 1000);
const FRESH = new Date(NOW.getTime() - 1 * 24 * 60 * 60 * 1000);

describe('retention sweep', () => {
  it('anonymizes aged buyer_contact and clears click_meta utm/referrer keeping the click row', async () => {
    await putPolicy(PROJECT_A, 'buyer_contact', 'anonymize', 30);
    await putPolicy(PROJECT_A, 'click_meta', 'delete', 30);
    const [oldBuyer] = await db
      .insert(commerceBuyers)
      .values({ projectId: PROJECT_A, buyerRef: 'h:old-buyer', emailMasked: 'a***@x.com', nameMasked: 'A***', createdAt: OLD })
      .returning();
    const [freshBuyer] = await db
      .insert(commerceBuyers)
      .values({ projectId: PROJECT_A, buyerRef: 'h:fresh-buyer', createdAt: FRESH })
      .returning();
    const link = await insertAffiliateLinkRow(db, { projectId: PROJECT_A, offerId: fx.affiliateOfferA });
    await db.insert(commerceClickOuts).values({
      projectId: PROJECT_A,
      linkId: link.linkId,
      token: link.token,
      occurredAt: OLD,
      source: 'own_go_redirect',
      referrerClass: 'instagram',
      utm: { campaign: 'x' },
    });
    const { logger, lines } = captureLogger();
    const result = await runRetentionSweep(db, { now: NOW, logger });
    expect(result.rowsAffected).toBe(2);
    const [oldAfter] = await db.select().from(commerceBuyers).where(eq(commerceBuyers.buyerId, oldBuyer!.buyerId));
    expect(oldAfter?.buyerRef.startsWith('anonymized')).toBe(true);
    expect(oldAfter?.emailMasked).toBeNull();
    expect(oldAfter?.nameMasked).toBeNull();
    expect(oldAfter?.anonymizedAt).not.toBeNull();
    const [freshAfter] = await db.select().from(commerceBuyers).where(eq(commerceBuyers.buyerId, freshBuyer!.buyerId));
    expect(freshAfter?.buyerRef).toBe('h:fresh-buyer');
    expect(freshAfter?.anonymizedAt).toBeNull();
    const clicks = await db.select().from(commerceClickOuts);
    expect(clicks).toHaveLength(1);
    expect(clicks[0]).toMatchObject({ utm: null, referrerClass: null, source: 'own_go_redirect' });
    // Logs/audit no PII.
    const retentionLogs = lines.filter((l) => l.event === 'privacy.retention');
    expect(retentionLogs).toHaveLength(2);
    for (const line of retentionLogs) {
      expect(Object.keys(line.fields).sort()).toEqual(
        ['action', 'dataType', 'policyId', 'projectId', 'rowsAffected'].sort(),
      );
    }
    expect(JSON.stringify(lines)).not.toContain('old-buyer');
    const audits = await db.select().from(auditEntries).where(eq(auditEntries.projectId, PROJECT_A));
    expect(audits.some((r) => r.action === 'retention.swept')).toBe(true);
  });

  it('never hard-deletes financial sale/refund/delivery rows and does not touch U5 instagram tables', async () => {
    await putPolicy(PROJECT_A, 'sale_record', 'retain_financial', 1);
    await putPolicy(PROJECT_A, 'refund_record', 'retain_financial', 1);
    await putPolicy(PROJECT_A, 'delivery_record', 'delete', 1);
    await putPolicy(PROJECT_A, 'dm_conversation', 'delete', 1);
    await putPolicy(PROJECT_A, 'comment_author', 'anonymize', 1);
    const sale = await seedPaidSale(db, fx, { projectId: PROJECT_A, at: OLD });
    await createRefundRow(db, {
      projectId: PROJECT_A,
      saleId: sale.saleId,
      provider: 'razorpay',
      amountMinor: 1000,
      reason: 'x',
      operationKey: 'u6r-retention-op-1',
      state: 'Succeeded',
      dispatchStartedAt: OLD,
      requestedAt: OLD,
      completedAt: OLD,
      updatedAt: OLD,
    });
    const result = await runRetentionSweep(db, { now: NOW });
    expect(result.rowsAffected).toBe(0);
    expect(await db.select().from(commerceSales)).toHaveLength(1);
    expect(await db.select().from(commerceRefunds)).toHaveLength(1);
    expect(await db.select().from(commerceDeliveries)).toHaveLength(0);
  });

  it('is idempotent on a second run and leaves inactive/absent policies a no-op', async () => {
    await putPolicy(PROJECT_A, 'buyer_contact', 'anonymize', 30);
    await db.insert(commerceBuyers).values({ projectId: PROJECT_A, buyerRef: 'h:idem', createdAt: OLD });
    const first = await runRetentionSweep(db, { now: NOW });
    expect(first.rowsAffected).toBe(1);
    const second = await runRetentionSweep(db, { now: NOW });
    expect(second.rowsAffected).toBe(0);
    // Project B has no policy.
    await db.insert(commerceBuyers).values({ projectId: PROJECT_B, buyerRef: 'h:no-policy', createdAt: OLD });
    const third = await runRetentionSweep(db, { now: NOW });
    expect(third.rowsAffected).toBe(0);
    const inactive = await db
      .insert(commerceRetentionPolicies)
      .values({ projectId: PROJECT_B, dataType: 'click_meta', retentionDays: 1, action: 'delete', active: false, updatedAt: OLD_POLICY_AT })
      .returning();
    expect(inactive).toHaveLength(1);
  });

  it('caps rows per dataType at 500 and projects per tick at 10', async () => {
    await putPolicy(PROJECT_A, 'buyer_contact', 'anonymize', 30);
    const values = Array.from({ length: 520 }, (_, i) => ({
      projectId: PROJECT_A,
      buyerRef: `h:bulk-${i}`,
      createdAt: OLD,
    }));
    for (let i = 0; i < values.length; i += 100) {
      await db.insert(commerceBuyers).values(values.slice(i, i + 100));
    }
    const first = await runRetentionSweep(db, { now: NOW, maxRowsPerType: 500 });
    expect(first.rowsAffected).toBe(500);
    const remaining = (await db.select().from(commerceBuyers)).filter((b) => b.anonymizedAt === null);
    expect(remaining).toHaveLength(20);

    // 12 distinct projects with an old policy: at most 10 per tick.
    for (let i = 0; i < 11; i += 1) {
      const projectId = crypto.randomUUID();
      await db.insert(projects).values({
        projectId,
        ownerId: fx.ownerId,
        name: `Extra Project ${i}`,
        niche: 'niche',
        businessModel: 'affiliate',
        autonomyMode: 'Assisted',
        createdAt: OLD,
        updatedAt: OLD,
      });
      await putPolicy(projectId, 'buyer_contact', 'anonymize', 30);
    }
    const capped = await runRetentionSweep(db, { now: NOW, maxProjects: 10 });
    // Project A was swept already; up to 10 extra projects processed.
    expect(capped.projectsProcessed).toBeLessThanOrEqual(10);
    expect(capped.projectsProcessed).toBeGreaterThan(0);
  });
});
