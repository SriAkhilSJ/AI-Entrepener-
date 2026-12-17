/**
 * The buyer's page: U6 approved listing preview branch with the retained
 * retired-shop buy page fallback so existing shop/e2e tests stay green.
 *
 * U6 preview always shows title, formatted price, what the buyer receives and
 * the real checkout path. Unapproved/edited listings are refused with no
 * purchasable display. No session, no provider call while rendering.
 */

import type { ReactNode } from 'react';
import { openDb } from '../../../db/client';
import { productViewForToken, type ProductView } from '../../../foundation/shop/store';
import { getPublicListingPreview } from '../../../foundation/commerce/listing';
import { CommerceError } from '../../../foundation/commerce/errors';
import { PayButton } from './pay-button';
import { CommercePayButton } from './commerce-pay-button';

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

async function loadU6Preview(token: string) {
  try {
    const db = await openDb();
    return { preview: await getPublicListingPreview(db, token), refused: null as string | null };
  } catch (error) {
    if (error instanceof CommerceError && error.code === 'NOT_FOUND') {
      return { preview: null, refused: null };
    }
    if (error instanceof CommerceError && error.code === 'LISTING_NOT_APPROVED') {
      return {
        preview: null,
        refused: 'This listing is not approved right now. If you were sent here, ask for a fresh link.',
      };
    }
    return { preview: null, refused: null };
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

  const u6 = await loadU6Preview(token);
  if (u6.preview !== null) {
    const p = u6.preview;
    return (
      <div data-testid="u6-buy-page">
        <h1 className="page-title">{p.title}</h1>
        <section className="card" aria-labelledby="u6-product-heading">
          <h2 className="label" id="u6-product-heading">
            What you get
          </h2>
          <p className="headline" data-testid="what-buyer-receives">
            {p.whatBuyerReceives}
          </p>
          <p className="metric" data-testid="price">
            {p.priceFormatted}
          </p>
          <p className="muted">
            Checkout:{' '}
            <a href={p.checkoutPath} data-testid="checkout-path">
              {p.checkoutPath}
            </a>
          </p>
          <div className="actions">
            <CommercePayButton token={token} priceFormatted={p.priceFormatted} />
          </div>
        </section>
        <p className="muted">You pay on the payment provider’s page. Nothing is charged by this site.</p>
      </div>
    );
  }
  if (u6.refused !== null) {
    return (
      <>
        <h1 className="page-title">That product</h1>
        <p className="muted" data-testid="listing-refused">
          {u6.refused}
        </p>
      </>
    );
  }

  // Retired-shop branch, unchanged.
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
