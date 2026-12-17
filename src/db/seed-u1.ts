/**
 * The u1 dev fixtures: one owner, three projects, one audit entry per project, one
 * connection (plan Step 2).
 *
 * Separate from `src/db/seed.ts` on purpose — that file seeds the earlier build's
 * queue, and this unit does not touch the queue. Both refuse under
 * `NODE_ENV=production`: fixtures in production are a way to write demo rows into
 * the owner's real store.
 *
 * The rows are written through the unit's own repositories, not by hand, so the
 * fixture is subject to the same rules as the app: three audit entries (one per
 * `create`), a settings row and an `Initializing` state per project, and a
 * connection that goes through `connect`.
 */

import { randomUUID } from 'node:crypto';
import { asc } from 'drizzle-orm';

import type { Db } from './client';
import { accounts } from './schema';
import { connect } from '../foundation/connection/store';
import { projects, type BusinessModel } from '../foundation/db/schema';
import { projectRepo, type Project } from '../foundation/project/repo';

export type SeedU1Result = {
  ownerId: string;
  projectIds: string[];
  /** The project whose Instagram connection is Connected, when one was created. */
  connectedProjectId: string | null;
};

const FIXTURES: { name: string; niche: string; businessModel: BusinessModel }[] = [
  { name: 'Niche Notes', niche: 'Personal finance for salaried Indians', businessModel: 'content' },
  { name: 'Desk Kit', niche: 'Budget desk setups for small home offices', businessModel: 'affiliate' },
  { name: 'Prompt Pantry', niche: 'Cooking prompts for people who hate meal planning', businessModel: 'own_product' },
];

const PROVIDER_ACCOUNT_ID = '17841400000000000';
const USERNAME = '@niche.notes';

/**
 * Writes the fixtures once. A store that already has projects is left alone and
 * its ids are returned, so booting twice does not triple the portfolio.
 */
export async function seedU1(db: Db, now: Date = new Date()): Promise<SeedU1Result> {
  const consoleTimingFixture =
    process.env.CONSOLE_TIMING_FIXTURE === '1' && process.env.SEED_CONSOLE_FIXTURE === '1';
  if (process.env.NODE_ENV === 'production' && !consoleTimingFixture) {
    throw new Error('The u1 seed refuses to run in production.');
  }

  const existing = await db.select().from(projects).orderBy(asc(projects.createdAt));
  if (existing.length > 0) {
    return {
      ownerId: existing[0]?.ownerId ?? randomUUID(),
      projectIds: existing.map((row) => row.projectId),
      connectedProjectId: null,
    };
  }

  // The one owner lives in the AccessGate's `account` table (S1); a store without
  // one still gets a stable id, because the fixtures exist to be looked at.
  const [account] = await db.select().from(accounts).limit(1);
  const ownerId = account?.accountId ?? randomUUID();

  const clock = (() => {
    let at = now.getTime();
    return () => {
      const value = new Date(at);
      at += 60_000;
      return value;
    };
  })();

  const repo = projectRepo(ownerId, { db, now: clock });
  const created: Project[] = [];
  for (const fixture of FIXTURES) {
    created.push(await repo.create(fixture));
  }

  const first = created[0];
  let connectedProjectId: string | null = null;
  if (first) {
    await connect(db, first.projectId, {
      providerAccountId: PROVIDER_ACCOUNT_ID,
      username: USERNAME,
      now: clock(),
    });
    connectedProjectId = first.projectId;
  }

  return {
    ownerId,
    projectIds: created.map((project) => project.projectId),
    connectedProjectId,
  };
}
