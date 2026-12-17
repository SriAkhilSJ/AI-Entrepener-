'use client';

import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Button } from '../../ui/button';

export type AttentionRow = {
  saleId: string;
  title: string;
  amountPaise: number;
  buyerRef: string;
  paidAt: string;
  state: 'paid' | 'paid_not_delivered';
  /** Why this row is here, in the owner's words — the two states differ. */
  sentence: string;
};

function money(paise: number): string {
  return `Rs ${(paise / 100).toLocaleString('en-IN')}`;
}

/**
 * PAID, NOT DELIVERED, with its one-tap fix (frontend-components:
 * NeedsAttentionList, BR2.2).
 *
 * One row per order, one action each, and the state is per row so delivering one
 * never blocks another. When it works the row is refreshed away and the download
 * link is shown once — the token exists in the clear only in that answer.
 */
export function NeedsAttentionList({ orders }: { orders: AttentionRow[] }): ReactNode {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [links, setLinks] = useState<Record<string, string>>({});

  async function deliver(saleId: string): Promise<void> {
    setBusy(saleId);
    setErrors((current) => {
      const next = { ...current };
      delete next[saleId];
      return next;
    });
    try {
      const response = await fetch('/api/deliver', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ saleId }),
      });
      const body = (await response.json()) as {
        ok: boolean;
        downloadToken?: string | null;
        error?: { message: string };
      };
      if (!body.ok) {
        setErrors((current) => ({ ...current, [saleId]: body.error?.message ?? 'That did not work. Try again.' }));
        setBusy(null);
        return;
      }
      if (typeof body.downloadToken === 'string' && body.downloadToken !== '') {
        setLinks((current) => ({ ...current, [saleId]: `/download/${body.downloadToken}` }));
      }
      router.refresh();
    } catch {
      setErrors((current) => ({ ...current, [saleId]: 'That did not work. Check the connection and try again.' }));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card" aria-labelledby="attention-heading">
      <h2 className="label" id="attention-heading">
        Paid, not delivered
      </h2>
      {orders.length === 0 ? (
        <p className="muted">Nothing is waiting. Every paid order has its file.</p>
      ) : (
        <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {orders.map((order) => (
            <li key={order.saleId} className="stack">
              <p>
                <strong>PAID, NOT DELIVERED</strong> — {order.title}, {money(order.amountPaise)}, {order.buyerRef}
              </p>
              {/* A row can be `paid` (the handover never finished) or
                  `paid_not_delivered` (it was tried and failed); the sentence says which. */}
              <p className="muted">{order.sentence}</p>
              <div className="actions">
                <Button
                  variant="primary"
                  onClick={() => void deliver(order.saleId)}
                  disabled={busy === order.saleId}
                  aria-busy={busy === order.saleId}
                >
                  {busy === order.saleId ? 'Delivering…' : 'Deliver it now'}
                </Button>
              </div>
              {errors[order.saleId] === undefined ? null : (
                <p role="alert" className="error-line">
                  {errors[order.saleId]}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* The delivered link lives here, not inside the row: the refresh that
          follows a delivery removes the row, and a message inside it would leave
          with it — taking the buyer's one-time link with it (u5-face's run of
          this screen exposed it; see code-summary.md). */}
      {Object.keys(links).length === 0 ? null : (
        <div className="stack" data-testid="delivered-links">
          {Object.entries(links).map(([saleId, href]) => (
            <p role="status" key={saleId}>
              Delivered. The buyer’s link is <a href={href}>ready here</a> — send it to them.
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
