'use client';

import { useState, type ReactNode } from 'react';
import { Button } from '../../ui/button';

/**
 * "Send a new link" (u4-shop, BR2.3, finding 3).
 *
 * A delivered order whose buyer lost the link — expired after 72 hours, or used
 * five times — is not a dead end: the owner taps here and a fresh token is minted
 * beside the old one, good for another 72 hours and five downloads. The old link
 * still refuses, and no second sale or fact is written.
 *
 * The token is in the clear only in this answer, because only its hash is stored.
 */
export function ResendLink({ saleId }: { saleId: string }): ReactNode {
  const [busy, setBusy] = useState(false);
  const [href, setHref] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function resend(): Promise<void> {
    setBusy(true);
    setError(null);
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
      if (!body.ok || typeof body.downloadToken !== 'string' || body.downloadToken === '') {
        setError(body.error?.message ?? 'That did not work. Try again in a moment.');
        setBusy(false);
        return;
      }
      setHref(`/download/${body.downloadToken}`);
    } catch {
      setError('That did not work. Check the connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  if (href !== null) {
    return (
      <a href={href} role="status">
        New link ready
      </a>
    );
  }

  return (
    <>
      <Button onClick={() => void resend()} disabled={busy} aria-busy={busy}>
        {busy ? 'Sending…' : 'Send a new link'}
      </Button>
      {error === null ? null : (
        <p role="alert" className="error-line">
          {error}
        </p>
      )}
    </>
  );
}
