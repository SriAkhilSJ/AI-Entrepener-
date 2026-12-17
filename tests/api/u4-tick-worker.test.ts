/**
 * U4 content render worker independence from the clock (review-02 R-14):
 * queued content_render jobs still run when tick returns an error or throws.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const tickMock = vi.hoisted(() => vi.fn());

vi.mock('@/foundation/clock/tick', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/foundation/clock/tick')>();
  return { ...actual, tick: tickMock };
});

import type { Db } from '../../src/db/client';
import { POST as tickPost } from '../../src/app/api/tick/route';
import {
  createItem,
  createPlan,
  getRenderJob,
} from '../../src/foundation/content/contentRepo';
import {
  configureContentDepsForTests,
} from '../../src/foundation/content/runtime';
import { startRender } from '../../src/foundation/content/renderService';
import { getJobStatus } from '../../src/foundation/jobs/store';
import { putMedia } from '../../src/foundation/media/store';
import { createLogger } from '../../src/shared/logger';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  PROJECT_A,
  seedContent,
  stubRenderer,
  type ContentFixture,
} from '../content/helpers';

let db: Db;
let fx: ContentFixture;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  configureContentDepsForTests(null);
  await closeTestDb();
});
afterEach(() => {
  configureContentDepsForTests(null);
  tickMock.mockReset();
});
beforeEach(async () => {
  fx = await seedContent(db);
  configureContentDepsForTests({
    renderer: stubRenderer(),
    now: () => NOW,
    logger: createLogger(() => undefined, () => NOW),
  });
});

async function queuedRenderJob(): Promise<{ renderId: string; jobId: string }> {
  const plan = await createPlan(
    db,
    PROJECT_A,
    { strategyId: fx.strategyA, objective: 'Worker independence' },
    { now: () => NOW },
  );
  const media = await putMedia(
    db,
    PROJECT_A,
    'image',
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]),
    { contentType: 'image/png', ownerKind: 'content_item', ownerId: 'fixture' },
  );
  const item = await createItem(
    db,
    PROJECT_A,
    {
      planId: plan.planId,
      briefId: fx.briefA,
      objective: 'Render independently',
      format: 'single_image',
      caption: 'Worker independence caption',
      media: [{ mediaId: media.mediaId, order: 0 }],
    },
    { now: () => NOW },
  );
  const started = await startRender(db, PROJECT_A, item.contentItemId, {
    now: () => NOW,
  });
  return { renderId: started.renderId, jobId: started.jobId };
}

function tickRequest(): Request {
  return new Request('http://127.0.0.1:3100/api/tick', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-tick-token': process.env.TICK_SECRET ?? 'test-tick-secret-0123456789abcdef',
    },
  });
}

describe('content render worker on tick failure', () => {
  it('drains queued content_render jobs when tick returns an error and reports the count with the error', async () => {
    const queued = await queuedRenderJob();
    tickMock.mockResolvedValue({
      ok: false,
      error: { code: 'ENGINE_ERROR', message: 'clock handler failed', retryable: true },
    });

    const response = await tickPost(tickRequest());
    expect(response.status).toBe(503);
    const body = (await response.json()) as {
      ok: boolean;
      error: { code: string };
      contentRenderJobs: number;
    };
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('ENGINE_ERROR');
    expect(body.contentRenderJobs).toBe(1);

    const job = await getJobStatus(db, PROJECT_A, queued.jobId);
    expect(job?.status).toBe('succeeded');
    expect((await getRenderJob(db, PROJECT_A, queued.renderId))?.status).toBe('Succeeded');
  });

  it('drains queued content_render jobs when tick throws', async () => {
    const queued = await queuedRenderJob();
    tickMock.mockRejectedValue(new Error('clock crashed'));

    const response = await tickPost(tickRequest());
    expect(response.status).toBe(500);
    const body = (await response.json()) as {
      ok: boolean;
      error: { code: string };
      contentRenderJobs: number;
    };
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('ENGINE_ERROR');
    expect(body.contentRenderJobs).toBe(1);

    expect((await getJobStatus(db, PROJECT_A, queued.jobId))?.status).toBe('succeeded');
    expect((await getRenderJob(db, PROJECT_A, queued.renderId))?.status).toBe('Succeeded');
  });
});
