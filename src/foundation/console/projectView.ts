import type { Db } from '../db/client';
import type { OwnerSession } from '../auth/owner-session';
import { auditPage } from '../audit/page';
import { listReports } from '../brain/brainRepo';
import { latestStrategy } from '../brain/strategyMaker';
import { listDecisions } from '../brain/decisionStore';
import { latestPassedEvaluation, listItems, listPlans } from '../content/contentRepo';
import { listReviewItems } from '../content/reviewDesk';
import { readConnectionDisplay } from '../instagram/connection';
import { readCapsView } from '../ledger/caps-view';
import { readProviderControls } from '../provider/operations';
import { readProjectSalesPanel } from '../commerce/readModels';
import {
  getOpenOwnerQuestion,
  listExperiments,
  listPlanChanges,
  listPlaybookEntries,
  listWeeklyAnalyses,
} from '../learning/repo';
import { projectRepo, requireOwnedProject, type Project } from '../project/repo';
import { dataOr, safeSection } from './sections';
import { truncatePreview } from './format';
import type { BudgetView, LearningPanelView, ProjectView, SalesPanelView } from './types';

export type ProjectDeps = {
  project: () => Promise<Project | null>;
  audit: () => Promise<Array<{ action: string; occurredAt: Date; subjectKind: string }>>;
  connection: () => Promise<Awaited<ReturnType<typeof readConnectionDisplay>>>;
  caps: () => Promise<Awaited<ReturnType<typeof readCapsView>>>;
  providers: () => Promise<Awaited<ReturnType<typeof readProviderControls>>>;
  brain: () => Promise<{
    reports: Awaited<ReturnType<typeof listReports>>;
    strategy: Awaited<ReturnType<typeof latestStrategy>>;
    decisions: Awaited<ReturnType<typeof listDecisions>>;
  }>;
  queue: () => Promise<Awaited<ReturnType<typeof listReviewItems>>>;
  items: () => Promise<{ items: Awaited<ReturnType<typeof listItems>>; plans: Awaited<ReturnType<typeof listPlans>> }>;
  sales: () => Promise<SalesPanelView>;
  learning: () => Promise<{
    analyses: Awaited<ReturnType<typeof listWeeklyAnalyses>>;
    playbook: Awaited<ReturnType<typeof listPlaybookEntries>>;
    experiments: Awaited<ReturnType<typeof listExperiments>>;
    planChanges: Awaited<ReturnType<typeof listPlanChanges>>;
    openQuestion: Awaited<ReturnType<typeof getOpenOwnerQuestion>>;
  }>;
};

export function defaultProjectDeps(db: Db, owner: OwnerSession, projectId: string, now: () => Date): ProjectDeps {
  return {
    project: () => projectRepo(owner.ownerId, { db, now }).get(projectId as never),
    audit: () => auditPage(db, projectId, { ownerId: owner.ownerId, limit: 20 }),
    connection: () => readConnectionDisplay(db, projectId),
    caps: () => readCapsView(db, owner.ownerId, projectId, { now }),
    providers: () => readProviderControls(db, owner.ownerId, projectId, { now }),
    brain: async () => {
      const [reports, strategy, decisions] = await Promise.all([
        listReports(db, projectId, { limit: 3 }),
        latestStrategy(db, projectId),
        listDecisions(db, projectId, { limit: 5 }),
      ]);
      return { reports, strategy, decisions };
    },
    queue: () => listReviewItems(db, projectId, { state: 'Waiting', limit: 50 }),
    items: async () => {
      const [items, plans] = await Promise.all([
        listItems(db, projectId, { limit: 20 }),
        listPlans(db, projectId, { limit: 5 }),
      ]);
      return { items, plans };
    },
    sales: () => readProjectSalesPanel(db, projectId, { now }),
    learning: async () => {
      const [analyses, playbook, experiments, planChanges, openQuestion] = await Promise.all([
        listWeeklyAnalyses(db, projectId, { limit: 5 }),
        listPlaybookEntries(db, projectId, { limit: 20 }),
        listExperiments(db, projectId, { limit: 20 }),
        listPlanChanges(db, projectId, { limit: 10 }),
        getOpenOwnerQuestion(db, projectId),
      ]);
      return { analyses, playbook, experiments, planChanges, openQuestion };
    },
  };
}

export async function readProjectView(
  db: Db,
  owner: OwnerSession,
  projectId: string,
  options: { now?: () => Date; deps?: Partial<ProjectDeps> } = {},
): Promise<ProjectView> {
  await requireOwnedProject(db, owner.ownerId, projectId);
  const now = options.now ?? (() => new Date());
  const deps: ProjectDeps = { ...defaultProjectDeps(db, owner, projectId, now), ...options.deps };

  const [
    projectSection,
    connection,
    budget,
    providers,
    brain,
    queue,
    items,
    sales,
    learning,
    activity,
  ] = await Promise.all([
    safeSection('project', () => deps.project()),
    safeSection('connection', () => deps.connection()),
    safeSection('budget', () => deps.caps()),
    safeSection('providers', () => deps.providers()),
    safeSection('brain', () => deps.brain()),
    safeSection('queue', () => deps.queue()),
    safeSection('items', () => deps.items()),
    safeSection('sales', () => deps.sales()),
    safeSection('learning', () => deps.learning()),
    safeSection('activity', () => deps.audit()),
  ]);

  const project = dataOr(projectSection, null);
  if (!project) {
    // Ownership was verified above; a missing row here is a genuine failure.
    throw new Error('project unavailable');
  }

  const budgetResult = budget.ok
    ? ({
        ok: true,
        data: {
          portfolio: {
            ...budget.data.caps.portfolio,
            remainingMinor: Math.max(
              0,
              budget.data.caps.portfolio.limitMinor -
                budget.data.caps.portfolio.spentMinor -
                budget.data.caps.portfolio.reservedMinor,
            ),
          },
          daily: [
            {
              projectId,
              ...budget.data.caps.projectDaily,
              remainingMinor: Math.max(
                0,
                budget.data.caps.projectDaily.limitMinor -
                  budget.data.caps.projectDaily.spentMinor -
                  budget.data.caps.projectDaily.reservedMinor,
              ),
            },
          ],
          pendingOverCap: budget.data.pendingOverCap,
          asOf: budget.data.asOf,
        } satisfies BudgetView,
      } as const)
    : budget;

  const brainData = dataOr(brain, {
    reports: [],
    strategy: null,
    decisions: [],
  });
  const latestDecisionRaw = [...brainData.decisions].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  )[0];
  const latestDecision = latestDecisionRaw
    ? {
        decisionId: latestDecisionRaw.decisionId,
        objective: latestDecisionRaw.objective,
        hypothesis: latestDecisionRaw.hypothesis,
        evidence: latestDecisionRaw.evidence,
        expected: latestDecisionRaw.expected,
        actual: latestDecisionRaw.actual,
        evaluation: latestDecisionRaw.evaluation,
        next: latestDecisionRaw.next,
        proposedChange: latestDecisionRaw.proposedChange,
      }
    : null;

  const salesResult = sales.ok
    ? ({
        ok: true,
        data: {
          available: sales.data.available,
          confirmedRevenueMinor: sales.data.confirmedRevenueMinor,
          confirmedCommissionsMinor: sales.data.confirmedCommissionsMinor,
          estimatedCommissionsMinor: sales.data.estimatedCommissionsMinor,
          confirmedExpensesMinor: sales.data.confirmedExpensesMinor,
          profitMinor: sales.data.profitMinor,
          roi: sales.data.roi,
          sales: sales.data.sales,
          listings: sales.data.listings,
          refunds: sales.data.refunds,
          commissionSummary: {
            confirmedMinor: sales.data.commissionSummary.confirmedMinor,
            estimateMinor: sales.data.commissionSummary.estimateMinor,
            confirmedCount: sales.data.commissionSummary.confirmedCount,
            estimateCount: sales.data.commissionSummary.estimateCount,
          },
          contentDeals: sales.data.contentDeals,
          retentionPolicies: sales.data.retentionPolicies.map((p) => ({
            dataType: p.dataType,
            retentionDays: p.retentionDays,
            action: p.action,
            active: p.active,
          })),
          privacyRequests: sales.data.privacyRequests,
        } satisfies SalesPanelView,
      } as const)
    : sales;

  const learningView = ((): import('./types').SectionResult<LearningPanelView> => {
    if (!learning.ok) return learning;
    const data = learning.data;
    const analyses = data.analyses.items.map((a) => ({
      analysisId: a.analysisId,
      weekKey: a.weekKey,
      state: a.state,
      weakestGate: a.weakestGate,
      patternSummary: a.patternSummary,
      ownerInputRequired: a.ownerInputRequired,
      ownerQuestion: a.ownerQuestion,
    }));
    const playbook = data.playbook.items.map((p) => ({
      entryId: p.entryId,
      pattern: p.pattern,
      patternKey: p.patternKey,
      confidence: p.confidence,
      state: p.state,
      evidenceCount: p.evidence.length,
    }));
    const experiments = data.experiments.items.map((e) => ({
      experimentId: e.experimentId,
      hypothesis: e.hypothesis,
      gate: e.gate,
      status: e.status,
      targetValue: e.targetValue,
      resultValue: e.resultValue,
    }));
    const planChanges = data.planChanges.items.map((p) => ({
      planChangeId: p.planChangeId,
      scope: p.scope,
      current: p.current,
      proposed: p.proposed,
      attempt: p.attempt,
      state: p.state,
      reviewItemId: p.reviewItemId,
    }));
    const available =
      analyses.length > 0 ||
      playbook.length > 0 ||
      experiments.length > 0 ||
      planChanges.length > 0 ||
      data.openQuestion !== null;
    return {
      ok: true,
      data: {
        available,
        message: available ? '' : 'Learning is not available yet — run a weekly analysis or wait for the tick.',
        analyses,
        playbook,
        experiments,
        planChanges,
        openOwnerQuestion: data.openQuestion
          ? {
              analysisId: data.openQuestion.analysisId,
              question: data.openQuestion.ownerQuestion ?? '',
            }
          : null,
      },
    };
  })();

  const queueRows = dataOr(queue, []).map((item) => {
    const preview =
      item.preview && typeof item.preview === 'object' && !Array.isArray(item.preview)
        ? { ...(item.preview as Record<string, unknown>) }
        : {};
    const caption =
      typeof preview['caption'] === 'string'
        ? preview['caption']
        : typeof preview['text'] === 'string'
          ? preview['text']
          : typeof preview['proposed'] === 'string'
            ? preview['proposed']
            : typeof preview['title'] === 'string'
              ? preview['title']
              : '';
    return {
      itemId: item.itemId,
      kind: item.kind,
      state: item.state,
      version: item.version,
      contentHash: item.contentHash,
      captionPreview: truncatePreview(caption, 180),
      ageMs: Math.max(0, now().getTime() - new Date(item.createdAt).getTime()),
      preview,
    };
  });

  const sections = {
    project: projectSection,
    connection,
    budget,
    providers,
    brain,
    queue,
    items,
    sales,
    learning,
    activity,
  };

  return {
    project: {
      projectId: project.projectId,
      name: project.name,
      niche: project.niche,
      businessModel: project.businessModel,
      lifecycle: project.lifecycle,
      lifecycleReason: project.lifecycleReason,
      autonomyMode: project.autonomyMode,
      createdAt: project.createdAt,
    },
    connection,
    budget: budgetResult,
    providers,
    brain: {
      ok: true,
      data: {
        reports: brainData.reports.map((r) => ({
          reportId: r.reportId,
          niche: r.niche,
          status: r.status,
          createdAt: r.createdAt,
        })),
        strategy: brainData.strategy
          ? {
              strategyId: brainData.strategy.strategyId,
              niche: brainData.strategy.niche,
              angle: brainData.strategy.angle,
              offer: brainData.strategy.offer,
            }
          : null,
        latestDecision,
      },
    },
    queue: queue.ok ? { ok: true, data: queueRows } : queue,
    sales: salesResult,
    learning: learningView,
    activity: activity.ok
      ? {
          ok: true,
          data: activity.data.map((a) => ({
            action: a.action,
            occurredAt: a.occurredAt.toISOString(),
            subjectKind: a.subjectKind,
          })),
        }
      : activity,
    sections,
  };
}

void latestPassedEvaluation;
