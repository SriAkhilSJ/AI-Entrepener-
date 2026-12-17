/**
 * `/connection` — the one screen that owns the Instagram connection (u2-voice,
 * functional-spec §7, frontend-components.md).
 *
 * The state is a heading and a sentence, never a coloured dot: `Connected`, `Not
 * connected` or `Needs re-authorisation`, with one line saying what it means for
 * publishing. The token is pasted here and never shown again.
 */

import type { ReactNode } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { openDb } from '../../db/client';
import { requireOwner } from '../../foundation/auth/guard';
import { SESSION_COOKIE, readSession } from '../../foundation/auth/session';
import { connectionHistory, readConnection, type ConnectionView } from '../../foundation/voice/connection';
import { ConnectionPanel, type HistoryItem } from './connection-panel';

export const dynamic = 'force-dynamic';

async function ownerOrNull(db: Awaited<ReturnType<typeof openDb>>): Promise<ReturnType<typeof requireOwner> | null> {
  const secret = process.env.SESSION_SECRET;
  if (!secret) return null;
  const jar = await cookies();
  const session = await readSession(db, jar.get(SESSION_COOKIE)?.value ?? null, { secret });
  if (!session.ok || session.value === null) return null;
  return requireOwner(session.value);
}

export default async function ConnectionPage(): Promise<ReactNode> {
  let view: ConnectionView | null = null;
  let history: HistoryItem[] = [];

  try {
    const db = await openDb();
    const owner = await ownerOrNull(db);
    if (owner === null || !owner.ok) redirect('/signin');

    const ctx = { db, now: new Date() };
    const connection = await readConnection(ctx);
    view = connection.ok ? connection.value : null;
    const checks = await connectionHistory(ctx);
    history = checks.ok
      ? checks.value.map((check) => ({
          outcome: check.outcome,
          detail: check.detail,
          checkedAt: check.checkedAt.toISOString(),
        }))
      : [];
  } catch (error) {
    // `redirect()` throws; let it through.
    if (error instanceof Error && error.message === 'NEXT_REDIRECT') throw error;
    view = null;
  }

  if (view === null) {
    return (
      <>
        <h1 className="page-title">Instagram connection</h1>
        <p className="muted">The connection could not be read just now. Reload to try again.</p>
      </>
    );
  }

  const expiry = view.tokenExpiresAt === null ? null : new Date(view.tokenExpiresAt);

  return (
    <>
      <h1 className="page-title">Instagram connection</h1>

      <section className="card" aria-labelledby="connection-state">
        <h2 id="connection-state">{view.word}</h2>
        <p>{view.sentence}</p>

        {view.displayName === null ? null : <p className="muted">Account: {view.displayName}</p>}
        {expiry === null ? null : (
          <p className="muted">
            Refresh this before {expiry.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}.
          </p>
        )}
        {view.newestCheck === null ? null : (
          <p className="muted">
            Last checked {new Date(view.newestCheck.checkedAt).toLocaleString('en-IN')}
            {view.newestCheck.detail === null ? '.' : `: ${view.newestCheck.detail}`}
          </p>
        )}
      </section>

      <ConnectionPanel
        mode={view.state === 'not_connected' ? 'connect' : 'reauthorise'}
        connected={view.state === 'connected'}
        expiring={view.state === 'needs_reauthorisation'}
        history={history}
      />
    </>
  );
}
