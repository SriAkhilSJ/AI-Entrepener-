'use client';

/**
 * The token form, the disconnect confirmation and the history list (u2-voice,
 * frontend-components.md).
 *
 * The token lives in this component's state for exactly as long as the request
 * takes: it is cleared when the answer arrives, whether that answer is a success
 * or a refusal, and it is never rendered anywhere else.
 */

import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Button } from '../../ui/button';
import { Field } from '../../ui/field';

export type HistoryItem = {
  outcome: string;
  detail: string | null;
  checkedAt: string;
};

type Answer = { ok: boolean; error?: { message: string } };

async function send(method: 'POST' | 'DELETE', body?: unknown): Promise<Answer> {
  const response = await fetch('/api/connection', {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return (await response.json()) as Answer;
}

export function ConnectionPanel({
  mode,
  connected,
  expiring,
  history,
}: {
  mode: 'connect' | 'reauthorise';
  connected: boolean;
  expiring: boolean;
  history: HistoryItem[];
}): ReactNode {
  const router = useRouter();
  const [token, setToken] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  async function verify(): Promise<void> {
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const answer = await send('POST', { token });
      setToken('');
      if (!answer.ok) {
        setError(answer.error?.message ?? 'Instagram did not accept that token.');
        return;
      }
      setNotice('Instagram is connected. Approved items will post at their time.');
      router.refresh();
    } catch {
      setToken('');
      setError('The app could not be reached. Try again.');
    } finally {
      setPending(false);
    }
  }

  async function disconnect(): Promise<void> {
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const answer = await send('DELETE');
      if (!answer.ok) {
        setError(answer.error?.message ?? 'The connection could not be closed.');
        return;
      }
      setNotice('Disconnected. Nothing will post until you connect again.');
      setConfirming(false);
      router.refresh();
    } catch {
      setError('The app could not be reached. Try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <section className="card" aria-labelledby="connection-token">
        <h2 id="connection-token">
          {connected ? 'Replace the access token' : expiring ? 'This connection has expired' : 'Connect Instagram'}
        </h2>
        <p className="muted">
          Paste the access token from the Instagram developer dashboard. It is stored encrypted and never shown
          again.
        </p>

        <Field
          id="instagram-token"
          label="Access token"
          type="password"
          value={token}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setToken(event.target.value)}
          hint="Paste the whole token. Quotes and a leading “Bearer” are removed for you."
        />

        <div className="actions">
          <Button variant="primary" disabled={pending || token.trim() === ''} onClick={() => void verify()}>
            {mode === 'connect' ? 'Verify and connect' : 'Save and re-authorise'}
          </Button>
        </div>

        <p className="muted" role="status" aria-live="polite">
          {notice}
        </p>
        {error === null ? null : (
          <p className="error-line" role="alert">
            {error}
          </p>
        )}
      </section>

      <section className="card" aria-labelledby="connection-disconnect">
        <h2 id="connection-disconnect">Disconnect</h2>
        <p className="muted">
          Disconnecting destroys the saved token. The queue, the history and the activity list stay exactly as they
          are.
        </p>
        {confirming ? (
          <div className="stack">
            <p>Nothing will post until you connect again.</p>
            <div className="actions">
              <Button variant="danger" disabled={pending} onClick={() => void disconnect()}>
                Yes, disconnect
              </Button>
              <Button variant="outline" disabled={pending} onClick={() => setConfirming(false)}>
                Keep it connected
              </Button>
            </div>
          </div>
        ) : (
          <div className="actions">
            <Button variant="danger" disabled={pending || !connected} onClick={() => setConfirming(true)}>
              Disconnect
            </Button>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="connection-history">
        <h2 id="connection-history">Recent checks</h2>
        {history.length === 0 ? (
          <p className="muted">Nothing has been checked yet.</p>
        ) : (
          <ul>
            {history.map((item) => (
              <li key={`${item.checkedAt}-${item.outcome}`}>
                {new Date(item.checkedAt).toLocaleString('en-IN')} — {item.outcome}
                {item.detail === null ? '' : `: ${item.detail}`}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
