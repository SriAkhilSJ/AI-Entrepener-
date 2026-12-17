/**
 * The dashboard (u5-face, functional-spec §2; frontend-components.md).
 *
 * Read in this order, because this is the order the owner reads:
 *
 *   1. Money — this week, lifetime, sales, refunded
 *   2. Reach — the six figures for the last seven days, clicks defined on screen
 *   3. Waiting for you — the queue's own count, linking to `/queue`
 *   4. Today — one line per action, newest last
 *   5. u3's Weekly read, imported and embedded
 *   6. u4's Sales screen, imported and embedded
 *   7. Run now
 *
 * The two embeds are the other units' own components, not copies and not
 * iframes, and each sits in its own `Suspense` boundary with a static skeleton —
 * so a slow embed cannot hold back the four blocks above it
 * (performance-design §2).
 *
 * Nothing here is computed. `dashboardView` reads; these blocks print.
 */

import type { ReactNode } from 'react';
import { Suspense } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { openDb, type Db } from '../db/client';
import { requireOwner } from '../foundation/auth/guard';
import { SESSION_COOKIE, readSession } from '../foundation/auth/session';
import { dashboardView, DASHBOARD_SENTENCES, type DashboardView } from '../foundation/face/dashboard';
import {
  DashboardHeader,
  DashboardUnavailable,
  MoneyBlock,
  NothingYet,
  ReachBlock,
  TodayList,
  WaitingBlock,
} from './blocks';
import { RunNowButton } from './run-now-button';
import SalesPage from './sales/page';
import WeeklyPage from './weekly/page';

export const dynamic = 'force-dynamic';

/** The same owner check the routes and Settings make: the session, then the row. */
async function ownerOrNull(db: Db): Promise<ReturnType<typeof requireOwner> | null> {
  const secret = process.env.SESSION_SECRET;
  if (!secret) return null;
  const jar = await cookies();
  const session = await readSession(db, jar.get(SESSION_COOKIE)?.value ?? null, { secret });
  if (!session.ok || session.value === null) return null;
  return requireOwner(session.value);
}

/** What one pass produced: the view model, or the one sentence saying why not. */
type PageOutcome = { view: DashboardView } | { failure: string };

async function readPage(): Promise<PageOutcome> {
  const db = await openDb();
  const owner = await ownerOrNull(db);
  // Before any read: an anonymous request is sent to sign-in, never partially
  // rendered (security-design §1).
  if (owner === null || !owner.ok) redirect('/signin');

  const result = await dashboardView(db, { now: new Date() });
  return result.ok ? { view: result.value } : { failure: result.error.message };
}

export default async function DashboardPage(): Promise<ReactNode> {
  let outcome: PageOutcome;
  try {
    outcome = await readPage();
  } catch (error) {
    // `redirect()` throws; let it through.
    if (error instanceof Error && error.message === 'NEXT_REDIRECT') throw error;
    return <DashboardUnavailable />;
  }

  if (!('view' in outcome)) return <DashboardUnavailable detail={outcome.failure} />;
  const view = outcome.view;

  return (
    <>
      <h1 className="page-title">This week</h1>
      <DashboardHeader now={view.window.now} />

      <div className="stack">
        <MoneyBlock money={view.money} />
        {view.empty ? <NothingYet /> : null}

        <ReachBlock reach={view.reach} />

        <WaitingBlock waiting={view.waiting} />

        <TodayList entries={view.today} />

        {/* u3's screen, rendered by its own component under this request. */}
        <Suspense fallback={<p className="muted">Loading this week’s reading…</p>}>
          <WeeklyPage />
        </Suspense>

        {/* u4's screen, exactly as `/sales` renders it. */}
        <Suspense fallback={<p className="muted">Loading the sales…</p>}>
          <SalesPage />
        </Suspense>

        <section className="card" aria-labelledby="run-heading">
          <h2 className="label" id="run-heading">
            Run now
          </h2>
          <p className="muted">
            One run: the AI drafts and puts them in the queue. Nothing publishes without your approval.
          </p>
          <RunNowButton
            paused={view.paused}
            pausedSentence={view.pausedReason ?? DASHBOARD_SENTENCES.pausedFallback}
          />
        </section>
      </div>
    </>
  );
}
