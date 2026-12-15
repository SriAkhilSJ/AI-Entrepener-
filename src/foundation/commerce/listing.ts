/**
 * Offers, listings, public previews and shareable-link boundary (W1, BR6.1, BR6.12).
 *
 * U6 never approves a ReviewItem: create/edit submits the listing preview to U4
 * `reviewDesk.submitReviewItem`; public preview and checkout re-read the U4
 * ReviewItem and Approval accessors on every request.
 */

import { randomUUID } from 'node:crypto';
import type { Db, Tx } from '../db/client';
import { transaction } from '../db/client';
import { scope } from '../db/tenancy';
import {
  getReviewItem,
  getApproval,
  submitReviewItem,
  type Approval,
  type ReviewItem,
} from '../content/reviewDesk';
import { reviewContentHash } from '../../shared/contracts/v1';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import { CommerceError } from './errors';
import { resolveCommerceRuntime } from './runtime';
import {
  appendCommerceAudit,
  createListingRow,
  createOffer,
  getAffiliateLink,
  getListing,
  getOffer,
  listListings,
  listOffers,
  updateListing,
  findAffiliateLinkByToken,
  findListingById,
  type CreateOfferInput,
} from './repo';
import type { AffiliateLinkRow, ListingRow, OfferRow } from '../db/u6-schema';

type Handle = Db | Tx;

export type CommerceOptions = {
  now?: () => Date;
  logger?: Logger;
  actor?: 'owner' | 'system' | 'worker';
};

function runtimeLogger(options: CommerceOptions): Logger {
  return options.logger ?? sharedLogger;
}

function walletNow(options: CommerceOptions): () => Date {
  return options.now ?? (() => new Date());
}

export function listingPreviewFromRow(row: {
  listingId: string;
  title: string;
  priceMinor: number;
  currency: string;
  whatBuyerReceives: string;
  checkoutPath?: string;
  fileMediaId?: string | null;
}): Record<string, unknown> {
  const checkoutPath = row.checkoutPath ?? `/buy/${row.listingId}`;
  return {
    caption: row.title,
    disclosure: null,
    isAffiliate: false,
    linkUrl: checkoutPath,
    priceMinor: row.priceMinor,
    price: row.priceMinor,
    whatBuyerReceives: row.whatBuyerReceives,
    title: row.title,
    currency: row.currency,
    fileMediaId: row.fileMediaId ?? null,
  };
}

export async function createOfferForProject(
  db: Handle,
  projectId: string,
  input: Omit<CreateOfferInput, 'projectId' | 'at'>,
  options: CommerceOptions = {},
): Promise<OfferRow> {
  const at = walletNow(options)();
  const row = await createOffer(db, { ...input, projectId, at });
  await appendCommerceAudit(db, {
    projectId,
    actor: options.actor ?? 'owner',
    action: 'offer.created',
    reasonCode: null,
    subjectKind: 'offer',
    subjectId: row.offerId,
    details: { offerId: row.offerId, kind: row.kind },
    occurredAt: at,
  });
  return row;
}

export async function listOffersForProject(
  db: Handle,
  projectId: string,
  options: { limit?: number; cursor?: string; kind?: OfferRow['kind'] } = {},
): Promise<{ items: OfferRow[]; nextCursor: string | null }> {
  return listOffers(db, projectId, options);
}

export type CreateListingInput = {
  offerId: string;
  title: string;
  priceMinor: number;
  currency: string;
  whatBuyerReceives: string;
  fileMediaId?: string | null;
};

function validateListingFields(input: {
  title: unknown;
  priceMinor: unknown;
  currency: unknown;
  whatBuyerReceives: unknown;
}): { title: string; priceMinor: number; currency: string; whatBuyerReceives: string } {
  if (typeof input.title !== 'string' || input.title.trim() === '') {
    throw new CommerceError('INVALID_INPUT', 'title is required.', { field: 'title' });
  }
  if (typeof input.whatBuyerReceives !== 'string' || input.whatBuyerReceives.trim() === '') {
    throw new CommerceError('INVALID_INPUT', 'whatBuyerReceives is required.', {
      field: 'whatBuyerReceives',
    });
  }
  if (typeof input.currency !== 'string' || input.currency.trim() === '') {
    throw new CommerceError('INVALID_INPUT', 'currency is required.', { field: 'currency' });
  }
  if (
    typeof input.priceMinor !== 'number' ||
    !Number.isInteger(input.priceMinor) ||
    input.priceMinor < 0
  ) {
    throw new CommerceError('INVALID_INPUT', 'priceMinor must be a non-negative integer.', {
      field: 'priceMinor',
    });
  }
  return {
    title: input.title.trim(),
    priceMinor: input.priceMinor,
    currency: input.currency.trim(),
    whatBuyerReceives: input.whatBuyerReceives.trim(),
  };
}

async function requireProjectProductFile(db: Db, projectId: string, fileMediaId: string): Promise<void> {
  const runtime = resolveCommerceRuntime(db);
  try {
    const media = await runtime.mediaStore.get(projectId, fileMediaId);
    if (media.media.kind !== 'product_file') {
      throw new CommerceError('INVALID_INPUT', 'fileMediaId must name a product_file.', {
        field: 'fileMediaId',
      });
    }
  } catch (error) {
    if (error instanceof CommerceError) throw error;
    throw new CommerceError('INVALID_INPUT', 'fileMediaId must name a same-project product_file.', {
      field: 'fileMediaId',
    });
  }
}

export async function createListing(
  db: Db,
  projectId: string,
  input: CreateListingInput,
  options: CommerceOptions = {},
): Promise<ListingRow> {
  const scoped = scope(projectId).projectId;
  const at = walletNow(options)();
  const logger = runtimeLogger(options);
  const fields = validateListingFields(input);
  const offer = await getOffer(db, scoped, input.offerId);
  if (offer.projectId !== scoped) {
    throw new CommerceError('NOT_FOUND', 'That offer was not found.');
  }
  const listingId = randomUUID();
  const checkoutPath = `/buy/${listingId}`;
  if (input.fileMediaId !== undefined && input.fileMediaId !== null) {
    await requireProjectProductFile(db, scoped, input.fileMediaId);
  }
  const preview = listingPreviewFromRow({
    listingId,
    title: fields.title,
    priceMinor: fields.priceMinor,
    currency: fields.currency,
    whatBuyerReceives: fields.whatBuyerReceives,
    checkoutPath,
    fileMediaId: input.fileMediaId ?? null,
  });
  const contentHash = reviewContentHash('listing', preview);
  const reviewItem = await submitReviewItem(
    db,
    scoped,
    {
      kind: 'listing',
      subjectId: listingId,
      preview,
      version: 1,
    },
    { actor: 'owner', now: () => at },
  );
  const row = await transaction(async (tx) => {
    const created = await createListingRow(tx, {
      projectId: scoped,
      listingId,
      offerId: offer.offerId,
      reviewItemId: reviewItem.itemId,
      approvalId: null,
      title: fields.title,
      priceMinor: fields.priceMinor,
      currency: fields.currency,
      whatBuyerReceives: fields.whatBuyerReceives,
      checkoutPath,
      fileMediaId: input.fileMediaId ?? null,
      version: 1,
      contentHash,
      state: 'InReview',
      at,
    });
    await appendCommerceAudit(tx, {
      projectId: scoped,
      actor: options.actor ?? 'owner',
      action: 'listing.updated',
      reasonCode: null,
      subjectKind: 'listing',
      subjectId: created.listingId,
      details: {
        listingId: created.listingId,
        version: created.version,
        contentHash: created.contentHash,
        state: created.state,
      },
      occurredAt: at,
    });
    return created;
  }, db);
  logger.info('shop.listing', {
    projectId: scoped,
    listingId: row.listingId,
    version: row.version,
    contentHash: row.contentHash,
    state: row.state,
  });
  return row;
}

export type EditListingInput = {
  title?: string;
  priceMinor?: number;
  currency?: string;
  whatBuyerReceives?: string;
  fileMediaId?: string | null;
  checkoutPath?: string;
};

export async function editListing(
  db: Db,
  projectId: string,
  listingId: string,
  input: EditListingInput,
  options: CommerceOptions = {},
): Promise<ListingRow> {
  const scoped = scope(projectId).projectId;
  const at = walletNow(options)();
  const logger = runtimeLogger(options);
  const existing = await getListing(db, scoped, listingId);
  if (input.checkoutPath !== undefined && input.checkoutPath !== existing.checkoutPath) {
    throw new CommerceError('INVALID_INPUT', 'The checkout path cannot be changed.', {
      field: 'checkoutPath',
    });
  }
  const fields = validateListingFields({
    title: input.title ?? existing.title,
    priceMinor: input.priceMinor ?? existing.priceMinor,
    currency: input.currency ?? existing.currency,
    whatBuyerReceives: input.whatBuyerReceives ?? existing.whatBuyerReceives,
  });
  const fileMediaId =
    input.fileMediaId === undefined ? existing.fileMediaId : input.fileMediaId;
  if (fileMediaId !== null && fileMediaId !== existing.fileMediaId) {
    await requireProjectProductFile(db, scoped, fileMediaId);
  }
  const version = existing.version + 1;
  const preview = listingPreviewFromRow({
    listingId: existing.listingId,
    title: fields.title,
    priceMinor: fields.priceMinor,
    currency: fields.currency,
    whatBuyerReceives: fields.whatBuyerReceives,
    checkoutPath: existing.checkoutPath,
    fileMediaId,
  });
  const contentHash = reviewContentHash('listing', preview);
  const reviewItem = await submitReviewItem(
    db,
    scoped,
    {
      kind: 'listing',
      subjectId: existing.listingId,
      preview,
      version,
    },
    { actor: 'owner', now: () => at },
  );
  const row = await transaction(async (tx) => {
    const updated = await updateListing(tx, scoped, existing.listingId, {
      title: fields.title,
      priceMinor: fields.priceMinor,
      currency: fields.currency,
      whatBuyerReceives: fields.whatBuyerReceives,
      fileMediaId,
      version,
      contentHash,
      state: 'InReview',
      reviewItemId: reviewItem.itemId,
      approvalId: null,
      updatedAt: at,
    });
    await appendCommerceAudit(tx, {
      projectId: scoped,
      actor: options.actor ?? 'owner',
      action: 'listing.updated',
      reasonCode: null,
      subjectKind: 'listing',
      subjectId: updated.listingId,
      details: {
        listingId: updated.listingId,
        version: updated.version,
        contentHash: updated.contentHash,
        state: updated.state,
      },
      occurredAt: at,
    });
    return updated;
  }, db);
  logger.info('shop.listing', {
    projectId: scoped,
    listingId: row.listingId,
    version: row.version,
    contentHash: row.contentHash,
    state: row.state,
  });
  return row;
}

export async function syncListingApproval(
  db: Db,
  projectId: string,
  listingId: string,
  approvalId: string,
  options: CommerceOptions = {},
): Promise<ListingRow> {
  const scoped = scope(projectId).projectId;
  const at = walletNow(options)();
  const logger = runtimeLogger(options);
  const listing = await getListing(db, scoped, listingId);
  if (!listing.reviewItemId) {
    throw new CommerceError('LISTING_NOT_APPROVED', 'The listing has no review item.');
  }
  const reviewItem: ReviewItem | null = await getReviewItem(db, scoped, listing.reviewItemId);
  const approval: Approval | null = await getApproval(db, scoped, approvalId);
  if (
    !reviewItem ||
    !approval ||
    reviewItem.kind !== 'listing' ||
    reviewItem.subjectId !== listing.listingId ||
    reviewItem.state !== 'Approved' ||
    reviewItem.version !== listing.version ||
    reviewItem.contentHash !== listing.contentHash ||
    approval.state !== 'Active' ||
    approval.itemId !== listing.reviewItemId ||
    approval.version !== listing.version ||
    approval.contentHash !== listing.contentHash
  ) {
    throw new CommerceError(
      'LISTING_NOT_APPROVED',
      'The listing does not match an Approved review item and Active approval.',
    );
  }
  const recomputed = reviewContentHash('listing', listingPreviewFromRow(listing));
  if (recomputed !== listing.contentHash) {
    throw new CommerceError('LISTING_NOT_APPROVED', 'The listing content has changed since its hash.');
  }
  const row = await transaction(async (tx) => {
    const updated = await updateListing(tx, scoped, listing.listingId, {
      approvalId,
      state: 'Approved',
      updatedAt: at,
    });
    await appendCommerceAudit(tx, {
      projectId: scoped,
      actor: options.actor ?? 'owner',
      action: 'listing.approved',
      reasonCode: null,
      subjectKind: 'listing',
      subjectId: updated.listingId,
      details: {
        listingId: updated.listingId,
        approvalId,
        version: updated.version,
        contentHash: updated.contentHash,
        state: updated.state,
      },
      occurredAt: at,
    });
    return updated;
  }, db);
  logger.info('shop.listing', {
    projectId: scoped,
    listingId: row.listingId,
    version: row.version,
    contentHash: row.contentHash,
    state: row.state,
  });
  return row;
}

export type PublicListingPreview = {
  listingId: string;
  projectId: string;
  title: string;
  priceMinor: number;
  currency: string;
  priceFormatted: string;
  whatBuyerReceives: string;
  checkoutPath: string;
  version: number;
  contentHash: string;
  fileMediaId: string | null;
};

export function formatMoney(amountMinor: number, currency: string): string {
  if (currency === 'INR') {
    return `₹${(amountMinor / 100).toLocaleString('en-IN')}`;
  }
  return `${currency} ${(amountMinor / 100).toFixed(2)}`;
}

async function requireApprovedListingRow(
  db: Handle,
  listing: ListingRow,
): Promise<void> {
  if (listing.state !== 'Approved') {
    throw new CommerceError('LISTING_NOT_APPROVED', 'This listing is not approved.');
  }
  if (
    typeof listing.title !== 'string' ||
    listing.title.trim() === '' ||
    typeof listing.whatBuyerReceives !== 'string' ||
    listing.whatBuyerReceives.trim() === '' ||
    typeof listing.checkoutPath !== 'string' ||
    listing.checkoutPath.trim() === '' ||
    !Number.isInteger(listing.priceMinor) ||
    listing.priceMinor < 0 ||
    typeof listing.currency !== 'string' ||
    listing.currency.trim() === ''
  ) {
    throw new CommerceError('LISTING_NOT_APPROVED', 'The listing preview is incomplete.');
  }
  if (!listing.reviewItemId || !listing.approvalId) {
    throw new CommerceError('LISTING_NOT_APPROVED', 'The listing has no approval.');
  }
  const preview = listingPreviewFromRow(listing);
  if (reviewContentHash('listing', preview) !== listing.contentHash) {
    throw new CommerceError('LISTING_NOT_APPROVED', 'The listing content has changed since its hash.');
  }
  const reviewItem = await getReviewItem(db, listing.projectId, listing.reviewItemId);
  const approval = await getApproval(db, listing.projectId, listing.approvalId);
  if (
    !reviewItem ||
    !approval ||
    reviewItem.kind !== 'listing' ||
    reviewItem.subjectId !== listing.listingId ||
    reviewItem.state !== 'Approved' ||
    reviewItem.version !== listing.version ||
    reviewItem.contentHash !== listing.contentHash ||
    approval.state !== 'Active' ||
    approval.itemId !== listing.reviewItemId ||
    approval.version !== listing.version ||
    approval.contentHash !== listing.contentHash
  ) {
    throw new CommerceError(
      'LISTING_NOT_APPROVED',
      'This listing is not approved for its current version.',
    );
  }
}

export async function requireApprovedListing(
  db: Handle,
  projectId: string,
  listingId: string,
): Promise<ListingRow> {
  const listing = await getListing(db, projectId, listingId);
  await requireApprovedListingRow(db, listing);
  return listing;
}

export async function getPublicListingPreview(
  db: Handle,
  token: string,
): Promise<PublicListingPreview> {
  const listing = await findListingById(db, token);
  if (!listing) {
    throw new CommerceError('NOT_FOUND', 'That listing was not found.');
  }
  await requireApprovedListingRow(db, listing);
  return {
    listingId: listing.listingId,
    projectId: listing.projectId,
    title: listing.title,
    priceMinor: listing.priceMinor,
    currency: listing.currency,
    priceFormatted: formatMoney(listing.priceMinor, listing.currency),
    whatBuyerReceives: listing.whatBuyerReceives,
    checkoutPath: listing.checkoutPath,
    version: listing.version,
    contentHash: listing.contentHash,
    fileMediaId: listing.fileMediaId,
  };
}

export type ShareableLink =
  | { kind: 'listing'; path: string; listingId: string }
  | { kind: 'affiliate'; path: string; linkId: string; token: string };

export type ShareableLinkRef =
  | string
  | { listingId: string }
  | { linkId: string }
  | { token: string };

export async function resolveShareableLink(
  db: Handle,
  projectId: string,
  ref: ShareableLinkRef,
): Promise<ShareableLink> {
  const scoped = scope(projectId).projectId;
  if (typeof ref !== 'string' && 'listingId' in ref) {
    const listing = await getListing(db, scoped, ref.listingId);
    await requireApprovedListingRow(db, listing);
    return { kind: 'listing', path: listing.checkoutPath, listingId: listing.listingId };
  }
  if (typeof ref !== 'string' && 'linkId' in ref) {
    const link = await getAffiliateLink(db, scoped, ref.linkId);
    if (!link.active) {
      throw new CommerceError('NOT_FOUND', 'That affiliate link is not active.');
    }
    return {
      kind: 'affiliate',
      path: `/go/${link.token}`,
      linkId: link.linkId,
      token: link.token,
    };
  }
  if (typeof ref !== 'string' && 'token' in ref) {
    const link = await findAffiliateLinkByToken(db, ref.token);
    if (!link || link.projectId !== scoped || !link.active) {
      throw new CommerceError('NOT_FOUND', 'That affiliate link was not found.');
    }
    return {
      kind: 'affiliate',
      path: `/go/${link.token}`,
      linkId: link.linkId,
      token: link.token,
    };
  }
  let value = typeof ref === 'string' ? ref.trim() : '';
  if (value.startsWith('/go/')) value = value.slice(4);
  else if (value.startsWith('/buy/')) value = value.slice(5);
  if (value === '') throw new CommerceError('NOT_FOUND', 'That link was not found.');
  const maybeListing = await findListingById(db, value);
  if (maybeListing) {
    if (maybeListing.projectId !== scoped) {
      throw new CommerceError('NOT_FOUND', 'That listing was not found.');
    }
    await requireApprovedListingRow(db, maybeListing);
    return {
      kind: 'listing',
      path: maybeListing.checkoutPath,
      listingId: maybeListing.listingId,
    };
  }
  // Could be a same-project affiliate link id or its token.
  const byLinkId = /^[0-9a-f-]{36}$/i.test(value)
    ? await dbLinkLookup(db, scoped, value)
    : null;
  const link: AffiliateLinkRow | null =
    byLinkId ?? (await findAffiliateLinkByToken(db, value));
  if (!link || link.projectId !== scoped || !link.active) {
    throw new CommerceError('NOT_FOUND', 'That link was not found.');
  }
  return { kind: 'affiliate', path: `/go/${link.token}`, linkId: link.linkId, token: link.token };
}

async function dbLinkLookup(
  db: Handle,
  projectId: string,
  linkId: string,
): Promise<AffiliateLinkRow | null> {
  try {
    return await getAffiliateLink(db, projectId, linkId);
  } catch {
    return null;
  }
}

export async function listListingsForProject(
  db: Handle,
  projectId: string,
  options: { limit?: number; cursor?: string; state?: ListingRow['state'] } = {},
): Promise<{ items: ListingRow[]; nextCursor: string | null }> {
  return listListings(db, projectId, {
    ...(options.limit === undefined ? {} : { limit: options.limit }),
    ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
    ...(options.state === undefined ? {} : { state: options.state }),
  });
}
