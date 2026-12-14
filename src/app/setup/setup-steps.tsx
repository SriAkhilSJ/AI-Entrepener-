'use client';

import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Button } from '../../ui/button';
import { Field } from '../../ui/field';

/**
 * First run: connect, then choose a niche. No skip — without a connection and a
 * niche there is nothing to approve.
 *
 * The connection belongs to u2 (`connect()`, `getAccountState()` in C13), so
 * until that unit registers itself this step reports the truthful state: not
 * connected, and publishing arrives with the next unit.
 */
export function SetupSteps(): ReactNode {
  const router = useRouter();
  const [niche, setNiche] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function saveNiche(): Promise<void> {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const response = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'setNiche', niche }),
      });
      const payload = (await response.json()) as { ok: boolean; error?: { message: string } };
      if (!response.ok || !payload.ok) {
        setError(payload.error?.message ?? 'That did not work. Try again.');
        return;
      }
      setNote('Saved. It applies from the next run.');
      router.refresh();
    } catch {
      setError('The app could not be reached. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <section className="card">
        <h2 className="label">Step 1 of 2 — Connect Instagram</h2>
        <p>The AI posts from this account.</p>
        <p className="muted">Status: NOT CONNECTED</p>
        <Button variant="outline" disabled>
          Connect Instagram
        </Button>
        <p className="muted" style={{ marginTop: 8 }}>
          Publishing arrives with the next unit; the queue and approvals work now.
        </p>
      </section>

      <section className="card">
        <h2 className="label">Step 2 of 2 — Choose your niche</h2>
        <Field
          id="niche"
          label="What are you interested in?"
          value={niche}
          onChange={(event) => setNiche(event.target.value)}
          hint="One line. The drafts follow this."
        />
        <Button variant="primary" disabled={busy || niche.trim() === ''} onClick={() => void saveNiche()}>
          Start
        </Button>
        {note ? (
          <p className="muted" role="status">
            {note}
          </p>
        ) : null}
        {error ? (
          <p className="error-line" role="alert">
            {error}
          </p>
        ) : null}
      </section>
    </div>
  );
}
