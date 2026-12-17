import { randomUUID } from 'node:crypto';
import type { Db } from '../../src/db/client';
import { accounts } from '../../src/db/schema';
import { researchReports, strategies, creativeBriefs } from '../../src/foundation/db/u3-schema';
import { mediaObjects, type MediaKindValue } from '../../src/foundation/db/u2-schema';
import { createItem, createPlan } from '../../src/foundation/content/contentRepo';
import { projectRepo } from '../../src/foundation/project/repo';
import { freshDb, NOW } from '../setup';
import { resetU1, auditRows } from '../fixtures/u1';

export const SECOND_OWNER_EMAIL = 'owner-two@example.invalid';

export type ConsoleFixture = {
  ownerId: string;
  ownerEmail: string;
  projectId: string;
  secondOwnerId: string;
  secondProjectId: string;
};

export async function freshConsoleDb(db: Db, now: Date = NOW): Promise<ConsoleFixture> {
  const seeded = await freshDb(db, now);
  await resetU1(db);
  const ownerId = seeded.accountId;
  const ownerEmail = 'owner@example.com';
  const project = await projectRepo(ownerId, { db, now: () => now }).create({
    name: 'Alpha Studio',
    niche: 'Personal finance for freelancers',
    businessModel: 'content',
  });
  const [second] = await db
    .insert(accounts)
    .values({ email: SECOND_OWNER_EMAIL, passwordHash: 'not-a-real-hash' })
    .returning({ accountId: accounts.accountId });
  const secondOwnerId = second!.accountId;
  const secondProject = await projectRepo(secondOwnerId, { db, now: () => now }).create({
    name: 'Beta Studio',
    niche: 'Fitness for busy parents',
    businessModel: 'affiliate',
  });
  return {
    ownerId,
    ownerEmail,
    projectId: project.projectId,
    secondOwnerId,
    secondProjectId: secondProject.projectId,
  };
}

export async function newProject(
  db: Db,
  ownerId: string,
  overrides: { name?: string; niche?: string; businessModel?: 'affiliate' | 'own_product' | 'content' | 'both' } = {},
  now: Date = NOW,
): Promise<string> {
  const project = await projectRepo(ownerId, { db, now: () => now }).create({
    name: overrides.name ?? `Project ${randomUUID().slice(0, 6)}`,
    niche: overrides.niche ?? 'Personal finance for freelancers',
    businessModel: overrides.businessModel ?? 'content',
  });
  return project.projectId;
}

export async function seedStrategy(
  db: Db,
  projectId: string,
  now: Date = NOW,
): Promise<{ strategyId: string; reportId: string }> {
  const [report] = await db
    .insert(researchReports)
    .values({
      projectId,
      niche: 'Fixture niche',
      status: 'Complete',
      createdAt: now,
    })
    .returning({ reportId: researchReports.reportId });
  const [strategy] = await db
    .insert(strategies)
    .values({
      projectId,
      reportId: report!.reportId,
      niche: 'Fixture niche',
      audience: 'Fixture audience',
      offer: { kind: 'content', proposition: 'Fixture proposition' },
      angle: 'Fixture angle',
      alternatives: [
        { title: 'Alt 1', summary: 'Summary 1', tradeoff: 'Tradeoff 1' },
        { title: 'Alt 2', summary: 'Summary 2', tradeoff: 'Tradeoff 2' },
      ],
      sources: [{ url: 'https://example.com/source', title: 'Source', accessedAt: now.toISOString() }],
      createdAt: now,
    })
    .returning({ strategyId: strategies.strategyId });
  return { strategyId: strategy!.strategyId, reportId: report!.reportId };
}

export async function seedContentItem(
  db: Db,
  projectId: string,
  format: 'single_image' | 'carousel' | 'reel' = 'single_image',
  now: Date = NOW,
): Promise<{
  strategyId: string;
  briefId: string;
  planId: string;
  item: Awaited<ReturnType<typeof createItem>>;
}> {
  const { strategyId } = await seedStrategy(db, projectId, now);
  const [brief] = await db
    .insert(creativeBriefs)
    .values({
      strategyId,
      projectId,
      format,
      objective: 'Fixture objective',
      keyMessage: 'Fixture message',
      callToAction: 'Fixture CTA',
      mustInclude: [],
      mustAvoid: [],
    })
    .returning({ briefId: creativeBriefs.briefId });
  const plan = await createPlan(
    db,
    projectId,
    { strategyId, objective: 'Fixture plan' },
    { now: () => now },
  );
  const media =
    format === 'carousel'
      ? [
          { mediaId: randomUUID(), order: 0 },
          { mediaId: randomUUID(), order: 1 },
        ]
      : [{ mediaId: randomUUID(), order: 0 }];
  const mediaKind: MediaKindValue =
    format === 'reel' ? 'reel' : format === 'carousel' ? 'carousel_slide' : 'image';
  await db.insert(mediaObjects).values(
    media.map((entry) => ({
      mediaId: entry.mediaId,
      projectId,
      kind: mediaKind,
      key: `test/${projectId}/${entry.mediaId}`,
      bytes: 128,
      contentType: format === 'reel' ? 'video/mp4' : 'image/png',
      ownerKind: 'content_item',
      ownerId: 'fixture',
    })),
  );
  const item = await createItem(
    db,
    projectId,
    {
      planId: plan.planId,
      briefId: brief!.briefId,
      objective: 'Fixture objective',
      format,
      caption: 'Fixture caption for the item',
      media,
    },
    { now: () => now },
  );
  return { strategyId, briefId: brief!.briefId, planId: plan.planId, item };
}

export { auditRows };
