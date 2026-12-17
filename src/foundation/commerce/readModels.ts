/**
 * U6 additive safe read models for U8 Console. Read-only: uses U6 repository
 * primitives only, writes nothing, and returns minimized DTOs with no buyer PII,
 * no provider raw payloads and no card data.
 */

import { scope } from '../db/tenancy';
import {
  listCommissionImports,
  listContentDeals,
  listDataRequests,
  listDeliveries,
  listListings,
  listRefunds,
  listRetentionPolicies,
  listSales,
} from './repo';

export type PortfolioMoneySummary = {
  available: boolean;
  confirmedRevenueMinor: number;
  confirmedCommissionsMinor: number;
  estimatedCommissionsMinor: number;
  confirmedExpensesMinor: number;
  profitMinor: number;
  roi: number | null;
  source: 'u6';
};

export type ProjectSalesPanel = {
  available: boolean;
  confirmedRevenueMinor: number;
  confirmedCommissionsMinor: number;
  estimatedCommissionsMinor: number;
  confirmedExpensesMinor: number;
  profitMinor: number;
  roi: number | null;
  sales: Array<{
    saleId: string;
    listingId: string;
    amountMinor: number;
    currency: string;
    state: string;
    delivery: {
      state: string;
      expiresAt: string;
      downloadCount: number;
      maxDownloads: number;
    } | null;
  }>;
  listings: Array<{
    listingId: string;
    title: string;
    priceMinor: number;
    currency: string;
    state: string;
    checkoutPath: string;
    whatBuyerReceives: string;
  }>;
  refunds: Array<{
    refundId: string;
    saleId: string;
    amountMinor: number;
    state: string;
    failureCode?: string;
    manualResolveRequired: boolean;
  }>;
  commissionSummary: {
    confirmedMinor: number;
    estimateMinor: number;
    confirmedCount: number;
    estimateCount: number;
    entries: Array<{
      importId: string;
      source: string;
      status: string;
      amountMinor: number;
      currency: string;
      importedAt: string;
    }>;
  };
  contentDeals: Array<{
    dealId: string;
    title: string;
    clientRef: string;
    deliverables: Array<{ name: string; approvalState: 'Approved' | 'Pending' }>;
    state: string;
    paymentConfirmed: boolean;
    paymentConfirmedAt: string | null;
    amountMinor: number;
    currency: string;
  }>;
  retentionPolicies: Array<{
    dataType: string;
    retentionDays: number;
    action: string;
    active: boolean;
    updatedAt: string;
  }>;
  privacyRequests: Array<{
    requestId: string;
    kind: string;
    format: string | null;
    state: string;
    requestedAt: string;
    completedAt: string | null;
    errorCode: string | null;
  }>;
};

export type PortfolioMoneyResult = PortfolioMoneySummary & {
  estimates: { commissionsMinor: number };
};

async function projectMoney(
  db: Parameters<typeof listSales>[0],
  projectId: string,
): Promise<{
  grossRevenueMinor: number;
  refundsMinor: number;
  confirmedCommissionsMinor: number;
  estimatedCommissionsMinor: number;
  hasData: boolean;
}> {
  const sales = await listSales(db, projectId, { limit: 50 });
  const commissions = await listCommissionImports(db, projectId, { limit: 50 });
  let grossRevenueMinor = 0;
  let refundsMinor = 0;
  for (const sale of sales.items) {
    grossRevenueMinor += sale.amountMinor;
    refundsMinor += sale.refundedMinor;
  }
  let confirmedCommissionsMinor = 0;
  let estimatedCommissionsMinor = 0;
  for (const entry of commissions.items) {
    if (entry.status === 'confirmed') confirmedCommissionsMinor += entry.amountMinor;
    else estimatedCommissionsMinor += entry.amountMinor;
  }
  return {
    grossRevenueMinor,
    refundsMinor,
    confirmedCommissionsMinor,
    estimatedCommissionsMinor,
    hasData: sales.items.length > 0 || commissions.items.length > 0,
  };
}

export async function readPortfolioMoneySummary(
  db: Parameters<typeof listSales>[0],
  rawProjectIds: string[],
  _options: { now?: () => Date } = {},
): Promise<PortfolioMoneyResult> {
  const ids = rawProjectIds
    .map((id) => {
      try {
        return String(scope(id).projectId);
      } catch {
        return null;
      }
    })
    .filter((id): id is string => id !== null);
  const perProject = await Promise.all(ids.map((id) => projectMoney(db, id)));
  let gross = 0;
  let refunds = 0;
  let confirmedCommissions = 0;
  let estimatedCommissions = 0;
  let hasData = false;
  for (const item of perProject) {
    gross += item.grossRevenueMinor;
    refunds += item.refundsMinor;
    confirmedCommissions += item.confirmedCommissionsMinor;
    estimatedCommissions += item.estimatedCommissionsMinor;
    if (item.hasData) hasData = true;
  }
  const confirmedExpensesMinor = refunds;
  const profitMinor = gross + confirmedCommissions - confirmedExpensesMinor;
  return {
    available: hasData,
    confirmedRevenueMinor: gross,
    confirmedCommissionsMinor: confirmedCommissions,
    estimatedCommissionsMinor: estimatedCommissions,
    confirmedExpensesMinor,
    profitMinor,
    roi: confirmedExpensesMinor > 0 ? profitMinor / confirmedExpensesMinor : null,
    source: 'u6',
    estimates: { commissionsMinor: estimatedCommissions },
  };
}

export async function readProjectSalesPanel(
  db: Parameters<typeof listSales>[0],
  rawProjectId: string,
  _options: { now?: () => Date } = {},
): Promise<ProjectSalesPanel> {
  const projectId = scope(rawProjectId).projectId;
  const [
    salesPage,
    refundsPage,
    listingsPage,
    deliveriesPage,
    commissionsPage,
    dealsPage,
    policiesPage,
    requestsPage,
  ] = await Promise.all([
    listSales(db, projectId, { limit: 50 }),
    listRefunds(db, projectId, { limit: 50 }),
    listListings(db, projectId, { limit: 50 }),
    listDeliveries(db, projectId, { limit: 50 }),
    listCommissionImports(db, projectId, { limit: 50 }),
    listContentDeals(db, projectId, { limit: 50 }),
    listRetentionPolicies(db, projectId, { limit: 50 }),
    listDataRequests(db, projectId, { limit: 50 }),
  ]);

  const deliveryBySale = new Map(deliveriesPage.items.map((row) => [row.saleId, row]));
  let gross = 0;
  let refundsMinor = 0;
  for (const sale of salesPage.items) {
    gross += sale.amountMinor;
    refundsMinor += sale.refundedMinor;
  }
  let confirmedCommissionsMinor = 0;
  let estimateMinor = 0;
  let confirmedCount = 0;
  let estimateCount = 0;
  const entries = commissionsPage.items.map((row) => {
    if (row.status === 'confirmed') {
      confirmedCommissionsMinor += row.amountMinor;
      confirmedCount += 1;
    } else {
      estimateMinor += row.amountMinor;
      estimateCount += 1;
    }
    return {
      importId: row.importId,
      source: row.source,
      status: row.status,
      amountMinor: row.amountMinor,
      currency: row.currency,
      importedAt: row.importedAt.toISOString(),
    };
  });
  const confirmedExpensesMinor = refundsMinor;
  const profitMinor = gross + confirmedCommissionsMinor - confirmedExpensesMinor;
  const available =
    salesPage.items.length > 0 ||
    refundsPage.items.length > 0 ||
    listingsPage.items.length > 0 ||
    commissionsPage.items.length > 0 ||
    dealsPage.items.length > 0 ||
    policiesPage.items.length > 0 ||
    requestsPage.items.length > 0;

  return {
    available,
    confirmedRevenueMinor: gross,
    confirmedCommissionsMinor,
    estimatedCommissionsMinor: estimateMinor,
    confirmedExpensesMinor,
    profitMinor,
    roi: confirmedExpensesMinor > 0 ? profitMinor / confirmedExpensesMinor : null,
    sales: salesPage.items.map((sale) => {
      const delivery = deliveryBySale.get(sale.saleId);
      return {
        saleId: sale.saleId,
        listingId: sale.listingId,
        amountMinor: sale.amountMinor,
        currency: sale.currency,
        state: sale.state,
        delivery: delivery
          ? {
              state: delivery.state,
              expiresAt: delivery.expiresAt.toISOString(),
              downloadCount: delivery.downloadCount,
              maxDownloads: delivery.maxDownloads,
            }
          : null,
      };
    }),
    listings: listingsPage.items.map((row) => ({
      listingId: row.listingId,
      title: row.title,
      priceMinor: row.priceMinor,
      currency: row.currency,
      state: row.state,
      checkoutPath: row.checkoutPath,
      whatBuyerReceives: row.whatBuyerReceives,
    })),
    refunds: refundsPage.items.map((row) => ({
      refundId: row.refundId,
      saleId: row.saleId,
      amountMinor: row.amountMinor,
      state: row.state,
      ...(row.failureCode ? { failureCode: row.failureCode } : {}),
      manualResolveRequired: row.state === 'Uncertain',
    })),
    commissionSummary: {
      confirmedMinor: confirmedCommissionsMinor,
      estimateMinor,
      confirmedCount,
      estimateCount,
      entries,
    },
    contentDeals: dealsPage.items.map((row) => ({
      dealId: row.dealId,
      title: row.title,
      clientRef: row.clientRef,
      deliverables: Array.isArray(row.deliverables)
        ? row.deliverables.map((d) => ({
            name: d.name,
            approvalState:
              d.approvedAt || d.approvedBy ? ('Approved' as const) : ('Pending' as const),
          }))
        : [],
      state: row.state,
      paymentConfirmed: row.ownerConfirmedPayment,
      paymentConfirmedAt: row.ownerConfirmedAt ? row.ownerConfirmedAt.toISOString() : null,
      amountMinor: row.amountMinor,
      currency: row.currency,
    })),
    retentionPolicies: policiesPage.items.map((row) => ({
      dataType: row.dataType,
      retentionDays: row.retentionDays,
      action: row.action,
      active: row.active,
      updatedAt: row.updatedAt.toISOString(),
    })),
    privacyRequests: requestsPage.items.map((row) => ({
      requestId: row.requestId,
      kind: row.kind,
      format: row.format,
      state: row.state,
      requestedAt: row.requestedAt.toISOString(),
      completedAt: row.completedAt ? row.completedAt.toISOString() : null,
      errorCode: row.errorCode,
    })),
  };
}
