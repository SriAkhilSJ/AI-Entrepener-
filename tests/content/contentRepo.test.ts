/**
 * The u4-content repository (plan Step 3): plans, items, render jobs and
 * evaluations against the real PGlite database, with U2 MediaStore objects for
 * media references and U1 audit rows asserted in the same transaction.
 */

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../src/db/client';
import { reviewItems } from '../../src/foundation/db/u4-schema';
import type { MediaKindValue } from '../../src/foundation/db/u2-schema';
import { putMedia } from '../../src/foundation/media/store';
import { publishContentHash } from '../../src/shared/contracts/v1';
import {
  CONTENT_RUBRIC_VERSION,
  ContentError,
  claimRenderJob,
  createItem,
  createPlan,
  createRenderJob,
  editItem,
  finishRenderJob,
  getItem,
  getPlan,
  getRenderJob,
  latestPassedEvaluation,
  listItems,
  listPlans,
  listRejectedForRedraft,
  recordEvaluation,
  requireItem,
  updateItemState,
  type ContentErrorCode,
  type CreateItemInput,
} from '../../src/foundation/content/contentRepo';
import { auditRows } from '../fixtures/u1';
import { closeTestDb, openTestDb } from '../setup';
import { NOW, seedContent, type ContentFixture } from './helpers';

let db: Db;
let fx: ContentFixture;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  fx = await seedContent(db);
});

function briefFor(projectId: string): string {
  if (projectId === fx.projectA) return fx.briefA;
  if (projectId === fx.projectB) return fx.briefB;
  return fx.otherBriefId;
}

function strategyFor(projectId: string): string {
  if (projectId === fx.projectA) return fx.strategyA;
  if (projectId === fx.projectB) return fx.strategyB;
  return fx.otherStrategyId;
}

async function storeMedia(
  projectId: string,
  kind: MediaKindValue = 'image',
  contentType = kind === 'reel' ? 'video/mp4' : 'image/png',
): Promise<string> {
  const record = await putMedia(
    db,
    projectId,
    kind,
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]),
    { contentType, ownerKind: 'content_item', ownerId: 'fixture' },
  );
  return record.mediaId;
}

async function mediaIds(
  projectId: string,
  count: number,
  kind: MediaKindValue = 'image',
  contentType = kind === 'reel' ? 'video/mp4' : 'image/png',
): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    ids.push(await storeMedia(projectId, kind, contentType));
  }
  return ids;
}

async function aPlan(projectId: string = fx.projectA): Promise<string> {
  const plan = await createPlan(
    db,
    projectId,
    {
      strategyId: strategyFor(projectId),
      objective: 'Grow saves with a one-page salary-month budget',
      pillars: [{ name: 'Budgeting', description: 'First salary month' }],
      calendar: [{ date: '2026-12-15', format: 'single_image' }],
      campaigns: [{ campaignId: 'c1', objective: 'Launch the budget kit' }],
    },
    { now: () => NOW },
  );
  return plan.planId;
}

async function singleImageInput(
  projectId: string = fx.projectA,
  overrides: Partial<CreateItemInput> = {},
): Promise<CreateItemInput> {
  const planId = overrides.planId ?? (await aPlan(projectId));
  const media =
    overrides.media ?? [{ mediaId: await storeMedia(projectId, 'image'), order: 0 }];
  return {
    planId,
    briefId: briefFor(projectId),
    objective: 'Get saves',
    format: 'single_image',
    caption: 'One page budget.',
    media,
    ...overrides,
  };
}

async function expectContentError(
  promise: Promise<unknown>,
  code: ContentErrorCode,
): Promise<ContentError> {
  let caught: unknown = null;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ContentError);
  const error = caught as ContentError;
  expect(error.code).toBe(code);
  return error;
}

describe('content plans', () => {
  it('creates a structured plan, reads it back, and appends an audit entry', async () => {
    const plan = await createPlan(
      db,
      fx.projectA,
      {
        strategyId: fx.strategyA,
        objective: '  Grow saves with a one-page salary-month budget  ',
        pillars: [{ name: 'Budgeting', description: 'First salary month' }],
        calendar: [
          { date: '2026-12-15', format: 'single_image' },
          { date: '2026-12-16', format: 'carousel', campaignId: 'c1' },
        ],
        campaigns: [
          {
            campaignId: 'c1',
            objective: 'Launch the budget kit',
            startsAt: '2026-12-10',
            endsAt: '2026-12-20',
          },
        ],
      },
      { now: () => NOW },
    );

    expect(plan.projectId).toBe(fx.projectA);
    expect(plan.strategyId).toBe(fx.strategyA);
    expect(plan.objective).toBe('Grow saves with a one-page salary-month budget');
    expect(plan.pillars).toEqual([{ name: 'Budgeting', description: 'First salary month' }]);
    expect(plan.calendar).toHaveLength(2);
    expect(plan.campaigns[0]?.campaignId).toBe('c1');
    expect(plan.createdAt).toBe(NOW.toISOString());

    expect(await getPlan(db, fx.projectA, plan.planId)).toEqual(plan);
    expect(await getPlan(db, fx.projectB, plan.planId)).toBeNull();
    expect(await listPlans(db, fx.projectA)).toHaveLength(1);
    expect(await listPlans(db, fx.projectB)).toEqual([]);

    const audits = await auditRows(db, fx.projectA);
    expect(
      audits.some(
        (row) => row.action === 'content.plan_created' && row.subjectId === plan.planId,
      ),
    ).toBe(true);
  });

  it('refuses blank objectives, oversized/ill-shaped lists, bad formats and foreign strategies', async () => {
    await expectContentError(
      createPlan(db, fx.projectA, { strategyId: fx.strategyA, objective: '   ' }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createPlan(db, fx.projectA, {
        strategyId: fx.strategyA,
        objective: 'Valid',
        pillars: Array.from({ length: 51 }, (_, index) => ({
          name: `p${index}`,
          description: 'A pillar',
        })),
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createPlan(db, fx.projectA, {
        strategyId: fx.strategyA,
        objective: 'Valid',
        calendar: Array.from({ length: 31 }, (_, index) => ({
          date: `2026-12-${String((index % 28) + 1).padStart(2, '0')}`,
          format: 'single_image' as const,
        })),
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createPlan(db, fx.projectA, {
        strategyId: fx.strategyA,
        objective: 'Valid',
        calendar: [{ date: '2026-12-15', format: 'story' as never }],
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createPlan(db, fx.projectA, {
        strategyId: fx.strategyA,
        objective: 'Valid',
        pillars: { not: 'a list' } as never,
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createPlan(db, fx.projectA, {
        strategyId: fx.strategyA,
        objective: 'Valid',
        campaigns: 'prose blob' as never,
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createPlan(db, fx.projectA, {
        strategyId: fx.strategyB,
        objective: 'Valid',
      }),
      'NOT_FOUND',
    );
    await expectContentError(
      createPlan(db, fx.projectA, {
        strategyId: randomUUID(),
        objective: 'Valid',
      }),
      'NOT_FOUND',
    );
    await expectContentError(
      createPlan(db, fx.projectA, {
        strategyId: 'not-a-uuid',
        objective: 'Valid',
      }),
      'NOT_FOUND',
    );
    // 50 pillars and 30 calendar entries are the allowed maximum.
    const maxPlan = await createPlan(db, fx.projectA, {
      strategyId: fx.strategyA,
      objective: 'Valid',
      pillars: Array.from({ length: 50 }, (_, index) => ({
        name: `p${index}`,
        description: 'A pillar',
      })),
      calendar: Array.from({ length: 30 }, (_, index) => ({
        date: `2026-12-${String(index + 1).padStart(2, '0')}`,
        format: 'carousel' as const,
      })),
    });
    expect(maxPlan.pillars).toHaveLength(50);
    expect(maxPlan.calendar).toHaveLength(30);
  });
});

describe('content items', () => {
  it('creates a single_image Draft at version 1 with the canonical publish hash and audit', async () => {
    const input = await singleImageInput();
    const item = await createItem(db, fx.projectA, input, { now: () => NOW });

    expect(item.state).toBe('Draft');
    expect(item.version).toBe(1);
    expect(item.format).toBe('single_image');
    expect(item.caption).toBe('One page budget.');
    expect(item.isAffiliate).toBe(false);
    expect(item.disclosure).toBeNull();
    expect(item.contentHash).toBe(
      publishContentHash({
        format: 'single_image',
        caption: input.caption,
        media: input.media,
      }),
    );
    expect(item.createdAt).toBe(NOW.toISOString());
    expect(item.updatedAt).toBe(NOW.toISOString());

    expect(await getItem(db, fx.projectA, item.contentItemId)).toEqual(item);
    expect(await listItems(db, fx.projectA)).toHaveLength(1);
    expect(await listItems(db, fx.projectA, { state: 'Ready' })).toEqual([]);

    const audits = await auditRows(db, fx.projectA);
    expect(
      audits.some(
        (row) => row.action === 'content.item_created' && row.subjectId === item.contentItemId,
      ),
    ).toBe(true);
  });

  it('refuses wrong media counts, nonexistent media and foreign media for single_image', async () => {
    const planId = await aPlan();
    const twoMedia = await mediaIds(fx.projectA, 2, 'image');
    await expectContentError(
      createItem(db, fx.projectA, {
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'single_image',
        caption: 'caption',
        media: [
          { mediaId: twoMedia[0]!, order: 0 },
          { mediaId: twoMedia[1]!, order: 1 },
        ],
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createItem(db, fx.projectA, {
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'single_image',
        caption: 'caption',
        media: [],
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createItem(db, fx.projectA, {
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'single_image',
        caption: 'caption',
        media: [{ mediaId: randomUUID(), order: 0 }],
      }),
      'NOT_FOUND',
    );
    const foreignMedia = await storeMedia(fx.projectB, 'image');
    await expectContentError(
      createItem(db, fx.projectA, {
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'single_image',
        caption: 'caption',
        media: [{ mediaId: foreignMedia, order: 0 }],
      }),
      'NOT_FOUND',
    );
    await expectContentError(
      createItem(db, fx.projectA, {
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'single_image',
        caption: 'caption',
        media: [{ mediaId: 'not-a-uuid', order: 0 }],
      }),
      'NOT_FOUND',
    );
  });

  it('refuses missing/foreign plans or briefs, blank fields and wrong captions', async () => {
    const planA = await aPlan();
    const imageA = await storeMedia(fx.projectA, 'image');
    const base: CreateItemInput = {
      planId: planA,
      briefId: fx.briefA,
      objective: 'Get saves',
      format: 'single_image',
      caption: 'One page budget.',
      media: [{ mediaId: imageA, order: 0 }],
    };
    await expectContentError(
      createItem(db, fx.projectA, { ...base, objective: '   ' }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createItem(db, fx.projectA, { ...base, caption: '   ' }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createItem(db, fx.projectA, { ...base, planId: randomUUID() }),
      'NOT_FOUND',
    );
    await expectContentError(
      createItem(db, fx.projectA, { ...base, planId: await aPlan(fx.projectB), briefId: fx.briefB }),
      'NOT_FOUND',
    );
    await expectContentError(
      createItem(db, fx.projectA, { ...base, briefId: fx.briefB }),
      'NOT_FOUND',
    );
    await expectContentError(
      createItem(db, fx.projectA, { ...base, briefId: randomUUID() }),
      'NOT_FOUND',
    );
  });

  it('enforces carousel slide count and contiguous unique orders starting at 0', async () => {
    const planId = await aPlan();
    const ids = await mediaIds(fx.projectA, 3, 'carousel_slide');
    const base: CreateItemInput = {
      planId,
      briefId: fx.briefA,
      objective: 'Get saves',
      format: 'carousel',
      caption: 'Three slides',
      media: [
        { mediaId: ids[1]!, order: 1 },
        { mediaId: ids[0]!, order: 0 },
      ],
    };

    const item = await createItem(db, fx.projectA, base, { now: () => NOW });
    expect(item.media.map((entry) => entry.order)).toEqual([0, 1]);
    expect(item.media.map((entry) => entry.mediaId)).toEqual([ids[0], ids[1]]);
    expect(item.contentHash).toBe(
      publishContentHash({
        format: 'carousel',
        caption: base.caption,
        media: [
          { mediaId: ids[0]!, order: 0 },
          { mediaId: ids[1]!, order: 1 },
        ],
      }),
    );

    await expectContentError(
      createItem(db, fx.projectA, {
        ...base,
        media: [{ mediaId: ids[0]!, order: 0 }],
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createItem(db, fx.projectA, {
        ...base,
        media: [
          { mediaId: ids[0]!, order: 0 },
          { mediaId: ids[1]!, order: 2 },
        ],
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createItem(db, fx.projectA, {
        ...base,
        media: [
          { mediaId: ids[0]!, order: 1 },
          { mediaId: ids[1]!, order: 2 },
        ],
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createItem(db, fx.projectA, {
        ...base,
        media: [
          { mediaId: ids[0]!, order: 0 },
          { mediaId: ids[0]!, order: 1 },
        ],
      }),
      'INVALID_INPUT',
    );
  });

  it('requires a rendered video media entry (video/mp4, kind reel) for reel items', async () => {
    const planId = await aPlan();
    const video = await storeMedia(fx.projectA, 'reel', 'video/mp4');
    const image = await storeMedia(fx.projectA, 'image', 'image/png');
    const base: CreateItemInput = {
      planId,
      briefId: fx.briefA,
      objective: 'Get shares',
      format: 'reel',
      caption: 'A reel caption',
      media: [{ mediaId: video, order: 0 }],
    };
    const item = await createItem(db, fx.projectA, base);
    expect(item.format).toBe('reel');

    await expectContentError(
      createItem(db, fx.projectA, { ...base, media: [] }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createItem(db, fx.projectA, { ...base, media: [{ mediaId: image, order: 0 }] }),
      'INVALID_INPUT',
    );
    const foreignVideo = await storeMedia(fx.projectB, 'reel', 'video/mp4');
    await expectContentError(
      createItem(db, fx.projectA, {
        ...base,
        media: [{ mediaId: foreignVideo, order: 0 }],
      }),
      'NOT_FOUND',
    );
  });

  it('enforces the affiliate line-1 disclosure rule and null disclosure for non-affiliates', async () => {
    const planId = await aPlan();
    const image = await storeMedia(fx.projectA, 'image');
    const base: CreateItemInput = {
      planId,
      briefId: fx.briefA,
      objective: 'Get clicks',
      format: 'single_image',
      caption: '#ad\nGrow your savings this month',
      isAffiliate: true,
      disclosure: '#ad',
      media: [{ mediaId: image, order: 0 }],
    };
    const affiliate = await createItem(db, fx.projectA, base);
    expect(affiliate.isAffiliate).toBe(true);
    expect(affiliate.disclosure).toBe('#ad');
    expect(affiliate.contentHash).toBe(
      publishContentHash({
        format: 'single_image',
        caption: base.caption,
        media: base.media,
      }),
    );

    const crlf = await createItem(db, fx.projectA, {
      ...base,
      caption: '#ad\r\nGrow your savings this month',
    });
    expect(crlf.disclosure).toBe('#ad');

    await expectContentError(
      createItem(db, fx.projectA, { ...base, disclosure: null }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createItem(db, fx.projectA, { ...base, disclosure: '   ' }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createItem(db, fx.projectA, { ...base, caption: 'Grow savings\n#ad' }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createItem(db, fx.projectA, {
        ...base,
        caption: 'Grow savings',
        disclosure: '#ad',
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createItem(db, fx.projectA, {
        planId,
        briefId: fx.briefA,
        objective: 'o',
        format: 'single_image',
        caption: 'Organic post',
        isAffiliate: false,
        disclosure: '#ad',
        media: [{ mediaId: image, order: 0 }],
      }),
      'INVALID_INPUT',
    );
    const organic = await createItem(db, fx.projectA, {
      planId,
      briefId: fx.briefA,
      objective: 'o',
      format: 'single_image',
      caption: 'Organic post',
      isAffiliate: false,
      disclosure: null,
      media: [{ mediaId: image, order: 0 }],
    });
    expect(organic.disclosure).toBeNull();
  });

  it('includes firstComment, locationId and media altText in the canonical hash when present', async () => {
    const planId = await aPlan();
    const image = await storeMedia(fx.projectA, 'image');
    const withOptional = await createItem(db, fx.projectA, {
      planId,
      briefId: fx.briefA,
      objective: 'Get saves',
      format: 'single_image',
      caption: 'One page budget.',
      firstComment: 'Save this for month end',
      locationId: 'loc-1',
      linkUrl: '/go/abc',
      media: [{ mediaId: image, order: 0, altText: 'A budget sheet' }],
    });
    expect(withOptional.firstComment).toBe('Save this for month end');
    expect(withOptional.locationId).toBe('loc-1');
    expect(withOptional.linkUrl).toBe('/go/abc');
    expect(withOptional.contentHash).toBe(
      publishContentHash({
        format: 'single_image',
        caption: 'One page budget.',
        firstComment: 'Save this for month end',
        locationId: 'loc-1',
        media: [{ mediaId: image, order: 0, altText: 'A budget sheet' }],
      }),
    );

    const withoutOptional = await createItem(db, fx.projectA, {
      planId,
      briefId: fx.briefA,
      objective: 'Get saves',
      format: 'single_image',
      caption: 'One page budget.',
      media: [{ mediaId: image, order: 0 }],
    });
    expect(withoutOptional.contentHash).toBe(
      publishContentHash({
        format: 'single_image',
        caption: 'One page budget.',
        media: [{ mediaId: image, order: 0 }],
      }),
    );
    expect(withoutOptional.contentHash).not.toBe(withOptional.contentHash);
  });

  it('editItem increments version, recomputes the hash and keeps the audit trail', async () => {
    const input = await singleImageInput();
    const created = await createItem(db, fx.projectA, input, { now: () => NOW });
    const edited = await editItem(
      db,
      fx.projectA,
      created.contentItemId,
      { caption: 'Updated caption', firstComment: 'First comment' },
      { now: () => new Date(NOW.getTime() + 60_000) },
    );
    expect(edited.version).toBe(2);
    expect(edited.caption).toBe('Updated caption');
    expect(edited.firstComment).toBe('First comment');
    expect(edited.contentHash).toBe(
      publishContentHash({
        format: 'single_image',
        caption: 'Updated caption',
        firstComment: 'First comment',
        media: input.media,
      }),
    );
    expect(edited.contentHash).not.toBe(created.contentHash);
    expect(edited.state).toBe('Draft');

    const again = await editItem(db, fx.projectA, created.contentItemId, {
      caption: 'Third caption',
    });
    expect(again.version).toBe(3);
    expect(again.contentHash).not.toBe(edited.contentHash);

    const audits = await auditRows(db, fx.projectA);
    const editAudit = audits.find(
      (row) => row.action === 'content.item_edited' && row.subjectId === created.contentItemId,
    );
    expect(editAudit?.details).toMatchObject({ previousVersion: 1, version: 2 });
  });

  it('editItem revalidates affiliate disclosure and media, and refuses empty/unknown patches', async () => {
    const planId = await aPlan();
    const image = await storeMedia(fx.projectA, 'image');
    const affiliate = await createItem(db, fx.projectA, {
      planId,
      briefId: fx.briefA,
      objective: 'Get clicks',
      format: 'single_image',
      caption: '#ad\nOriginal',
      isAffiliate: true,
      disclosure: '#ad',
      media: [{ mediaId: image, order: 0 }],
    });

    await expectContentError(
      editItem(db, fx.projectA, affiliate.contentItemId, { caption: 'No disclosure now' }),
      'INVALID_INPUT',
    );
    const stillOriginal = await requireItem(db, fx.projectA, affiliate.contentItemId);
    expect(stillOriginal.version).toBe(1);
    expect(stillOriginal.caption).toBe('#ad\nOriginal');

    const changed = await editItem(db, fx.projectA, affiliate.contentItemId, {
      caption: '#sponsored\nNew disclosure',
      disclosure: '#sponsored',
    });
    expect(changed.version).toBe(2);
    expect(changed.disclosure).toBe('#sponsored');

    await expectContentError(
      editItem(db, fx.projectA, affiliate.contentItemId, {}),
      'INVALID_INPUT',
    );
    await expectContentError(
      editItem(db, fx.projectA, affiliate.contentItemId, { notAField: 'x' } as never),
      'INVALID_INPUT',
    );
    await expectContentError(
      editItem(db, fx.projectA, affiliate.contentItemId, {
        media: [
          { mediaId: await storeMedia(fx.projectA, 'image'), order: 0 },
          { mediaId: await storeMedia(fx.projectA, 'image'), order: 1 },
        ],
      }),
      'INVALID_INPUT',
    );
  });

  it('keeps every read and write project-scoped', async () => {
    const planId = await aPlan();
    const input = await singleImageInput(fx.projectA, { planId });
    const item = await createItem(db, fx.projectA, input);

    expect(await getItem(db, fx.projectB, item.contentItemId)).toBeNull();
    expect(await listItems(db, fx.projectB)).toEqual([]);
    await expectContentError(
      requireItem(db, fx.projectB, item.contentItemId),
      'NOT_FOUND',
    );
    await expectContentError(
      editItem(db, fx.projectB, item.contentItemId, { caption: 'Cross project' }),
      'NOT_FOUND',
    );
    await expectContentError(
      updateItemState(db, fx.projectB, item.contentItemId, 'Ready'),
      'NOT_FOUND',
    );
    await expectContentError(
      createItem(db, fx.projectB, {
        ...input,
        media: [{ mediaId: await storeMedia(fx.projectB, 'image'), order: 0 }],
      }),
      'NOT_FOUND',
    );
    const original = await requireItem(db, fx.projectA, item.contentItemId);
    expect(original.version).toBe(1);
  });

  it('updateItemState records state transitions with an audit entry', async () => {
    const item = await createItem(db, fx.projectA, await singleImageInput());
    const ready = await updateItemState(db, fx.projectA, item.contentItemId, 'Ready', {
      now: () => new Date(NOW.getTime() + 30_000),
    });
    expect(ready.state).toBe('Ready');
    await expectContentError(
      updateItemState(db, fx.projectA, item.contentItemId, 'Unknown' as never),
      'INVALID_INPUT',
    );
    const audits = await auditRows(db, fx.projectA);
    expect(
      audits.some(
        (row) =>
          row.action === 'content.item_state_changed' &&
          row.subjectId === item.contentItemId,
      ),
    ).toBe(true);
  });
});

describe('render jobs', () => {
  it('transitions Queued -> Running -> Succeeded with output media ids and audits', async () => {
    const item = await createItem(db, fx.projectA, await singleImageInput());
    const queued = await createRenderJob(
      db,
      fx.projectA,
      { contentItemId: item.contentItemId },
      { now: () => NOW },
    );
    expect(queued.status).toBe('Queued');
    expect(queued.renderer).toBe('local');
    expect(queued.format).toBe('single_image');
    expect(queued.outputMediaIds).toEqual([]);
    expect(queued.failureReason).toBeNull();

    await expectContentError(
      finishRenderJob(db, fx.projectA, queued.renderId, {
        status: 'Succeeded',
        outputMediaIds: ['media-a'],
      }),
      'INVALID_STATE',
    );

    const running = await claimRenderJob(db, fx.projectA, queued.renderId);
    expect(running.status).toBe('Running');
    await expectContentError(
      claimRenderJob(db, fx.projectA, queued.renderId),
      'INVALID_STATE',
    );

    const finished = await finishRenderJob(
      db,
      fx.projectA,
      queued.renderId,
      { status: 'Succeeded', outputMediaIds: ['media-a'], renderer: 'local' },
      { now: () => new Date(NOW.getTime() + 120_000) },
    );
    expect(finished.status).toBe('Succeeded');
    expect(finished.outputMediaIds).toEqual(['media-a']);
    expect(finished.failureReason).toBeNull();
    expect(finished.finishedAt).toBe(new Date(NOW.getTime() + 120_000).toISOString());
    expect(await getRenderJob(db, fx.projectA, queued.renderId)).toEqual(finished);

    const audits = await auditRows(db, fx.projectA);
    expect(
      audits.some(
        (row) => row.action === 'content.render_queued' && row.subjectId === queued.renderId,
      ),
    ).toBe(true);
    expect(
      audits.some(
        (row) => row.action === 'content.render_finished' && row.subjectId === queued.renderId,
      ),
    ).toBe(true);
  });

  it('requires a non-blank failureReason on Failed and refuses invalid finish inputs', async () => {
    const item = await createItem(db, fx.projectA, await singleImageInput());
    const job = await createRenderJob(db, fx.projectA, { contentItemId: item.contentItemId });
    await claimRenderJob(db, fx.projectA, job.renderId);

    await expectContentError(
      finishRenderJob(db, fx.projectA, job.renderId, {
        status: 'Succeeded',
        outputMediaIds: [],
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      finishRenderJob(db, fx.projectA, job.renderId, {
        status: 'Failed',
        failureReason: '   ',
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      finishRenderJob(db, fx.projectA, job.renderId, {
        status: 'Queued' as never,
      } as never),
      'INVALID_INPUT',
    );

    const failed = await finishRenderJob(db, fx.projectA, job.renderId, {
      status: 'Failed',
      failureReason: 'RENDER_FAILED',
      renderer: 'local',
    });
    expect(failed.status).toBe('Failed');
    expect(failed.failureReason).toBe('RENDER_FAILED');
    expect(failed.outputMediaIds).toEqual([]);
    expect(failed.finishedAt).not.toBeNull();
  });

  it('claims the oldest Queued job when no renderId is supplied', async () => {
    const item = await createItem(db, fx.projectA, await singleImageInput());
    const first = await createRenderJob(
      db,
      fx.projectA,
      { contentItemId: item.contentItemId },
      { now: () => NOW },
    );
    const second = await createRenderJob(
      db,
      fx.projectA,
      { contentItemId: item.contentItemId },
      { now: () => new Date(NOW.getTime() + 1000) },
    );

    const claimedFirst = await claimRenderJob(db, fx.projectA);
    expect(claimedFirst.renderId).toBe(first.renderId);
    const claimedSecond = await claimRenderJob(db, fx.projectA);
    expect(claimedSecond.renderId).toBe(second.renderId);
    await expectContentError(claimRenderJob(db, fx.projectA), 'NOT_FOUND');
  });

  it('keeps render jobs project-scoped and validates renderer/format', async () => {
    const item = await createItem(db, fx.projectA, await singleImageInput());
    await expectContentError(
      createRenderJob(db, fx.projectA, {
        contentItemId: item.contentItemId,
        format: 'reel',
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createRenderJob(db, fx.projectA, {
        contentItemId: item.contentItemId,
        renderer: 'midjourney' as never,
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      createRenderJob(db, fx.projectB, { contentItemId: item.contentItemId }),
      'NOT_FOUND',
    );
    const job = await createRenderJob(db, fx.projectA, {
      contentItemId: item.contentItemId,
      renderer: 'canva',
    });
    expect(job.renderer).toBe('canva');
    expect(await getRenderJob(db, fx.projectB, job.renderId)).toBeNull();
    await expectContentError(
      claimRenderJob(db, fx.projectB, job.renderId),
      'NOT_FOUND',
    );
    await claimRenderJob(db, fx.projectA, job.renderId);
    await expectContentError(
      finishRenderJob(db, fx.projectB, job.renderId, {
        status: 'Failed',
        failureReason: 'RENDER_FAILED',
      }),
      'NOT_FOUND',
    );
  });
});

describe('content evaluations', () => {
  it('records a passing evaluation and returns it as the latest passed for the current version/hash', async () => {
    const item = await createItem(db, fx.projectA, await singleImageInput());
    const evaluation = await recordEvaluation(db, fx.projectA, {
      contentItemId: item.contentItemId,
      version: item.version,
      contentHash: item.contentHash,
      hook: 0.8,
      relevance: 0.8,
      brand: 0.8,
      quality: 0.8,
      cta: 0.8,
    });
    expect(evaluation.passed).toBe(true);
    expect(evaluation.failureReasons).toEqual([]);
    expect(evaluation.rubricVersion).toBe(CONTENT_RUBRIC_VERSION);
    expect(evaluation.version).toBe(item.version);
    expect(evaluation.contentHash).toBe(item.contentHash);

    const latest = await latestPassedEvaluation(db, fx.projectA, item.contentItemId);
    expect(latest).toEqual(evaluation);
    expect(await latestPassedEvaluation(db, fx.projectB, item.contentItemId)).toBeNull();

    const audits = await auditRows(db, fx.projectA);
    expect(
      audits.some(
        (row) => row.action === 'content.evaluated' && row.subjectId === item.contentItemId,
      ),
    ).toBe(true);
  });

  it('requires all five criteria present and in 0..1', async () => {
    const item = await createItem(db, fx.projectA, await singleImageInput());
    const base = {
      contentItemId: item.contentItemId,
      version: item.version,
      contentHash: item.contentHash,
      hook: 0.8,
      relevance: 0.8,
      brand: 0.8,
      quality: 0.8,
      cta: 0.8,
    };
    await expectContentError(
      recordEvaluation(db, fx.projectA, { ...base, cta: undefined }),
      'INVALID_INPUT',
    );
    await expectContentError(
      recordEvaluation(db, fx.projectA, { ...base, hook: 1.2 }),
      'INVALID_INPUT',
    );
    await expectContentError(
      recordEvaluation(db, fx.projectA, { ...base, brand: -0.1 }),
      'INVALID_INPUT',
    );
    await expectContentError(
      recordEvaluation(db, fx.projectA, { ...base, quality: Number.NaN }),
      'INVALID_INPUT',
    );
    await expectContentError(
      recordEvaluation(db, fx.projectA, { ...base, version: 0 }),
      'INVALID_INPUT',
    );
    await expectContentError(
      recordEvaluation(db, fx.projectA, { ...base, contentHash: '   ' }),
      'INVALID_INPUT',
    );
  });

  it('computes passed only when all criteria meet the threshold and stores failureReasons', async () => {
    const item = await createItem(db, fx.projectA, await singleImageInput());
    const base = {
      contentItemId: item.contentItemId,
      version: item.version,
      contentHash: item.contentHash,
    };

    const failed = await recordEvaluation(db, fx.projectA, {
      ...base,
      hook: 0.4,
      relevance: 0.9,
      brand: 0.9,
      quality: 0.9,
      cta: 0.9,
    });
    expect(failed.passed).toBe(false);
    expect(failed.failureReasons).toEqual(['LOW_HOOK']);
    expect(await latestPassedEvaluation(db, fx.projectA, item.contentItemId)).toBeNull();

    await expectContentError(
      recordEvaluation(db, fx.projectA, {
        ...base,
        hook: 0.4,
        relevance: 0.9,
        brand: 0.9,
        quality: 0.9,
        cta: 0.9,
        passed: true,
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      recordEvaluation(db, fx.projectA, {
        ...base,
        hook: 0.9,
        relevance: 0.9,
        brand: 0.9,
        quality: 0.9,
        cta: 0.9,
        passed: false,
      }),
      'INVALID_INPUT',
    );
    await expectContentError(
      recordEvaluation(db, fx.projectA, {
        ...base,
        hook: 0.9,
        relevance: 0.9,
        brand: 0.9,
        quality: 0.9,
        cta: 0.9,
        failureReasons: ['LOW_HOOK'],
      }),
      'INVALID_INPUT',
    );

    const boundary = await recordEvaluation(db, fx.projectA, {
      ...base,
      hook: 0.6,
      relevance: 0.6,
      brand: 0.6,
      quality: 0.6,
      cta: 0.6,
    });
    expect(boundary.passed).toBe(true);

    const strict = await recordEvaluation(db, fx.projectA, {
      ...base,
      hook: 0.8,
      relevance: 0.8,
      brand: 0.8,
      quality: 0.8,
      cta: 0.8,
      threshold: 0.85,
    });
    expect(strict.passed).toBe(false);
    expect(strict.failureReasons).toContain('LOW_HOOK');
  });

  it('ties an evaluation to the exact version/contentHash and requires a new one after an edit', async () => {
    const item = await createItem(db, fx.projectA, await singleImageInput());
    const first = await recordEvaluation(db, fx.projectA, {
      contentItemId: item.contentItemId,
      version: item.version,
      contentHash: item.contentHash,
      hook: 0.8,
      relevance: 0.8,
      brand: 0.8,
      quality: 0.8,
      cta: 0.8,
    });
    expect(first.passed).toBe(true);

    const edited = await editItem(db, fx.projectA, item.contentItemId, {
      caption: 'An edited caption',
    });
    expect(edited.version).toBe(2);
    expect(await latestPassedEvaluation(db, fx.projectA, item.contentItemId)).toBeNull();

    await expectContentError(
      recordEvaluation(db, fx.projectA, {
        contentItemId: item.contentItemId,
        version: 1,
        contentHash: item.contentHash,
        hook: 0.8,
        relevance: 0.8,
        brand: 0.8,
        quality: 0.8,
        cta: 0.8,
      }),
      'INVALID_INPUT',
    );

    const second = await recordEvaluation(db, fx.projectA, {
      contentItemId: item.contentItemId,
      version: edited.version,
      contentHash: edited.contentHash,
      hook: 0.8,
      relevance: 0.8,
      brand: 0.8,
      quality: 0.8,
      cta: 0.8,
    });
    expect(second.passed).toBe(true);
    expect((await latestPassedEvaluation(db, fx.projectA, item.contentItemId))?.evaluationId).toBe(
      second.evaluationId,
    );
    await expectContentError(
      recordEvaluation(db, fx.projectB, {
        contentItemId: item.contentItemId,
        version: edited.version,
        contentHash: edited.contentHash,
        hook: 0.8,
        relevance: 0.8,
        brand: 0.8,
        quality: 0.8,
        cta: 0.8,
      }),
      'NOT_FOUND',
    );
  });
});

describe('rejected items for redraft', () => {
  it('returns only the project’s rejected reasons, newest first, and honours the kind filter', async () => {
    await db.insert(reviewItems).values([
      {
        projectId: fx.projectA,
        kind: 'content',
        subjectId: randomUUID(),
        contentHash: 'hash-a1',
        version: 1,
        state: 'Rejected',
        preview: { caption: 'A' },
        rejectionReason: 'Too salesy on line 2',
        updatedAt: new Date(NOW.getTime() - 60_000),
      },
      {
        projectId: fx.projectA,
        kind: 'dm_reply',
        subjectId: randomUUID(),
        contentHash: 'hash-a2',
        version: 2,
        state: 'Rejected',
        preview: { text: 'DM text' },
        rejectionReason: 'Tone is too pushy',
        updatedAt: NOW,
      },
      {
        projectId: fx.projectA,
        kind: 'content',
        subjectId: randomUUID(),
        contentHash: 'hash-a3',
        version: 1,
        state: 'Waiting',
        preview: { caption: 'Waiting' },
      },
      {
        projectId: fx.projectB,
        kind: 'content',
        subjectId: randomUUID(),
        contentHash: 'hash-b1',
        version: 1,
        state: 'Rejected',
        preview: { caption: 'B' },
        rejectionReason: 'Project B reason',
      },
    ]);

    const all = await listRejectedForRedraft(db, fx.projectA);
    expect(all).toHaveLength(2);
    expect(all[0]?.rejectionReason).toBe('Tone is too pushy');
    expect(all[1]?.rejectionReason).toBe('Too salesy on line 2');
    expect(all.every((entry) => entry.projectId === fx.projectA)).toBe(true);

    const contentOnly = await listRejectedForRedraft(db, fx.projectA, { kind: 'content' });
    expect(contentOnly).toHaveLength(1);
    expect(contentOnly[0]?.rejectionReason).toBe('Too salesy on line 2');

    expect(await listRejectedForRedraft(db, fx.otherProject)).toEqual([]);
  });
});
