'use client';

import { useState, type ReactNode } from 'react';
import { Button } from '../../../ui/button';

/** U6 public pay action: posts to /api/buy/<token>/checkout and goes to the provider URL. */
export function CommercePayButton({
  token,
  priceFormatted,
}: {
  token: string;
  priceFormatted: string;
}): ReactNode {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pay(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/buy/${encodeURIComponent(token)}/checkout`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      const body = (await response.json()) as {
        ok: boolean;
        checkoutUrl?: string;
        error?: { message?: string };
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
      <Button
        variant="primary"
        onClick={pay}
        disabled={busy}
        aria-busy={busy}
        data-testid="pay-button"
      >
        {busy ? 'Opening the payment page…' : `Pay ${priceFormatted}`}
      </Button>
      {error === null ? null : (
        <p role="alert" className="error-line">
          {error}
        </p>
      )}
    </>
  );
}
