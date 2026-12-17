'use client';

import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Button } from '../../ui/button';
import { Field } from '../../ui/field';

/**
 * The pause summary (u3-mind, frontend-components.md; functional-spec §4).
 *
 * Exactly two choices, and both are the owner's:
 *
 *   1. **Change the niche** — the documented way back. A new niche is a new
 *      attempt with the same money, so the app saves it, lifts the pause and
 *      resets the zero-sale counter.
 *   2. **Stop** — records one line of why and leaves the pause in place.
 *
 * There is no third option and no resume hidden in it. Neither choice publishes
 * anything: both posts go to `/api/plan-change`, and the run that follows still
 * drafts into the queue for approval like every other run.
 */

export function PauseSummary({
  summary,
  niche,
}: {
  /** What was tried, what was spent, what got attention — one paragraph. */
  summary: string;
  /** The niche in force, shown as the hint under the field. */
  niche: string;
}): ReactNode {
  const router = useRouter();
  const [nextNiche, setNextNiche] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function post(body: unknown): Promise<boolean> {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const response = await fetch('/api/plan-change', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const payload = (await response.json()) as { ok: boolean; error?: { message: string } };
      if (!response.ok || !payload.ok) {
        setError(payload.error?.message ?? 'That did not work. Try again.');
        return false;
      }
      router.refresh();
      return true;
    } catch {
      setError('The app could not be reached. Try again.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="paused-heading">
      <h2 className="label" id="paused-heading">
        Paused
      </h2>
      <p>{summary}</p>

      <div className="stack">
        <Field
          id="pause-niche"
          label="Change the niche"
          hint={`In force now: ${niche}`}
          value={nextNiche}
          onChange={(event) => setNextNiche(event.target.value)}
        />
        <Button
          variant="primary"
          disabled={busy || nextNiche.trim().length < 3}
          onClick={() => {
            void post({ action: 'changeNiche', niche: nextNiche.trim() }).then((done) => {
              if (done) {
                setNextNiche('');
                setNote('The new niche is in force and the counter is back to zero. The next run drafts again.');
              }
            });
          }}
        >
          Change the niche
        </Button>
      </div>

      <div className="stack">
        <Field
          id="pause-stop-reason"
          label="One line on why you’re stopping"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
        <Button
          variant="danger"
          disabled={busy || reason.trim() === ''}
          onClick={() => {
            void post({ action: 'stop', reason: reason.trim() }).then((done) => {
              if (done) {
                setReason('');
                setNote('Recorded. Everything stays readable, and these two choices stay here if you come back.');
              }
            });
          }}
        >
          Stop
        </Button>
      </div>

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
