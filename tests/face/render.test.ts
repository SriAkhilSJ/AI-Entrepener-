/**
 * The blocks, rendered (u5-face, plan Step 12 — the half a browser cannot reach).
 *
 * Four assertions live here because they are properties of the markup itself, and
 * each one goes red if its guard is removed:
 *
 *   - money is the first block and its four figures carry visible labels;
 *   - the clicks figure never appears without its definition line;
 *   - a dead install renders one banner and **no figures at all** — not zeros;
 *   - a fresh install says nothing has happened, in one sentence, rather than
 *     pretending a zero is a quiet week.
 *
 * `next/link` is replaced by a plain anchor, because these are server components
 * rendered outside a Next request; nothing else is mocked.
 */

import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children?: ReactNode; href: string }) =>
    createElement('a', { href, ...rest }, children),
}));

import {
  CLICKS_DEFINITION,
  DashboardUnavailable,
  MoneyBlock,
  NothingYet,
  ReachBlock,
  TodayList,
  WaitingBlock,
} from '../../src/app/blocks';
import { DASHBOARD_SENTENCES } from '../../src/foundation/face/dashboard';
import type { MoneySummary, ReachSummary } from '../../src/foundation/facts/fold';

const MONEY: MoneySummary = {
  week: 9900,
  lifetime: 149000,
  salesCount: 3,
  refundedCount: 1,
  undeliveredCount: 0,
  clicksCount: 9,
};

const REACH: ReachSummary = {
  views: 1100,
  likes: 58,
  comments: 7,
  follows: 9,
  clicks: 1,
  saves: 12,
  posts: 2,
  capturedAt: new Date('2026-12-10T04:00:00.000Z'),
};

function markup(element: ReactNode): string {
  return renderToStaticMarkup(createElement('div', null, element));
}

describe('the money block', () => {
  it('prints this week, lifetime, sales and refunded, in that order', () => {
    const html = markup(createElement(MoneyBlock, { money: MONEY }));

    const labels = ['This week', 'Lifetime', 'Sales', 'Refunded'].map((label) => html.indexOf(label));
    expect(labels.every((at) => at >= 0)).toBe(true);
    expect(labels).toEqual([...labels].sort((a, b) => a - b));

    // Every figure has its label in the DOM, and the paise are formatted once.
    expect(html).toContain('₹99');
    expect(html).toContain('₹1,490');
    expect(html).toContain('data-testid="money-sales"');
    expect(html).toContain('data-testid="money-refunded"');
  });

  it('names an undelivered order rather than hiding it in a total', () => {
    const html = markup(createElement(MoneyBlock, { money: { ...MONEY, undeliveredCount: 2 } }));
    expect(html).toContain('2 paid orders still waiting for delivery');
  });
});

describe('the reach block', () => {
  it('prints the six figures, and the definition of clicks beside them', () => {
    const html = markup(createElement(ReachBlock, { reach: REACH }));

    for (const label of ['Views', 'Likes', 'Comments', 'Follows', 'Clicks', 'Saves']) {
      expect(html, label).toContain(label);
    }
    expect(html).toContain('1,100');
    // The definition is present whenever the number is (AC10.2.1).
    expect(html).toContain(CLICKS_DEFINITION);
    expect(html).toContain('10 Dec 2026, 09:30');
  });

  it('says there is no reading yet rather than showing a stale date', () => {
    const html = markup(createElement(ReachBlock, { reach: { ...REACH, capturedAt: null } }));
    expect(html).toContain('No reach reading yet');
    expect(html).not.toContain('Read from the platform');
  });
});

describe('the waiting block', () => {
  it('links the count to the queue', () => {
    const html = markup(createElement(WaitingBlock, { waiting: 3 }));
    expect(html).toContain('3 items waiting for your approval');
    expect(html).toContain('href="/queue"');
  });

  it('says the queue is clear when it is', () => {
    const html = markup(createElement(WaitingBlock, { waiting: 0 }));
    expect(html).toContain('Nothing is waiting');
    expect(html).toContain('href="/queue"');
  });
});

describe('today', () => {
  it('renders one line per action, newest last', () => {
    const html = markup(
      createElement(TodayList, {
        entries: [
          { entryId: 'a', at: new Date('2026-12-10T03:00:00.000Z'), actor: 'clock', action: 'run_started', sentence: 'The run started.' },
          { entryId: 'b', at: new Date('2026-12-10T04:00:00.000Z'), actor: 'ai', action: 'drafted', sentence: 'One post drafted.' },
        ],
      }),
    );

    expect(html.indexOf('The run started.')).toBeLessThan(html.indexOf('One post drafted.'));
    expect(html).toContain('href="/activity"');
  });

  it('says an empty day is empty', () => {
    const html = markup(createElement(TodayList, { entries: [] }));
    expect(html).toContain(DASHBOARD_SENTENCES.noActionsToday);
  });
});

describe('a fresh install', () => {
  it('says nothing has happened yet, in one sentence', () => {
    const html = markup(createElement(NothingYet));
    expect(html).toContain('Nothing has happened yet');
    expect(html).toContain('approve something in the queue');
  });
});

describe('a dead install', () => {
  it('renders one banner and no figures at all — not zeros', () => {
    const html = markup(createElement(DashboardUnavailable));

    // The banner, with a role a screen reader announces.
    expect(html).toContain('role="status"');
    expect(html).toContain('not responding');

    // And not one number dressed as a quiet week.
    expect(html).not.toContain('₹');
    expect(html).not.toContain('data-testid="money-');
    expect(html).not.toContain('data-testid="reach-');
    expect(html).not.toContain('0');
  });
});
