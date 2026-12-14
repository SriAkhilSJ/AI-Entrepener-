import type { ReactNode } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { openDb } from '../../db/client';
import { requireOwner } from '../../foundation/auth/guard';
import { SESSION_COOKIE, readSession } from '../../foundation/auth/session';
import { getSettings } from '../../foundation/workspace/settings';
import { dateKeyInIst, usageSummary, type UsageSummary } from '../../foundation/facts/fold';
import { SettingsForm } from './settings-form';

export const dynamic = 'force-dynamic';

/** The page is behind the login; this is the same owner check the routes make. */
async function ownerOrNull(db: Awaited<ReturnType<typeof openDb>>): Promise<ReturnType<typeof requireOwner> | null> {
  const secret = process.env.SESSION_SECRET;
  if (!secret) return null;
  const jar = await cookies();
  const session = await readSession(db, jar.get(SESSION_COOKIE)?.value ?? null, { secret });
  if (!session.ok || session.value === null) return null;
  return requireOwner(session.value);
}

export default async function SettingsPage(): Promise<ReactNode> {
  let settings: {
    niche: string;
    modelBaseUrl: string;
    modelName: string;
    keyRef: string;
    dailyTokenCap: number;
    paused: boolean;
    pausedBy: string | null;
    pausedReason: string | null;
  } | null = null;
  let usage: UsageSummary | null = null;

  try {
    const db = await openDb();
    const owner = await ownerOrNull(db);
    if (owner === null || !owner.ok) redirect('/signin');

    const [current, month] = await Promise.all([
      getSettings(db, { session: owner.value }),
      usageSummary(db, dateKeyInIst(new Date(), 'month')),
    ]);
    settings = current.ok ? current.value : null;
    usage = month.ok ? month.value : null;
  } catch (error) {
    // `redirect()` throws; let it through.
    if (error instanceof Error && error.message === 'NEXT_REDIRECT') throw error;
    settings = null;
  }

  if (settings === null) {
    return (
      <>
        <h1 className="page-title">Settings</h1>
        <p className="muted">The settings could not be read just now. Reload to try again.</p>
      </>
    );
  }

  return (
    <>
      <h1 className="page-title">Settings</h1>
      <SettingsForm settings={settings} usage={usage} />

      {/* The export (functional-spec §6): one action, one file, stored nowhere. */}
      <section className="card" aria-labelledby="export-heading">
        <h2 className="label" id="export-heading">
          Export everything
        </h2>
        <p>
          One JSON file with every record this app made: the queue items and the decisions you took, the sales and the
          refunds, every click on a link, the activity log, the reach readings, the weekly readings and their proposed
          changes.
        </p>
        <p className="muted">
          Nothing is summarised, rounded or left out by date — a partial export is a trap for whoever trusts it. No
          token, no credential and no card number is in it, because none of them is ever part of what this app records.
        </p>
        <p className="actions">
          <a className="btn btn--outline" href="/api/export" download data-testid="export-link">
            Export to a file
          </a>
        </p>
        <p className="muted">
          The file is made when you ask for it and kept nowhere: it goes straight to your download folder, and the
          server holds no copy.
        </p>
      </section>
    </>
  );
}
