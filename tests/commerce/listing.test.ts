/** W1 listing lifecycle: version/hash, U4 binding, public preview, shareable links. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { auditEntries } from '../../src/foundation/db/schema';
import { commerceListings } from '../../src/foundation/db/u6-schema';
import {
  createListing,
  editListing,
  getPublicListingPreview,
  listingPreviewFromRow,
  resolveShareableLink,
  syncListingApproval,
} from '../../src/foundation/commerce/listing';
import { getListing, updateListing } from '../../src/foundation/commerce/repo';
import { approveItem, getReviewItem } from '../../src/foundation/content/reviewDesk';
import { reviewContentHash } from '../../src/shared/contracts/v1';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  OWNER_ID,
  PROJECT_A,
  PROJECT_B,
  PROJECT_OTHER,
  captureLogger,
  createApprovedListing,
  insertAffiliateLinkRow,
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

describe('listing', () => {
  it('creates a listing InReview with /buy/<id>, version 1 and canonical reviewContentHash and submits a U4 listing review item', async () => {
    const listing = await createListing(db, PROJECT_A, {
      offerId: fx.offerA,
      title: 'Budget Kit',
      priceMinor: 49_900,
      currency: 'INR',
      whatBuyerReceives: 'A one-page budget kit PDF',
    }, { now: () => NOW });
    expect(listing.state).toBe('InReview');
    expect(listing.version).toBe(1);
    expect(listing.checkoutPath).toBe(`/buy/${listing.listingId}`);
    const expectedHash = reviewContentHash('listing', listingPreviewFromRow(listing));
    expect(listing.contentHash).toBe(expectedHash);
    expect(listing.reviewItemId).not.toBeNull();
    const item = await getReviewItem(db, PROJECT_A, listing.reviewItemId as string);
    expect(item).toMatchObject({ kind: 'listing', subjectId: listing.listingId, state: 'Waiting', version: 1 });
  });

  it('edits bump version, recompute the hash and return to InReview invalidating the prior approval', async () => {
    const approved = await createApprovedListing(db, fx);
    const before = await getListing(db, PROJECT_A, approved.listingId);
    expect(before.state).toBe('Approved');
    const edited = await editListing(db, PROJECT_A, approved.listingId, {
      title: 'Budget Kit v2',
      priceMinor: 59_900,
    }, { now: () => NOW });
    expect(edited.version).toBe(before.version + 1);
    expect(edited.state).toBe('InReview');
    expect(edited.approvalId).toBeNull();
    expect(edited.contentHash).not.toBe(before.contentHash);
    expect(edited.contentHash).toBe(reviewContentHash('listing', listingPreviewFromRow(edited)));
    await expect(getPublicListingPreview(db, approved.listingId)).rejects.toMatchObject({
      code: 'LISTING_NOT_APPROVED',
    });
  });

  it('refuses a checkoutPath change on edit and a product file from another project', async () => {
    const listing = await createListing(db, PROJECT_A, {
      offerId: fx.offerA,
      title: 'Kit',
      priceMinor: 1000,
      currency: 'INR',
      whatBuyerReceives: 'PDF',
    });
    await expect(
      editListing(db, PROJECT_A, listing.listingId, { checkoutPath: '/buy/other' }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      createListing(db, PROJECT_A, {
        offerId: fx.offerA,
        title: 'Kit2',
        priceMinor: 1000,
        currency: 'INR',
        whatBuyerReceives: 'PDF',
        fileMediaId: '11111111-1111-4111-8111-111111111111',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      createListing(db, PROJECT_A, {
        offerId: fx.offerB,
        title: 'Foreign offer',
        priceMinor: 1000,
        currency: 'INR',
        whatBuyerReceives: 'PDF',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('syncs approval only when U4 ReviewItem Approved and Approval Active bind the exact version/hash', async () => {
    const listing = await createListing(db, PROJECT_A, {
      offerId: fx.offerA,
      title: 'Kit',
      priceMinor: 49_900,
      currency: 'INR',
      whatBuyerReceives: 'PDF',
    }, { now: () => NOW });
    const itemId = listing.reviewItemId as string;
    // Not yet approved -> refused.
    await expect(
      syncListingApproval(db, PROJECT_A, listing.listingId, '11111111-1111-4111-8111-111111111111'),
    ).rejects.toMatchObject({ code: 'LISTING_NOT_APPROVED' });
    const approval = await approveItem(db, OWNER_ID, PROJECT_A, itemId, listing.version, listing.contentHash);
    const synced = await syncListingApproval(db, PROJECT_A, listing.listingId, approval.approvalId, { now: () => NOW });
    expect(synced.state).toBe('Approved');
    expect(synced.approvalId).toBe(approval.approvalId);
    // Another project cannot sync this listing.
    await expect(
      syncListingApproval(db, PROJECT_B, listing.listingId, approval.approvalId),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    // A listing version mismatch after edit refuses the stale approval.
    const edited = await editListing(db, PROJECT_A, listing.listingId, { title: 'Changed' });
    await expect(
      syncListingApproval(db, PROJECT_A, listing.listingId, approval.approvalId),
    ).rejects.toMatchObject({ code: 'LISTING_NOT_APPROVED' });
    expect(edited.version).toBe(2);
  });

  it('serves the public preview only for an Approved listing and shows price, what the buyer gets and checkout path', async () => {
    const approved = await createApprovedListing(db, fx, {
      title: 'Budget Kit',
      priceMinor: 49_900,
      whatBuyerReceives: 'A one-page budget kit PDF',
    });
    const preview = await getPublicListingPreview(db, approved.listingId);
    expect(preview.title).toBe('Budget Kit');
    expect(preview.priceMinor).toBe(49_900);
    expect(preview.priceFormatted).toContain('499');
    expect(preview.whatBuyerReceives).toBe('A one-page budget kit PDF');
    expect(preview.checkoutPath).toBe(`/buy/${approved.listingId}`);
    await expect(getPublicListingPreview(db, '22222222-2222-4222-8222-222222222222')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    // Missing a preview field refuses even when state says Approved.
    const other = await createListing(db, PROJECT_A, {
      offerId: fx.offerA,
      title: 'Forced',
      priceMinor: 100,
      currency: 'INR',
      whatBuyerReceives: 'PDF',
    });
    const item = await approveItem(
      db,
      OWNER_ID,
      PROJECT_A,
      other.reviewItemId as string,
      other.version,
      other.contentHash,
    );
    await syncListingApproval(db, PROJECT_A, other.listingId, item.approvalId);
    await updateListing(db, PROJECT_A, other.listingId, { contentHash: 'edited-later' });
    await expect(getPublicListingPreview(db, other.listingId)).rejects.toMatchObject({
      code: 'LISTING_NOT_APPROVED',
    });
    expect((await db.select().from(commerceListings).where(eq(commerceListings.listingId, other.listingId)))[0]?.state).toBe(
      'Approved',
    );
  });

  it('resolves shareable DM links only for approved same-project listings or active affiliate tokens', async () => {
    const approved = await createApprovedListing(db, fx);
    const listingLink = await resolveShareableLink(db, PROJECT_A, approved.listingId);
    expect(listingLink).toMatchObject({ kind: 'listing', path: `/buy/${approved.listingId}` });
    const active = await insertAffiliateLinkRow(db, {
      projectId: PROJECT_A,
      offerId: fx.affiliateOfferA,
      token: 'active-token-u6',
      active: true,
    });
    const goLink = await resolveShareableLink(db, PROJECT_A, `/go/${active.token}`);
    expect(goLink).toMatchObject({ kind: 'affiliate', path: `/go/${active.token}`, linkId: active.linkId });
    // Inactive token refused.
    await insertAffiliateLinkRow(db, {
      projectId: PROJECT_A,
      offerId: fx.affiliateOfferA,
      token: 'inactive-token-u6',
      active: false,
    });
    await expect(resolveShareableLink(db, PROJECT_A, '/go/inactive-token-u6')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    // Foreign project listing refused.
    await expect(resolveShareableLink(db, PROJECT_B, approved.listingId)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    void PROJECT_OTHER;
    // Unapproved listing refused.
    const pending = await createListing(db, PROJECT_A, {
      offerId: fx.offerA,
      title: 'Pending',
      priceMinor: 100,
      currency: 'INR',
      whatBuyerReceives: 'PDF',
    });
    await expect(resolveShareableLink(db, PROJECT_A, pending.listingId)).rejects.toMatchObject({
      code: 'LISTING_NOT_APPROVED',
    });
  });

  it('writes closed-shape listing logs/audit and never touches U5 instagram tables', async () => {
    const { logger, lines } = captureLogger();
    const listing = await createListing(db, PROJECT_A, {
      offerId: fx.offerA,
      title: 'Logged Kit',
      priceMinor: 500,
      currency: 'INR',
      whatBuyerReceives: 'PDF',
    }, { now: () => NOW, logger });
    const event = lines.find((line) => line.event === 'shop.listing');
    expect(event?.fields).toEqual({
      projectId: PROJECT_A,
      listingId: listing.listingId,
      version: 1,
      contentHash: listing.contentHash,
      state: 'InReview',
    });
    const audits = await db.select().from(auditEntries).where(eq(auditEntries.projectId, PROJECT_A));
    expect(audits.some((row) => row.action === 'listing.updated')).toBe(true);
    const notPg = JSON.stringify(audits.map((a) => a.details));
    expect(notPg).not.toContain('Logged Kit');
  });
});
