/**
 * The Sales screen (u4-shop, functional-spec §8, frontend-components).
 *
 * Three tables and one rule: **no screen computes its own total**. The figure at
 * the top is u1's folded money (`moneySummary`), the same fold the dashboard
 * reads, so the two cannot disagree (BR4.1).
 *
 * The attention list is first in the DOM whether or not it has rows, and
 * click-outs sit apart from sales under a heading that says what they are.
 *
 * Before reading, this screen runs the one retry a sale can need: every
 * `delivered` sale whose delivery fact never landed gets it written now, so the
 * fold is whole by the time the number is drawn (performance-design §4).
 */

import type { ReactNode } from 'react';
import { openDb } from '../../db/client';
import { moneySummary } from '../../foundation/facts/fold';
import { retryPendingFacts } from '../../foundation/shop/delivery';
import { reconcilePayments } from '../../foundation/shop/webhooks';
import {
  listUnappliedOrphans,
  refundedTotal,
  salesOverview,
  type SalesOverview,
} from '../../foundation/shop/store';
import { logger } from '../../shared/logger';
import { EmptyState } from '../../ui/empty';
import { ResendLink } from './resend-link';
import { NeedsAttentionList, type AttentionRow } from './needs-attention';

export const dynamic = 'force-dynamic';

function money(paise: number): string {
  return `Rs ${(paise / 100).toLocaleString('en-IN')}`;
}

export type OrphanRow = {
  orphanId: string;
  kind: 'payment' | 'refund';
  providerRef: string;
  sentence: string;
  at: string;
};

type PageData = {
  overview: SalesOverview;
  orphans: OrphanRow[];
  weekPaise: number;
  lifetimePaise: number;
  salesCount: number;
  refundedCount: number;
  refundedPaise: number;
  clicks: number;
};

async function readPage(): Promise<PageData | null> {
  try {
    const db = await openDb();
    const now = new Date();

    // The two things a read pass owes this unit, on the one screen that reads it:
    // a fact that never landed, and a payment whose webhook never came. Both are
    // bounded and idempotent, so a page load costs at most one read.
    await retryPendingFacts(db, now);
    const reconciled = await reconcilePayments(db, { now });
    if (!reconciled.ok) {
      // A provider that cannot be reached is one log line; the screen still reads.
      logger.warn('shop.reconcile.skipped', { code: reconciled.error.code });
    }

    const [overview, summary, refunds, orphans] = await Promise.all([
      salesOverview(db),
      moneySummary(db, { now }),
      refundedTotal(db),
      listUnappliedOrphans(db),
    ]);
    if (!overview.ok || !summary.ok || !refunds.ok || !orphans.ok) return null;

    return {
      overview: overview.value,
      orphans: orphans.value.map((orphan) => ({
        orphanId: orphan.orphanId,
        kind: orphan.kind,
        providerRef: orphan.providerRef,
        sentence: orphan.sentence,
        at: orphan.at.toISOString(),
      })),
      weekPaise: summary.value.week,
      lifetimePaise: summary.value.lifetime,
      salesCount: summary.value.salesCount,
      refundedCount: summary.value.refundedCount,
      refundedPaise: refunds.value.amountPaise,
      clicks: overview.value.clickOuts.length,
    };
  } catch {
    return null;
  }
}

export default async function SalesPage(): Promise<ReactNode> {
  const data = await readPage();

  if (data === null) {
    return (
      <>
        <h1 className="page-title">Sales</h1>
        <p className="muted">The sales could not be read just now. Reload to try again.</p>
      </>
    );
  }

  const attention: AttentionRow[] = data.overview.attention.map((sale) => ({
    saleId: sale.saleId,
    title: sale.title,
    amountPaise: sale.amountPaise,
    buyerRef: sale.buyerRef,
    paidAt: sale.paidAt.toISOString(),
    state: sale.state === 'paid' ? 'paid' : 'paid_not_delivered',
    // The two states are the same complaint at different depths, and the owner
    // should read which one this is (finding 1).
    sentence:
      sale.state === 'paid'
        ? `Paid on ${sale.paidAt.toISOString().slice(0, 10)} — the handover never finished, so this order has no file yet. Delivering it now sends one.`
        : `Paid on ${sale.paidAt.toISOString().slice(0, 10)}. The money arrived; the file did not. This order does not count as a sale until it is delivered.`,
  }));

  return (
    <>
      <h1 className="page-title">Sales</h1>

      {/* The attention list is first in the DOM, whether or not it has rows
          (performance-design §2, functional-spec §8). */}
      <NeedsAttentionList orders={attention} />

      <section className="card" aria-labelledby="total-heading">
        <h2 className="label" id="total-heading">
          Delivered, this week
        </h2>
        <p className="headline" data-testid="week-total">
          {money(data.weekPaise)}
        </p>
        <p>
          {data.salesCount === 1 ? '1 sale' : `${data.salesCount} sales`} delivered, {money(data.lifetimePaise)} in
          total. This number is the same one the dashboard shows: both read the same facts.
        </p>
        {data.refundedCount === 0 ? null : (
          <p className="muted">
            {data.refundedCount === 1 ? '1 refund' : `${data.refundedCount} refunds`} took {money(data.refundedPaise)}{' '}
            back out of the total. A refunded sale is not a sale.
          </p>
        )}
      </section>

      <section className="card" aria-labelledby="sales-heading">
        <h2 className="label" id="sales-heading">
          Delivered sales
        </h2>
        {data.overview.sales.length === 0 ? (
          <EmptyState>No delivered sale yet. The first one appears here the moment its file is handed over.</EmptyState>
        ) : (
          <table className="stack">
            <thead>
              <tr>
                <th scope="col">Product</th>
                <th scope="col">Amount</th>
                <th scope="col">Buyer</th>
                <th scope="col">Delivered</th>
                <th scope="col">Link</th>
              </tr>
            </thead>
            <tbody>
              {data.overview.sales.map((sale) => (
                <tr key={sale.saleId}>
                  <th scope="row">{sale.title}</th>
                  <td>{money(sale.amountPaise)}</td>
                  <td>{sale.buyerRef}</td>
                  <td>{(sale.deliveredAt ?? sale.paidAt).toISOString().slice(0, 10)}</td>
                  <td>
                    {/* The re-send path: a fresh token beside the old one (finding 3). */}
                    <ResendLink saleId={sale.saleId} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card" aria-labelledby="clicks-heading">
        <h2 className="label" id="clicks-heading">
          Clicks, not sales
        </h2>
        {data.overview.clickOuts.length === 0 ? (
          <EmptyState>No click on a link yet.</EmptyState>
        ) : (
          <>
            <p className="muted">{data.clicks} clicks on a link. A click is attention, never money.</p>
            <table className="stack">
              <thead>
                <tr>
                  <th scope="col">Link</th>
                  <th scope="col">Post</th>
                  <th scope="col">Platform</th>
                  <th scope="col">When</th>
                </tr>
              </thead>
              <tbody>
                {data.overview.clickOuts.map((click) => (
                  <tr key={click.clickOutId}>
                    <th scope="row">/{`go/${click.linkToken}`}</th>
                    <td>{click.postRef ?? '—'}</td>
                    <td>{click.platform ?? '—'}</td>
                    <td>{click.clickedAt.toISOString().slice(0, 10)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      {/* Provider messages this unit could not place. Silent acceptance is not an
          option, and neither is a server log the owner never reads (finding: the
          orphans had no screen). */}
      <section className="card" aria-labelledby="unplaced-heading">
        <h2 className="label" id="unplaced-heading">
          Messages I couldn’t place
        </h2>
        {data.orphans.length === 0 ? (
          <p className="muted">Nothing is waiting. Every provider message was placed.</p>
        ) : (
          <>
            <p className="muted">
              {data.orphans.length === 1 ? 'One message needs you' : `${data.orphans.length} messages need you`}. Each
              one is a payment or a refund this app could not match to an order; check it in the provider’s dashboard.
            </p>
            <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {data.orphans.map((orphan) => (
                <li key={orphan.orphanId}>
                  <p>
                    <strong>{orphan.kind === 'refund' ? 'A refund' : 'A payment'}</strong> — {orphan.sentence}
                  </p>
                  <p className="muted">
                    {orphan.kind} {orphan.providerRef}, seen {orphan.at.slice(0, 10)}.
                  </p>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </>
  );
}
