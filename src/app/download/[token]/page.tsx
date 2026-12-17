/**
 * The buyer's download page (u4-shop, functional-spec §6).
 *
 * Server-rendered after the provider's confirmation. It shows the product title,
 * the order reference and one download button — and **nothing about the buyer**,
 * which is BR3.3 made visible: no email, no phone number, no card anything.
 *
 * The four checks run here too, so a link that has expired says so plainly
 * instead of failing at the button.
 */

import type { ReactNode } from 'react';
import { openDb } from '../../../db/client';
import { DELIVERY_SENTENCES, checkDelivery, type DeliveryCheck } from '../../../foundation/shop/delivery';

export const dynamic = 'force-dynamic';

async function loadCheck(token: string): Promise<DeliveryCheck | null> {
  try {
    const db = await openDb();
    const result = await checkDelivery(db, { token, now: new Date() });
    return result.ok ? result.value : null;
  } catch {
    return null;
  }
}

export default async function DownloadPage({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<ReactNode> {
  const { token } = await params;
  const checked = await loadCheck(token);

  if (checked === null) {
    return (
      <>
        <h1 className="page-title">Your download</h1>
        <p className="muted">The link could not be checked just now. Reload to try again.</p>
      </>
    );
  }

  if (!checked.ok) {
    return (
      <>
        <h1 className="page-title">Your download</h1>
        <p role="alert" className="card">
          {checked.sentence}
        </p>
        <p className="muted">
          A link is good for 72 hours and five downloads. To get a fresh one, ask the seller — they can send it
          from their Sales screen in one tap.
        </p>
      </>
    );
  }

  const remaining = Math.max(0, checked.delivery.maxDownloads - checked.delivery.downloads);

  return (
    <>
      <h1 className="page-title">{checked.title}</h1>

      <section className="card" aria-labelledby="order-heading">
        <h2 className="label" id="order-heading">
          Your order
        </h2>
        <p>
          Order <strong data-testid="order-ref">{checked.orderRef}</strong>
        </p>
        <p className="muted">
          The link works for 72 hours, and for five downloads. It has been used {checked.delivery.downloads}{' '}
          {checked.delivery.downloads === 1 ? 'time' : 'times'}.
        </p>
        <div className="actions">
          <a className="btn btn--primary" href={`/api/download/${token}`} download>
            Download the PDF
          </a>
        </div>
        <p className="muted" aria-live="polite">
          {remaining === 0 ? DELIVERY_SENTENCES.used : `${remaining} of ${checked.delivery.maxDownloads} downloads left.`}
        </p>
      </section>

      <p className="muted">If the button fails, reload this page and try once more before asking for a new link.</p>
    </>
  );
}
