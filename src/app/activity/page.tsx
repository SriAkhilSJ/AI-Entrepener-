import type { ReactNode } from 'react';
import { openDb } from '../../db/client';
import { readActivity } from '../../foundation/chronicle/append';
import { EmptyState } from '../../ui/empty';

export const dynamic = 'force-dynamic';

const IST = 'Asia/Kolkata';

function stamp(at: Date): string {
  return at.toLocaleString('en-IN', {
    timeZone: IST,
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: 'short',
  });
}

export default async function ActivityPage(): Promise<ReactNode> {
  let lines: { entryId: string; at: Date; reason: string | null; action: string }[] | null = null;

  try {
    const db = await openDb();
    const result = await readActivity(db, { limit: 100 });
    lines = result.ok
      ? result.value.map((row) => ({ entryId: row.entryId, at: row.at, reason: row.reason, action: row.action }))
      : null;
  } catch {
    lines = null;
  }

  return (
    <>
      <h1 className="page-title">Activity</h1>
      <p className="muted">Everything that happened, newest first.</p>

      {lines === null ? (
        <p className="muted">Loading activity…</p>
      ) : lines.length === 0 ? (
        <EmptyState>No activity yet. The first run appears here.</EmptyState>
      ) : (
        <ul className="activity">
          {lines.map((line) => (
            <li key={line.entryId}>
              <span className="muted">{stamp(line.at)}</span>
              <span>{line.reason ?? line.action.replaceAll('_', ' ')}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
