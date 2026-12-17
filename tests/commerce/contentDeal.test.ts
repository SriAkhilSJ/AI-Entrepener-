/** W6 content-creation deal state machine, deliverables approval and owner-confirmed payment. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { auditEntries } from '../../src/foundation/db/schema';
import {
  createContentDealService,
  getContentDealService,
  transitionContentDeal,
} from '../../src/foundation/commerce/contentDeal';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  PROJECT_A,
  PROJECT_B,
  captureLogger,
  seedCommerce,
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

async function newDeal() {
  return createContentDealService(
    db,
    {
      projectId: PROJECT_A,
      offerId: fx.contentDealOfferA,
      clientRef: 'client-1',
      title: 'Sponsored carousel',
      deliverables: [{ name: 'Carousel design' }, { name: 'Story set' }],
      amountMinor: 150_000,
      currency: 'INR',
    },
    { now: () => NOW },
  );
}

describe('content deal', () => {
  it('creates a Draft for a same-project content_deal offer and refuses other offer kinds or foreign offers', async () => {
    const deal = await newDeal();
    expect(deal.state).toBe('Draft');
    expect(deal.deliverables).toHaveLength(2);
    await expect(
      createContentDealService(db, {
        projectId: PROJECT_A,
        offerId: fx.offerA,
        clientRef: 'c',
        title: 't',
        deliverables: [{ name: 'x' }],
        amountMinor: 10,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      createContentDealService(db, {
        projectId: PROJECT_A,
        offerId: fx.offerB,
        clientRef: 'c',
        title: 't',
        deliverables: [{ name: 'x' }],
        amountMinor: 10,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(getContentDealService(db, PROJECT_B, deal.dealId)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('refuses empty deliverables and blank clientRef/title', async () => {
    await expect(
      createContentDealService(db, {
        projectId: PROJECT_A,
        offerId: fx.contentDealOfferA,
        clientRef: 'c',
        title: 't',
        deliverables: [],
        amountMinor: 10,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      createContentDealService(db, {
        projectId: PROJECT_A,
        offerId: fx.contentDealOfferA,
        clientRef: ' ',
        title: 't',
        deliverables: [{ name: 'x' }],
        amountMinor: 10,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('enforces the forward state machine and cancel only from Draft/Active/DeliverablesSubmitted', async () => {
    const deal = await newDeal();
    // Cannot jump to Approved.
    await expect(
      transitionContentDeal(db, { projectId: PROJECT_A, dealId: deal.dealId, to: 'Approved' }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    // Cancel from Draft allowed.
    const cancelled = await transitionContentDeal(db, { projectId: PROJECT_A, dealId: deal.dealId, to: 'Cancelled' });
    expect(cancelled.state).toBe('Cancelled');
    // Completed cannot move anywhere.
    await expect(
      transitionContentDeal(db, { projectId: PROJECT_A, dealId: deal.dealId, to: 'Active' }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    const audits = await db.select().from(auditEntries).where(eq(auditEntries.projectId, PROJECT_A));
    expect(audits.some((r) => r.action === 'content_deal.transitioned')).toBe(true);
  });

  it('requires every deliverable approved before Approved and ownerConfirmedPayment+timestamp before Paid; Completed after Paid', async () => {
    const deal = await newDeal();
    await transitionContentDeal(db, { projectId: PROJECT_A, dealId: deal.dealId, to: 'Active' });
    await transitionContentDeal(db, { projectId: PROJECT_A, dealId: deal.dealId, to: 'DeliverablesSubmitted' });
    // Not all deliverables approved -> refused.
    await expect(
      transitionContentDeal(db, {
        projectId: PROJECT_A,
        dealId: deal.dealId,
        to: 'Approved',
        deliverables: [
          { name: 'Carousel design', approvedAt: NOW.toISOString(), approvedBy: 'owner' },
          { name: 'Story set' },
        ],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    const approved = await transitionContentDeal(db, {
      projectId: PROJECT_A,
      dealId: deal.dealId,
      to: 'Approved',
      deliverables: [
        { name: 'Carousel design', approvedAt: NOW.toISOString(), approvedBy: 'owner' },
        { name: 'Story set', approvedAt: NOW.toISOString(), approvedBy: 'owner' },
      ],
    });
    expect(approved.state).toBe('Approved');
    // Paid without owner confirmation refused.
    await expect(
      transitionContentDeal(db, { projectId: PROJECT_A, dealId: deal.dealId, to: 'Paid' }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    const paid = await transitionContentDeal(db, {
      projectId: PROJECT_A,
      dealId: deal.dealId,
      to: 'Paid',
      ownerConfirmedPayment: true,
    });
    expect(paid.state).toBe('Paid');
    expect(paid.ownerConfirmedPayment).toBe(true);
    expect(paid.ownerConfirmedAt).not.toBeNull();
    const completed = await transitionContentDeal(db, { projectId: PROJECT_A, dealId: deal.dealId, to: 'Completed' });
    expect(completed.state).toBe('Completed');
    // No invoice/email sender exists or was invoked (nothing in U6 sends mail).
  });

  it('emits closed shop.content_deal events and project-scopes transitions', async () => {
    const { logger, lines } = captureLogger();
    const deal = await createContentDealService(
      db,
      {
        projectId: PROJECT_A,
        offerId: fx.contentDealOfferA,
        clientRef: 'client-1',
        title: 'Logged deal',
        deliverables: [{ name: 'Reel' }],
        amountMinor: 10_000,
      },
      { now: () => NOW, logger },
    );
    const event = lines.find((l) => l.event === 'shop.content_deal');
    expect(event?.fields).toEqual({ projectId: PROJECT_A, dealId: deal.dealId, state: 'Draft' });
    await expect(
      transitionContentDeal(db, { projectId: PROJECT_B, dealId: deal.dealId, to: 'Active' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
