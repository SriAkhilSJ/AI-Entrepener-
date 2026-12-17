/** W4 durable refund operation, recovery, reconciliation and manual resolution. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { auditEntries } from '../../src/foundation/db/schema';
import { commerceRefunds, commerceSales } from '../../src/foundation/db/u6-schema';
import {
  applyRefundSucceeded,
  claimRefundDispatch,
  executeRefund,
  reconcileRefunds,
  recoverStaleRequestedRefunds,
  refundOperationKey,
  resolveUncertainRefund,
} from '../../src/foundation/commerce/refund';
import { createRefundRow, findUnresolvedRefundForSale, getSale } from '../../src/foundation/commerce/repo';
import type { GetRefundResult, RefundLookupResult } from '../../src/foundation/commerce/paymentClient';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  OWNER_ID,
  PROJECT_A,
  PROJECT_B,
  captureLogger,
  makeFakePaymentClient,
  mintRefundAuthorization,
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

async function seedRefund(
  saleId: string,
  input: {
    state: 'Requested' | 'Dispatching' | 'Uncertain' | 'Processing' | 'Succeeded' | 'Failed';
    operationKey?: string;
    refundRef?: string | null;
    dispatchStartedAt?: Date | null;
    updatedAt?: Date;
    amountMinor?: number;
  },
): Promise<{ refundId: string; operationKey: string }> {
  const refundId = crypto.randomUUID();
  const operationKey = input.operationKey ?? refundOperationKey(refundId);
  const at = input.updatedAt ?? NOW;
  await db.insert(commerceRefunds).values({
    refundId,
    projectId: PROJECT_A,
    saleId,
    provider: 'razorpay',
    amountMinor: input.amountMinor ?? 20_000,
    reason: 'customer asked',
    operationKey,
    refundRef: input.refundRef ?? null,
    dispatchStartedAt: input.state === 'Requested' ? null : (input.dispatchStartedAt ?? at),
    state: input.state,
    requestedAt: at,
    completedAt: input.state === 'Succeeded' || input.state === 'Failed' ? at : null,
    updatedAt: at,
  });
  return { refundId, operationKey };
}

describe('refund', () => {
  it('executeRefund consumes the console-minted authorization, persists u6r-<uuid> operation key and dispatches once', async () => {
    const sale = await seedPaidSale(db, fx, { amountMinor: 49_900 });
    const auth = await mintRefundAuthorization(db, { projectId: PROJECT_A, saleId: sale.saleId, amountMinor: 20_000 });
    const pay = makeFakePaymentClient({ [sale.saleId]: sale.providerPaymentId });
    const { logger, lines } = captureLogger();
    const row = await executeRefund(
      db,
      PROJECT_A,
      OWNER_ID,
      {
        saleId: sale.saleId,
        amountMinor: 20_000,
        authorizationId: auth.authorizationId,
        reason: 'customer asked',
      },
      { now: () => NOW, logger, paymentClient: pay.client },
    );
    expect(row.state).toBe('Processing');
    expect(row.operationKey).toMatch(/^u6r-[0-9a-f-]{36}$/);
    expect(row.operationKey).toBe(`u6r-${row.refundId}`);
    expect(row.operationKey).toHaveLength(40);
    expect(row.operationKey).toMatch(/^[A-Za-z0-9_-]{10,}$/);
    expect(row.operationKey).not.toContain(':');
    expect(row.refundRef).toBeTruthy();
    expect(pay.calls.refund).toHaveLength(1);
    expect(pay.calls.refund[0]).toMatchObject({
      projectId: PROJECT_A,
      saleId: sale.saleId,
      amountMinor: 20_000,
      operationKey: row.operationKey,
    });
    expect((pay.calls.refund[0]?.auth as { action?: string }).action).toBe('refund');
    // Sale is not reversed until provider-confirmed Succeeded.
    const saleRow = await getSale(db, PROJECT_A, sale.saleId);
    expect(saleRow.refundedMinor).toBe(0);
    const log = lines.find((l) => l.event === 'shop.refund');
    expect(Object.keys(log?.fields ?? {}).sort()).toEqual(
      ['amountMinor', 'failureCode', 'projectId', 'refundId', 'saleId', 'state'].sort(),
    );
  });

  it('records durable Failed rows with closed failure codes and makes zero provider calls for missing/mismatched/excess authorizations', async () => {
    const sale = await seedPaidSale(db, fx, { amountMinor: 10_000 });
    const pay = makeFakePaymentClient({ [sale.saleId]: sale.providerPaymentId });

    // Missing authorization.
    await expect(
      executeRefund(
        db,
        PROJECT_A,
        OWNER_ID,
        { saleId: sale.saleId, amountMinor: 5_000, authorizationId: crypto.randomUUID(), reason: 'x' },
        { now: () => NOW, paymentClient: pay.client },
      ),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_ACTIVE' });
    let rows = await db.select().from(commerceRefunds);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: 'Failed', failureCode: 'APPROVAL_NOT_ACTIVE' });

    // Authorization minted for a different amount -> scope mismatch (new row allowed
    // because the previous row is Failed).
    const wrongAmountAuth = await mintRefundAuthorization(db, {
      projectId: PROJECT_A,
      saleId: sale.saleId,
      amountMinor: 4_000,
    });
    await expect(
      executeRefund(
        db,
        PROJECT_A,
        OWNER_ID,
        { saleId: sale.saleId, amountMinor: 5_000, authorizationId: wrongAmountAuth.authorizationId, reason: 'x' },
        { now: () => NOW, paymentClient: pay.client },
      ),
    ).rejects.toMatchObject({ code: 'APPROVAL_SCOPE_MISMATCH' });
    rows = await db.select().from(commerceRefunds);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ state: 'Failed', failureCode: 'APPROVAL_SCOPE_MISMATCH' });

    // Amount exceeds remaining.
    await expect(
      executeRefund(
        db,
        PROJECT_A,
        OWNER_ID,
        { saleId: sale.saleId, amountMinor: 20_000, authorizationId: crypto.randomUUID(), reason: 'x' },
        { now: () => NOW, paymentClient: pay.client },
      ),
    ).rejects.toMatchObject({ code: 'REFUND_EXCEEDS_AMOUNT' });
    rows = await db.select().from(commerceRefunds);
    expect(rows).toHaveLength(3);
    expect(rows[2]).toMatchObject({ state: 'Failed', failureCode: 'REFUND_EXCEEDS_AMOUNT' });
    expect(pay.calls.refund).toHaveLength(0);
  });

  it('blocks a second refund while one is unresolved (REFUND_PROCESSING and DB partial unique)', async () => {
    const sale = await seedPaidSale(db, fx, { amountMinor: 49_900 });
    const auth = await mintRefundAuthorization(db, { projectId: PROJECT_A, saleId: sale.saleId, amountMinor: 10_000 });
    const pay = makeFakePaymentClient({ [sale.saleId]: sale.providerPaymentId });
    const first = await executeRefund(
      db,
      PROJECT_A,
      OWNER_ID,
      { saleId: sale.saleId, amountMinor: 10_000, authorizationId: auth.authorizationId, reason: 'first' },
      { now: () => NOW, paymentClient: pay.client },
    );
    expect(first.state).toBe('Processing');
    const auth2 = await mintRefundAuthorization(db, { projectId: PROJECT_A, saleId: sale.saleId, amountMinor: 5_000 });
    await expect(
      executeRefund(
        db,
        PROJECT_A,
        OWNER_ID,
        { saleId: sale.saleId, amountMinor: 5_000, authorizationId: auth2.authorizationId, reason: 'second' },
        { now: () => NOW, paymentClient: pay.client },
      ),
    ).rejects.toMatchObject({ code: 'REFUND_PROCESSING' });
    expect(pay.calls.refund).toHaveLength(1);
    await expect(seedRefund(sale.saleId, { state: 'Requested' })).rejects.toThrow();
  });

  it('returns Uncertain with null refundRef on a lost response; reconcile lookupRefund resolves Succeeded once with no second refund call', async () => {
    const sale = await seedPaidSale(db, fx, { amountMinor: 49_900 });
    const auth = await mintRefundAuthorization(db, { projectId: PROJECT_A, saleId: sale.saleId, amountMinor: 20_000 });
    const pay = makeFakePaymentClient({ [sale.saleId]: sale.providerPaymentId });
    pay.behavior.refund = 'acceptTimeOut';
    const uncertain = await executeRefund(
      db,
      PROJECT_A,
      OWNER_ID,
      { saleId: sale.saleId, amountMinor: 20_000, authorizationId: auth.authorizationId, reason: 'lost' },
      { now: () => NOW, paymentClient: pay.client },
    );
    expect(uncertain.state).toBe('Uncertain');
    expect(uncertain.refundRef).toBeNull();
    expect(pay.calls.refund).toHaveLength(1);
    // Before reconciliation window (updated_at <= now - 2 min) nothing is processed.
    const early = await reconcileRefunds(db, {
      now: new Date(NOW.getTime() + 30_000),
      paymentClient: pay.client,
    });
    expect(early.processed).toBe(0);
    const later = new Date(NOW.getTime() + 3 * 60_000);
    const rec = await reconcileRefunds(db, { now: later, paymentClient: pay.client });
    expect(rec.succeeded).toBe(1);
    expect(pay.calls.refund).toHaveLength(1);
    expect(pay.calls.lookupRefund).toHaveLength(1);
    expect(pay.calls.lookupRefund[0]).toMatchObject({
      operationKey: uncertain.operationKey,
      expected: { amountMinor: 20_000, currency: 'INR' },
    });
    const [row] = await db.select().from(commerceRefunds).where(eq(commerceRefunds.refundId, uncertain.refundId));
    expect(row?.state).toBe('Succeeded');
    const saleRow = await getSale(db, PROJECT_A, sale.saleId);
    expect(saleRow.refundedMinor).toBe(20_000);
    expect(saleRow.state).toBe('PartiallyRefunded');
  });

  it('recovers a crash after provider acceptance (durable Dispatching row) via lookupRefund with zero refund calls and no new authorization', async () => {
    const sale = await seedPaidSale(db, fx, { amountMinor: 49_900 });
    const seeded = await seedRefund(sale.saleId, {
      state: 'Dispatching',
      dispatchStartedAt: new Date(NOW.getTime() - 5 * 60_000),
      updatedAt: new Date(NOW.getTime() - 5 * 60_000),
      refundRef: null,
      amountMinor: 20_000,
    });
    const pay = makeFakePaymentClient({ [sale.saleId]: sale.providerPaymentId });
    pay.accepted.set(seeded.operationKey, {
      refundRef: 'rfnd_crash_1',
      providerRefundId: 'rfnd_crash_1',
      status: 'Succeeded',
      amountMinor: 20_000,
      currency: 'INR',
      paymentId: sale.providerPaymentId,
      receipt: seeded.operationKey,
    });
    const rec = await reconcileRefunds(db, { now: NOW, paymentClient: pay.client });
    expect(rec.succeeded).toBe(1);
    expect(pay.calls.refund).toHaveLength(0);
    expect(pay.calls.getRefund).toHaveLength(0);
    expect(pay.calls.lookupRefund).toHaveLength(1);
    const [row] = await db.select().from(commerceRefunds).where(eq(commerceRefunds.refundId, seeded.refundId));
    expect(row?.state).toBe('Succeeded');
    expect(row?.providerRefundId).toBe('rfnd_crash_1');
    expect((await getSale(db, PROJECT_A, sale.saleId)).refundedMinor).toBe(20_000);
  });

  it('stale Requested recovery marks Failed APPROVAL_STALE with zero provider calls, frees the sale for a fresh authorized refund, and leaves fresh Requested untouched', async () => {
    const sale = await seedPaidSale(db, fx, { amountMinor: 49_900 });
    const stale = await seedRefund(sale.saleId, {
      state: 'Requested',
      updatedAt: new Date(NOW.getTime() - 3 * 60_000),
      amountMinor: 20_000,
    });
    // A fresh Requested row belongs to another sale (partial unique per sale).
    const otherSale = await seedPaidSale(db, fx, { amountMinor: 10_000 });
    const fresh = await seedRefund(otherSale.saleId, {
      state: 'Requested',
      updatedAt: new Date(NOW.getTime() - 30_000),
      amountMinor: 5_000,
    });
    const pay = makeFakePaymentClient({ [sale.saleId]: sale.providerPaymentId });
    const rec = await reconcileRefunds(db, { now: NOW, paymentClient: pay.client });
    expect(rec.staleRequestedFailed).toBe(1);
    expect(pay.calls.refund).toHaveLength(0);
    expect(pay.calls.lookupRefund).toHaveLength(0);
    expect(pay.calls.getRefund).toHaveLength(0);
    const [staleRow] = await db.select().from(commerceRefunds).where(eq(commerceRefunds.refundId, stale.refundId));
    expect(staleRow).toMatchObject({ state: 'Failed', failureCode: 'APPROVAL_STALE' });
    const [freshRow] = await db.select().from(commerceRefunds).where(eq(commerceRefunds.refundId, fresh.refundId));
    expect(freshRow?.state).toBe('Requested');
    const audits = await db.select().from(auditEntries).where(eq(auditEntries.projectId, PROJECT_A));
    expect(audits.some((r) => r.action === 'refund.stale_requested_failed')).toBe(true);

    // The sale is now free for a fresh console-authorized refund.
    const auth = await mintRefundAuthorization(db, { projectId: PROJECT_A, saleId: sale.saleId, amountMinor: 20_000 });
    const second = await executeRefund(
      db,
      PROJECT_A,
      OWNER_ID,
      { saleId: sale.saleId, amountMinor: 20_000, authorizationId: auth.authorizationId, reason: 'retry' },
      { now: () => NOW, paymentClient: pay.client },
    );
    expect(second.state).toBe('Processing');
    expect(pay.calls.refund).toHaveLength(1);
  });

  it('conditional claim race: exactly one winner between stale recovery and worker dispatch', async () => {
    const saleA = await seedPaidSale(db, fx, { amountMinor: 49_900 });
    const stale = await seedRefund(saleA.saleId, {
      state: 'Requested',
      updatedAt: new Date(NOW.getTime() - 3 * 60_000),
      amountMinor: 10_000,
    });
    // Interleaving 1: stale recovery wins first -> claim returns null.
    const recovered = await recoverStaleRequestedRefunds(db, { now: NOW, cutoffMs: 2 * 60_000 });
    expect(recovered.failed).toBe(1);
    const claimAfterRecovery = await claimRefundDispatch(db, PROJECT_A, stale.refundId, NOW);
    expect(claimAfterRecovery).toBeNull();

    // Interleaving 2: worker claims Dispatching first -> stale recovery leaves it.
    const saleB = await seedPaidSale(db, fx, { amountMinor: 49_900 });
    const stale2 = await seedRefund(saleB.saleId, {
      state: 'Requested',
      updatedAt: new Date(NOW.getTime() - 3 * 60_000),
      amountMinor: 10_000,
    });
    const claimed = await claimRefundDispatch(db, PROJECT_A, stale2.refundId, NOW);
    expect(claimed).not.toBeNull();
    expect(claimed?.state).toBe('Dispatching');
    expect(claimed?.dispatchStartedAt).not.toBeNull();
    const recoveredAfterClaim = await recoverStaleRequestedRefunds(db, { now: NOW, cutoffMs: 2 * 60_000 });
    expect(recoveredAfterClaim.failed).toBe(0);
    const [row] = await db.select().from(commerceRefunds).where(eq(commerceRefunds.refundId, stale2.refundId));
    expect(row?.state).toBe('Dispatching');
  });

  it('delayed provider visibility (NotFound) keeps Uncertain unresolved and blocks new refunds across ticks past any old cutoff; later exact match resolves once', async () => {
    const sale = await seedPaidSale(db, fx, { amountMinor: 49_900 });
    const seeded = await seedRefund(sale.saleId, {
      state: 'Uncertain',
      operationKey: 'u6r-delayed-op-00000000000000000000',
      updatedAt: new Date(NOW.getTime() - 5 * 60_000),
      amountMinor: 20_000,
    });
    const pay = makeFakePaymentClient({ [sale.saleId]: sale.providerPaymentId });
    pay.behavior.lookup = 'notFound';
    for (const minutes of [0, 15, 45]) {
      const at = new Date(NOW.getTime() + minutes * 60_000);
      const rec = await reconcileRefunds(db, { now: at, paymentClient: pay.client });
      expect(rec.unresolved).toBe(1);
      const [row] = await db.select().from(commerceRefunds).where(eq(commerceRefunds.refundId, seeded.refundId));
      expect(row).toMatchObject({ state: 'Uncertain', refundRef: null });
    }
    const auth = await mintRefundAuthorization(db, { projectId: PROJECT_A, saleId: sale.saleId, amountMinor: 10_000 });
    await expect(
      executeRefund(
        db,
        PROJECT_A,
        OWNER_ID,
        { saleId: sale.saleId, amountMinor: 10_000, authorizationId: auth.authorizationId, reason: 'blocked' },
        { now: () => new Date(NOW.getTime() + 50 * 60_000), paymentClient: pay.client },
      ),
    ).rejects.toMatchObject({ code: 'REFUND_PROCESSING' });
    // Provider eventually reports the exact match.
    pay.behavior.lookup = 'accept';
    pay.accepted.set(seeded.operationKey, {
      refundRef: 'rfnd_late_visible',
      providerRefundId: 'rfnd_late_visible',
      status: 'Succeeded',
      amountMinor: 20_000,
      currency: 'INR',
      paymentId: sale.providerPaymentId,
      receipt: seeded.operationKey,
    });
    const rec = await reconcileRefunds(db, {
      now: new Date(NOW.getTime() + 60 * 60_000),
      paymentClient: pay.client,
    });
    expect(rec.succeeded).toBe(1);
    expect((await getSale(db, PROJECT_A, sale.saleId)).refundedMinor).toBe(20_000);
  });

  it('owner manual reconciliation: confirm_not_refunded only from Uncertain after a fresh NotFound; confirm_refund verifies receipt and refuses a wrong same-amount refund', async () => {
    const sale = await seedPaidSale(db, fx, { amountMinor: 49_900 });
    const uncertain = await seedRefund(sale.saleId, {
      state: 'Uncertain',
      operationKey: 'u6r-manual-op-0000000000000000000000',
      updatedAt: new Date(NOW.getTime() - 5 * 60_000),
      amountMinor: 20_000,
    });
    const pay = makeFakePaymentClient({ [sale.saleId]: sale.providerPaymentId });
    // Wrong same-payment same-amount refund with a different receipt.
    pay.accepted.set('other-op', {
      refundRef: 'rfnd_wrong',
      providerRefundId: 'rfnd_wrong',
      status: 'Succeeded',
      amountMinor: 20_000,
      currency: 'INR',
      paymentId: sale.providerPaymentId,
      receipt: 'u6r-someone-else',
    });
    await expect(
      resolveUncertainRefund(
        db,
        OWNER_ID,
        { refundId: uncertain.refundId, action: 'confirm_refund', refundRef: 'rfnd_wrong' },
        { now: () => NOW, paymentClient: pay.client },
      ),
    ).rejects.toMatchObject({ code: 'UNKNOWN_REF' });
    const [row] = await db.select().from(commerceRefunds).where(eq(commerceRefunds.refundId, uncertain.refundId));
    expect(row?.state).toBe('Uncertain');
    expect((await getSale(db, PROJECT_A, sale.saleId)).refundedMinor).toBe(0);

    // Confirming with the matching receipt succeeds.
    pay.accepted.set(uncertain.operationKey, {
      refundRef: 'rfnd_good',
      providerRefundId: 'rfnd_good',
      status: 'Succeeded',
      amountMinor: 20_000,
      currency: 'INR',
      paymentId: sale.providerPaymentId,
      receipt: uncertain.operationKey,
    });
    const confirmed = await resolveUncertainRefund(
      db,
      OWNER_ID,
      { refundId: uncertain.refundId, action: 'confirm_refund', refundRef: 'rfnd_good' },
      { now: () => NOW, paymentClient: pay.client },
    );
    expect(confirmed.outcome).toBe('Succeeded');
    expect(confirmed.refund.state).toBe('Succeeded');
    expect((await getSale(db, PROJECT_A, sale.saleId)).refundedMinor).toBe(20_000);

    // confirm_not_refunded is only allowed from Uncertain after fresh NotFound.
    const sale2 = await seedPaidSale(db, fx, { amountMinor: 10_000 });
    const uncertain2 = await seedRefund(sale2.saleId, {
      state: 'Uncertain',
      operationKey: 'u6r-manual2-op-000000000000000000000',
      updatedAt: new Date(NOW.getTime() - 5 * 60_000),
      amountMinor: 5_000,
    });
    const pay2 = makeFakePaymentClient({ [sale2.saleId]: sale2.providerPaymentId });
    pay2.behavior.lookup = 'notFound';
    // Owner-only check: another owner gets NOT_FOUND.
    await expect(
      resolveUncertainRefund(
        db,
        fx.otherOwnerId,
        { refundId: uncertain2.refundId, action: 'confirm_not_refunded' },
        { now: () => NOW, paymentClient: pay2.client },
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const resolved = await resolveUncertainRefund(
      db,
      OWNER_ID,
      { refundId: uncertain2.refundId, action: 'confirm_not_refunded' },
      { now: () => NOW, paymentClient: pay2.client },
    );
    expect(resolved.outcome).toBe('Failed');
    expect(resolved.refund).toMatchObject({ state: 'Failed', failureCode: 'NOT_FOUND' });
    expect(pay2.calls.lookupRefund).toHaveLength(1);
    const audit = (await db.select().from(auditEntries)).find(
      (r) => r.action === 'refund.manual_resolved' && r.details?.['reasonCode'] === 'NOT_FOUND',
    );
    expect(audit?.actor).toBe('owner');
    // Release lets a new refund with fresh console authorization succeed.
    const auth = await mintRefundAuthorization(db, { projectId: PROJECT_A, saleId: sale2.saleId, amountMinor: 5_000 });
    const fresh = await executeRefund(
      db,
      PROJECT_A,
      OWNER_ID,
      { saleId: sale2.saleId, amountMinor: 5_000, authorizationId: auth.authorizationId, reason: 'fresh' },
      { now: () => NOW, paymentClient: pay2.client },
    );
    expect(fresh.state).toBe('Processing');
  });

  it('late reconcile/check results (Processing, Failed, NotFound) never overwrite committed Succeeded and sale stays refundable', async () => {
    async function waitFor(predicate: () => boolean): Promise<void> {
      for (let i = 0; i < 200; i += 1) {
        if (predicate()) return;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      throw new Error('waitFor timed out');
    }
    const cases: Array<{ state: 'Processing' | 'Uncertain'; mode: 'get' | 'lookup'; status: 'Processing' | 'Failed' | 'NotFound' }> = [
      { state: 'Processing', mode: 'get', status: 'Processing' },
      { state: 'Processing', mode: 'get', status: 'Failed' },
      { state: 'Uncertain', mode: 'lookup', status: 'NotFound' },
    ];
    for (const testCase of cases) {
      const sale = await seedPaidSale(db, fx, { amountMinor: 49_900 });
      const seeded = await seedRefund(sale.saleId, {
        state: testCase.state,
        refundRef: testCase.mode === 'get' ? `rfnd_guard_${testCase.status}` : null,
        updatedAt: new Date(NOW.getTime() - 5 * 60_000),
        amountMinor: 20_000,
      });
      const pay = makeFakePaymentClient({ [sale.saleId]: sale.providerPaymentId });
      let releaseGet!: (value: GetRefundResult) => void;
      let releaseLookup!: (value: RefundLookupResult) => void;
      let called = false;
      const client = {
        ...pay.client,
        getRefund: (_projectId: string, refundRef: string) => {
          called = true;
          return new Promise<GetRefundResult>((resolve) => {
            releaseGet = resolve;
            void refundRef;
          });
        },
        lookupRefund: () => {
          called = true;
          return new Promise<RefundLookupResult>((resolve) => {
            releaseLookup = resolve;
          });
        },
      };
      const reconcilePromise = reconcileRefunds(db, { now: NOW, paymentClient: client });
      await waitFor(() => called);
      const applied = await applyRefundSucceeded(db, seeded.refundId, {
        refundRef: testCase.mode === 'get' ? `rfnd_guard_${testCase.status}` : 'rfnd_guard_nf',
        providerRefundId: testCase.mode === 'get' ? `rfnd_guard_${testCase.status}` : 'rfnd_guard_nf',
        at: NOW,
      });
      expect(applied.state).toBe('Succeeded');
      if (testCase.mode === 'get') {
        releaseGet({
          refundRef: `rfnd_guard_${testCase.status}`,
          providerRefundId: `rfnd_guard_${testCase.status}`,
          status: testCase.status as 'Processing' | 'Failed',
          amountMinor: 20_000,
          currency: 'INR',
          paymentId: sale.providerPaymentId,
          receipt: seeded.operationKey,
          failureCode: testCase.status === 'Failed' ? 'INVALID_INPUT' : null,
        });
      } else {
        releaseLookup({
          found: false,
          refundRef: null,
          providerRefundId: null,
          status: 'NotFound',
          amountMinor: null,
          currency: null,
          paymentId: null,
        });
      }
      await reconcilePromise;
      const [row] = await db
        .select()
        .from(commerceRefunds)
        .where(eq(commerceRefunds.refundId, seeded.refundId));
      expect(row?.state).toBe('Succeeded');
      const saleRow = await getSale(db, PROJECT_A, sale.saleId);
      expect(saleRow.refundedMinor).toBe(20_000);
      expect(saleRow.state).toBe('PartiallyRefunded');
      expect(await findUnresolvedRefundForSale(db, PROJECT_A, sale.saleId)).toBeNull();
      // The sale is not blocked for a further refund after the guard prevented
      // the terminal regression.
      const nextRefundId = crypto.randomUUID();
      await createRefundRow(db, {
        projectId: PROJECT_A,
        refundId: nextRefundId,
        saleId: sale.saleId,
        provider: 'razorpay',
        amountMinor: 10_000,
        reason: 'remaining partial',
        operationKey: `u6r-${nextRefundId}`,
        state: 'Requested',
        requestedAt: NOW,
        updatedAt: NOW,
      });
    }
  });

  it('duplicate webhook + concurrent reconciliation cannot increment refundedMinor twice', async () => {
    const sale = await seedPaidSale(db, fx, { amountMinor: 49_900 });
    const seeded = await seedRefund(sale.saleId, {
      state: 'Processing',
      operationKey: 'u6r-race-op-00000000000000000000000',
      refundRef: 'rfnd_race_1',
      updatedAt: new Date(NOW.getTime() - 5 * 60_000),
      amountMinor: 20_000,
    });
    const pay = makeFakePaymentClient({ [sale.saleId]: sale.providerPaymentId });
    pay.accepted.set(seeded.operationKey, {
      refundRef: 'rfnd_race_1',
      providerRefundId: 'rfnd_race_1',
      status: 'Succeeded',
      amountMinor: 20_000,
      currency: 'INR',
      paymentId: sale.providerPaymentId,
      receipt: seeded.operationKey,
    });
    await Promise.all([
      reconcileRefunds(db, { now: NOW, paymentClient: pay.client }),
      applyRefundSucceeded(db, seeded.refundId, {
        refundRef: 'rfnd_race_1',
        providerRefundId: 'rfnd_race_1',
        at: NOW,
      }),
      reconcileRefunds(db, { now: NOW, paymentClient: pay.client }),
    ]);
    const saleRow = await getSale(db, PROJECT_A, sale.saleId);
    expect(saleRow.refundedMinor).toBe(20_000);
    const succeeded = await db
      .select()
      .from(commerceRefunds)
      .where(and(eq(commerceRefunds.saleId, sale.saleId), eq(commerceRefunds.state, 'Succeeded')));
    expect(succeeded).toHaveLength(1);
    expect(succeeded[0]?.providerRefundId).toBe('rfnd_race_1');
  });

  it('definitive provider rejection marks Failed with failureCode; Processing lookup stores refundRef and rechecks', async () => {
    const sale = await seedPaidSale(db, fx, { amountMinor: 49_900 });
    const auth = await mintRefundAuthorization(db, { projectId: PROJECT_A, saleId: sale.saleId, amountMinor: 10_000 });
    const pay = makeFakePaymentClient({ [sale.saleId]: sale.providerPaymentId });
    pay.behavior.refund = 'reject';
    const failed = await executeRefund(
      db,
      PROJECT_A,
      OWNER_ID,
      { saleId: sale.saleId, amountMinor: 10_000, authorizationId: auth.authorizationId, reason: 'reject' },
      { now: () => NOW, paymentClient: pay.client },
    );
    expect(failed.state).toBe('Failed');
    expect(failed.failureCode).toBe('INVALID_INPUT');
    expect(pay.calls.refund).toHaveLength(1);

    // Processing -> stores refundRef, then later Succeeded.
    const sale2 = await seedPaidSale(db, fx, { amountMinor: 49_900 });
    const seeded = await seedRefund(sale2.saleId, {
      state: 'Uncertain',
      operationKey: 'u6r-proc-op-00000000000000000000000',
      updatedAt: new Date(NOW.getTime() - 5 * 60_000),
      amountMinor: 20_000,
    });
    const pay2 = makeFakePaymentClient({ [sale2.saleId]: sale2.providerPaymentId });
    pay2.accepted.set(seeded.operationKey, {
      refundRef: 'rfnd_proc_1',
      providerRefundId: 'rfnd_proc_1',
      status: 'Processing',
      amountMinor: 20_000,
      currency: 'INR',
      paymentId: sale2.providerPaymentId,
      receipt: seeded.operationKey,
    });
    const rec = await reconcileRefunds(db, { now: NOW, paymentClient: pay2.client });
    expect(rec.processing).toBe(1);
    let [row] = await db.select().from(commerceRefunds).where(eq(commerceRefunds.refundId, seeded.refundId));
    expect(row).toMatchObject({ state: 'Processing', refundRef: 'rfnd_proc_1' });
    pay2.accepted.set(seeded.operationKey, {
      refundRef: 'rfnd_proc_1',
      providerRefundId: 'rfnd_proc_1',
      status: 'Succeeded',
      amountMinor: 20_000,
      currency: 'INR',
      paymentId: sale2.providerPaymentId,
      receipt: seeded.operationKey,
    });
    const rec2 = await reconcileRefunds(db, {
      now: new Date(NOW.getTime() + 5 * 60_000),
      paymentClient: pay2.client,
    });
    expect(rec2.succeeded).toBe(1);
    row = (await db.select().from(commerceRefunds).where(eq(commerceRefunds.refundId, seeded.refundId)))[0];
    expect(row?.state).toBe('Succeeded');
  });

  it('refuses a refund for a foreign project sale as NOT_FOUND', async () => {
    const sale = await seedPaidSale(db, fx, { projectId: PROJECT_A });
    const auth = await mintRefundAuthorization(db, { projectId: PROJECT_A, saleId: sale.saleId, amountMinor: 1_000 });
    const pay = makeFakePaymentClient();
    await expect(
      executeRefund(
        db,
        PROJECT_B,
        OWNER_ID,
        { saleId: sale.saleId, amountMinor: 1_000, authorizationId: auth.authorizationId, reason: 'x' },
        { now: () => NOW, paymentClient: pay.client },
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await db.select().from(commerceSales)).toHaveLength(1);
  });
});
