import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => '/console',
}));
import { renderToStaticMarkup } from 'react-dom/server';
import {
  Banner,
  EmptyState,
  InlineChart,
  KpiCard,
  Skeleton,
  StatusBadge,
} from '../../src/components/console/primitives';
import { PortfolioScreen, ApprovalsScreen, BrainScreen } from '../../src/components/console/screens';
import {
  clearTokenState,
  editableTokenState,
  noticeFromQuery,
  noticeMessage,
  overcapStateLabel,
  tokenStateAfterCreateSubmit,
} from '../../src/foundation/console/ui-state';
import type { ApprovalsView, BrainView, PortfolioView } from '../../src/foundation/console/types';

describe('console static components', () => {
  it('renders safe primitives: badge dot+word, banner roles, skeleton no zero, empty state, kpi sources', () => {
    const badge = renderToStaticMarkup(createElement(StatusBadge, { tone: 'positive', label: 'Connected' }));
    expect(badge).toContain('console-dot');
    expect(badge).toContain('Connected');
    expect(renderToStaticMarkup(createElement(Banner, { tone: 'danger', title: 'Something failed' }, 'Plain message'))).toContain('role="alert"');
    expect(renderToStaticMarkup(createElement(Banner, { tone: 'neutral' }, 'Saved'))).toContain('role="status"');
    const skeleton = renderToStaticMarkup(createElement(Skeleton, { rows: 3 }));
    expect(skeleton).toContain('aria-busy="true"');
    expect(skeleton).not.toMatch(/>\s*0\s*</);
    const empty = renderToStaticMarkup(createElement(EmptyState, { title: 'Nothing waiting', sentence: 'All clear.' }));
    expect(empty).toContain('Nothing waiting');
    const kpi = renderToStaticMarkup(
      createElement(KpiCard, { label: 'Revenue', value: '₹499', sourceNote: 'U6 confirmed sales' }),
    );
    expect(kpi).toContain('Revenue');
    expect(kpi).toContain('U6 confirmed sales');
    expect(kpi).not.toContain('dangerouslySetInnerHTML');
  });

  it('InlineChart emits inline svg with role=img, title and caption only', () => {
    const html = renderToStaticMarkup(
      createElement(InlineChart, {
        kind: 'area',
        values: [1, 2, 3],
        labels: ['₹1', '₹2', '₹3'],
        ariaLabel: 'Revenue chart, 3 points',
        testId: 'revenue-chart',
      }),
    );
    expect(html).toContain('<svg');
    expect(html).toContain('role="img"');
    expect(html).toContain('<title>Revenue chart, 3 points</title>');
    expect(html).toContain('data-testid="revenue-chart"');
    expect(html).not.toMatch(/https?:\/\//);
  });

  it('PortfolioScreen renders landmarks-ready content, safe links and data-testid hooks with no external URLs or inner HTML', () => {
    const view: PortfolioView = {
      ownerName: 'owner@example.com',
      dateLabel: '2026-12-10',
      projects: [
        {
          projectId: 'p1',
          name: 'Alpha',
          niche: 'Niche',
          businessModel: 'content',
          lifecycle: 'Active',
          lifecycleReason: '',
          autonomyMode: 'Assisted',
          createdAt: '2026-12-10T00:00:00.000Z',
          connected: false,
          instagramUsername: null,
          followers: null,
          revenueMinor: null,
          growthPercent: null,
          sparkline: [],
        },
      ],
      summary: {
        monthRevenueMinor: null,
        lifetimeRevenueMinor: null,
        commissionsMinor: null,
        expensesMinor: null,
        profitMinor: null,
        moneyAvailable: false,
        activeCount: 0,
        totalLeads: null,
      },
      signal: { reach: null, measured: false, weakestGate: null, weakestGateSource: 'not enough data yet', waitingCount: 0 },
      charts: { revenue30d: [], projectShare: [{ projectId: 'p1', name: 'Alpha', sharePercent: 0 }] },
      campaignRoi: { available: false, rows: [] },
      budget: {
        portfolio: { limitMinor: 50000, spentMinor: 0, reservedMinor: 0, remainingMinor: 50000 },
        daily: [],
        pendingOverCap: [],
        asOf: '2026-12-10T00:00:00.000Z',
      },
      today: [],
      upcoming: { waitingCount: 0, pendingOverCapCount: 0 },
      sections: {},
    };
    const html = renderToStaticMarkup(createElement(PortfolioScreen, { view }));
    expect(html).toContain('data-testid="portfolio-ready"');
    expect(html).toContain('data-testid="weakest-gate"');
    expect(html).toContain('data-testid="revenue-chart"');
    expect(html).toContain('data-testid="performance-donut"');
    expect(html).toContain('not enough data yet');
    expect(html).toContain('not enough data');
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toContain('dangerouslySetInnerHTML');
  });

  it('PortfolioScreen renders explicit unavailable states instead of fake zeros/default cap figures', () => {
    const view: PortfolioView = {
      ownerName: 'owner@example.com',
      dateLabel: '2026-12-10',
      projects: [],
      summary: {
        monthRevenueMinor: null,
        lifetimeRevenueMinor: null,
        commissionsMinor: null,
        expensesMinor: null,
        profitMinor: null,
        moneyAvailable: false,
        activeCount: null,
        totalLeads: null,
      },
      signal: { reach: null, measured: false, weakestGate: null, weakestGateSource: 'not enough data yet', waitingCount: null },
      charts: { revenue30d: [], projectShare: [] },
      campaignRoi: { available: false, rows: [] },
      budget: null,
      today: [],
      upcoming: { waitingCount: null, pendingOverCapCount: null },
      sections: {
        projects: { ok: true, data: [] },
        budget: { ok: false, failedSection: 'budget', message: 'caps could not be read', retained: true },
        queue: { ok: false, failedSection: 'queue', message: 'queue could not be read', retained: true },
      },
    };
    const html = renderToStaticMarkup(createElement(PortfolioScreen, { view }));
    expect(html).toContain('Budget unavailable');
    expect(html).toContain('Waiting count unavailable');
    expect(html).toContain('over-cap approval list unavailable');
    expect(html).not.toContain('50000');
    expect(html).not.toContain('0 waiting for approval');
    expect(html).toContain('unavailable');
  });

  it('ApprovalsScreen renders DM text, links safely (plain text for unsafe) and never renders raw HTML', () => {
    const view: ApprovalsView = {
      items: [
        {
          itemId: 'i1',
          projectId: 'p1',
          projectName: 'Alpha',
          kind: 'dm_reply',
          subjectId: 'conv-1',
          version: 1,
          contentHash: 'a'.repeat(64),
          state: 'Waiting',
          held: true,
          preview: { to: 'ig-user', text: 'Safe reply <script>alert(1)</script>' },
          ageMs: 60000,
          createdAt: '2026-12-10T00:00:00.000Z',
          updatedAt: '2026-12-10T00:00:00.000Z',
          connectionState: 'not_connected',
          pattern: null,
        },
        {
          itemId: 'i2',
          projectId: 'p1',
          projectName: 'Alpha',
          kind: 'listing',
          subjectId: 'l1',
          version: 2,
          contentHash: 'b'.repeat(64),
          state: 'Waiting',
          held: false,
          preview: { title: 'Kit', priceMinor: 49900, whatBuyerReceives: 'Files', linkUrl: 'javascript:alert(1)' },
          ageMs: 1000,
          createdAt: '2026-12-10T00:00:00.000Z',
          updatedAt: '2026-12-10T00:00:00.000Z',
          connectionState: 'connected',
          pattern: null,
        },
      ],
      nextCursor: null,
      banners: { heldProjects: ['Alpha'], disconnectedProjects: ['Alpha'] },
      empty: false,
      emptyMessage: 'Nothing waiting',
      sections: {},
    };
    const html = renderToStaticMarkup(createElement(ApprovalsScreen, { view, highlightItemId: 'i1' }));
    expect(html).toContain('Safe reply');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('₹499');
    expect(html).toContain('javascript:alert(1)');
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('ApprovalCardActions'.length > 0 ? 'data-testid="edit-i1"' : '');
    expect(html).toContain('data-testid="approve-i1"');
    expect(html).toContain('data-testid="reject-i1"');
  });

  it('BrainScreen renders four signals with formulas and not enough data, decorative art aria-hidden', () => {
    const view: BrainView = {
      project: { projectId: 'p1', name: 'Alpha', niche: 'Niche', lifecycle: 'Active' },
      reports: [],
      strategy: null,
      decisions: [],
      latestDecision: null,
      playbook: [],
      signals: [
        { key: 'market', label: 'Market', value: 'not enough data', measured: false, inputs: 'U3', formula: 'formula', window: '7-day window', source: 'U3' },
        { key: 'content', label: 'Content', value: 'not enough data', measured: false, inputs: 'U7', formula: 'formula', window: '7-day window', source: 'U7' },
        { key: 'offer', label: 'Offer', value: 'not enough data', measured: false, inputs: 'U3', formula: 'formula', window: '7-day window', source: 'U3' },
        { key: 'budget', label: 'Budget', value: '100 paise remaining', measured: true, inputs: 'U2', formula: 'formula', window: '7-day window', source: 'U2' },
      ],
      budget: { ok: true, data: { portfolio: { limitMinor: 100, spentMinor: 0, reservedMinor: 0, remainingMinor: 100 }, daily: [], pendingOverCap: [], asOf: '' } },
      canPreparePlanChange: false,
      canPrepareReason: 'No change waiting.',
      sections: {},
    };
    const html = renderToStaticMarkup(createElement(BrainScreen, { view }));
    expect(html).toContain('It knows the business.');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('not enough data');
    expect(html).toContain('formula');
    expect(html).toContain('data-testid="brain-ask-input"');
  });

  it('pure UI helpers clear tokens, map notices and overcap states', () => {
    const token = editableTokenState('secret');
    expect(token).toEqual({ token: 'secret', cleared: false });
    expect(clearTokenState()).toEqual({ token: '', cleared: true });
    // Failed and successful create responses both clear the optional connect token from state/DOM.
    expect(tokenStateAfterCreateSubmit({ ok: false })).toEqual({ token: '', cleared: true });
    expect(tokenStateAfterCreateSubmit({ ok: true })).toEqual({ token: '', cleared: true });
    expect(noticeFromQuery('connect_failed')).toBe('connect_failed');
    expect(noticeFromQuery(['connect_failed'])).toBe('connect_failed');
    expect(noticeFromQuery('run_refused')).toBeNull();
    expect(noticeMessage('connect_failed')).toMatch(/project was created/i);
    expect(noticeMessage(null)).toBeNull();
    expect(overcapStateLabel('Active')).toBe('Active');
    expect(overcapStateLabel('Consumed')).toBe('Consumed');
    expect(overcapStateLabel('Expired')).toBe('Expired');
  });
});
