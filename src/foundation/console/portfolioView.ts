import type { Db } from '../db/client';
import type { OwnerSession } from '../auth/owner-session';
import { readOwnerIdentity } from '../auth/owner-profile';
import { listApprovalQueue } from '../content/reviewDesk';
import { readCapsView } from '../ledger/caps-view';
import { readCaps } from '../ledger/ledger';
import { readPortfolioMoneySummary } from '../commerce/readModels';
import { readCampaignRoi } from '../learning/readModels';
import { createMetricsVaultPort } from '../learning/metricsVault';
import { latestWeeklyAnalysis } from '../learning/repo';
import { readConnectionDisplay } from '../instagram/connection';
import { auditPage } from '../audit/page';
import { projectRepo, type Project } from '../project/repo';
import { dataOr, safeSection } from './sections';
import { formatDelta } from './format';
import type { BudgetView, CampaignRoiView, PortfolioView, ProjectRowView } from './types';

const DAY_MS = 24 * 60 * 60 * 1000;

export type PortfolioDeps = {
  listProjects: () => Promise<Project[]>;
  readMoney: (projectIds: string[]) => Promise<Awaited<ReturnType<typeof readPortfolioMoneySummary>>>;
  readRoi: (projectId: string) => Promise<Awaited<ReturnType<typeof readCampaignRoi>>>;
  readMetrics: (projectId: string) => Promise<{ measured: boolean; totals: { reach: number; clicks: number; sales: number; revenueMinor: number }; daily: Array<{ date: string; revenueMinor: number }> }>;
  latestAnalysis: (projectId: string) => Promise<Awaited<ReturnType<typeof latestWeeklyAnalysis>>>;
  listQueue: () => Promise<{ items: Array<{ itemId: string; held: boolean }> }>;
  readCaps: (projectId: string) => Promise<Awaited<ReturnType<typeof readCapsView>>>;
  readConnection: (projectId: string) => Promise<Awaited<ReturnType<typeof readConnectionDisplay>>>;
  readAudit: (projectId: string) => Promise<Array<{ action: string; occurredAt: Date }>>;
  readIdentity: () => Promise<{ ownerId: string; email: string } | null>;
};

export function defaultPortfolioDeps(db: Db, owner: OwnerSession, now: () => Date): PortfolioDeps {
  const metricsPort = createMetricsVaultPort(db, { now });
  return {
    listProjects: () => projectRepo(owner.ownerId, { db, now }).list(),
    readMoney: (projectIds) => readPortfolioMoneySummary(db, projectIds, { now }),
    readRoi: (projectId) => readCampaignRoi(db, projectId, { now }),
    readMetrics: (projectId) => {
      const at = now();
      return metricsPort.readMetrics(projectId as never, {
        from: new Date(at.getTime() - 30 * DAY_MS).toISOString(),
        to: at.toISOString(),
      });
    },
    latestAnalysis: (projectId) => latestWeeklyAnalysis(db, projectId),
    listQueue: () => listApprovalQueue(db, owner.ownerId, { limit: 50, now }),
    readCaps: (projectId) => readCapsView(db, owner.ownerId, projectId, { now }),
    readConnection: (projectId) => readConnectionDisplay(db, projectId),
    readAudit: (projectId) =>
      auditPage(db, projectId, { ownerId: owner.ownerId, limit: 5 }),
    readIdentity: () => readOwnerIdentity(db, owner.ownerId),
  };
}

export async function readPortfolioView(
  db: Db,
  owner: OwnerSession,
  options: { now?: () => Date; deps?: Partial<PortfolioDeps> } = {},
): Promise<PortfolioView> {
  const now = options.now ?? (() => new Date());
  const base = defaultPortfolioDeps(db, owner, now);
  const deps: PortfolioDeps = { ...base, ...options.deps };
  const at = now();

  const projectsPromise = deps.listProjects();
  const [projectsSection, identitySection, queueSection, activitySection] = await Promise.all([
    safeSection('projects', () => projectsPromise),
    safeSection('identity', () => deps.readIdentity()),
    safeSection('queue', () => deps.listQueue()),
    safeSection('activity', async () => {
      const list = await projectsPromise.catch(() => [] as Project[]);
      const pages = await Promise.all(
        list.slice(0, 10).map((p) =>
          deps.readAudit(p.projectId).catch(() => [] as Array<{ action: string; occurredAt: Date }>),
        ),
      );
      return pages
        .flat()
        .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())
        .slice(0, 6)
        .map((row) => ({ action: row.action, occurredAt: row.occurredAt.toISOString() }));
    }),
  ]);

  const projects = dataOr(projectsSection, []);
  const projectIds = projects.map((p) => p.projectId);

  const [realMoneySection, roiSection, metricsSection, analysisSection, capsSection, connectionsSection] =
    await Promise.all([
      safeSection('money', () => deps.readMoney(projectIds)),
      safeSection('campaignRoi', async () => {
        if (projectIds.length === 0) return { available: false, rows: [] } as CampaignRoiView;
        const results = await Promise.all(projectIds.map((id) => deps.readRoi(id)));
        const rows = results.flatMap((r) => r.rows);
        return { available: results.some((r) => r.available) || rows.length > 0, rows } as CampaignRoiView;
      }),
      safeSection('metrics', async () => {
        const metrics = await Promise.all(
          projectIds.map((id) =>
            deps.readMetrics(id).catch(() => ({
              measured: false,
              totals: { reach: 0, clicks: 0, sales: 0, revenueMinor: 0 },
              daily: [],
            })),
          ),
        );
        const measured = metrics.some((m) => m.measured);
        const reach = measured ? metrics.reduce((sum, m) => sum + (m.measured ? m.totals.reach : 0), 0) : null;
        const leads = measured ? metrics.reduce((sum, m) => sum + (m.measured ? m.totals.sales : 0), 0) : null;
        return { measured, reach, leads, metrics };
      }),
      safeSection('weakestGate', async () => {
        const analyses = await Promise.all(projectIds.map((id) => deps.latestAnalysis(id).catch(() => null)));
        const ready = analyses
          .filter((a): a is NonNullable<typeof a> => a !== null && a.state === 'Ready' && a.weakestGate !== null)
          .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
        const latest = ready[0] ?? null;
        return latest
          ? { gate: latest.weakestGate as string, numbers: latest.gateNumbers }
          : null;
      }),
      safeSection('budget', async () => {
        if (projectIds.length === 0) {
          const nowIso = at.toISOString();
          return {
            portfolio: {
              limitMinor: 50000,
              spentMinor: 0,
              reservedMinor: 0,
              remainingMinor: 50000,
            },
            daily: [],
            pendingOverCap: [],
            asOf: nowIso,
          } satisfies BudgetView;
        }
        const views = await Promise.all(projectIds.map((id) => deps.readCaps(id)));
        const first = views[0]!;
        const budget: BudgetView = {
          portfolio: {
            ...first.caps.portfolio,
            remainingMinor: Math.max(
              0,
              first.caps.portfolio.limitMinor -
                first.caps.portfolio.spentMinor -
                first.caps.portfolio.reservedMinor,
            ),
          },
          daily: views.map((view, index) => ({
            projectId: projectIds[index]!,
            ...view.caps.projectDaily,
            remainingMinor: Math.max(
              0,
              view.caps.projectDaily.limitMinor -
                view.caps.projectDaily.spentMinor -
                view.caps.projectDaily.reservedMinor,
            ),
          })),
          pendingOverCap: first.pendingOverCap,
          asOf: first.asOf,
        };
        return budget;
      }),
      safeSection('connections', async () => {
        const entries = await Promise.all(
          projectIds.map(async (id) => [id, await deps.readConnection(id)] as const),
        );
        return Object.fromEntries(entries);
      }),
    ]);

  const connections = dataOr(connectionsSection, {} as Record<string, Awaited<ReturnType<typeof readConnectionDisplay>>>);
  const metricsData = dataOr(metricsSection, {
    measured: false,
    reach: null as number | null,
    leads: null as number | null,
    metrics: [] as Array<{ measured: boolean; totals: { reach: number; clicks: number; sales: number; revenueMinor: number }; daily: Array<{ date: string; revenueMinor: number }> }>,
  });
  const money = dataOr(realMoneySection, null);

  const rows: ProjectRowView[] = projects.map((project, index) => {
    const display = connections[project.projectId];
    const metric = metricsData.metrics[index];
    const measured = metric?.measured === true;
    const daily = [...(metric?.daily ?? [])].sort((a, b) => a.date.localeCompare(b.date));
    const half = Math.floor(daily.length / 2);
    const firstHalf = daily.slice(0, half).reduce((sum, d) => sum + d.revenueMinor, 0);
    const secondHalf = daily.slice(half).reduce((sum, d) => sum + d.revenueMinor, 0);
    const growthPercent =
      measured && firstHalf > 0 ? ((secondHalf - firstHalf) / firstHalf) * 100 : measured && secondHalf > 0 ? 100 : measured ? 0 : null;
    return {
      projectId: project.projectId,
      name: project.name,
      niche: project.niche,
      businessModel: project.businessModel,
      lifecycle: project.lifecycle,
      lifecycleReason: project.lifecycleReason,
      autonomyMode: project.autonomyMode,
      createdAt: project.createdAt,
      connected: display?.state === 'connected',
      instagramUsername: display?.username ?? null,
      followers: null,
      revenueMinor: measured ? metric!.totals.revenueMinor : null,
      growthPercent,
      sparkline: daily.map((d) => d.revenueMinor),
    };
  });

  const activeCount = rows.filter((r) => r.lifecycle !== 'Paused' && r.connected).length;
  const ratioTotal = rows.reduce((sum, r) => sum + Math.max(0, r.revenueMinor ?? 0), 0);
  const projectShare = rows.map((r) => ({
    projectId: r.projectId,
    name: r.name,
    sharePercent: ratioTotal > 0 ? (Math.max(0, r.revenueMinor ?? 0) / ratioTotal) * 100 : 0,
  }));
  const revenue30d = (() => {
    const days = new Map<string, number>();
    for (const metric of metricsData.metrics) {
      if (!metric.measured) continue;
      for (const d of metric.daily) days.set(d.date, (days.get(d.date) ?? 0) + d.revenueMinor);
    }
    return Array.from(days.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([, value]) => value);
  })();

  const waiting = dataOr(queueSection, { items: [] as Array<{ itemId: string; held: boolean }> });
  const budget = dataOr(capsSection, {
    portfolio: { limitMinor: 50000, spentMinor: 0, reservedMinor: 0, remainingMinor: 50000 },
    daily: [],
    pendingOverCap: [],
    asOf: at.toISOString(),
  } as BudgetView);
  const weakestGate = dataOr(analysisSection, null as { gate: string; numbers: Record<string, unknown> } | null);
  const sections = {
    projects: projectsSection,
    identity: identitySection,
    money: realMoneySection,
    campaignRoi: roiSection,
    metrics: metricsSection,
    weakestGate: analysisSection,
    budget: capsSection,
    queue: queueSection,
    activity: activitySection,
    connections: connectionsSection,
  };

  return {
    ownerName: dataOr(identitySection, null)?.email ?? 'Owner',
    dateLabel: new Date(at.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10),
    projects: rows,
    summary: {
      monthRevenueMinor: money?.available ? money.confirmedRevenueMinor : null,
      lifetimeRevenueMinor: money?.available ? money.confirmedRevenueMinor : null,
      commissionsMinor: money?.available ? money.confirmedCommissionsMinor : null,
      expensesMinor: money?.available ? money.confirmedExpensesMinor : null,
      profitMinor: money?.available ? money.profitMinor : null,
      moneyAvailable: money?.available === true,
      activeCount,
      totalLeads: metricsData.leads,
    },
    signal: {
      reach: metricsData.reach,
      measured: metricsData.measured,
      weakestGate,
      weakestGateSource: weakestGate ? JSON.stringify(weakestGate.numbers) : 'not enough data yet',
      waitingCount: queueSection.ok ? waiting.items.length : null,
    },
    charts: { revenue30d, projectShare },
    campaignRoi: dataOr(roiSection, { available: false, rows: [] }),
    budget,
    today: dataOr(activitySection, []),
    upcoming: {
      waitingCount: queueSection.ok ? waiting.items.length : null,
      pendingOverCapCount: budget.pendingOverCap.filter((p) => p.state === 'Active').length,
    },
    sections,
  };
}

void formatDelta;
