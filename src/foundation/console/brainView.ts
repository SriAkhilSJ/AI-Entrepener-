import type { Db } from '../db/client';
import type { OwnerSession } from '../auth/owner-session';
import { listReports } from '../brain/brainRepo';
import { listDecisions } from '../brain/decisionStore';
import { latestStrategy } from '../brain/strategyMaker';
import { readCapsView } from '../ledger/caps-view';
import { getOpenOwnerQuestion, listPlaybookEntries, listWeeklyAnalyses, getActivePlanChange } from '../learning/repo';
import { projectRepo, requireOwnedProject, type Project } from '../project/repo';
import { dataOr, safeSection } from './sections';
import type { BrainSignal, BrainView, BudgetView, SectionResult } from './types';

export type BrainDeps = {
  project: () => Promise<Project | null>;
  reports: () => Promise<Awaited<ReturnType<typeof listReports>>>;
  strategy: () => Promise<Awaited<ReturnType<typeof latestStrategy>>>;
  decisions: () => Promise<Awaited<ReturnType<typeof listDecisions>>>;
  playbook: () => Promise<Awaited<ReturnType<typeof listPlaybookEntries>>>;
  analyses: () => Promise<Awaited<ReturnType<typeof listWeeklyAnalyses>>>;
  caps: () => Promise<Awaited<ReturnType<typeof readCapsView>>>;
  activePlan: () => Promise<Awaited<ReturnType<typeof getActivePlanChange>>>;
  openQuestion: () => Promise<Awaited<ReturnType<typeof getOpenOwnerQuestion>>>;
};

export function defaultBrainDeps(db: Db, owner: OwnerSession, projectId: string, now: () => Date): BrainDeps {
  return {
    project: () => projectRepo(owner.ownerId, { db, now }).get(projectId as never),
    reports: () => listReports(db, projectId, { limit: 10 }),
    strategy: () => latestStrategy(db, projectId),
    decisions: () => listDecisions(db, projectId, { limit: 20 }),
    playbook: () => listPlaybookEntries(db, projectId, { limit: 50 }),
    analyses: () => listWeeklyAnalyses(db, projectId, { limit: 10 }),
    caps: () => readCapsView(db, owner.ownerId, projectId, { now }),
    activePlan: () => getActivePlanChange(db, projectId),
    openQuestion: () => getOpenOwnerQuestion(db, projectId),
  };
}

export async function readBrainView(
  db: Db,
  owner: OwnerSession,
  projectId: string,
  options: { now?: () => Date; deps?: Partial<BrainDeps> } = {},
): Promise<BrainView> {
  await requireOwnedProject(db, owner.ownerId, projectId);
  const now = options.now ?? (() => new Date());
  const deps: BrainDeps = { ...defaultBrainDeps(db, owner, projectId, now), ...options.deps };

  const [
    projectSection,
    reportsSection,
    strategySection,
    decisionsSection,
    playbookSection,
    analysesSection,
    capsSection,
    activePlanSection,
    questionSection,
  ] = await Promise.all([
    safeSection('project', () => deps.project()),
    safeSection('reports', () => deps.reports()),
    safeSection('strategy', () => deps.strategy()),
    safeSection('decisions', () => deps.decisions()),
    safeSection('playbook', () => deps.playbook()),
    safeSection('analyses', () => deps.analyses()),
    safeSection('budget', () => deps.caps()),
    safeSection('activePlan', () => deps.activePlan()),
    safeSection('ownerQuestion', () => deps.openQuestion()),
  ]);

  const project = dataOr(projectSection, null);
  const reports = dataOr(reportsSection, []);
  const strategy = dataOr(strategySection, null);
  const decisions = dataOr(decisionsSection, []);
  const playbook = dataOr(playbookSection, { items: [], nextCursor: null });
  const analyses = dataOr(analysesSection, { items: [], nextCursor: null });
  const caps = dataOr(capsSection, null);
  const activePlan = dataOr(activePlanSection, null);
  const openQuestion = dataOr(questionSection, null);

  const latestAnalysis = [...analyses.items].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
  const budgetResult: SectionResult<BudgetView> = capsSection.ok && caps
    ? {
        ok: true,
        data: {
          portfolio: {
            ...caps.caps.portfolio,
            remainingMinor: Math.max(
              0,
              caps.caps.portfolio.limitMinor -
                caps.caps.portfolio.spentMinor -
                caps.caps.portfolio.reservedMinor,
            ),
          },
          daily: [
            {
              projectId,
              ...caps.caps.projectDaily,
              remainingMinor: Math.max(
                0,
                caps.caps.projectDaily.limitMinor -
                  caps.caps.projectDaily.spentMinor -
                  caps.caps.projectDaily.reservedMinor,
              ),
            },
          ],
          pendingOverCap: caps.pendingOverCap,
          asOf: caps.asOf,
        },
      }
    : capsSection.ok
      ? { ok: false, failedSection: 'budget', message: 'Budget is unavailable.' }
      : capsSection;

  const signals: BrainSignal[] = [
    {
      key: 'market',
      label: 'Market',
      value: reports.length > 0 ? `${reports.length} research report${reports.length === 1 ? '' : 's'}` : 'not enough data',
      measured: reports.length > 0,
      inputs: 'U3 research reports and sourced claims',
      formula: 'count of completed research reports with sourced claims in the 7-day window',
      window: '7-day window',
      source: 'U3 Brain',
    },
    {
      key: 'content',
      label: 'Content',
      value:
        latestAnalysis && latestAnalysis.state === 'Ready'
          ? latestAnalysis.patternSummary ?? latestAnalysis.weakestGate ?? 'measured'
          : 'not enough data',
      measured: latestAnalysis?.state === 'Ready',
      inputs: 'U7 weekly analysis weakest gate and pattern summary',
      formula: 'weakest conversion rate over reach → engagement → clicks → sales in the 7-day window',
      window: '7-day window',
      source: 'U7 Learning',
    },
    {
      key: 'offer',
      label: 'Offer',
      value: strategy ? `${strategy.offer.kind}: ${strategy.offer.proposition}` : 'not enough data',
      measured: strategy !== null,
      inputs: 'U3 strategy offer and angle',
      formula: 'current strategy offer proposition',
      window: '7-day window',
      source: 'U3 Brain',
    },
    {
      key: 'budget',
      label: 'Budget',
      value: caps
        ? `${Math.max(0, caps.caps.portfolio.limitMinor - caps.caps.portfolio.spentMinor - caps.caps.portfolio.reservedMinor)} paise remaining of ${caps.caps.portfolio.limitMinor} paise`
        : 'not enough data',
      measured: caps !== null,
      inputs: 'U2 caps: portfolio lifetime and project daily spent/reserved/limit',
      formula: 'limitMinor − spentMinor − reservedMinor',
      window: 'lifetime portfolio, daily project reset 00:00 IST',
      source: 'U2 Ledger',
    },
  ];

  const latestDecisionRaw = [...decisions].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
  const mapDecision = (d: (typeof decisions)[number]) => ({
    decisionId: d.decisionId,
    objective: d.objective,
    hypothesis: d.hypothesis,
    evidence: d.evidence,
    expected: d.expected,
    actual: d.actual,
    evaluation: d.evaluation,
    next: d.next,
    proposedChange: d.proposedChange,
  });
  const mappedDecisions = decisions.map(mapDecision);
  const latestDecision = latestDecisionRaw ? mapDecision(latestDecisionRaw) : null;

  const unusedProposal = mappedDecisions.find((d) => d.proposedChange !== null) ?? null;
  const canPreparePlanChange =
    activePlan === null && openQuestion === null && unusedProposal !== null;
  const canPrepareReason =
    canPreparePlanChange
      ? null
      : activePlan
        ? 'An active plan change already exists.'
        : openQuestion
          ? 'The owner must answer the open question first.'
          : 'No change waiting.';

  return {
    project: project
      ? { projectId: project.projectId, name: project.name, niche: project.niche, lifecycle: project.lifecycle }
      : { projectId, name: 'Project', niche: '', lifecycle: 'Unknown' },
    reports: reports.map((r) => ({
      reportId: r.reportId,
      niche: r.niche,
      status: r.status,
      createdAt: r.createdAt,
    })),
    strategy: strategy
      ? {
          strategyId: strategy.strategyId,
          niche: strategy.niche,
          angle: strategy.angle,
          offer: strategy.offer,
        }
      : null,
    decisions: mappedDecisions,
    latestDecision,
    playbook: playbook.items.map((p) => ({
      entryId: p.entryId,
      pattern: p.pattern,
      patternKey: p.patternKey,
      confidence: p.confidence,
      state: p.state,
      evidence: p.evidence.map((e) => ({
        observed: e.observed,
        expected: e.expected,
        outcome: e.outcome,
      })),
    })),
    signals,
    budget: budgetResult,
    canPreparePlanChange,
    canPrepareReason,
    sections: {
      project: projectSection,
      reports: reportsSection,
      strategy: strategySection,
      decisions: decisionsSection,
      playbook: playbookSection,
      analyses: analysesSection,
      budget: capsSection,
      activePlan: activePlanSection,
      ownerQuestion: questionSection,
    },
  };
}
