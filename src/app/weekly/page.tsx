import type { ReactNode } from 'react';
import { openDb } from '../../db/client';
import { dateKeyInIst, usageSummary } from '../../foundation/facts/fold';
import { analysesBefore } from '../../foundation/mind/store';
import { GATE_LABEL, weeklyView, type WeeklyView } from '../../foundation/mind/weekly';
import { ensureSettings, pauseState } from '../../foundation/workspace/settings';
import { EmptyState } from '../../ui/empty';
import { LastChangeCard } from './last-change-card';
import { PauseSummary } from './pause-summary';

export const dynamic = 'force-dynamic';

type PageData = {
  view: WeeklyView;
  /** Last week's sales, for the one comparison the screen makes. */
  previousSales: number | null;
  niche: string;
  spentPaise: number | null;
};

async function readPage(): Promise<PageData | null> {
  try {
    const db = await openDb();
    const now = new Date();
    const view = await weeklyView(db, () => pauseState(db));

    const previous = view.analysis === null ? null : await analysesBefore(db, view.analysis.weekStart);
    const previousSales = previous !== null && previous.ok && previous.value.length > 0
      ? previous.value[previous.value.length - 1]!.salesCount
      : null;

    const settings = await ensureSettings(db);
    const usage = await usageSummary(db, dateKeyInIst(now, 'month'));

    return {
      view,
      previousSales,
      niche: settings.ok ? settings.value.niche : '',
      spentPaise: usage.ok ? usage.value.lifetimeCost : null,
    };
  } catch {
    return null;
  }
}

function money(paise: number): string {
  return `Rs ${(paise / 100).toLocaleString('en-IN')}`;
}

function salesSentence(count: number, previous: number | null): string {
  const sales = count === 1 ? '1 sale' : `${count} sales`;
  if (previous === null) return `${sales} last week. There is no earlier week to compare with yet.`;
  if (count > previous) return `${sales} last week, up from ${previous}.`;
  if (count < previous) return `${sales} last week, down from ${previous}.`;
  return `${sales} last week, the same as the week before.`;
}

function pauseParagraph(data: PageData): string {
  const { view, spentPaise } = data;
  const weeks = view.stopLossCount;
  const tried = `${weeks} ${weeks === 1 ? 'week' : 'weeks'} in a row with no sale.`;
  const attention =
    view.analysis === null
      ? 'No reading yet.'
      : `${view.analysis.reach.toLocaleString('en-IN')} views and ${view.analysis.clicks} clicks reached the posts last week.`;
  const spent = spentPaise === null ? 'Spend is not available right now.' : `${money(spentPaise)} spent on the AI so far.`;
  return [tried, attention, spent, view.pausedReason ?? ''].filter((part) => part !== '').join(' ');
}

export default async function WeeklyPage(): Promise<ReactNode> {
  const data = await readPage();

  if (data === null) {
    return (
      <>
        <h1 className="page-title">The Weekly read</h1>
        <p className="muted">The reading could not be read just now. Reload to try again.</p>
      </>
    );
  }

  const { view, previousSales } = data;
  const analysis = view.analysis;
  const lastMeasured = view.lastMeasured;

  return (
    <>
      <h1 className="page-title">The Weekly read</h1>

      {view.paused ? <PauseSummary summary={pauseParagraph(data)} niche={data.niche} /> : null}

      {analysis === null ? (
        <EmptyState>The first reading appears on Monday. Until then, the queue is the record.</EmptyState>
      ) : (
        <div className="stack">
          <section className="card" aria-labelledby="sales-heading">
            <h2 className="label" id="sales-heading">
              Sales
            </h2>
            <p className="headline">{money(analysis.revenuePaise)}</p>
            <p>{salesSentence(analysis.salesCount, previousSales)}</p>
            <p className="muted">
              The week of {analysis.weekStart} to {analysis.weekEnd}, read on {analysis.createdAt.toISOString().slice(0, 10)}.
            </p>
          </section>

          <section className="card" aria-labelledby="bottleneck-heading">
            <h2 className="label" id="bottleneck-heading">
              The weakest step
            </h2>
            <p className="headline">{GATE_LABEL[analysis.weakestGate]}</p>
            <p>{analysis.sentence}</p>
            <p className="muted">{analysis.gateNumbers}</p>
            <dl className="row">
              <div>
                <dt className="muted">Views</dt>
                <dd className="metric">{analysis.reach.toLocaleString('en-IN')}</dd>
              </div>
              <div>
                <dt className="muted">Clicks out</dt>
                <dd className="metric">{analysis.clicks}</dd>
              </div>
              <div>
                <dt className="muted">Visits</dt>
                <dd className="metric">{analysis.visits}</dd>
              </div>
            </dl>
          </section>

          <section className="card" aria-labelledby="per-post-heading">
            <h2 className="label" id="per-post-heading">
              Each post
            </h2>
            {analysis.perPost.length === 0 ? (
              <EmptyState>No post carried figures this week.</EmptyState>
            ) : (
              <table className="stack">
                <thead>
                  <tr>
                    <th scope="col">Post</th>
                    <th scope="col">Views</th>
                    <th scope="col">Clicks out</th>
                  </tr>
                </thead>
                <tbody>
                  {analysis.perPost.map((post) => (
                    <tr key={post.postRef}>
                      <th scope="row">{post.postRef}</th>
                      <td>{post.views.toLocaleString('en-IN')}</td>
                      <td>{post.clicks}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {view.change === null ? null : (
            <section className="card" aria-labelledby="change-heading">
              <h2 className="label" id="change-heading">
                The change
              </h2>
              <p className="headline">{view.change.chosen}</p>
              <p className="muted">Why: {view.change.options[0]?.why ?? 'the numbers asked for it'}.</p>
              <p>What counts as success: {view.change.expectedEffect}</p>
              <p className="muted">
                State: {view.change.state}
                {view.change.appliedAt === null ? '' : `, applied ${view.change.appliedAt.toISOString().slice(0, 10)}`}
              </p>
            </section>
          )}

          {lastMeasured === null || lastMeasured.outcome === null ? null : (
            <LastChangeCard
              chosen={lastMeasured.chosen}
              expectedEffect={lastMeasured.expectedEffect}
              outcome={lastMeasured.outcome}
              baselineSalesCount={lastMeasured.baselineSalesCount}
            />
          )}
        </div>
      )}
    </>
  );
}
