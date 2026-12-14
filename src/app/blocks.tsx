/**
 * The dashboard's blocks (u5-face, frontend-components.md).
 *
 * Server components, all of them: they take a number u1's fold already returned
 * and print it. There is no state here, no fetch and no arithmetic — which is why
 * the dashboard can be trusted to report rather than to recompute.
 *
 * Every figure sits beside a visible `<dt>`, so nothing on this page is a number
 * without a label (AC15.3.1). Each block is a `section` with its heading and an
 * `aria-labelledby`, so a screen reader can jump block by block.
 */

import Link from 'next/link';
import type { ReactNode } from 'react';
import type { MoneySummary, ReachSummary } from '../foundation/facts/fold';
import {
  formatIstDate,
  formatIstDateTime,
  formatIstTime,
  formatPaise,
  plural,
} from '../foundation/face/format';
import { DASHBOARD_SENTENCES, type TodayLine } from '../foundation/face/dashboard';
import { Banner } from '../ui/banner';
import { EmptyState } from '../ui/empty';

/** FR10.2's definition, printed whenever the clicks figure is (AC10.2.1). */
export const CLICKS_DEFINITION = 'Clicks are people who opened a link in a post.';

export function MoneyBlock({ money }: { money: MoneySummary }): ReactNode {
  return (
    <section className="card" aria-labelledby="money-heading">
      <h2 className="label" id="money-heading">
        Money
      </h2>
      <dl className="row">
        <div>
          <dt className="muted">This week</dt>
          <dd className="metric" data-testid="money-week">
            {formatPaise(money.week)}
          </dd>
        </div>
        <div>
          <dt className="muted">Lifetime</dt>
          <dd className="metric" data-testid="money-lifetime">
            {formatPaise(money.lifetime)}
          </dd>
        </div>
        <div>
          <dt className="muted">Sales</dt>
          <dd className="metric" data-testid="money-sales">
            {money.salesCount.toLocaleString('en-IN')}
          </dd>
        </div>
        <div>
          <dt className="muted">Refunded</dt>
          <dd className="metric" data-testid="money-refunded">
            {money.refundedCount.toLocaleString('en-IN')}
          </dd>
        </div>
      </dl>
      <p className="muted">
        {money.undeliveredCount === 0
          ? 'Every paid order here has been delivered.'
          : `${plural(money.undeliveredCount, 'paid order')} still waiting for delivery — the Sales screen has the fix.`}
      </p>
    </section>
  );
}

export function ReachBlock({ reach }: { reach: ReachSummary }): ReactNode {
  const asOf = reach.capturedAt === null ? null : formatIstDateTime(reach.capturedAt);
  return (
    <section className="card" aria-labelledby="reach-heading">
      <h2 className="label" id="reach-heading">
        Reach, last seven days
      </h2>
      <p className="muted">{CLICKS_DEFINITION}</p>
      <dl className="row">
        <div>
          <dt className="muted">Views</dt>
          <dd className="metric" data-testid="reach-views">
            {reach.views.toLocaleString('en-IN')}
          </dd>
        </div>
        <div>
          <dt className="muted">Likes</dt>
          <dd className="metric" data-testid="reach-likes">
            {reach.likes.toLocaleString('en-IN')}
          </dd>
        </div>
        <div>
          <dt className="muted">Comments</dt>
          <dd className="metric" data-testid="reach-comments">
            {reach.comments.toLocaleString('en-IN')}
          </dd>
        </div>
        <div>
          <dt className="muted">Follows</dt>
          <dd className="metric" data-testid="reach-follows">
            {reach.follows.toLocaleString('en-IN')}
          </dd>
        </div>
        <div>
          <dt className="muted">Clicks</dt>
          <dd className="metric" data-testid="reach-clicks">
            {reach.clicks.toLocaleString('en-IN')}
          </dd>
        </div>
        <div>
          <dt className="muted">Saves</dt>
          <dd className="metric" data-testid="reach-saves">
            {reach.saves.toLocaleString('en-IN')}
          </dd>
        </div>
      </dl>
      <p className="muted">
        {asOf === null
          ? 'No reach reading yet. The first one appears after a post goes out.'
          : `Read from the platform on ${asOf}. Nothing here is measured live.`}
      </p>
    </section>
  );
}

export function WaitingBlock({ waiting }: { waiting: number }): ReactNode {
  return (
    <section className="card" aria-labelledby="waiting-heading">
      <h2 className="label" id="waiting-heading">
        Waiting for you
      </h2>
      <p className="headline">
        <Link href="/queue" data-testid="waiting-link">
          {waiting === 0
            ? 'Nothing is waiting — the queue is clear'
            : `${plural(waiting, 'item')} waiting for your approval`}
        </Link>
      </p>
      <p className="muted">
        {waiting === 0
          ? 'Nothing is standing between the AI and the next post right now.'
          : `${plural(waiting, 'decision')} between the AI and the next post.`}
      </p>
    </section>
  );
}

export function TodayList({ entries }: { entries: readonly TodayLine[] }): ReactNode {
  return (
    <section className="card" aria-labelledby="today-heading">
      <h2 className="label" id="today-heading">
        Today
      </h2>
      {entries.length === 0 ? (
        <EmptyState>{DASHBOARD_SENTENCES.noActionsToday}</EmptyState>
      ) : (
        <ul className="activity" data-testid="today-list">
          {entries.map((entry) => (
            <li key={entry.entryId}>
              <span className="muted">
                {formatIstTime(entry.at)} {entry.actor}
              </span>
              <span>{entry.sentence}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="muted">
        <Link href="/activity">Every action, day by day</Link>
      </p>
    </section>
  );
}

/** A fresh install: zeros, and one sentence pointing at the queue. */
export function NothingYet(): ReactNode {
  return <p className="muted" data-testid="nothing-yet">{DASHBOARD_SENTENCES.nothingYet}</p>;
}

/**
 * The dead install: one banner and **no figures at all**. Showing a zero here
 * would be a claim about the week, and a claim that cannot be checked is worse
 * than an admission (performance-design §4).
 */
export function DashboardUnavailable({ detail }: { detail?: string }): ReactNode {
  return (
    <>
      <h1 className="page-title">This week</h1>
      <Banner>{DASHBOARD_SENTENCES.unavailable}</Banner>
      <p className="muted">{detail ?? 'Nothing on this page is a number right now, on purpose: a stale figure is worse than none.'}</p>
    </>
  );
}

/** The heading line, so the embed's own heading can carry the date it covers. */
export function DashboardHeader({ now }: { now: Date }): ReactNode {
  return (
    <p className="muted" data-testid="dashboard-date">
      {formatIstDate(now)}
    </p>
  );
}
