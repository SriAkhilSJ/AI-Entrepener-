'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '../../ui/button';
import { Field } from '../../ui/field';

/**
 * Sign in. One error line, announced, saying what happened — never a code (O2, O3).
 * The wait message names the wait, because a person at a keyboard needs to know
 * how long (frontend-components.md, SignInForm).
 */
export function SignInForm({ returnTo = '/queue' }: { returnTo?: string } = {}): ReactNode {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'signin', email, password }),
      });
      const body = (await response.json()) as { ok: boolean; error?: { message: string } };
      if (!response.ok || !body.ok) {
        setError(body.error?.message ?? 'That did not work. Try again.');
        return;
      }
      // Full navigation so a protected route prefetched before sign-in (and
      // cached as a redirect to /signin) cannot trap the owner on this page.
      window.location.assign(returnTo);
    } catch {
      setError('The app could not be reached. Check the connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <Field
        id="email"
        label="Email"
        type="email"
        autoComplete="username"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        required
      />
      <Field
        id="password"
        label="Password"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        required
      />
      <Button variant="primary" type="submit" disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </Button>
      <p className="error-line" role="alert" aria-live="assertive">
        {error}
      </p>
    </form>
  );
}
