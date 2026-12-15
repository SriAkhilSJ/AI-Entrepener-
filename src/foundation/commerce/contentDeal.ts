/**
 * W6 — Content-creation deal (BR6.8): same-project content_deal offer, non-empty
 * deliverables, approve only when every deliverable is approved, owner-confirmed
 * payment before Paid, Completed after payment; no automated invoice or email.
 */

import type { Db } from '../db/client';
import { transaction } from '../db/client';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import { CommerceError } from './errors';
import {
  appendCommerceAudit,
  createContentDealRow,
  getContentDeal,
  getOffer,
  listContentDeals,
  updateContentDeal,
} from './repo';

export type ContentDealDeliverable = {
  name: string;
  dueAt?: string | null;
  approvedAt?: string | null;
  approvedBy?: string | null;
};

export type ContentDealServiceOptions = { now?: () => Date; logger?: Logger };

function validateDeliverables(raw: unknown): ContentDealDeliverable[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new CommerceError('INVALID_INPUT', 'At least one deliverable is required.', {
      field: 'deliverables',
    });
  }
  return raw.map((entry, index) => {
    const record = entry !== null && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
    const name = typeof record['name'] === 'string' ? record['name'].trim() : '';
    if (name === '') {
      throw new CommerceError('INVALID_INPUT', `deliverables[${index}].name is required.`, {
        field: 'deliverables',
      });
    }
    const out: ContentDealDeliverable = { name };
    if (typeof record['dueAt'] === 'string') out.dueAt = record['dueAt'];
    if (typeof record['approvedAt'] === 'string') out.approvedAt = record['approvedAt'];
    if (typeof record['approvedBy'] === 'string') out.approvedBy = record['approvedBy'];
    return out;
  });
}

function allDeliverablesApproved(deliverables: ContentDealDeliverable[]): boolean {
  return deliverables.every(
    (d) =>
      (typeof d.approvedAt === 'string' && d.approvedAt.trim() !== '') ||
      (typeof d.approvedBy === 'string' && d.approvedBy.trim() !== ''),
  );
}

export async function createContentDealService(
  db: Db,
  input: {
    projectId: string;
    offerId: string;
    clientRef: string;
    title: string;
    deliverables: unknown;
    amountMinor: number;
    currency?: string;
  },
  options: ContentDealServiceOptions = {},
) {
  const now = options.now ?? (() => new Date());
  const logger = options.logger ?? sharedLogger;
  const offer = await getOffer(db, input.projectId, input.offerId);
  if (offer.kind !== 'content_deal') {
    throw new CommerceError('INVALID_INPUT', 'A content deal needs a content_deal offer.', {
      field: 'offerId',
    });
  }
  const clientRef = typeof input.clientRef === 'string' ? input.clientRef.trim() : '';
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (clientRef === '') {
    throw new CommerceError('INVALID_INPUT', 'clientRef is required.', { field: 'clientRef' });
  }
  if (title === '') throw new CommerceError('INVALID_INPUT', 'title is required.', { field: 'title' });
  if (!Number.isInteger(input.amountMinor) || input.amountMinor < 0) {
    throw new CommerceError('INVALID_INPUT', 'amountMinor must be a non-negative integer.', {
      field: 'amountMinor',
    });
  }
  const currency = (input.currency ?? 'INR').trim();
  if (currency === '') {
    throw new CommerceError('INVALID_INPUT', 'currency is required.', { field: 'currency' });
  }
  const deliverables = validateDeliverables(input.deliverables);
  const at = now();
  const row = await transaction(async (tx) => {
    const created = await createContentDealRow(tx, {
      projectId: input.projectId,
      offerId: input.offerId,
      clientRef,
      title,
      deliverables,
      amountMinor: input.amountMinor,
      currency,
      state: 'Draft',
      ownerConfirmedPayment: false,
      ownerConfirmedAt: null,
      at,
    });
    await appendCommerceAudit(tx, {
      projectId: input.projectId,
      actor: 'owner',
      action: 'content_deal.transitioned',
      reasonCode: null,
      subjectKind: 'content_deal',
      subjectId: created.dealId,
      details: { dealId: created.dealId, from: null, to: 'Draft' },
      occurredAt: at,
    });
    return created;
  }, db);
  logger.info('shop.content_deal', {
    projectId: row.projectId,
    dealId: row.dealId,
    state: row.state,
  });
  return row;
}

export async function getContentDealService(db: Db, projectId: string, dealId: string) {
  return getContentDeal(db, projectId, dealId);
}

export async function listContentDealsService(
  db: Db,
  projectId: string,
  options: { limit?: number; cursor?: string } = {},
) {
  return listContentDeals(db, projectId, options);
}

export const createContentDeal = createContentDealService;
export const getContentDealForProject = getContentDealService;
export const listContentDealsForProject = listContentDealsService;

const FORWARD: Record<string, string[]> = {
  Draft: ['Active'],
  Active: ['DeliverablesSubmitted'],
  DeliverablesSubmitted: ['Approved'],
  Approved: ['Paid'],
  Paid: ['Completed'],
  Completed: [],
  Cancelled: [],
};

export async function transitionContentDeal(
  db: Db,
  input: {
    projectId: string;
    dealId: string;
    to: 'Draft' | 'Active' | 'DeliverablesSubmitted' | 'Approved' | 'Paid' | 'Completed' | 'Cancelled';
    deliverables?: unknown;
    ownerConfirmedPayment?: boolean;
  },
  options: ContentDealServiceOptions = {},
) {
  const now = options.now ?? (() => new Date());
  const logger = options.logger ?? sharedLogger;
  const deal = await getContentDeal(db, input.projectId, input.dealId);
  const at = now();
  const invalid = async (message: string): Promise<never> => {
    await appendCommerceAudit(db, {
      projectId: input.projectId,
      actor: 'owner',
      action: 'content_deal.transitioned',
      reasonCode: 'INVALID_STATE_TRANSITION',
      subjectKind: 'content_deal',
      subjectId: deal.dealId,
      details: { dealId: deal.dealId, from: deal.state, to: input.to },
      occurredAt: at,
    });
    throw new CommerceError('INVALID_STATE_TRANSITION', message);
  };
  const allowed =
    input.to === 'Cancelled'
      ? ['Draft', 'Active', 'DeliverablesSubmitted'].includes(deal.state)
      : (FORWARD[deal.state] ?? []).includes(input.to);
  if (!allowed) {
    return invalid(`A deal cannot move from ${deal.state} to ${input.to}.`);
  }
  let deliverables = deal.deliverables;
  if (input.deliverables !== undefined) {
    if (deal.state === 'DeliverablesSubmitted' || deal.state === 'Active') {
      deliverables = validateDeliverables(input.deliverables);
    } else {
      deliverables = validateDeliverables(input.deliverables);
    }
  }
  if (input.to === 'Approved' && !allDeliverablesApproved(deliverables)) {
    return invalid('Every deliverable must be approved before the deal is Approved.');
  }
  let ownerConfirmedPayment = deal.ownerConfirmedPayment;
  let ownerConfirmedAt = deal.ownerConfirmedAt;
  if (input.to === 'Paid') {
    if (input.ownerConfirmedPayment !== true) {
      return invalid('Payment is owner-confirmed only; ownerConfirmedPayment true is required.');
    }
    ownerConfirmedPayment = true;
    ownerConfirmedAt = at;
  }
  if (input.to === 'Completed' && !deal.ownerConfirmedPayment && !ownerConfirmedPayment) {
    return invalid('A deal cannot be Completed before owner-confirmed payment.');
  }
  const updated = await transaction(async (tx) => {
    const row = await updateContentDeal(tx, input.projectId, deal.dealId, {
      deliverables,
      state: input.to,
      ownerConfirmedPayment,
      ownerConfirmedAt,
      updatedAt: at,
    });
    await appendCommerceAudit(tx, {
      projectId: input.projectId,
      actor: 'owner',
      action: 'content_deal.transitioned',
      reasonCode: null,
      subjectKind: 'content_deal',
      subjectId: row.dealId,
      details: { dealId: row.dealId, from: deal.state, to: row.state },
      occurredAt: at,
    });
    return row;
  }, db);
  logger.info('shop.content_deal', {
    projectId: updated.projectId,
    dealId: updated.dealId,
    state: updated.state,
  });
  return updated;
}
