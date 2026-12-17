'use client';

import { useState, type ReactNode } from 'react';
import { Button } from '../../../ui/button';

function money(paise: number): string {
  return `Rs ${(paise / 100).toLocaleString('en-IN')}`;
}

/**
 * The one pay action (frontend-components: PayButton).
 *
 * A real button, disabled while the order is being made, and one sentence when it
 * cannot be made. On success the browser goes to **the provider's** page: this
 * component cannot mark anything paid, and does not try.
 */
export function PayButton({ token, pricePaise }: { token: string; pricePaise: number }): ReactNode {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pay(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const body = (await response.json()) as {
        ok: boolean;
        checkoutUrl?: string;
        error?: { message: string };
      };
      if (!body.ok || body.checkoutUrl === undefined) {
        setError(body.error?.message ?? 'That did not work. Try again in a moment.');
        setBusy(false);
        return;
      }
      window.location.assign(body.checkoutUrl);
    } catch {
      setError('That did not work. Check the connection and try again.');
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="primary" onClick={pay} disabled={busy} aria-busy={busy}>
        {busy ? 'Opening the payment page…' : `Pay ${money(pricePaise)}`}
      </Button>
      {error === null ? null : (
        <p role="alert" className="error-line">
          {error}
        </p>
      )}
    </>
  );
}
