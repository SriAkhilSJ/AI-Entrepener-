import Link from 'next/link';
import type { ReactNode } from 'react';
import type {
  ApprovalsView,
  BrainView,
  PortfolioView,
  ProjectView,
  SettingsView,
  StudioView,
} from '@/foundation/console/types';
import { formatPaise, istDateLabel } from '@/foundation/console/format';
import {
  ApprovalCardActions,
  AutonomyControl,
  BrainAskConversation,
  CapRaiseForm,
  DataControls,
  InstagramConnectForm,
  InstagramDisconnectButton,
  LifecycleControl,
  OwnerQuestionForm,
  OverCapForm,
  PendingOverCapList,
  PreparePlanChangeButton,
  ProviderSwitchForm,
  RefundAction,
  ResearchNicheButton,
  GenerateReelControl,
  RunNowControl,
  RunWeeklyAnalysisButton,
  StudioRetryControl,
  SubmitForReviewButton,
} from './islands';
import {
  Banner,
  EmptyState,
  InlineChart,
  KpiCard,
  Money,
  Panel,
  SafeAnchor,
  Skeleton,
  StatusBadge,
  Table,
} from './primitives';

function SectionBanner({ result, name }: { result: { ok: boolean; failedSection?: string; message?: string; lastUpdated?: string } | undefined; name: string }) {
  if (!result || result.ok) return null;
  return (
    <Banner tone="warning" title={`${name} could not be loaded.`} testId={`section-error-${name}`}>
      {result.message ?? 'Try again in a moment.'}
      {result.lastUpdated ? ` Showing last updated values from ${result.lastUpdated}.` : ''}
    </Banner>
  );
}

export function PortfolioScreen({ view }: { view: PortfolioView }) {
  const waiting = view.signal.waitingCount;
  return (
    <div data-testid="portfolio-ready" className="console-row-list">
      <div>
        <h1>{view.ownerName.split('@')[0]} — Portfolio</h1>
        <p className="console-muted">{istDateLabel(new Date())}</p>
      </div>
      <SectionBanner name="projects" result={view.sections['projects']} />
      <SectionBanner name="money" result={view.sections['money']} />
      <SectionBanner name="budget" result={view.sections['budget']} />
      <div className="console-kpi-grid">
        <KpiCard
          label="Total revenue"
          value={view.summary.moneyAvailable ? formatPaise(view.summary.lifetimeRevenueMinor ?? 0) : 'not enough data'}
          sourceNote="Confirmed sales from U6 · lifetime"
        />
        <KpiCard
          label="Total profit"
          value={view.summary.moneyAvailable ? formatPaise(view.summary.profitMinor ?? 0) : 'not enough data'}
          sourceNote="Confirmed revenue + commissions − expenses"
        />
        <KpiCard
          label="Active projects"
          value={view.summary.activeCount === null ? 'unavailable' : String(view.summary.activeCount)}
          sourceNote="Paused or disconnected not counted"
        />
        <KpiCard
          label="Total leads"
          value={view.summary.totalLeads === null ? 'not enough data' : String(view.summary.totalLeads)}
          sourceNote="Measured sales facts (30 days)"
        />
      </div>
      <Panel title="Signal line">
        <p data-testid="weakest-gate">
          {view.signal.measured
            ? `Reach ${view.signal.reach} · `
            : 'Reach not enough data yet · '}
          Weakest gate:{' '}
          {view.signal.weakestGate ? (
            <StatusBadge
              tone="warning"
              label={`${view.signal.weakestGate.gate} (${view.signal.weakestGateSource})`}
            />
          ) : (
            <span>not enough data yet</span>
          )}{' '}
          ·{' '}
          <Link href="/console/approvals">
            {waiting === null ? 'Waiting count unavailable' : `${waiting} waiting`}
          </Link>
        </p>
      </Panel>
      <Panel title="Projects">
        {view.projects.length === 0 ? (
          <EmptyState
            title="Create your first project"
            sentence="Start with one niche and one business model. You can connect Instagram now or later."
          />
        ) : (
          <div className="console-row-list">
            {view.projects.map((project) => (
              <div key={project.projectId} className="console-row" data-testid={`project-row-${project.projectId}`}>
                <div>
                  <Link href={`/console/projects/${project.projectId}`}>
                    <strong>{project.name}</strong>
                  </Link>
                  <div className="console-muted">
                    {project.niche} · {project.businessModel}
                  </div>
                  <div className="console-muted">
                    {project.connected ? `@${project.instagramUsername ?? 'connected'}` : 'not connected'}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <StatusBadge
                    tone={project.lifecycle === 'Paused' ? 'warning' : 'positive'}
                    label={project.lifecycle}
                  />
                  {project.connected ? null : <StatusBadge tone="warning" label="Not connected" />}
                  <span>{project.revenueMinor === null ? 'not enough data' : formatPaise(project.revenueMinor)}</span>
                  {project.growthPercent !== null ? (
                    <span className="console-muted">{project.growthPercent.toFixed(1)}%</span>
                  ) : null}
                  <LifecycleControl projectId={project.projectId} lifecycle={project.lifecycle} />
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>
      <div className="console-grid-2">
        <Panel title="Revenue, 30 days">
          <InlineChart
            kind="area"
            values={view.charts.revenue30d}
            labels={view.charts.revenue30d.map((v) => formatPaise(v))}
            ariaLabel={`Revenue chart, ${view.charts.revenue30d.length} points`}
            testId="revenue-chart"
          />
        </Panel>
        <Panel title="Project performance">
          <InlineChart
            kind="donut"
            values={view.charts.projectShare.map((p) => p.sharePercent)}
            labels={view.charts.projectShare.map((p) => `${p.name} ${p.sharePercent.toFixed(0)}%`)}
            ariaLabel={`Project share donut: ${view.charts.projectShare.map((p) => `${p.name} ${p.sharePercent.toFixed(0)}%`).join(', ') || 'no data'}`}
            testId="performance-donut"
          />
        </Panel>
      </div>
      <div className="console-grid-2">
        <Panel title="Portfolio budget">
          {view.budget === null ? (
            <p className="console-muted">Budget unavailable — caps could not be read or no project exists yet.</p>
          ) : (
            <>
              <p>
                Used {formatPaise(view.budget.portfolio.spentMinor)} of {formatPaise(view.budget.portfolio.limitMinor)} ·
                remaining {formatPaise(view.budget.portfolio.remainingMinor)} · resets {`00:00 IST`}
              </p>
              <InlineChart
                kind="progress"
                values={[
                  view.budget.portfolio.limitMinor > 0
                    ? (view.budget.portfolio.spentMinor / view.budget.portfolio.limitMinor) * 100
                    : 0,
                ]}
                labels={[`${formatPaise(view.budget.portfolio.spentMinor)} of ${formatPaise(view.budget.portfolio.limitMinor)}`]}
                ariaLabel={`Portfolio budget ${formatPaise(view.budget.portfolio.spentMinor)} of ${formatPaise(view.budget.portfolio.limitMinor)}`}
              />
            </>
          )}
        </Panel>
        <Panel title="Campaign ROI">
          {!view.campaignRoi.available ? (
            <p>not enough data</p>
          ) : (
            <Table
              caption="Campaign ROI from recorded facts"
              headers={['Campaign', 'Revenue', 'Spend', 'ROI', 'Status']}
              rows={view.campaignRoi.rows.map((row) => [
                row.name,
                formatPaise(row.revenueMinor),
                formatPaise(row.spendMinor),
                row.roi === null ? 'not enough data' : row.roi.toFixed(2),
                row.unprofitable ? <StatusBadge key="u" tone="danger" label="Unprofitable" /> : 'OK',
              ])}
            />
          )}
        </Panel>
      </div>
      <div className="console-grid-2">
        <Panel title="Today's AI activity">
          {view.today.length === 0 ? (
            <p className="console-muted">no activity yet</p>
          ) : (
            <ul>
              {view.today.map((line, i) => (
                <li key={i}>
                  {line.action} — {line.occurredAt}
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Upcoming">
          <p>
            {view.upcoming.waitingCount === null
              ? 'Waiting count unavailable'
              : `${view.upcoming.waitingCount} waiting for approval`}{' '}
            ·{' '}
            {view.upcoming.pendingOverCapCount === null
              ? 'over-cap approval list unavailable'
              : `${view.upcoming.pendingOverCapCount} active one-operation approval${
                  view.upcoming.pendingOverCapCount === 1 ? '' : 's'
                }`}
          </p>
          <Link href="/console/approvals">Open Approvals</Link>
        </Panel>
      </div>
    </div>
  );
}

export function ApprovalsScreen({ view, highlightItemId }: { view: ApprovalsView; highlightItemId?: string }) {
  return (
    <div className="console-row-list" data-testid="approvals-ready">
      <h1>Approvals</h1>
      <SectionBanner name="queue" result={view.sections['queue']} />
      {view.banners.heldProjects.length > 0 ? (
        <Banner tone="warning" title="Held while paused:">
          {view.banners.heldProjects.join(', ')} — nothing publishes until you resume.
        </Banner>
      ) : null}
      {view.banners.disconnectedProjects.length > 0 ? (
        <Banner tone="warning" title="Publishing blocked:">
          Instagram is not connected for {view.banners.disconnectedProjects.join(', ')}.
        </Banner>
      ) : null}
      {view.empty ? (
        <EmptyState title="All clear" sentence={view.emptyMessage} testId="approvals-empty" />
      ) : (
        <div className="console-row-list">
          {view.items.map((item) => (
            <article
              key={item.itemId}
              className="console-panel"
              id={`item-${item.itemId}`}
              data-testid={`approval-card-${item.itemId}`}
              tabIndex={highlightItemId === item.itemId ? -1 : undefined}
            >
              <div className="console-panel-head">
                <div>
                  <strong>{item.projectName}</strong> · {item.kind} · v{item.version} · {item.contentHash.slice(0, 10)}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {item.held ? <StatusBadge tone="warning" label="Held" /> : null}
                  <StatusBadge tone={item.state === 'Waiting' ? 'neutral' : 'positive'} label={item.state} />
                </div>
              </div>
              {item.kind === 'content' ? (
                <div className="console-row-list">
                  {/*
                    Reel preview uses the owner-authenticated media route; the
                    media object belongs to this project and is streamed from
                    the private Supabase media bucket.
                  */}
                  {item.preview['format'] === 'reel' && (() => {
                    const mediaList = Array.isArray(item.preview['media']) ? item.preview['media'] : [];
                    const first = mediaList[0] as { mediaId?: unknown } | undefined;
                    const mediaId = first && typeof first.mediaId === 'string' ? first.mediaId : null;
                    return mediaId ? (
                      <video
                        data-testid={`reel-preview-${item.itemId}`}
                        controls
                        muted
                        playsInline
                        preload="metadata"
                        src={`/api/console/studio/media/${encodeURIComponent(mediaId)}?projectId=${encodeURIComponent(item.projectId)}`}
                        style={{ width: '100%', maxWidth: 360, maxHeight: 520, borderRadius: 16, background: '#0f1b2d' }}
                      />
                    ) : null;
                  })()}
                  {(() => {
                    const rp = item.preview['reelPlan'];
                    if (!rp || typeof rp !== 'object' || Array.isArray(rp)) return null;
                    const plan = rp as Record<string, unknown>;
                    const hook = typeof plan['hook'] === 'string' ? plan['hook'] : '';
                    const scenes = Array.isArray(plan['scenes']) ? plan['scenes'].length : 0;
                    const disclosure = typeof plan['fictionalDisclosure'] === 'string' ? plan['fictionalDisclosure'] : '';
                    return (
                      <div>
                        {hook ? <p><strong>Reel hook:</strong> {hook}</p> : null}
                        <p className="console-muted">
                          {scenes} scenes · {typeof plan['durationSec'] === 'number' ? `${plan['durationSec']}s` : 'duration unknown'}
                          {typeof plan['callToAction'] === 'string' ? ` · CTA: ${plan['callToAction']}` : ''}
                        </p>
                        {disclosure ? <p className="console-muted">{disclosure}</p> : null}
                      </div>
                    );
                  })()}
                  {typeof item.preview['disclosure'] === 'string' ? (
                    <p>
                      <StatusBadge tone="warning" label="Disclosure" /> {item.preview['disclosure']}
                    </p>
                  ) : null}
                  <p>{String(item.preview['captionPreview'] ?? item.preview['caption'] ?? '')}</p>
                  {item.preview['linkUrl'] ? (
                    <p>
                      Link: <SafeAnchor raw={item.preview['linkUrl']} />
                    </p>
                  ) : null}
                </div>
              ) : null}
              {item.kind === 'listing' ? (
                <div>
                  <p>
                    <strong>{String(item.preview['title'] ?? item.preview['caption'] ?? '')}</strong> —{' '}
                    {typeof item.preview['priceMinor'] === 'number'
                      ? formatPaise(item.preview['priceMinor'])
                      : typeof item.preview['price'] === 'number'
                        ? formatPaise(item.preview['price'])
                        : 'price unavailable'}
                  </p>
                  <p>{String(item.preview['whatBuyerReceives'] ?? '')}</p>
                  <p>
                    Link: <SafeAnchor raw={item.preview['linkUrl']} />
                  </p>
                </div>
              ) : null}
              {item.kind === 'dm_reply' ? (
                <div>
                  <p>To: {String(item.preview['to'] ?? '')}</p>
                  <p>{String(item.preview['text'] ?? '')}</p>
                </div>
              ) : null}
              {item.kind === 'plan_change' || item.kind === 'niche_change' ? (
                <div>
                  <p>
                    Change: {String(item.preview['current'] ?? '')} → {String(item.preview['proposed'] ?? item.preview['proposal'] ?? '')}
                  </p>
                  <p className="console-muted">Evidence: {JSON.stringify(item.preview['evidence'] ?? '')}</p>
                  {item.pattern ? (
                    <p>
                      <StatusBadge tone="neutral" label={`${item.pattern.confidence} confidence`} /> {item.pattern.pattern}
                    </p>
                  ) : null}
                  {item.kind === 'niche_change' ? <StatusBadge tone="warning" label="Needs owner approval" /> : null}
                </div>
              ) : null}
              {item.state === 'Waiting' ? (
                <ApprovalCardActions
                  projectId={item.projectId}
                  itemId={item.itemId}
                  version={item.version}
                  contentHash={item.contentHash}
                  kind={item.kind}
                  preview={item.preview}
                />
              ) : null}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

function LearningPanel({ projectId, learning }: { projectId: string; learning: ProjectView['learning'] }) {
  if (!learning.ok) return <Banner tone="warning">{learning.message}</Banner>;
  const data = learning.data;
  if (!data.available) return <p className="console-muted">{data.message}</p>;
  return (
    <div className="console-row-list">
      {data.analyses.length === 0 ? (
        <p>not enough data</p>
      ) : (
        <ul>
          {data.analyses.map((a) => (
            <li key={a.analysisId}>
              {a.weekKey}: {a.state === 'NotEnoughData' ? 'not enough data' : a.state} · weakest gate{' '}
              {a.weakestGate ?? 'not enough data'} · {a.patternSummary ?? ''}
            </li>
          ))}
        </ul>
      )}
      <div>
        <h3>Playbook</h3>
        {data.playbook.length === 0 ? (
          <p className="console-muted">No patterns yet.</p>
        ) : (
          <ul>
            {data.playbook.map((p) => (
              <li key={p.entryId}>
                {p.pattern} — {p.confidence} confidence, {p.evidenceCount} evidence row{p.evidenceCount === 1 ? '' : 's'}
                {p.state === 'Retired' ? ' · Retired' : ''}
              </li>
            ))}
          </ul>
        )}
      </div>
      {data.openOwnerQuestion ? (
        <Panel title="Owner question">
          <p>{data.openOwnerQuestion.question}</p>
          <OwnerQuestionForm projectId={projectId} analysisId={data.openOwnerQuestion.analysisId} />
        </Panel>
      ) : null}
      <RunWeeklyAnalysisButton projectId={projectId} />
    </div>
  );
}

export function ProjectScreen({
  view,
  notice,
}: {
  view: ProjectView;
  notice?: 'connect_failed' | null;
}) {
  const connection = view.connection.ok ? view.connection.data : null;
  const budget = view.budget.ok ? view.budget.data : null;
  const sales = view.sales.ok ? view.sales.data : null;
  const brain = view.brain.ok ? view.brain.data : null;
  return (
    <div className="console-row-list" data-testid="project-ready">
      <div className="console-panel-head">
        <div>
          <h1>{view.project.name}</h1>
          <p className="console-muted">
            {view.project.niche} · {view.project.businessModel} ·{' '}
            <StatusBadge
              tone={view.project.lifecycle === 'Paused' ? 'warning' : 'positive'}
              label={view.project.lifecycle}
            />
          </p>
        </div>
        <div className="console-panel-actions">
          <RunNowControl projectId={view.project.projectId} disabled={view.project.lifecycle === 'Paused'} />
          <LifecycleControl projectId={view.project.projectId} lifecycle={view.project.lifecycle} />
          <Link href={`/console/projects/${view.project.projectId}/brain`}>Open Brain</Link>
          <Link href={`/console/projects/${view.project.projectId}/studio`}>Open Studio</Link>
        </div>
      </div>
      {notice === 'connect_failed' ? (
        <Banner tone="warning" title="Instagram not connected." role="alert" testId="notice-banner">
          The project was created, but the Instagram account could not be connected. Connect it below or in Settings.
        </Banner>
      ) : null}
      {view.project.lifecycle === 'Paused' ? (
        <Banner tone="warning" title="Project paused.">
          {view.project.lifecycleReason || 'Nothing publishes or runs until you resume.'}
        </Banner>
      ) : null}
      {connection && connection.state !== 'connected' ? (
        <Banner tone="warning" title="Instagram not connected.">
          Publishing is blocked. {connection.message}
        </Banner>
      ) : null}
      <SectionBanner name="connection" result={view.sections['connection']} />
      <SectionBanner name="budget" result={view.sections['budget']} />
      <SectionBanner name="queue" result={view.sections['queue']} />
      <SectionBanner name="sales" result={view.sections['sales']} />
      <SectionBanner name="learning" result={view.sections['learning']} />

      <div className="console-kpi-grid">
        <KpiCard
          label="Revenue"
          value={sales?.available ? formatPaise(sales.confirmedRevenueMinor) : 'not enough data yet'}
          sourceNote="U6 confirmed sales"
        />
        <KpiCard label="Reach" value="not enough data yet" sourceNote="U7 measured 7-day reach" />
        <KpiCard label="Clicks — Instagram native" value="not enough data yet" sourceNote="U5 insights" />
        <KpiCard label="Clicks — Tracked links" value="not enough data yet" sourceNote="U6 click-outs" />
      </div>

      <Panel title="Queue (open only)">
        {!view.queue.ok ? (
          <p>Queue unavailable.</p>
        ) : view.queue.data.length === 0 ? (
          <p className="console-muted">Nothing waiting — the next run is at 04:00 IST</p>
        ) : (
          <ul>
            {view.queue.data.map((row) => (
              <li key={row.itemId} className="console-row">
                <span>
                  {row.kind} · {row.captionPreview}
                </span>
                <Link href={`/console/approvals?item=${row.itemId}`}>Open</Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <div className="console-grid-2">
        <Panel title="Brain (compact)">
          {brain?.strategy ? (
            <p>
              Strategy: {brain.strategy.niche} — {brain.strategy.angle}
            </p>
          ) : (
            <p className="console-muted">No research or strategy yet.</p>
          )}
          {brain?.latestDecision ? (
            <p>
              Last decision: {brain.latestDecision.objective} — {brain.latestDecision.evaluation ?? 'not evaluated'}
            </p>
          ) : null}
          <div className="console-row-list">
            <BrainAskConversation projectId={view.project.projectId} />
            <PreparePlanChangeButton
              projectId={view.project.projectId}
              canPrepare={Boolean(brain?.latestDecision?.proposedChange)}
              reason={brain?.latestDecision?.proposedChange ? null : 'No change waiting.'}
            />
          </div>
        </Panel>
        <Panel title="Instagram">
          {connection ? (
            <div className="console-row-list">
              <p>
                <StatusBadge
                  tone={connection.state === 'connected' ? 'positive' : 'warning'}
                  label={
                    connection.state === 'connected'
                      ? 'Connected'
                      : connection.state === 'reconnect_failed'
                        ? 'Reconnect failed'
                        : 'Not connected'
                  }
                />{' '}
                {connection.username ? `@${connection.username}` : connection.message}
              </p>
              <p className="console-muted">
                Token expiry: {connection.tokenExpiry ?? 'Expiry not reported'}
              </p>
              <div className="console-panel-actions">
                <InstagramConnectForm
                  projectId={view.project.projectId}
                  reconnect={connection.state !== 'not_connected'}
                  defaultAccountId={connection.providerAccountId ?? ''}
                  defaultUsername={connection.username ?? ''}
                />
                {connection.state === 'connected' ? (
                  <InstagramDisconnectButton projectId={view.project.projectId} />
                ) : null}
              </div>
            </div>
          ) : (
            <p>Connection unavailable.</p>
          )}
        </Panel>
      </div>

      <Panel title="Budget">
        {budget ? (
          <div className="console-row-list">
            <p>
              Portfolio: {formatPaise(budget.portfolio.spentMinor)} spent of {formatPaise(budget.portfolio.limitMinor)} ·
              remaining {formatPaise(budget.portfolio.remainingMinor)} · resets 00:00 IST
            </p>
            {budget.daily.map((d) => (
              <p key={d.projectId}>
                Daily: {formatPaise(d.spentMinor)} spent of {formatPaise(d.limitMinor)} · remaining{' '}
                {formatPaise(d.remainingMinor)} · resets 00:00 IST
              </p>
            ))}
            {budget.pendingOverCap.length > 0 ? <PendingOverCapList pending={budget.pendingOverCap} /> : null}
          </div>
        ) : (
          <p>Budget unavailable.</p>
        )}
      </Panel>

      <Panel title="Sales">
        {sales && !sales.available ? (
          <p className="console-muted">Sales is not available in this build yet.</p>
        ) : sales ? (
          <div className="console-row-list">
            <div className="console-kpi-grid">
              <KpiCard label="Confirmed revenue" value={formatPaise(sales.confirmedRevenueMinor)} sourceNote="Confirmed only; estimates separate" />
              <KpiCard label="Confirmed commissions" value={formatPaise(sales.confirmedCommissionsMinor)} sourceNote={`Estimate kept separate: ${formatPaise(sales.estimatedCommissionsMinor)}`} />
              <KpiCard label="Confirmed expenses" value={formatPaise(sales.confirmedExpensesMinor)} sourceNote="Refunds" />
              <KpiCard label="Profit" value={formatPaise(sales.profitMinor)} sourceNote={sales.roi === null ? 'ROI not enough data' : `ROI ${sales.roi.toFixed(2)}`} />
            </div>
            {sales.sales.length > 0 ? (
              <>
                <Table
                  caption="Sales and delivery"
                  headers={['Sale', 'Amount', 'State', 'Delivery', 'Downloads']}
                  rows={sales.sales.map((s) => [
                    s.saleId,
                    formatPaise(s.amountMinor),
                    s.state,
                    s.delivery ? `${s.delivery.state} · expires ${s.delivery.expiresAt}` : 'not issued',
                    s.delivery ? `${s.delivery.downloadCount} / ${s.delivery.maxDownloads}` : '—',
                  ])}
                />
                <RefundAction
                  projectId={view.project.projectId}
                  sales={sales.sales.map((s) => ({ saleId: s.saleId, amountMinor: s.amountMinor, state: s.state }))}
                />
              </>
            ) : null}
            {sales.refunds.length > 0 ? (
              <Table
                caption="Refunds"
                headers={['Refund', 'Sale', 'Amount', 'State', 'Manual resolve']}
                rows={sales.refunds.map((r) => [
                  r.refundId,
                  r.saleId,
                  formatPaise(r.amountMinor),
                  r.state,
                  r.manualResolveRequired ? 'Check required' : '—',
                ])}
              />
            ) : null}
            {sales.contentDeals.length > 0 ? (
              <Table
                caption="Content deals"
                headers={['Deal', 'Client', 'Deliverables', 'State', 'Payment', 'Amount']}
                rows={sales.contentDeals.map((d) => [
                  d.title,
                  d.clientRef,
                  d.deliverables.map((del) => `${del.name}: ${del.approvalState}`).join(', '),
                  d.state,
                  d.paymentConfirmed ? `Confirmed ${d.paymentConfirmedAt ?? ''}` : 'Not confirmed',
                  formatPaise(d.amountMinor),
                ])}
              />
            ) : null}
          </div>
        ) : (
          <p>Sales unavailable.</p>
        )}
      </Panel>

      <Panel title="Learning">
        <LearningPanel projectId={view.project.projectId} learning={view.learning} />
      </Panel>

      <Panel title="Activity">
        {!view.activity.ok ? (
          <p>Activity unavailable.</p>
        ) : view.activity.data.length === 0 ? (
          <p className="console-muted">no activity yet</p>
        ) : (
          <ul>
            {view.activity.data.map((row, i) => (
              <li key={i}>
                {row.action} · {row.occurredAt}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

export function StudioScreen({ view }: { view: StudioView }) {
  return (
    <div className="console-row-list" data-testid="studio-ready">
      <div className="console-panel-head">
        <div>
          <h1>Content studio</h1>
          <p className="console-muted">{view.project.name}</p>
        </div>
        <div className="console-panel-actions">
          <RunNowControl projectId={view.project.projectId} disabled={view.banners.paused} />
          <GenerateReelControl projectId={view.project.projectId} disabled={view.banners.paused} />
        </div>
      </div>
      {view.banners.paused ? <Banner tone="warning">Project paused; runs and renders are held.</Banner> : null}
      {view.banners.disconnected ? <Banner tone="warning">Instagram not connected; publishing is blocked.</Banner> : null}
      {view.lastRunStatus ? <p className="console-muted">Last job: {view.lastRunStatus}</p> : null}
      {view.lastReelJob ? (
        <p className="console-muted" data-testid="last-reel-job">
          Last reel job: {view.lastReelJob.status}
          {view.lastReelJob.lastError ? ` — ${view.lastReelJob.lastError}` : ''}
        </p>
      ) : null}
      {view.items.length === 0 ? (
        <EmptyState
          title="No drafts yet"
          sentence="No drafts yet — run now to produce the first set."
        />
      ) : (
        <div className="console-grid-2">
          {view.items.map((item) => (
            <article key={item.contentItemId} className="console-panel">
              <h2>
                {item.format === 'reel' ? 'Reel' : item.format === 'carousel' ? 'Carousel' : 'Image'} · {item.status}
              </h2>
              <p className="console-muted">{item.objective}</p>
              {item.previewUrl ? (
                <video
                  data-testid={`studio-reel-preview-${item.contentItemId}`}
                  controls
                  muted
                  playsInline
                  preload="metadata"
                  src={item.previewUrl}
                  style={{ width: '100%', maxWidth: 320, maxHeight: 480, borderRadius: 16, background: '#0f1b2d' }}
                />
              ) : null}
              {item.reel ? (
                <p className="console-muted" data-testid={`studio-reel-meta-${item.contentItemId}`}>
                  {item.reel.scenes} scenes · {item.reel.durationSec}s · Hook: {item.reel.hook}
                  {item.reel.disclosure ? ` · ${item.reel.disclosure}` : ''}
                </p>
              ) : null}
              <p>{item.captionPreview}</p>
              <p>
                <StatusBadge
                  tone={item.renderStatus === 'failed' ? 'danger' : item.renderStatus === 'succeeded' ? 'positive' : 'neutral'}
                  label={item.renderStatus ? `Render ${item.renderStatus}` : 'Not rendered'}
                />
                {item.reviewState ? (
                  <StatusBadge
                    tone={item.reviewState === 'Approved' ? 'positive' : item.reviewState === 'Rejected' ? 'danger' : 'warning'}
                    label={`Review ${item.reviewState}`}
                  />
                ) : null}
                {item.evaluation ? (
                  <span className="console-muted">
                    {' '}
                    Quality {item.evaluation.passed ? 'passed' : 'failed'} ({item.evaluation.quality})
                  </span>
                ) : null}
              </p>
              {item.failureReason ? <Banner tone="warning">{item.failureReason}</Banner> : null}
              <div className="console-panel-actions">
                <StudioRetryControl projectId={view.project.projectId} contentItemId={item.contentItemId} />
                {item.openHref ? (
                  <Link href={item.openHref}>Open in Approvals</Link>
                ) : (
                  <SubmitForReviewButton projectId={view.project.projectId} contentItemId={item.contentItemId} />
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export function BrainScreen({ view }: { view: BrainView }) {
  return (
    <div className="console-row-list" data-testid="brain-ready">
      <div>
        <h1>It knows the business.</h1>
        <p className="console-muted">
          {view.project.name} · {view.project.niche}
        </p>
      </div>
      <div aria-hidden="true" style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
        <div className="console-hero-orb" />
        <div className="console-rings" />
        <div className="console-scanline" style={{ width: 120 }} />
      </div>
      <div className="console-kpi-grid">
        {view.signals.map((signal) => (
          <KpiCard
            key={signal.key}
            label={signal.label}
            value={signal.value}
            sourceNote={`${signal.inputs} · ${signal.formula} · ${signal.window} · ${signal.source}`}
          />
        ))}
      </div>
      <div className="console-grid-2">
        <Panel title="Memory">
          <p>
            Niche rule: current niche is <strong>{view.project.niche}</strong>; changes require approval.
          </p>
          <p>Affiliate-first rule: recommend what helps the audience; nothing public without approval.</p>
          {view.playbook.length === 0 ? (
            <p className="console-muted">No playbook patterns yet.</p>
          ) : (
            <ul>
              {view.playbook.map((p) => (
                <li key={p.entryId}>
                  {p.pattern} — {p.confidence}
                  {p.state === 'Retired' ? ' · Retired' : ''} ({p.evidence.length} evidence row
                  {p.evidence.length === 1 ? '' : 's'})
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Last decision">
          {view.latestDecision ? (
            <dl>
              <dt>Objective</dt>
              <dd>{view.latestDecision.objective}</dd>
              <dt>Hypothesis</dt>
              <dd>{view.latestDecision.hypothesis}</dd>
              <dt>Evidence</dt>
              <dd>{JSON.stringify(view.latestDecision.evidence)}</dd>
              <dt>Expected</dt>
              <dd>{view.latestDecision.expected}</dd>
              <dt>Actual</dt>
              <dd>{view.latestDecision.actual ?? 'not yet measured'}</dd>
              <dt>Evaluation</dt>
              <dd>{view.latestDecision.evaluation ?? 'not yet evaluated'}</dd>
              <dt>Next</dt>
              <dd>{view.latestDecision.next ?? 'No change waiting'}</dd>
            </dl>
          ) : (
            <p className="console-muted">No decision record yet.</p>
          )}
          <PreparePlanChangeButton
            projectId={view.project.projectId}
            canPrepare={view.canPreparePlanChange}
            reason={view.canPrepareReason}
          />
        </Panel>
      </div>
      <Panel title="Conversation">
        <BrainAskConversation projectId={view.project.projectId} />
      </Panel>
      {view.reports.length === 0 ? (
        <Panel title="Research">
          <EmptyState
            title="No research yet"
            sentence="Research this niche to build a sourced strategy, or run now to produce drafts."
            action={<ResearchNicheButton projectId={view.project.projectId} niche={view.project.niche} />}
          />
        </Panel>
      ) : (
        <Panel title="Research reports">
          <ul>
            {view.reports.map((r) => (
              <li key={r.reportId}>
                {r.niche} — {r.status} · {r.createdAt}
              </li>
            ))}
          </ul>
          <ResearchNicheButton projectId={view.project.projectId} niche={view.project.niche} />
        </Panel>
      )}
    </div>
  );
}

export function SettingsScreen({ view }: { view: SettingsView }) {
  const caps = view.caps.ok ? view.caps.data : [];
  const providers = view.providers.ok ? view.providers.data : [];
  const instagram = view.instagram.ok ? view.instagram.data : [];
  return (
    <div className="console-row-list" data-testid="settings-ready">
      <h1>Settings</h1>
      <SectionBanner name="identity" result={view.sections['identity']} />
      <SectionBanner name="caps" result={view.sections['caps']} />
      <SectionBanner name="providers" result={view.sections['providers']} />
      <SectionBanner name="instagram" result={view.sections['instagram']} />
      <SectionBanner name="data" result={view.sections['data']} />
      <Panel title="Autonomy">
        <p className="console-muted">Public actions still require your approval in every mode.</p>
        {view.projects.length === 0 ? (
          <p className="console-muted">No projects yet — autonomy is set per project.</p>
        ) : (
          view.projects.map((p) => (
            <div key={p.projectId} className="console-panel">
              <h3>{p.name}</h3>
              <AutonomyControl projectId={p.projectId} initialMode={p.autonomyMode} />
            </div>
          ))
        )}
      </Panel>
      <Panel title="Spending caps">
        {caps.map((entry) => {
          const project = view.projects.find((p) => p.projectId === entry.projectId);
          return (
            <div key={entry.projectId} className="console-row-list">
              <h3>{project?.name ?? entry.projectId}</h3>
              <p>
                Portfolio: {formatPaise(entry.budget.portfolio.spentMinor)} of{' '}
                {formatPaise(entry.budget.portfolio.limitMinor)} · remaining{' '}
                {formatPaise(entry.budget.portfolio.remainingMinor)}
              </p>
              {entry.budget.daily.map((d) => (
                <p key={d.projectId}>
                  Daily: {formatPaise(d.spentMinor)} of {formatPaise(d.limitMinor)} · remaining{' '}
                  {formatPaise(d.remainingMinor)} · resets 00:00 IST
                </p>
              ))}
              <PendingOverCapList pending={entry.budget.pendingOverCap} />
              <CapRaiseForm projectId={entry.projectId} />
              <OverCapForm projectId={entry.projectId} />
            </div>
          );
        })}
      </Panel>
      <Panel title="Providers">
        {providers.map((entry) => {
          const project = view.projects.find((p) => p.projectId === entry.projectId);
          return (
            <div key={entry.projectId} className="console-row-list">
              <h3>{project?.name ?? entry.projectId}</h3>
              {entry.groups.length === 0 ? (
                <p className="console-muted">No provider groups configured.</p>
              ) : (
                <ProviderSwitchForm projectId={entry.projectId} groups={entry.groups} />
              )}
            </div>
          );
        })}
      </Panel>
      <Panel title="Security">
        <p>Owner account: {view.security.email ?? 'unknown'}</p>
        <p>{view.security.sessionPolicy}</p>
        <p>{view.security.rateLimitPolicy}</p>
        <p>{view.security.auditNote}</p>
        <p className="console-muted">No secrets or tokens are displayed.</p>
      </Panel>
      <Panel title="Instagram">
        {instagram.map((entry) => {
          const project = view.projects.find((p) => p.projectId === entry.projectId);
          return (
            <div key={entry.projectId} className="console-row">
              <div>
                <strong>{project?.name ?? entry.projectId}</strong>{' '}
                <StatusBadge
                  tone={entry.display.state === 'connected' ? 'positive' : 'warning'}
                  label={
                    entry.display.state === 'connected'
                      ? 'Connected'
                      : entry.display.state === 'reconnect_failed'
                        ? 'Reconnect failed'
                        : 'Not connected'
                  }
                />
                <div className="console-muted">
                  {entry.display.username ? `@${entry.display.username}` : entry.display.message} · Token expiry:{' '}
                  {entry.display.tokenExpiry ?? 'Expiry not reported'}
                </div>
              </div>
              <div className="console-panel-actions">
                <InstagramConnectForm
                  projectId={entry.projectId}
                  reconnect={entry.display.state !== 'not_connected'}
                  defaultAccountId={entry.display.providerAccountId ?? ''}
                  defaultUsername={entry.display.username ?? ''}
                />
                <InstagramDisconnectButton projectId={entry.projectId} />
              </div>
            </div>
          );
        })}
      </Panel>
      <Panel title="Data and privacy">
        {view.projects.map((p) => (
          <div key={p.projectId}>
            <h3>{p.name}</h3>
            <DataControls projectId={p.projectId} />
          </div>
        ))}
      </Panel>
    </div>
  );
}

export function LoadingSkeleton(): ReactNode {
  return (
    <div>
      <Skeleton variant="kpi" rows={4} />
      <Skeleton rows={4} />
    </div>
  );
}
