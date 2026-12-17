import type { Db } from '../db/client';
import type { OwnerSession } from '../auth/owner-session';
import { readOwnerIdentity } from '../auth/owner-profile';
import { readCapsView } from '../ledger/caps-view';
import { readProviderControls } from '../provider/operations';
import { readConnectionDisplay } from '../instagram/connection';
import { listDataRequestsService, listRetentionPoliciesService } from '../commerce/privacy';
import { projectRepo, type Project } from '../project/repo';
import { dataOr, safeSection } from './sections';
import type { BudgetView, ConnectionDisplayView, SectionResult, SettingsView } from './types';

export type SettingsDeps = {
  identity: () => Promise<{ ownerId: string; email: string } | null>;
  projects: () => Promise<Project[]>;
  caps: (projectId: string) => Promise<Awaited<ReturnType<typeof readCapsView>>>;
  providers: (projectId: string) => Promise<Awaited<ReturnType<typeof readProviderControls>>>;
  connection: (projectId: string) => Promise<Awaited<ReturnType<typeof readConnectionDisplay>>>;
  data: (projectId: string) => Promise<{
    retentionPolicies: Array<{ dataType: string; retentionDays: number; action: string }>;
    privacyRequests: Array<{ requestId: string; kind: string; format: string | null; state: string }>;
  }>;
};

export function defaultSettingsDeps(db: Db, owner: OwnerSession, now: () => Date): SettingsDeps {
  return {
    identity: () => readOwnerIdentity(db, owner.ownerId),
    projects: () => projectRepo(owner.ownerId, { db, now }).list(),
    caps: (projectId) => readCapsView(db, owner.ownerId, projectId, { now }),
    providers: (projectId) => readProviderControls(db, owner.ownerId, projectId, { now }),
    connection: (projectId) => readConnectionDisplay(db, projectId),
    data: async (projectId) => {
      const [policies, requests] = await Promise.all([
        listRetentionPoliciesService(db, projectId, { limit: 50 }),
        listDataRequestsService(db, projectId, { limit: 50 }),
      ]);
      return {
        retentionPolicies: policies.items.map((p) => ({
          dataType: p.dataType,
          retentionDays: p.retentionDays,
          action: p.action,
        })),
        privacyRequests: requests.items.map((r) => ({
          requestId: r.requestId,
          kind: r.kind,
          format: r.format,
          state: r.state,
        })),
      };
    },
  };
}

export async function readSettingsView(
  db: Db,
  owner: OwnerSession,
  options: { now?: () => Date; deps?: Partial<SettingsDeps> } = {},
): Promise<SettingsView> {
  const now = options.now ?? (() => new Date());
  const deps: SettingsDeps = { ...defaultSettingsDeps(db, owner, now), ...options.deps };

  const [identitySection, projectsSection] = await Promise.all([
    safeSection('identity', () => deps.identity()),
    safeSection('projects', () => deps.projects()),
  ]);
  const projects = dataOr(projectsSection, []);
  const ids = projects.map((p) => p.projectId);

  const [capsSection, providersSection, instagramSection, dataSection] = await Promise.all([
    safeSection('caps', async () => {
      const views = await Promise.all(ids.map((id) => deps.caps(id)));
      return views.map((view, index) => ({
        projectId: ids[index]!,
        budget: {
          portfolio: {
            ...view.caps.portfolio,
            remainingMinor: Math.max(
              0,
              view.caps.portfolio.limitMinor -
                view.caps.portfolio.spentMinor -
                view.caps.portfolio.reservedMinor,
            ),
          },
          daily: [
            {
              projectId: ids[index]!,
              ...view.caps.projectDaily,
              remainingMinor: Math.max(
                0,
                view.caps.projectDaily.limitMinor -
                  view.caps.projectDaily.spentMinor -
                  view.caps.projectDaily.reservedMinor,
              ),
            },
          ],
          pendingOverCap: view.pendingOverCap,
          asOf: view.asOf,
        } satisfies BudgetView,
      }));
    }),
    safeSection('providers', async () => {
      const controls = await Promise.all(ids.map((id) => deps.providers(id)));
      return controls.map((control, index) => ({
        projectId: ids[index]!,
        groups: control.groups.map((group) => ({
          capability: String(group.capability),
          current: group.current
            ? {
                provider: group.current.provider,
                model: group.current.model,
                estimateMinor: group.current.estimateMinor,
              }
            : null,
          entries: group.entries.map((e) => ({
            provider: e.provider,
            model: e.model,
            estimateMinor: e.estimateMinor,
          })),
          evaluations: group.evaluations.map((e) => ({
            provider: e.provider,
            score: e.score,
            basis: e.basis,
            fresh: e.fresh,
          })),
        })),
      }));
    }),
    safeSection('instagram', async () => {
      const displays = await Promise.all(ids.map((id) => deps.connection(id)));
      return displays.map((display, index) => ({
        projectId: ids[index]!,
        display: display as ConnectionDisplayView,
      }));
    }),
    safeSection('data', async () => {
      const data = await Promise.all(ids.map((id) => deps.data(id)));
      return data.map((entry, index) => ({ projectId: ids[index]!, ...entry }));
    }),
  ]);

  const identity = dataOr(identitySection, null);
  const sections: Record<string, SectionResult<unknown>> = {
    identity: identitySection,
    projects: projectsSection,
    caps: capsSection,
    providers: providersSection,
    instagram: instagramSection,
    data: dataSection,
  };

  return {
    owner: identity,
    projects: projects.map((p) => ({
      projectId: p.projectId,
      name: p.name,
      niche: p.niche,
      lifecycle: p.lifecycle,
      autonomyMode: p.autonomyMode,
      businessModel: p.businessModel,
    })),
    caps: capsSection,
    providers: providersSection,
    instagram: instagramSection,
    data: dataSection,
    security: {
      email: identity?.email ?? null,
      sessionPolicy: '30-day session; revoked sessions are refused immediately.',
      rateLimitPolicy: '5 failed sign-in attempts per minute per address.',
      auditNote: 'Every owner action is recorded in the audit log.',
    },
    sections,
  };
}
