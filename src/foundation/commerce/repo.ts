/**
 * Project-scoped U6 repository. Every query starts from scope(projectId);
 * another project's record is NOT_FOUND. Keyset pagination is capped at 50.
 */

import { and, asc, desc, eq, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import type { Db, Tx } from '../db/client';
import type { AuditActor } from '../db/schema';
import { appendAudit } from '../audit/writer';
import { scope } from '../db/tenancy';
import {
  affiliateLinks,
  buyers,
  checkouts,
  clickOuts,
  commissionImports,
  contentDeals,
  dataRequests,
  deliveries,
  factOutbox,
  listings,
  offers,
  retentionPolicies,
  sales,
  commerceWebhookEvents as webhookEvents,
  refunds,
  type AffiliateLinkRow,
  type BuyerRow,
  type CheckoutRow,
  type ClickOutRow,
  type CommissionImportRow,
  type CommerceDeliveryState,
  type ContentDealRow,
  type DataRequestRow,
  type DeliveryRow,
  type FactOutboxRow,
  type ListingRow,
  type OfferRow,
  type RetentionPolicyRow,
  type RefundRow,
  type SaleRow,
  type CommerceWebhookEventRow,
} from '../db/u6-schema';
import { CommerceError, isCommerceErrorCode, type CommerceErrorCode } from './errors';

export type Handle = Db | Tx;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_PAGE_LIMIT = 50;

export function requireUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new CommerceError('INVALID_INPUT', `${field} must be a UUID.`, { field });
  }
  return value;
}

export function requireNonBlank(value: unknown, field: string, maxLength?: number): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new CommerceError('INVALID_INPUT', `${field} is required.`, { field });
  }
  const trimmed = value.trim();
  if (maxLength !== undefined && trimmed.length > maxLength) {
    throw new CommerceError('INVALID_INPUT', `${field} is too long.`, { field });
  }
  return trimmed;
}

export function requireNonNegativeInt(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new CommerceError('INVALID_INPUT', `${field} must be a non-negative integer.`, { field });
  }
  return value;
}

export function normalizeLimit(limit: unknown): number {
  const value = typeof limit === 'number' ? limit : 50;
  if (!Number.isFinite(value) || value < 1) return 50;
  return Math.min(MAX_PAGE_LIMIT, Math.floor(value));
}

export function encodeCursor(at: Date | string, id: string): string {
  const iso = at instanceof Date ? at.toISOString() : new Date(at).toISOString();
  return Buffer.from(JSON.stringify({ at: iso, id }), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): { at: Date; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      at?: unknown;
      id?: unknown;
    };
    if (typeof parsed.at !== 'string' || typeof parsed.id !== 'string') throw new Error('shape');
    const at = new Date(parsed.at);
    if (Number.isNaN(at.getTime())) throw new Error('date');
    return { at, id: parsed.id };
  } catch {
    throw new CommerceError('INVALID_INPUT', 'cursor is not valid.', { field: 'cursor' });
  }
}

export function asDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

export function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

/* -------------------------------------------------------------------------- *
 * Audit.
 * -------------------------------------------------------------------------- */

export type CommerceAuditInput = {
  projectId: string | null;
  actor: AuditActor;
  action: string;
  reasonCode?: CommerceErrorCode | null;
  subjectKind?: string;
  subjectId?: string;
  details?: Record<string, unknown>;
  occurredAt?: Date;
};

export async function appendCommerceAudit(handle: Handle, input: CommerceAuditInput): Promise<string> {
  if (input.reasonCode !== undefined && input.reasonCode !== null && !isCommerceErrorCode(input.reasonCode)) {
    throw new CommerceError('INVALID_INPUT', 'Unknown audit reason code.', { field: 'reasonCode' });
  }
  const projectId = input.projectId === null ? null : scope(input.projectId).projectId;
  const subjectKind = input.subjectKind ?? (projectId === null ? 'portfolio' : 'project');
  const subjectId = input.subjectId ?? input.projectId ?? 'portfolio';
  const details: Record<string, unknown> = {
    ...(input.reasonCode === undefined ? {} : { reasonCode: input.reasonCode }),
    ...(input.details ?? {}),
  };
  return appendAudit(handle as unknown as Db, {
    projectId,
    actor: input.actor,
    action: input.action,
    subjectKind,
    subjectId,
    details,
    ...(input.occurredAt ? { occurredAt: input.occurredAt } : {}),
  });
}

/* -------------------------------------------------------------------------- *
 * Offers.
 * -------------------------------------------------------------------------- */

export type CreateOfferInput = {
  projectId: string;
  kind: 'affiliate' | 'own_product' | 'content_deal';
  title: string;
  description: string;
  priceMinor?: number | null;
  currency?: string;
  at?: Date;
};

export async function createOffer(tx: Handle, input: CreateOfferInput): Promise<OfferRow> {
  const projectId = scope(input.projectId).projectId;
  const title = requireNonBlank(input.title, 'title', 200);
  const description = requireNonBlank(input.description, 'description', 4000);
  const currency = requireNonBlank(input.currency ?? 'INR', 'currency', 12);
  let priceMinor: number | null = null;
  if (input.priceMinor !== undefined && input.priceMinor !== null) {
    priceMinor = requireNonNegativeInt(input.priceMinor, 'priceMinor');
  }
  if (input.kind === 'own_product' && priceMinor === null) {
    throw new CommerceError('INVALID_INPUT', 'An own_product offer requires priceMinor.', {
      field: 'priceMinor',
    });
  }
  const [row] = await tx
    .insert(offers)
    .values({
      projectId,
      kind: input.kind,
      title,
      description,
      priceMinor,
      currency,
      createdAt: input.at ?? new Date(),
    })
    .returning();
  if (!row) throw new CommerceError('INVALID_INPUT', 'The offer was not stored.');
  return row;
}

export async function getOffer(db: Handle, rawProjectId: string, offerId: string): Promise<OfferRow> {
  const projectId = scope(rawProjectId).projectId;
  if (!UUID_RE.test(offerId)) throw new CommerceError('NOT_FOUND', 'That offer was not found.');
  const [row] = await db
    .select()
    .from(offers)
    .where(and(eq(offers.projectId, projectId), eq(offers.offerId, offerId)))
    .limit(1);
  if (!row) throw new CommerceError('NOT_FOUND', 'That offer was not found.');
  return row;
}

export async function listOffers(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number; cursor?: string; kind?: OfferRow['kind'] } = {},
): Promise<{ items: OfferRow[]; nextCursor: string | null }> {
  const projectId = scope(rawProjectId).projectId;
  const limit = normalizeLimit(options.limit);
  const conditions = [eq(offers.projectId, projectId)];
  if (options.kind) conditions.push(eq(offers.kind, options.kind));
  if (options.cursor) {
    const c = decodeCursor(options.cursor);
    conditions.push(
      or(
        lt(offers.createdAt, c.at),
        and(eq(offers.createdAt, c.at), lt(offers.offerId, c.id)),
      )!,
    );
  }
  const rows = await db
    .select()
    .from(offers)
    .where(and(...conditions))
    .orderBy(desc(offers.createdAt), desc(offers.offerId))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page,
    nextCursor:
      rows.length > limit && last ? encodeCursor(last.createdAt, last.offerId) : null,
  };
}

/* -------------------------------------------------------------------------- *
 * Listings.
 * -------------------------------------------------------------------------- */

export type CreateListingRowInput = {
  projectId: string;
  listingId?: string;
  offerId: string;
  reviewItemId?: string | null;
  approvalId?: string | null;
  title: string;
  priceMinor: number;
  currency: string;
  whatBuyerReceives: string;
  checkoutPath: string;
  fileMediaId?: string | null;
  version?: number;
  contentHash: string;
  state: ListingRow['state'];
  at?: Date;
};

export async function createListingRow(tx: Handle, input: CreateListingRowInput): Promise<ListingRow> {
  const projectId = scope(input.projectId).projectId;
  const at = input.at ?? new Date();
  const [row] = await tx
    .insert(listings)
    .values({
      ...(input.listingId === undefined ? {} : { listingId: requireUuid(input.listingId, 'listingId') }),
      projectId,
      offerId: requireUuid(input.offerId, 'offerId'),
      reviewItemId: input.reviewItemId ?? null,
      approvalId: input.approvalId ?? null,
      title: input.title,
      priceMinor: input.priceMinor,
      currency: input.currency,
      whatBuyerReceives: input.whatBuyerReceives,
      checkoutPath: input.checkoutPath,
      fileMediaId: input.fileMediaId ?? null,
      version: input.version ?? 1,
      contentHash: input.contentHash,
      state: input.state,
      createdAt: at,
      updatedAt: at,
    })
    .returning();
  if (!row) throw new CommerceError('INVALID_INPUT', 'The listing was not stored.');
  return row;
}

export async function getListing(db: Handle, rawProjectId: string, listingId: string): Promise<ListingRow> {
  const projectId = scope(rawProjectId).projectId;
  if (!UUID_RE.test(listingId)) throw new CommerceError('NOT_FOUND', 'That listing was not found.');
  const [row] = await db
    .select()
    .from(listings)
    .where(and(eq(listings.projectId, projectId), eq(listings.listingId, listingId)))
    .limit(1);
  if (!row) throw new CommerceError('NOT_FOUND', 'That listing was not found.');
  return row;
}

/** Public entry lookup by listing id (token). Caller re-validates U4 approval. */
export async function findListingById(db: Handle, listingId: string): Promise<ListingRow | null> {
  if (!UUID_RE.test(listingId)) return null;
  const [row] = await db.select().from(listings).where(eq(listings.listingId, listingId)).limit(1);
  return row ?? null;
}

export async function updateListing(
  tx: Handle,
  rawProjectId: string,
  listingId: string,
  patch: Partial<Pick<ListingRow, 'title' | 'priceMinor' | 'currency' | 'whatBuyerReceives' | 'fileMediaId' | 'version' | 'contentHash' | 'state' | 'reviewItemId' | 'approvalId' | 'checkoutPath' | 'updatedAt'>>,
): Promise<ListingRow> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await tx
    .update(listings)
    .set({ ...patch, updatedAt: patch.updatedAt ?? new Date() })
    .where(and(eq(listings.projectId, projectId), eq(listings.listingId, listingId)))
    .returning();
  if (!row) throw new CommerceError('NOT_FOUND', 'That listing was not found.');
  return row;
}

export async function listListings(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number; cursor?: string; state?: ListingRow['state'] } = {},
): Promise<{ items: ListingRow[]; nextCursor: string | null }> {
  const projectId = scope(rawProjectId).projectId;
  const limit = normalizeLimit(options.limit);
  const conditions = [eq(listings.projectId, projectId)];
  if (options.state) conditions.push(eq(listings.state, options.state));
  if (options.cursor) {
    const c = decodeCursor(options.cursor);
    conditions.push(
      or(
        lt(listings.updatedAt, c.at),
        and(eq(listings.updatedAt, c.at), lt(listings.listingId, c.id)),
      )!,
    );
  }
  const rows = await db
    .select()
    .from(listings)
    .where(and(...conditions))
    .orderBy(desc(listings.updatedAt), desc(listings.listingId))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page,
    nextCursor:
      rows.length > limit && last ? encodeCursor(last.updatedAt, last.listingId) : null,
  };
}

/* -------------------------------------------------------------------------- *
 * Affiliate links, click-outs.
 * -------------------------------------------------------------------------- */

export type CreateAffiliateLinkInput = {
  projectId: string;
  offerId: string;
  token: string;
  targetUrl: string;
  program?: string | null;
  active?: boolean;
  at?: Date;
};

export async function createAffiliateLinkRow(
  tx: Handle,
  input: CreateAffiliateLinkInput,
): Promise<AffiliateLinkRow> {
  const projectId = scope(input.projectId).projectId;
  const [row] = await tx
    .insert(affiliateLinks)
    .values({
      projectId,
      offerId: requireUuid(input.offerId, 'offerId'),
      token: input.token,
      targetUrl: input.targetUrl,
      program: input.program ?? null,
      active: input.active ?? true,
      createdAt: input.at ?? new Date(),
    })
    .returning();
  if (!row) throw new CommerceError('INVALID_INPUT', 'The affiliate link was not stored.');
  return row;
}

export async function findAffiliateLinkByToken(db: Handle, token: string): Promise<AffiliateLinkRow | null> {
  if (typeof token !== 'string' || token.trim() === '') return null;
  const [row] = await db
    .select()
    .from(affiliateLinks)
    .where(eq(affiliateLinks.token, token))
    .limit(1);
  return row ?? null;
}

export async function getAffiliateLink(
  db: Handle,
  rawProjectId: string,
  linkId: string,
): Promise<AffiliateLinkRow> {
  const projectId = scope(rawProjectId).projectId;
  if (!UUID_RE.test(linkId)) throw new CommerceError('NOT_FOUND', 'That affiliate link was not found.');
  const [row] = await db
    .select()
    .from(affiliateLinks)
    .where(and(eq(affiliateLinks.projectId, projectId), eq(affiliateLinks.linkId, linkId)))
    .limit(1);
  if (!row) throw new CommerceError('NOT_FOUND', 'That affiliate link was not found.');
  return row;
}

export async function listAffiliateLinks(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number; cursor?: string } = {},
): Promise<{ items: AffiliateLinkRow[]; nextCursor: string | null }> {
  const projectId = scope(rawProjectId).projectId;
  const limit = normalizeLimit(options.limit);
  const conditions = [eq(affiliateLinks.projectId, projectId)];
  if (options.cursor) {
    const c = decodeCursor(options.cursor);
    conditions.push(
      or(
        lt(affiliateLinks.createdAt, c.at),
        and(eq(affiliateLinks.createdAt, c.at), lt(affiliateLinks.linkId, c.id)),
      )!,
    );
  }
  const rows = await db
    .select()
    .from(affiliateLinks)
    .where(and(...conditions))
    .orderBy(desc(affiliateLinks.createdAt), desc(affiliateLinks.linkId))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page,
    nextCursor:
      rows.length > limit && last ? encodeCursor(last.createdAt, last.linkId) : null,
  };
}

export async function insertClickOut(
  tx: Handle,
  input: {
    projectId: string;
    linkId: string;
    token: string;
    occurredAt: Date;
    source: ClickOutRow['source'];
    referrerClass?: string | null;
    utm?: Record<string, string> | null;
  },
): Promise<ClickOutRow> {
  const projectId = scope(input.projectId).projectId;
  const [row] = await tx
    .insert(clickOuts)
    .values({
      projectId,
      linkId: requireUuid(input.linkId, 'linkId'),
      token: input.token,
      occurredAt: input.occurredAt,
      source: input.source,
      referrerClass: input.referrerClass ?? null,
      utm: input.utm ?? null,
    })
    .returning();
  if (!row) throw new CommerceError('INVALID_INPUT', 'The click was not stored.');
  return row;
}

export async function getClickOut(db: Handle, rawProjectId: string, clickId: string): Promise<ClickOutRow> {
  const projectId = scope(rawProjectId).projectId;
  if (!UUID_RE.test(clickId)) throw new CommerceError('NOT_FOUND', 'That click was not found.');
  const [row] = await db
    .select()
    .from(clickOuts)
    .where(and(eq(clickOuts.projectId, projectId), eq(clickOuts.clickId, clickId)))
    .limit(1);
  if (!row) throw new CommerceError('NOT_FOUND', 'That click was not found.');
  return row;
}

export async function listClickOuts(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number; cursor?: string } = {},
): Promise<{ items: ClickOutRow[]; nextCursor: string | null }> {
  const projectId = scope(rawProjectId).projectId;
  const limit = normalizeLimit(options.limit);
  const conditions = [eq(clickOuts.projectId, projectId)];
  if (options.cursor) {
    const c = decodeCursor(options.cursor);
    conditions.push(
      or(
        lt(clickOuts.occurredAt, c.at),
        and(eq(clickOuts.occurredAt, c.at), lt(clickOuts.clickId, c.id)),
      )!,
    );
  }
  const rows = await db
    .select()
    .from(clickOuts)
    .where(and(...conditions))
    .orderBy(desc(clickOuts.occurredAt), desc(clickOuts.clickId))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page,
    nextCursor:
      rows.length > limit && last ? encodeCursor(last.occurredAt, last.clickId) : null,
  };
}

/* -------------------------------------------------------------------------- *
 * Buyers.
 * -------------------------------------------------------------------------- */

export async function createBuyer(
  tx: Handle,
  input: {
    projectId: string;
    buyerRef: string;
    emailMasked?: string | null;
    nameMasked?: string | null;
    at?: Date;
  },
): Promise<BuyerRow> {
  const projectId = scope(input.projectId).projectId;
  const [row] = await tx
    .insert(buyers)
    .values({
      projectId,
      buyerRef: requireNonBlank(input.buyerRef, 'buyerRef', 500),
      emailMasked: input.emailMasked ?? null,
      nameMasked: input.nameMasked ?? null,
      createdAt: input.at ?? new Date(),
    })
    .returning();
  if (!row) throw new CommerceError('INVALID_INPUT', 'The buyer was not stored.');
  return row;
}

export async function getBuyer(db: Handle, rawProjectId: string, buyerId: string): Promise<BuyerRow> {
  const projectId = scope(rawProjectId).projectId;
  if (!UUID_RE.test(buyerId)) throw new CommerceError('NOT_FOUND', 'That buyer was not found.');
  const [row] = await db
    .select()
    .from(buyers)
    .where(and(eq(buyers.projectId, projectId), eq(buyers.buyerId, buyerId)))
    .limit(1);
  if (!row) throw new CommerceError('NOT_FOUND', 'That buyer was not found.');
  return row;
}

export async function findBuyerByRef(
  db: Handle,
  rawProjectId: string,
  buyerRef: string,
): Promise<BuyerRow | null> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await db
    .select()
    .from(buyers)
    .where(and(eq(buyers.projectId, projectId), eq(buyers.buyerRef, buyerRef)))
    .limit(1);
  return row ?? null;
}

export async function listBuyers(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number; cursor?: string } = {},
): Promise<{ items: BuyerRow[]; nextCursor: string | null }> {
  const projectId = scope(rawProjectId).projectId;
  const limit = normalizeLimit(options.limit);
  const conditions = [eq(buyers.projectId, projectId)];
  if (options.cursor) {
    const c = decodeCursor(options.cursor);
    conditions.push(
      or(lt(buyers.createdAt, c.at), and(eq(buyers.createdAt, c.at), lt(buyers.buyerId, c.id)))!,
    );
  }
  const rows = await db
    .select()
    .from(buyers)
    .where(and(...conditions))
    .orderBy(desc(buyers.createdAt), desc(buyers.buyerId))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page,
    nextCursor: rows.length > limit && last ? encodeCursor(last.createdAt, last.buyerId) : null,
  };
}

export const ANONYMIZED_PLACEHOLDER = 'anonymized';
export const DELETED_PLACEHOLDER = 'deleted';

export async function anonymizeBuyer(
  tx: Handle,
  rawProjectId: string,
  buyerId: string,
  at: Date,
): Promise<BuyerRow> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await tx
    .update(buyers)
    .set({
      buyerRef: ANONYMIZED_PLACEHOLDER,
      emailMasked: null,
      nameMasked: null,
      anonymizedAt: at,
    })
    .where(and(eq(buyers.projectId, projectId), eq(buyers.buyerId, buyerId)))
    .returning();
  if (!row) throw new CommerceError('NOT_FOUND', 'That buyer was not found.');
  return row;
}

/* -------------------------------------------------------------------------- *
 * Checkouts.
 * -------------------------------------------------------------------------- */

export type CreateCheckoutRowInput = {
  projectId: string;
  listingId: string;
  listingVersion: number;
  listingContentHash: string;
  provider: string;
  providerRef: string;
  amountMinor: number;
  currency: string;
  state: CheckoutRow['state'];
  expiresAt: Date;
  expiredAt?: Date | null;
  saleId?: string | null;
  createdAt: Date;
  completedAt?: Date | null;
};

export async function createCheckoutRow(tx: Handle, input: CreateCheckoutRowInput): Promise<CheckoutRow> {
  const projectId = scope(input.projectId).projectId;
  const [row] = await tx
    .insert(checkouts)
    .values({
      projectId,
      listingId: requireUuid(input.listingId, 'listingId'),
      listingVersion: input.listingVersion,
      listingContentHash: input.listingContentHash,
      provider: input.provider,
      providerRef: input.providerRef,
      amountMinor: input.amountMinor,
      currency: input.currency,
      state: input.state,
      expiresAt: input.expiresAt,
      expiredAt: input.expiredAt ?? null,
      saleId: input.saleId ?? null,
      createdAt: input.createdAt,
      completedAt: input.completedAt ?? null,
    })
    .returning();
  if (!row) throw new CommerceError('INVALID_INPUT', 'The checkout was not stored.');
  return row;
}

export async function getCheckout(
  db: Handle,
  rawProjectId: string,
  checkoutId: string,
): Promise<CheckoutRow> {
  const projectId = scope(rawProjectId).projectId;
  if (!UUID_RE.test(checkoutId)) throw new CommerceError('NOT_FOUND', 'That checkout was not found.');
  const [row] = await db
    .select()
    .from(checkouts)
    .where(and(eq(checkouts.projectId, projectId), eq(checkouts.checkoutId, checkoutId)))
    .limit(1);
  if (!row) throw new CommerceError('NOT_FOUND', 'That checkout was not found.');
  return row;
}

export async function findCheckoutByProviderRef(
  db: Handle,
  providerRef: string,
  provider = 'razorpay',
): Promise<CheckoutRow | null> {
  if (typeof providerRef !== 'string' || providerRef.trim() === '') return null;
  const [row] = await db
    .select()
    .from(checkouts)
    .where(and(eq(checkouts.provider, provider), eq(checkouts.providerRef, providerRef)))
    .limit(1);
  return row ?? null;
}

export async function updateCheckout(
  tx: Handle,
  rawProjectId: string,
  checkoutId: string,
  patch: Partial<Pick<CheckoutRow, 'state' | 'expiredAt' | 'saleId' | 'completedAt'>>,
): Promise<CheckoutRow> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await tx
    .update(checkouts)
    .set(patch)
    .where(and(eq(checkouts.projectId, projectId), eq(checkouts.checkoutId, checkoutId)))
    .returning();
  if (!row) throw new CommerceError('NOT_FOUND', 'That checkout was not found.');
  return row;
}

export async function listCheckouts(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number; cursor?: string; state?: CheckoutRow['state'] } = {},
): Promise<{ items: CheckoutRow[]; nextCursor: string | null }> {
  const projectId = scope(rawProjectId).projectId;
  const limit = normalizeLimit(options.limit);
  const conditions = [eq(checkouts.projectId, projectId)];
  if (options.state) conditions.push(eq(checkouts.state, options.state));
  if (options.cursor) {
    const c = decodeCursor(options.cursor);
    conditions.push(
      or(
        lt(checkouts.createdAt, c.at),
        and(eq(checkouts.createdAt, c.at), lt(checkouts.checkoutId, c.id)),
      )!,
    );
  }
  const rows = await db
    .select()
    .from(checkouts)
    .where(and(...conditions))
    .orderBy(desc(checkouts.createdAt), desc(checkouts.checkoutId))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page,
    nextCursor:
      rows.length > limit && last ? encodeCursor(last.createdAt, last.checkoutId) : null,
  };
}

/* -------------------------------------------------------------------------- *
 * Sales.
 * -------------------------------------------------------------------------- */

export type CreateSaleRowInput = {
  projectId: string;
  checkoutId: string;
  listingId: string;
  listingVersion: number;
  listingContentHash: string;
  buyerId: string;
  provider: string;
  providerPaymentId: string;
  providerRef: string;
  amountMinor: number;
  currency: string;
  state: SaleRow['state'];
  paidAt: Date;
  at?: Date;
};

export async function createSaleRow(tx: Handle, input: CreateSaleRowInput): Promise<SaleRow> {
  const projectId = scope(input.projectId).projectId;
  const at = input.at ?? input.paidAt;
  const [row] = await tx
    .insert(sales)
    .values({
      projectId,
      checkoutId: requireUuid(input.checkoutId, 'checkoutId'),
      listingId: requireUuid(input.listingId, 'listingId'),
      listingVersion: input.listingVersion,
      listingContentHash: input.listingContentHash,
      buyerId: requireUuid(input.buyerId, 'buyerId'),
      provider: input.provider,
      providerPaymentId: input.providerPaymentId,
      providerRef: input.providerRef,
      amountMinor: input.amountMinor,
      currency: input.currency,
      state: input.state,
      paidAt: input.paidAt,
      refundedMinor: 0,
      createdAt: at,
      updatedAt: at,
    })
    .returning();
  if (!row) throw new CommerceError('INVALID_INPUT', 'The sale was not stored.');
  return row;
}

export async function getSale(db: Handle, rawProjectId: string, saleId: string): Promise<SaleRow> {
  const projectId = scope(rawProjectId).projectId;
  if (!UUID_RE.test(saleId)) throw new CommerceError('NOT_FOUND', 'That sale was not found.');
  const [row] = await db
    .select()
    .from(sales)
    .where(and(eq(sales.projectId, projectId), eq(sales.saleId, saleId)))
    .limit(1);
  if (!row) throw new CommerceError('NOT_FOUND', 'That sale was not found.');
  return row;
}

export async function findSaleByProviderKeys(
  db: Handle,
  keys: { providerRef?: string | null; providerPaymentId?: string | null; provider?: string },
): Promise<SaleRow | null> {
  const provider = keys.provider ?? 'razorpay';
  if (typeof keys.providerPaymentId === 'string' && keys.providerPaymentId.trim() !== '') {
    const [byPayment] = await db
      .select()
      .from(sales)
      .where(and(eq(sales.provider, provider), eq(sales.providerPaymentId, keys.providerPaymentId)))
      .limit(1);
    if (byPayment) return byPayment;
  }
  if (typeof keys.providerRef === 'string' && keys.providerRef.trim() !== '') {
    const [byRef] = await db
      .select()
      .from(sales)
      .where(and(eq(sales.provider, provider), eq(sales.providerRef, keys.providerRef)))
      .limit(1);
    if (byRef) return byRef;
  }
  return null;
}

export async function updateSale(
  tx: Handle,
  rawProjectId: string,
  saleId: string,
  patch: Partial<Pick<SaleRow, 'state' | 'refundedMinor' | 'updatedAt'>>,
): Promise<SaleRow> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await tx
    .update(sales)
    .set({ ...patch, updatedAt: patch.updatedAt ?? new Date() })
    .where(and(eq(sales.projectId, projectId), eq(sales.saleId, saleId)))
    .returning();
  if (!row) throw new CommerceError('NOT_FOUND', 'That sale was not found.');
  return row;
}

export async function listSales(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number; cursor?: string; state?: SaleRow['state'] } = {},
): Promise<{ items: SaleRow[]; nextCursor: string | null }> {
  const projectId = scope(rawProjectId).projectId;
  const limit = normalizeLimit(options.limit);
  const conditions = [eq(sales.projectId, projectId)];
  if (options.state) conditions.push(eq(sales.state, options.state));
  if (options.cursor) {
    const c = decodeCursor(options.cursor);
    conditions.push(
      or(lt(sales.createdAt, c.at), and(eq(sales.createdAt, c.at), lt(sales.saleId, c.id)))!,
    );
  }
  const rows = await db
    .select()
    .from(sales)
    .where(and(...conditions))
    .orderBy(desc(sales.createdAt), desc(sales.saleId))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page,
    nextCursor: rows.length > limit && last ? encodeCursor(last.createdAt, last.saleId) : null,
  };
}

/* -------------------------------------------------------------------------- *
 * Deliveries.
 * -------------------------------------------------------------------------- */

export async function createDelivery(
  tx: Handle,
  input: {
    projectId: string;
    saleId: string;
    mediaId: string;
    expiresAt: Date;
    maxDownloads?: number;
    downloadCount?: number;
    state: DeliveryRow['state'];
    issuedAt: Date;
    lastDownloadAt?: Date | null;
  },
): Promise<DeliveryRow> {
  const projectId = scope(input.projectId).projectId;
  const [row] = await tx
    .insert(deliveries)
    .values({
      projectId,
      saleId: requireUuid(input.saleId, 'saleId'),
      mediaId: requireUuid(input.mediaId, 'mediaId'),
      expiresAt: input.expiresAt,
      maxDownloads: input.maxDownloads ?? 5,
      downloadCount: input.downloadCount ?? 0,
      state: input.state,
      issuedAt: input.issuedAt,
      lastDownloadAt: input.lastDownloadAt ?? null,
    })
    .returning();
  if (!row) throw new CommerceError('INVALID_INPUT', 'The delivery was not stored.');
  return row;
}

export async function getDelivery(
  db: Handle,
  rawProjectId: string,
  deliveryId: string,
): Promise<DeliveryRow> {
  const projectId = scope(rawProjectId).projectId;
  if (!UUID_RE.test(deliveryId)) throw new CommerceError('NOT_FOUND', 'That delivery was not found.');
  const [row] = await db
    .select()
    .from(deliveries)
    .where(and(eq(deliveries.projectId, projectId), eq(deliveries.deliveryId, deliveryId)))
    .limit(1);
  if (!row) throw new CommerceError('NOT_FOUND', 'That delivery was not found.');
  return row;
}

export async function findDeliveryById(db: Handle, deliveryId: string): Promise<DeliveryRow | null> {
  if (!UUID_RE.test(deliveryId)) return null;
  const [row] = await db
    .select()
    .from(deliveries)
    .where(eq(deliveries.deliveryId, deliveryId))
    .limit(1);
  return row ?? null;
}

export async function findDeliveryBySale(
  db: Handle,
  rawProjectId: string,
  saleId: string,
): Promise<DeliveryRow | null> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await db
    .select()
    .from(deliveries)
    .where(and(eq(deliveries.projectId, projectId), eq(deliveries.saleId, saleId)))
    .limit(1);
  return row ?? null;
}

export async function updateDelivery(
  tx: Handle,
  rawProjectId: string,
  deliveryId: string,
  patch: Partial<Pick<DeliveryRow, 'state' | 'downloadCount' | 'lastDownloadAt'>>,
): Promise<DeliveryRow> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await tx
    .update(deliveries)
    .set(patch)
    .where(and(eq(deliveries.projectId, projectId), eq(deliveries.deliveryId, deliveryId)))
    .returning();
  if (!row) throw new CommerceError('NOT_FOUND', 'That delivery was not found.');
  return row;
}

export async function listDeliveries(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number; cursor?: string; state?: DeliveryRow['state'] } = {},
): Promise<{ items: DeliveryRow[]; nextCursor: string | null }> {
  const projectId = scope(rawProjectId).projectId;
  const limit = normalizeLimit(options.limit);
  const conditions = [eq(deliveries.projectId, projectId)];
  if (options.state) conditions.push(eq(deliveries.state, options.state));
  if (options.cursor) {
    const c = decodeCursor(options.cursor);
    conditions.push(
      or(
        lt(deliveries.issuedAt, c.at),
        and(eq(deliveries.issuedAt, c.at), lt(deliveries.deliveryId, c.id)),
      )!,
    );
  }
  const rows = await db
    .select()
    .from(deliveries)
    .where(and(...conditions))
    .orderBy(desc(deliveries.issuedAt), desc(deliveries.deliveryId))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page,
    nextCursor:
      rows.length > limit && last ? encodeCursor(last.issuedAt, last.deliveryId) : null,
  };
}

/* -------------------------------------------------------------------------- *
 * Refunds.
 * -------------------------------------------------------------------------- */

export type CreateRefundRowInput = {
  projectId: string;
  refundId?: string;
  saleId: string;
  provider: string;
  amountMinor: number;
  reason: string;
  operationKey: string;
  refundRef?: string | null;
  dispatchStartedAt?: Date | null;
  providerRefundId?: string | null;
  state: RefundRow['state'];
  requestedAt: Date;
  completedAt?: Date | null;
  failureCode?: string | null;
  updatedAt: Date;
};

export async function createRefundRow(tx: Handle, input: CreateRefundRowInput): Promise<RefundRow> {
  const projectId = scope(input.projectId).projectId;
  const [row] = await tx
    .insert(refunds)
    .values({
      ...(input.refundId === undefined ? {} : { refundId: requireUuid(input.refundId, 'refundId') }),
      projectId,
      saleId: requireUuid(input.saleId, 'saleId'),
      provider: input.provider,
      amountMinor: input.amountMinor,
      reason: input.reason,
      operationKey: input.operationKey,
      refundRef: input.refundRef ?? null,
      dispatchStartedAt: input.dispatchStartedAt ?? null,
      providerRefundId: input.providerRefundId ?? null,
      state: input.state,
      requestedAt: input.requestedAt,
      completedAt: input.completedAt ?? null,
      failureCode: input.failureCode ?? null,
      updatedAt: input.updatedAt ?? input.requestedAt,
    })
    .returning();
  if (!row) throw new CommerceError('INVALID_INPUT', 'The refund was not stored.');
  return row;
}

export async function getRefund(db: Handle, rawProjectId: string, refundId: string): Promise<RefundRow> {
  const projectId = scope(rawProjectId).projectId;
  if (!UUID_RE.test(refundId)) throw new CommerceError('NOT_FOUND', 'That refund was not found.');
  const [row] = await db
    .select()
    .from(refunds)
    .where(and(eq(refunds.projectId, projectId), eq(refunds.refundId, refundId)))
    .limit(1);
  if (!row) throw new CommerceError('NOT_FOUND', 'That refund was not found.');
  return row;
}

export async function findRefundByProviderRefundId(
  db: Handle,
  provider: string,
  providerRefundId: string,
): Promise<RefundRow | null> {
  if (typeof providerRefundId !== 'string' || providerRefundId.trim() === '') return null;
  const [row] = await db
    .select()
    .from(refunds)
    .where(and(eq(refunds.provider, provider), eq(refunds.providerRefundId, providerRefundId)))
    .limit(1);
  return row ?? null;
}

export async function findUnresolvedRefundForSale(
  db: Handle,
  rawProjectId: string,
  saleId: string,
): Promise<RefundRow | null> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await db
    .select()
    .from(refunds)
    .where(
      and(
        eq(refunds.projectId, projectId),
        eq(refunds.saleId, saleId),
        inArray(refunds.state, ['Requested', 'Dispatching', 'Uncertain', 'Processing']),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function findRefundByOperationKey(
  db: Handle,
  operationKey: string,
): Promise<RefundRow | null> {
  const [row] = await db
    .select()
    .from(refunds)
    .where(eq(refunds.operationKey, operationKey))
    .limit(1);
  return row ?? null;
}

export async function updateRefund(
  tx: Handle,
  rawProjectId: string,
  refundId: string,
  patch: Partial<
    Pick<
      RefundRow,
      'state' | 'refundRef' | 'dispatchStartedAt' | 'providerRefundId' | 'completedAt' | 'failureCode' | 'updatedAt'
    >
  >,
): Promise<RefundRow> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await tx
    .update(refunds)
    .set(patch)
    .where(and(eq(refunds.projectId, projectId), eq(refunds.refundId, refundId)))
    .returning();
  if (!row) throw new CommerceError('NOT_FOUND', 'That refund was not found.');
  return row;
}

/**
 * State-conditional non-terminal refund transition: only rows still in an
 * unresolved state may be updated. Succeeded/Failed are terminal and never
 * overwritten by a late reconcile/manual result. Returns null when no row was
 * updated (already terminal), so callers treat it as a no-op.
 */
export async function updateUnresolvedRefund(
  tx: Handle,
  rawProjectId: string,
  refundId: string,
  patch: Partial<
    Pick<
      RefundRow,
      'state' | 'refundRef' | 'dispatchStartedAt' | 'providerRefundId' | 'completedAt' | 'failureCode' | 'updatedAt'
    >
  >,
  allowedStates: Array<RefundRow['state']> = ['Requested', 'Dispatching', 'Uncertain', 'Processing'],
): Promise<RefundRow | null> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await tx
    .update(refunds)
    .set(patch)
    .where(
      and(
        eq(refunds.projectId, projectId),
        eq(refunds.refundId, refundId),
        inArray(refunds.state, allowedStates),
      ),
    )
    .returning();
  return row ?? null;
}

export async function listRefunds(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number; cursor?: string; state?: RefundRow['state'] } = {},
): Promise<{ items: RefundRow[]; nextCursor: string | null }> {
  const projectId = scope(rawProjectId).projectId;
  const limit = normalizeLimit(options.limit);
  const conditions = [eq(refunds.projectId, projectId)];
  if (options.state) conditions.push(eq(refunds.state, options.state));
  if (options.cursor) {
    const c = decodeCursor(options.cursor);
    conditions.push(
      or(
        lt(refunds.requestedAt, c.at),
        and(eq(refunds.requestedAt, c.at), lt(refunds.refundId, c.id)),
      )!,
    );
  }
  const rows = await db
    .select()
    .from(refunds)
    .where(and(...conditions))
    .orderBy(desc(refunds.requestedAt), desc(refunds.refundId))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page,
    nextCursor:
      rows.length > limit && last ? encodeCursor(last.requestedAt, last.refundId) : null,
  };
}

/* -------------------------------------------------------------------------- *
 * Commission imports.
 * -------------------------------------------------------------------------- */

export async function insertCommissionImport(
  tx: Handle,
  input: {
    projectId: string;
    offerId: string;
    source: CommissionImportRow['source'];
    status: CommissionImportRow['status'];
    amountMinor: number;
    currency: string;
    periodStart?: Date | null;
    periodEnd?: Date | null;
    rowRef: string;
    importedAt: Date;
  },
): Promise<CommissionImportRow | null> {
  const projectId = scope(input.projectId).projectId;
  const [row] = await tx
    .insert(commissionImports)
    .values({
      projectId,
      offerId: requireUuid(input.offerId, 'offerId'),
      source: input.source,
      status: input.status,
      amountMinor: input.amountMinor,
      currency: input.currency,
      periodStart: input.periodStart ?? null,
      periodEnd: input.periodEnd ?? null,
      rowRef: input.rowRef,
      importedAt: input.importedAt,
    })
    .onConflictDoNothing({ target: [commissionImports.projectId, commissionImports.rowRef] })
    .returning();
  return row ?? null;
}

export async function listCommissionImports(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number; cursor?: string } = {},
): Promise<{ items: CommissionImportRow[]; nextCursor: string | null }> {
  const projectId = scope(rawProjectId).projectId;
  const limit = normalizeLimit(options.limit);
  const conditions = [eq(commissionImports.projectId, projectId)];
  if (options.cursor) {
    const c = decodeCursor(options.cursor);
    conditions.push(
      or(
        lt(commissionImports.importedAt, c.at),
        and(eq(commissionImports.importedAt, c.at), lt(commissionImports.importId, c.id)),
      )!,
    );
  }
  const rows = await db
    .select()
    .from(commissionImports)
    .where(and(...conditions))
    .orderBy(desc(commissionImports.importedAt), desc(commissionImports.importId))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page,
    nextCursor:
      rows.length > limit && last ? encodeCursor(last.importedAt, last.importId) : null,
  };
}

/* -------------------------------------------------------------------------- *
 * Content deals.
 * -------------------------------------------------------------------------- */

export type CreateContentDealRowInput = {
  projectId: string;
  offerId: string;
  clientRef: string;
  title: string;
  deliverables: ContentDealRow['deliverables'];
  amountMinor: number;
  currency: string;
  state: ContentDealRow['state'];
  ownerConfirmedPayment?: boolean;
  ownerConfirmedAt?: Date | null;
  at?: Date;
};

export async function createContentDealRow(
  tx: Handle,
  input: CreateContentDealRowInput,
): Promise<ContentDealRow> {
  const projectId = scope(input.projectId).projectId;
  const at = input.at ?? new Date();
  const [row] = await tx
    .insert(contentDeals)
    .values({
      projectId,
      offerId: requireUuid(input.offerId, 'offerId'),
      clientRef: input.clientRef,
      title: input.title,
      deliverables: input.deliverables,
      amountMinor: input.amountMinor,
      currency: input.currency,
      state: input.state,
      ownerConfirmedPayment: input.ownerConfirmedPayment ?? false,
      ownerConfirmedAt: input.ownerConfirmedAt ?? null,
      createdAt: at,
      updatedAt: at,
    })
    .returning();
  if (!row) throw new CommerceError('INVALID_INPUT', 'The content deal was not stored.');
  return row;
}

export async function getContentDeal(
  db: Handle,
  rawProjectId: string,
  dealId: string,
): Promise<ContentDealRow> {
  const projectId = scope(rawProjectId).projectId;
  if (!UUID_RE.test(dealId)) throw new CommerceError('NOT_FOUND', 'That content deal was not found.');
  const [row] = await db
    .select()
    .from(contentDeals)
    .where(and(eq(contentDeals.projectId, projectId), eq(contentDeals.dealId, dealId)))
    .limit(1);
  if (!row) throw new CommerceError('NOT_FOUND', 'That content deal was not found.');
  return row;
}

export async function updateContentDeal(
  tx: Handle,
  rawProjectId: string,
  dealId: string,
  patch: Partial<
    Pick<
      ContentDealRow,
      'deliverables' | 'state' | 'ownerConfirmedPayment' | 'ownerConfirmedAt' | 'updatedAt'
    >
  >,
): Promise<ContentDealRow> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await tx
    .update(contentDeals)
    .set({ ...patch, updatedAt: patch.updatedAt ?? new Date() })
    .where(and(eq(contentDeals.projectId, projectId), eq(contentDeals.dealId, dealId)))
    .returning();
  if (!row) throw new CommerceError('NOT_FOUND', 'That content deal was not found.');
  return row;
}

export async function listContentDeals(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number; cursor?: string } = {},
): Promise<{ items: ContentDealRow[]; nextCursor: string | null }> {
  const projectId = scope(rawProjectId).projectId;
  const limit = normalizeLimit(options.limit);
  const conditions = [eq(contentDeals.projectId, projectId)];
  if (options.cursor) {
    const c = decodeCursor(options.cursor);
    conditions.push(
      or(
        lt(contentDeals.updatedAt, c.at),
        and(eq(contentDeals.updatedAt, c.at), lt(contentDeals.dealId, c.id)),
      )!,
    );
  }
  const rows = await db
    .select()
    .from(contentDeals)
    .where(and(...conditions))
    .orderBy(desc(contentDeals.updatedAt), desc(contentDeals.dealId))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page,
    nextCursor:
      rows.length > limit && last ? encodeCursor(last.updatedAt, last.dealId) : null,
  };
}

/* -------------------------------------------------------------------------- *
 * Retention policies and data requests.
 * -------------------------------------------------------------------------- */

export async function saveRetentionPolicy(
  tx: Handle,
  rawProjectId: string,
  input: {
    dataType: RetentionPolicyRow['dataType'];
    retentionDays: number;
    action: RetentionPolicyRow['action'];
    at?: Date;
  },
): Promise<RetentionPolicyRow> {
  const projectId = scope(rawProjectId).projectId;
  const at = input.at ?? new Date();
  await tx
    .update(retentionPolicies)
    .set({ active: false, updatedAt: at })
    .where(
      and(
        eq(retentionPolicies.projectId, projectId),
        eq(retentionPolicies.dataType, input.dataType),
        eq(retentionPolicies.active, true),
      ),
    );
  const [row] = await tx
    .insert(retentionPolicies)
    .values({
      projectId,
      dataType: input.dataType,
      retentionDays: input.retentionDays,
      action: input.action,
      active: true,
      updatedAt: at,
    })
    .returning();
  if (!row) throw new CommerceError('INVALID_INPUT', 'The retention policy was not stored.');
  return row;
}

export async function insertRetentionPolicyRow(
  tx: Handle,
  input: {
    projectId: string;
    dataType: RetentionPolicyRow['dataType'];
    retentionDays: number;
    action: RetentionPolicyRow['action'];
    active?: boolean;
    at?: Date;
  },
): Promise<RetentionPolicyRow> {
  const projectId = scope(input.projectId).projectId;
  const [row] = await tx
    .insert(retentionPolicies)
    .values({
      projectId,
      dataType: input.dataType,
      retentionDays: input.retentionDays,
      action: input.action,
      active: input.active ?? true,
      updatedAt: input.at ?? new Date(),
    })
    .returning();
  if (!row) throw new CommerceError('INVALID_INPUT', 'The retention policy was not stored.');
  return row;
}

export async function getActiveRetentionPolicy(
  db: Handle,
  rawProjectId: string,
  dataType: RetentionPolicyRow['dataType'],
): Promise<RetentionPolicyRow | null> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await db
    .select()
    .from(retentionPolicies)
    .where(
      and(
        eq(retentionPolicies.projectId, projectId),
        eq(retentionPolicies.dataType, dataType),
        eq(retentionPolicies.active, true),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function listRetentionPolicies(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number; cursor?: string } = {},
): Promise<{ items: RetentionPolicyRow[]; nextCursor: string | null }> {
  const projectId = scope(rawProjectId).projectId;
  const limit = normalizeLimit(options.limit);
  const conditions = [eq(retentionPolicies.projectId, projectId)];
  if (options.cursor) {
    const c = decodeCursor(options.cursor);
    conditions.push(
      or(
        lt(retentionPolicies.updatedAt, c.at),
        and(eq(retentionPolicies.updatedAt, c.at), lt(retentionPolicies.policyId, c.id)),
      )!,
    );
  }
  const rows = await db
    .select()
    .from(retentionPolicies)
    .where(and(...conditions))
    .orderBy(desc(retentionPolicies.updatedAt), desc(retentionPolicies.policyId))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page,
    nextCursor:
      rows.length > limit && last ? encodeCursor(last.updatedAt, last.policyId) : null,
  };
}

export async function createDataRequest(
  tx: Handle,
  input: {
    projectId: string;
    kind: DataRequestRow['kind'];
    subjectRef: string;
    format?: DataRequestRow['format'];
    state?: DataRequestRow['state'];
    at?: Date;
  },
): Promise<DataRequestRow> {
  const projectId = scope(input.projectId).projectId;
  const at = input.at ?? new Date();
  const [row] = await tx
    .insert(dataRequests)
    .values({
      projectId,
      kind: input.kind,
      subjectRef: requireNonBlank(input.subjectRef, 'subjectRef', 500),
      format: input.format ?? null,
      state: input.state ?? 'Requested',
      requestedAt: at,
      updatedAt: at,
    })
    .returning();
  if (!row) throw new CommerceError('INVALID_INPUT', 'The data request was not stored.');
  return row;
}

export async function getDataRequest(
  db: Handle,
  rawProjectId: string,
  requestId: string,
): Promise<DataRequestRow> {
  const projectId = scope(rawProjectId).projectId;
  if (!UUID_RE.test(requestId)) throw new CommerceError('NOT_FOUND', 'That request was not found.');
  const [row] = await db
    .select()
    .from(dataRequests)
    .where(and(eq(dataRequests.projectId, projectId), eq(dataRequests.requestId, requestId)))
    .limit(1);
  if (!row) throw new CommerceError('NOT_FOUND', 'That request was not found.');
  return row;
}

export async function updateDataRequest(
  tx: Handle,
  rawProjectId: string,
  requestId: string,
  patch: Partial<
    Pick<
      DataRequestRow,
      'state' | 'resultRef' | 'completedAt' | 'errorCode' | 'updatedAt'
    >
  >,
): Promise<DataRequestRow> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await tx
    .update(dataRequests)
    .set({ ...patch, updatedAt: patch.updatedAt ?? new Date() })
    .where(and(eq(dataRequests.projectId, projectId), eq(dataRequests.requestId, requestId)))
    .returning();
  if (!row) throw new CommerceError('NOT_FOUND', 'That request was not found.');
  return row;
}

export async function listDataRequests(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number; cursor?: string } = {},
): Promise<{ items: DataRequestRow[]; nextCursor: string | null }> {
  const projectId = scope(rawProjectId).projectId;
  const limit = normalizeLimit(options.limit);
  const conditions = [eq(dataRequests.projectId, projectId)];
  if (options.cursor) {
    const c = decodeCursor(options.cursor);
    conditions.push(
      or(
        lt(dataRequests.requestedAt, c.at),
        and(eq(dataRequests.requestedAt, c.at), lt(dataRequests.requestId, c.id)),
      )!,
    );
  }
  const rows = await db
    .select()
    .from(dataRequests)
    .where(and(...conditions))
    .orderBy(desc(dataRequests.requestedAt), desc(dataRequests.requestId))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page,
    nextCursor:
      rows.length > limit && last ? encodeCursor(last.requestedAt, last.requestId) : null,
  };
}

/* -------------------------------------------------------------------------- *
 * Webhook events and outbox.
 * -------------------------------------------------------------------------- */

export async function insertWebhookEventIfNew(
  tx: Handle,
  input: {
    projectId: string;
    providerEventId: string;
    eventType: string;
    receivedAt: Date;
  },
): Promise<CommerceWebhookEventRow | null> {
  const projectId = scope(input.projectId).projectId;
  const [row] = await tx
    .insert(webhookEvents)
    .values({
      projectId,
      providerEventId: input.providerEventId,
      eventType: input.eventType,
      receivedAt: input.receivedAt,
    })
    .onConflictDoNothing({ target: [webhookEvents.projectId, webhookEvents.providerEventId] })
    .returning();
  return row ?? null;
}

export async function listWebhookEvents(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number; cursor?: string } = {},
): Promise<{ items: CommerceWebhookEventRow[]; nextCursor: string | null }> {
  const projectId = scope(rawProjectId).projectId;
  const limit = normalizeLimit(options.limit);
  const conditions = [eq(webhookEvents.projectId, projectId)];
  if (options.cursor) {
    const c = decodeCursor(options.cursor);
    conditions.push(
      or(
        lt(webhookEvents.receivedAt, c.at),
        and(eq(webhookEvents.receivedAt, c.at), lt(webhookEvents.eventId, c.id)),
      )!,
    );
  }
  const rows = await db
    .select()
    .from(webhookEvents)
    .where(and(...conditions))
    .orderBy(desc(webhookEvents.receivedAt), desc(webhookEvents.eventId))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page,
    nextCursor:
      rows.length > limit && last ? encodeCursor(last.receivedAt, last.eventId) : null,
  };
}

export type InsertOutboxInput = {
  factId: string;
  projectId: string;
  kind: 'click' | 'sale';
  occurredAt: Date;
  payload: Record<string, unknown>;
  nextAttemptAt: Date;
  createdAt: Date;
};

export async function insertOutboxFactIfNew(
  tx: Handle,
  input: InsertOutboxInput,
): Promise<FactOutboxRow | null> {
  const projectId = scope(input.projectId).projectId;
  const [row] = await tx
    .insert(factOutbox)
    .values({
      factId: input.factId,
      projectId,
      kind: input.kind,
      occurredAt: input.occurredAt,
      payload: input.payload,
      state: 'Pending',
      attempts: 0,
      nextAttemptAt: input.nextAttemptAt,
      sentAt: null,
      createdAt: input.createdAt,
    })
    .onConflictDoNothing({ target: factOutbox.factId })
    .returning();
  return row ?? null;
}

export async function listDueOutboxFacts(
  db: Handle,
  options: { now: Date; limit?: number },
): Promise<FactOutboxRow[]> {
  const limit = Math.min(200, Math.max(1, Math.trunc(options.limit ?? 200)));
  return db
    .select()
    .from(factOutbox)
    .where(and(eq(factOutbox.state, 'Pending'), lte(factOutbox.nextAttemptAt, options.now)))
    .orderBy(asc(factOutbox.nextAttemptAt), asc(factOutbox.factId))
    .limit(limit);
}

export async function listOutboxFacts(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number; state?: FactOutboxRow['state'] } = {},
): Promise<FactOutboxRow[]> {
  const projectId = scope(rawProjectId).projectId;
  const limit = normalizeLimit(options.limit);
  const conditions = [eq(factOutbox.projectId, projectId)];
  if (options.state) conditions.push(eq(factOutbox.state, options.state));
  return db
    .select()
    .from(factOutbox)
    .where(and(...conditions))
    .orderBy(desc(factOutbox.createdAt), desc(factOutbox.factId))
    .limit(limit);
}

export async function markOutboxSent(tx: Handle, factId: string, at: Date): Promise<void> {
  await tx
    .update(factOutbox)
    .set({ state: 'Sent', sentAt: at })
    .where(and(eq(factOutbox.factId, factId), eq(factOutbox.state, 'Pending')));
}

export async function markOutboxFailed(
  tx: Handle,
  factId: string,
  input: { attempts: number; nextAttemptAt: Date },
): Promise<void> {
  await tx
    .update(factOutbox)
    .set({ attempts: input.attempts, nextAttemptAt: input.nextAttemptAt })
    .where(and(eq(factOutbox.factId, factId), eq(factOutbox.state, 'Pending')));
}

export async function countOutbox(db: Handle, rawProjectId: string): Promise<{ pending: number; failed: number }> {
  const projectId = scope(rawProjectId).projectId;
  const rows = await db
    .select({ state: factOutbox.state, attempts: factOutbox.attempts })
    .from(factOutbox)
    .where(eq(factOutbox.projectId, projectId));
  let pending = 0;
  let failed = 0;
  for (const row of rows) {
    if (row.state === 'Pending') {
      pending += 1;
      if (row.attempts >= 1) failed += 1;
    }
  }
  return { pending, failed };
}

/** Used by refund reconciliation queries without leaking across projects. */
export async function selectRefundsForReconcile(
  db: Handle,
  options: { now: Date; staleCutoff: Date; limit?: number },
): Promise<RefundRow[]> {
  const limit = Math.min(100, Math.max(1, Math.trunc(options.limit ?? 100)));
  return db
    .select()
    .from(refunds)
    .where(
      or(
        and(eq(refunds.state, 'Requested'), isNull(refunds.dispatchStartedAt), lte(refunds.updatedAt, options.staleCutoff)),
        and(eq(refunds.state, 'Dispatching'), lte(refunds.dispatchStartedAt, options.staleCutoff)),
        and(eq(refunds.state, 'Uncertain'), lte(refunds.updatedAt, options.staleCutoff)),
        and(eq(refunds.state, 'Processing'), lte(refunds.updatedAt, options.staleCutoff)),
      ),
    )
    .orderBy(asc(refunds.updatedAt), asc(refunds.refundId))
    .limit(limit);
}

export async function selectStaleRequestedRefunds(
  db: Handle,
  options: { staleCutoff: Date; limit?: number },
): Promise<RefundRow[]> {
  const limit = Math.min(100, Math.max(1, Math.trunc(options.limit ?? 100)));
  return db
    .select()
    .from(refunds)
    .where(
      and(
        eq(refunds.state, 'Requested'),
        isNull(refunds.dispatchStartedAt),
        lte(refunds.updatedAt, options.staleCutoff),
      ),
    )
    .orderBy(asc(refunds.updatedAt), asc(refunds.refundId))
    .limit(limit);
}

export async function countCheckoutsByState(
  db: Handle,
  rawProjectId: string,
): Promise<Record<'Pending' | 'Confirmed' | 'Expired', number>> {
  const projectId = scope(rawProjectId).projectId;
  const rows = await db
    .select({ state: checkouts.state })
    .from(checkouts)
    .where(eq(checkouts.projectId, projectId));
  const counts = { Pending: 0, Confirmed: 0, Expired: 0 };
  for (const row of rows) counts[row.state] += 1;
  return counts;
}

export async function countDeliveriesByState(
  db: Handle,
  rawProjectId: string,
): Promise<Record<CommerceDeliveryState, number>> {
  const projectId = scope(rawProjectId).projectId;
  const rows = await db
    .select({ state: deliveries.state })
    .from(deliveries)
    .where(eq(deliveries.projectId, projectId));
  const counts: Record<CommerceDeliveryState, number> = {
    Issued: 0,
    Downloaded: 0,
    Exhausted: 0,
    Expired: 0,
    Revoked: 0,
  };
  for (const row of rows) counts[row.state] += 1;
  return counts;
}

export async function countRefundsByState(
  db: Handle,
  rawProjectId: string,
): Promise<Record<RefundRow['state'], number>> {
  const projectId = scope(rawProjectId).projectId;
  const rows = await db
    .select({ state: refunds.state })
    .from(refunds)
    .where(eq(refunds.projectId, projectId));
  const counts: Record<RefundRow['state'], number> = {
    Requested: 0,
    Dispatching: 0,
    Uncertain: 0,
    Processing: 0,
    Succeeded: 0,
    Failed: 0,
  };
  for (const row of rows) counts[row.state] += 1;
  return counts;
}

export async function countWebhookEvents(db: Handle, rawProjectId: string): Promise<number> {
  const projectId = scope(rawProjectId).projectId;
  const result = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(webhookEvents)
    .where(eq(webhookEvents.projectId, projectId));
  return result[0]?.count ?? 0;
}
