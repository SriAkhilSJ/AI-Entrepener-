import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Db } from '../../src/db/client';
import { requireOwner as requireOwnerSession, type OwnerSession } from '../../src/foundation/auth/owner-session';
import { sessionStore } from '../../src/foundation/session/store';
import { authorizeOverCap } from '../../src/foundation/ledger/ledger';
import { ProjectNotFound } from '../../src/foundation/project/repo';
import { readPortfolioView } from '../../src/foundation/console/portfolioView';
import { readApprovalsView } from '../../src/foundation/console/approvalsView';
import { readProjectView } from '../../src/foundation/console/projectView';
import { readStudioView } from '../../src/foundation/console/studioView';
import { readBrainView } from '../../src/foundation/console/brainView';
import { readSettingsView } from '../../src/foundation/console/settingsView';
import { closeTestDb, openTestDb, NOW } from '../setup';
import { freshConsoleDb, type ConsoleFixture } from './helpers';

let db: Db;
let fx: ConsoleFixture;
let owner: OwnerSession;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

describe('console view builders', () => {
  async function setup(ownerId?: string) {
    if (!ownerId) fx = await freshConsoleDb(db);
    const record = await sessionStore(db).issue(ownerId ?? fx.ownerId, { now: NOW });
    const minted = requireOwnerSession(record, NOW);
    if (!minted.ok) throw new Error('could not mint owner session');
    return minted.value;
  }

  it('portfolio view composes safe DTOs with honest unmeasured states and no fake zero', async () => {
    owner = await setup();
    const view = await readPortfolioView(db, owner, { now: () => NOW });
    expect(view.projects).toHaveLength(1);
    expect(view.projects[0]).toMatchObject({ name: 'Alpha Studio', connected: false });
    expect(view.summary.moneyAvailable).toBe(false);
    expect(view.summary.monthRevenueMinor).toBeNull();
    expect(view.summary.totalLeads).toBeNull();
    expect(view.signal.weakestGate).toBeNull();
    expect(view.signal.weakestGateSource).toBe('not enough data yet');
    expect(view.campaignRoi.available).toBe(false);
    expect(view.budget?.portfolio.limitMinor).toBe(50000);
    expect(JSON.stringify(view)).not.toMatch(/password|ciphertext|instagram_token|secret/i);
  });

  it('portfolio view isolates a failed section and starts top-level reads in parallel', async () => {
    owner = await setup();
    const started: string[] = [];
    let releaseProjects: () => void = () => {};
    const projectsGate = new Promise<void>((resolve) => {
      releaseProjects = resolve;
    });
    const viewPromise = readPortfolioView(db, owner, {
      now: () => NOW,
      deps: {
        listProjects: async () => {
          started.push('projects');
          await projectsGate;
          const { projectRepo } = await import('../../src/foundation/project/repo');
          return projectRepo(owner.ownerId, { db, now: () => NOW }).list();
        },
        readIdentity: async () => {
          started.push('identity');
          throw new Error('db down');
        },
        listQueue: async () => {
          started.push('queue');
          return { items: [] };
        },
        readMoney: async () => {
          started.push('money');
          throw new Error('money down');
        },
        readCaps: async () => {
          throw new Error('caps down');
        },
      },
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toContain('projects');
    expect(started).toContain('identity');
    expect(started).toContain('queue');
    releaseProjects();
    const view = await viewPromise;
    expect(view.sections['projects']?.ok).toBe(true);
    expect(view.sections['identity']?.ok).toBe(false);
    expect(view.sections['money']?.ok).toBe(false);
    expect(view.sections['budget']?.ok).toBe(false);
    const identityResult = view.sections['identity'];
    if (identityResult && !identityResult.ok) {
      expect(identityResult.failedSection).toBe('identity');
      expect(identityResult.message).not.toMatch(/stack|Error:/i);
      expect(identityResult.retained).toBe(true);
    }
    expect(view.projects).toHaveLength(1);
    expect(view.sections['budget']?.ok).toBe(false);
    // Failed caps read must not fabricate default cap figures or a zero over-cap count.
    expect(view.budget).toBeNull();
    expect(view.upcoming.pendingOverCapCount).toBeNull();
  });

  it('portfolio view reports unavailable budget/upcoming states when caps or queue fail or no project exists', async () => {
    owner = await setup();
    const noCaps = await readPortfolioView(db, owner, {
      now: () => NOW,
      deps: {
        listQueue: async () => {
          throw new Error('queue down');
        },
        readCaps: async () => {
          throw new Error('caps down');
        },
      },
    });
    expect(noCaps.budget).toBeNull();
    expect(noCaps.upcoming.waitingCount).toBeNull();
    expect(noCaps.upcoming.pendingOverCapCount).toBeNull();

    const noProjects = await readPortfolioView(db, owner, {
      now: () => NOW,
      deps: {
        listProjects: async () => [],
        listQueue: async () => ({ items: [] }),
      },
    });
    expect(noProjects.projects).toEqual([]);
    expect(noProjects.budget).toBeNull();
    expect(noProjects.upcoming.pendingOverCapCount).toBeNull();
    expect(noProjects.summary.activeCount).toBe(0);
  });

  it('approvals view bounds limit <=50, sanitizes previews and isolates queue failure', async () => {
    owner = await setup();
    let seenLimit = 0;
    const view = await readApprovalsView(db, owner, {
      limit: 500,
      now: () => NOW,
      deps: {
        listQueue: async ({ limit }) => {
          seenLimit = limit;
          return { items: [], nextCursor: null };
        },
      },
    });
    expect(seenLimit).toBe(50);
    expect(view.empty).toBe(true);
    expect(view.emptyMessage).toContain('Nothing waiting');
    const failed = await readApprovalsView(db, owner, {
      now: () => NOW,
      deps: {
        listQueue: async () => {
          throw new Error('queue down');
        },
      },
    });
    expect(failed.items).toEqual([]);
    expect(failed.sections['queue']?.ok).toBe(false);
    expect(failed.sections['connections']?.ok).toBe(true);
  });

  it('project view has unavailable U6/U7 panels, pending overcap states and foreign NOT_FOUND', async () => {
    owner = await setup();
    const auth = await authorizeOverCap(db, fx.projectId, 'view-op', 250, { now: () => NOW });
    const view = await readProjectView(db, owner, fx.projectId, { now: () => NOW });
    expect(view.project.name).toBe('Alpha Studio');
    expect(view.connection.ok && view.connection.data.state).toBe('not_connected');
    expect(view.budget.ok && view.budget.data.pendingOverCap[0]?.state).toBe('Active');
    expect(view.budget.ok && view.budget.data.pendingOverCap[0]?.authorizationId).toBe(auth.authorizationId);
    expect(view.sales.ok && view.sales.data.available).toBe(false);
    expect(view.learning.ok && view.learning.data.available).toBe(false);
    expect(view.queue.ok).toBe(true);
    const failed = await readProjectView(db, owner, fx.projectId, {
      now: () => NOW,
      deps: {
        connection: async () => {
          throw new Error('u5 down');
        },
      },
    });
    expect(failed.sections['connection']?.ok).toBe(false);
    expect(failed.project.name).toBe('Alpha Studio');
    // A session from another owner is not this project's owner.
    const foreignSession = await setup(fx.secondOwnerId);
    await expect(readProjectView(db, foreignSession, fx.projectId)).rejects.toBeInstanceOf(ProjectNotFound);
  });

  it('studio, brain and settings views compose safe DTOs and isolate failed sections', async () => {
    owner = await setup();
    const studio = await readStudioView(db, owner, fx.projectId, { now: () => NOW });
    expect(studio.project.name).toBe('Alpha Studio');
    expect(studio.items).toEqual([]);
    expect(studio.banners.disconnected).toBe(true);
    const studioFailed = await readStudioView(db, owner, fx.projectId, {
      now: () => NOW,
      deps: {
        items: async () => {
          throw new Error('items down');
        },
      },
    });
    expect(studioFailed.sections['items']?.ok).toBe(false);

    const brain = await readBrainView(db, owner, fx.projectId, { now: () => NOW });
    expect(brain.signals.map((s) => s.key)).toEqual(['market', 'content', 'offer', 'budget']);
    expect(brain.signals.find((s) => s.key === 'market')?.value).toBe('not enough data');
    expect(brain.signals.find((s) => s.key === 'budget')?.measured).toBe(true);
    expect(brain.canPreparePlanChange).toBe(false);
    expect(brain.canPrepareReason).toBe('No change waiting.');
    const brainFailed = await readBrainView(db, owner, fx.projectId, {
      now: () => NOW,
      deps: {
        playbook: async () => {
          throw new Error('playbook down');
        },
      },
    });
    expect(brainFailed.sections['playbook']?.ok).toBe(false);

    const settings = await readSettingsView(db, owner, { now: () => NOW });
    expect(settings.owner?.email).toBe(fx.ownerEmail);
    expect(settings.projects).toHaveLength(1);
    expect(settings.security.sessionPolicy).toMatch(/30-day/);
    expect(JSON.stringify(settings)).not.toMatch(/passwordHash|password_hash|ciphertext/);
    const settingsFailed = await readSettingsView(db, owner, {
      now: () => NOW,
      deps: {
        connection: async () => {
          throw new Error('u5 down');
        },
      },
    });
    expect(settingsFailed.sections['instagram']?.ok).toBe(false);
    expect(settingsFailed.sections['caps']?.ok).toBe(true);
  });
});

void vi;

