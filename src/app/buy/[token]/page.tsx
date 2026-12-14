/**
 * The buyer's page (u4-shop, frontend-components: BuyPage).
 *
 * Server-rendered from one row: the product and its price, and one pay action.
 * It holds no session, shows nothing about the buyer, and makes no provider call
 * while rendering — the payment page is the provider's, and this page only asks
 * for it when the buyer taps.
 *
 * `?paid=1` is the address the provider returns the buyer to. It says the truth:
 * the page is waiting for the provider's confirmation, which arrives by webhook.
 */

import type { ReactNode } from 'react';
import { openDb } from '../../../db/client';
import { productViewForToken, type ProductView } from '../../../foundation/shop/store';
import { PayButton } from './pay-button';

export const dynamic = 'force-dynamic';

const FORMAT_LABEL: Record<string, string> = {
  pdf_guide: 'PDF guide',
  ebook: 'Ebook',
  prompt_pack: 'Prompt pack',
  course: 'Course',
};

function money(paise: number): string {
  return `Rs ${(paise / 100).toLocaleString('en-IN')}`;
}

async function loadView(token: string): Promise<ProductView | null> {
  try {
    const db = await openDb();
    const result = await productViewForToken(db, token);
    return result.ok ? result.value : null;
  } catch {
    return null;
  }
}

export default async function BuyPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<ReactNode> {
  const [{ token }, query] = await Promise.all([params, searchParams]);
  const view = await loadView(token);
  const waiting = query.paid !== undefined;

  if (view === null) {
    return (
      <>
        <h1 className="page-title">That product</h1>
        <p className="muted">This product isn’t on sale right now. If you were sent here, ask for a fresh link.</p>
      </>
    );
  }

  const { product, whatYouGet } = view;

  return (
    <>
      <h1 className="page-title">{product.title}</h1>

      {waiting ? (
        <p role="status" className="card">
          Waiting for the provider to confirm your payment. This page does not mark anything paid — the confirmation
          arrives on its own, and the download link is made the moment it does.
        </p>
      ) : null}

      <section className="card" aria-labelledby="product-heading">
        <h2 className="label" id="product-heading">
          What you get
        </h2>
        <p className="headline">{whatYouGet === '' ? product.title : whatYouGet}</p>
        <p className="row">
          <span className="chip">{FORMAT_LABEL[product.format] ?? product.format}</span>
          <span>{product.fileBytes === null ? '' : 'A PDF, ready to download'}</span>
        </p>
        <p className="metric" data-testid="price">
          {money(product.pricePaise)}
        </p>
        <p className="muted">Delivered instantly. 72-hour download link, five downloads.</p>
        <div className="actions">
          <PayButton token={token} pricePaise={product.pricePaise} />
        </div>
      </section>

      <p className="muted">You pay on the payment provider’s page. Nothing is charged by this site.</p>
    </>
  );
}
