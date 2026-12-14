'use client';

import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Button } from '../../ui/button';
import { Field } from '../../ui/field';

type Settings = {
  niche: string;
  modelBaseUrl: string;
  modelName: string;
  keyRef: string;
  dailyTokenCap: number;
  paused: boolean;
  pausedBy: string | null;
  pausedReason: string | null;
};

type Usage = {
  month: string;
  tokensIn: number;
  tokensOut: number;
  estimatedCost: number;
  lifetimeTokens: number;
  lifetimeCost: number;
  capReached: boolean;
} | null;

function rupees(paise: number): string {
  return `Rs ${(paise / 100).toFixed(2)}`;
}

export function SettingsForm({ settings, usage }: { settings: Settings; usage: Usage }): ReactNode {
  const router = useRouter();
  const [niche, setNiche] = useState(settings.niche);
  const [cap, setCap] = useState(String(settings.dailyTokenCap));
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function post(body: unknown): Promise<void> {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const response = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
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
      <section className="card" aria-labelledby="niche-heading">
        <h2 className="label" id="niche-heading">
          Niche
        </h2>
        <Field
          id="niche"
          label="What this account is about"
          value={niche}
          onChange={(event) => setNiche(event.target.value)}
          onBlur={() => {
            const value = niche.trim();
            if (value !== '' && value !== settings.niche) void post({ action: 'setNiche', niche: value });
          }}
        />
        <p className="muted">Applies from the next run. Nothing already published changes.</p>
      </section>

      <section className="card" aria-labelledby="model-heading">
        <h2 className="label" id="model-heading">
          Model
        </h2>
        <p className="muted">Base URL: {settings.modelBaseUrl || 'not set'}</p>
        <p className="muted">Model: {settings.modelName || 'not set'}</p>
        <p className="muted">Key: {settings.keyRef || 'not set'}</p>
      </section>

      <section className="card" aria-labelledby="cap-heading">
        <h2 className="label" id="cap-heading">
          Daily token cap
        </h2>
        <Field
          id="cap"
          label="Tokens a day"
          type="number"
          min={1000}
          step={500}
          value={cap}
          onChange={(event) => setCap(event.target.value)}
        />
        <p className="muted">
          {usage
            ? `${usage.tokensIn + usage.tokensOut} tokens this month (${rupees(usage.estimatedCost)} estimated). All time: ${usage.lifetimeTokens} tokens, ${rupees(usage.lifetimeCost)}.`
            : 'Usage is not available right now.'}
        </p>
        {usage?.capReached ? <p className="error-line">The lifetime budget is reached; model calls are refused.</p> : null}
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => void post({ action: 'setDailyTokenCap', dailyTokenCap: Number(cap) })}
        >
          Save cap
        </Button>
      </section>

      <section className="card" aria-labelledby="pause-heading">
        <h2 className="label" id="pause-heading">
          Pause
        </h2>
        <p>{settings.paused ? `Paused by ${settings.pausedBy ?? 'someone'}${settings.pausedReason ? `: ${settings.pausedReason}` : '.'}` : 'Running.'}</p>
        {settings.paused ? (
          <Button variant="primary" disabled={busy} onClick={() => void post({ action: 'resume' })}>
            Resume
          </Button>
        ) : (
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => void post({ action: 'pause', reason: 'paused from Settings' })}
          >
            Pause
          </Button>
        )}
      </section>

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
    </div>
  );
}
