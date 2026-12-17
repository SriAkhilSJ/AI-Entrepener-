'use client';

import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Button } from '../../ui/button';

/**
 * The last change's outcome (u3-mind, frontend-components.md).
 *
 * Measured on sales first: `worse` means either sales fell against the change's
 * own four-week baseline or the gate it targeted fell. A loss is the one case
 * with an action, and the action is a **proposal** — one `plan_change` item in
 * the queue, which the owner still approves. Nothing is applied here.
 */

export function LastChangeCard({
  chosen,
  expectedEffect,
  outcome,
  baselineSalesCount,
}: {
  chosen: string;
  expectedEffect: string;
  outcome: 'improved' | 'flat' | 'worse';
  baselineSalesCount: number;
}): ReactNode {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const words =
    outcome === 'improved'
      ? 'It worked: sales held up and the step it targeted improved.'
      : outcome === 'flat'
        ? 'It changed nothing measurable. That is not a reason to keep it.'
        : `It made things worse: sales fell against its own baseline of ${baselineSalesCount} over four weeks.`;

  async function proposeRevert(): Promise<void> {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const response = await fetch('/api/plan-change', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'revert' }),
      });
      const payload = (await response.json()) as { ok: boolean; message?: string; error?: { message: string } };
      if (!response.ok || !payload.ok) {
        setError(payload.error?.message ?? 'That did not work. Try again.');
        return;
      }
      setNote(payload.message ?? 'The revert is in your queue, waiting for your approval.');
      router.refresh();
    } catch {
      setError('The app could not be reached. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="last-change-heading">
      <h2 className="label" id="last-change-heading">
        The last change, measured
      </h2>
      <p className="headline">{chosen}</p>
      <p className="muted">What would have counted as success: {expectedEffect}</p>
      <p>{words}</p>

      {outcome === 'worse' ? (
        <Button variant="danger" disabled={busy} onClick={() => void proposeRevert()}>
          Propose the revert
        </Button>
      ) : null}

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
  );
}
