import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Link from 'next/link';
import '../ui/tokens.css';
import { openDb } from '../db/client';
import { heartbeatStatus } from '../foundation/chronicle/append';
import { stateOf } from '../foundation/voice/connection';
import { getAccountLink } from '../foundation/voice/store';
import { pauseState } from '../foundation/workspace/settings';
import { Banner } from '../ui/banner';
import { NavLinks } from './nav';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'AI Founder',
  description: 'One owner, one queue, one approval at a time.',
};

type ShellState = {
  paused: boolean;
  pausedReason: string | null;
  heartbeatHealthy: boolean;
  /** One of the three words; `unknown` fails to `not_connected`, never to `connected`. */
  connection: 'not_connected' | 'connected' | 'needs_reauthorisation';
};

async function shellState(): Promise<ShellState> {
  try {
    const db = await openDb();
    const [state, heartbeat, link] = await Promise.all([
      pauseState(db),
      heartbeatStatus(db, new Date()),
      getAccountLink(db),
    ]);
    return {
      paused: state.ok ? state.value.paused : false,
      pausedReason: state.ok ? state.value.reason : null,
      heartbeatHealthy: heartbeat.ok ? heartbeat.value.healthy : true,
      connection: link.ok ? stateOf(link.value, new Date()) : 'not_connected',
    };
  } catch {
    // The shell must render even when the database is gone.
    return { paused: false, pausedReason: null, heartbeatHealthy: true, connection: 'not_connected' };
  }
}

export default async function RootLayout({ children }: { children: ReactNode }): Promise<ReactNode> {
  const state = await shellState();

  return (
    <html lang="en">
      <body>
        <div className="shell">
          <header className="shell__header">
            <Link href="/queue" className="shell__brand">
              AI Founder
            </Link>
            <NavLinks />
          </header>
          <main className="main" id="main">
            {state.paused ? (
              <Banner action={<Link href="/settings">Resume in Settings</Link>}>
                Paused{state.pausedReason ? ` — ${state.pausedReason}` : ''}. Nothing publishes while paused.
              </Banner>
            ) : null}
            {state.connection === 'needs_reauthorisation' ? (
              <Banner action={<Link href="/connection">Re-authorise</Link>}>
                Instagram needs you to reconnect. Nothing will post until you do.
              </Banner>
            ) : null}
            {state.connection === 'not_connected' ? (
              <Banner action={<Link href="/connection">Connect Instagram</Link>}>
                Instagram is not connected yet. Nothing will publish until you connect.
              </Banner>
            ) : null}
            {state.heartbeatHealthy ? null : (
              <Banner>The scheduler hasn&apos;t run — publishing is paused.</Banner>
            )}
            {children}
          </main>
        </div>
      </body>
    </html>
  );
}
