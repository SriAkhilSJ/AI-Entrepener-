/**
 * The quality evaluation gate (plan Step 5).
 *
 * One reasoning ProviderHub call, five criteria in 0..1, rubric threshold
 * (default 0.6), ContentEvaluation tied to the current version/contentHash,
 * item Ready on pass and Draft on fail, no caption or provider key in logs.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../src/db/client';
import { contentEvaluations, reviewItems } from '../../src/foundation/db/u4-schema';
import { putMedia } from '../../src/foundation/media/store';
import { ProviderError } from '../../src/foundation/provider/types';
import { createLogger } from '../../src/shared/logger';
import {
  ContentError,
  createItem,
  createPlan,
  editItem,
  getItem,
  latestPassedEvaluation,
  updateItemState,
  type ContentErrorCode,
  type ContentItem,
} from '../../src/foundation/content/contentRepo';
import {
  CONTENT_RUBRIC_VERSION,
  RUBRIC_VERSION,
  evaluateItem,
} from '../../src/foundation/content/evaluator';
import { auditRows } from '../fixtures/u1';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  hubResponse,
  seedContent,
  stubHub,
  type ContentFixture,
  type StubHub,
} from './helpers';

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

type CapturedLogger = {
  logger: ReturnType<typeof createLogger>;
  lines: Array<{ level: string; event: string; fields: Record<string, unknown>; at: string }>;
};

function captureLogger(): CapturedLogger {
  const lines: CapturedLogger['lines'] = [];
  const logger = createLogger((line) => {
    lines.push(line);
  }, () => NOW);
  return { logger, lines };
}

async function anItem(caption = 'SECRET_EVALUATION_CAPTION'): Promise<ContentItem> {
  const plan = await createPlan(db, fx.projectA, {
    strategyId: fx.strategyA,
    objective: 'Grow saves with a one-page budget',
  });
  const media = await putMedia(
    db,
    fx.projectA,
    'image',
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]),
    { contentType: 'image/png', ownerKind: 'content_item', ownerId: 'fixture' },
  );
  return createItem(
    db,
    fx.projectA,
    {
      planId: plan.planId,
      briefId: fx.briefA,
      objective: 'Get saves',
      format: 'single_image',
      caption,
      media: [{ mediaId: media.mediaId, order: 0 }],
    },
    { now: () => NOW },
  );
}

function passingOutput(overrides: Record<string, number> = {}): Record<string, number> {
  return {
    hook: 0.8,
    relevance: 0.85,
    brand: 0.9,
    quality: 0.75,
    cta: 0.8,
    ...overrides,
  };
}

function passingHub(output: unknown = passingOutput()): StubHub {
  return stubHub(() =>
    hubResponse('openai', 'gpt-eval', output, { costActualMinor: 123 }),
  );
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

describe('evaluateItem', () => {
  it('makes one reasoning hub call, records provider/model/cost in the log and audit, and sets Ready', async () => {
    const item = await anItem('SECRET_PASSING_CAPTION');
    const hub = passingHub();
    const captured = captureLogger();

    const result = await evaluateItem(db, fx.projectA, item.contentItemId, hub, {
      now: () => NOW,
      logger: captured.logger,
    });

    expect(result.passed).toBe(true);
    expect(result.hook).toBe(0.8);
    expect(result.relevance).toBe(0.85);
    expect(result.brand).toBe(0.9);
    expect(result.quality).toBe(0.75);
    expect(result.cta).toBe(0.8);
    expect(result.failureReasons).toEqual([]);
    expect(result.version).toBe(item.version);
    expect(result.contentHash).toBe(item.contentHash);
    expect(result.rubricVersion).toBe(CONTENT_RUBRIC_VERSION);
    expect(RUBRIC_VERSION).toBe(CONTENT_RUBRIC_VERSION);
    expect(result.provider).toBe('openai');
    expect(result.model).toBe('gpt-eval');
    expect(result.costActualMinor).toBe(123);

    expect(hub.requests).toHaveLength(1);
    expect(hub.requests[0]?.capability).toBe('reasoning');
    expect(hub.requests[0]?.projectId).toBe(fx.projectA);
    expect(hub.requests[0]?.operationRef).toBeTruthy();
    expect(hub.requests[0]?.costCeilingMinor).toBeGreaterThanOrEqual(0);

    const after = await getItem(db, fx.projectA, item.contentItemId);
    expect(after?.state).toBe('Ready');
    expect(after?.version).toBe(1);
    const latest = await latestPassedEvaluation(db, fx.projectA, item.contentItemId);
    expect(latest?.evaluationId).toBe(result.evaluationId);

    const rows = await db.select().from(contentEvaluations);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.passed).toBe(true);
    expect(rows[0]?.failureReasons).toEqual([]);

    const events = captured.lines.filter((line) => line.event === 'content.evaluate');
    expect(events).toHaveLength(1);
    expect(events[0]?.fields).toMatchObject({
      projectId: fx.projectA,
      contentItemId: item.contentItemId,
      version: 1,
      contentHash: item.contentHash,
      passed: true,
      hook: 0.8,
      relevance: 0.85,
      brand: 0.9,
      quality: 0.75,
      cta: 0.8,
      failureReasons: [],
      provider: 'openai',
      model: 'gpt-eval',
      costActualMinor: 123,
    });
    expect(typeof events[0]?.fields['durationMs']).toBe('number');
    expect(JSON.stringify(captured.lines)).not.toContain('SECRET_PASSING_CAPTION');

    const audits = await auditRows(db, fx.projectA);
    const evaluatedAudit = audits.find(
      (row) => row.action === 'content.evaluated' && row.subjectId === item.contentItemId,
    );
    expect(evaluatedAudit).toBeTruthy();
    expect(evaluatedAudit?.details).toMatchObject({
      passed: true,
      provider: 'openai',
      model: 'gpt-eval',
      costActualMinor: 123,
    });
    expect(JSON.stringify(audits)).not.toContain('SECRET_PASSING_CAPTION');
  });

  it('accepts a nested criteria/scores output shape as well as flat criteria', async () => {
    const item = await anItem();
    const hub = stubHub(() =>
      hubResponse('anthropic', 'claude-eval', { criteria: passingOutput() }, { costActualMinor: 7 }),
    );
    const result = await evaluateItem(db, fx.projectA, item.contentItemId, hub, {
      now: () => NOW,
    });
    expect(result.passed).toBe(true);
    expect(result.provider).toBe('anthropic');
    expect((await getItem(db, fx.projectA, item.contentItemId))?.state).toBe('Ready');

    const other = await anItem();
    const nestedScores = stubHub(() =>
      hubResponse('anthropic', 'claude-eval', { scores: passingOutput() }),
    );
    const nestedResult = await evaluateItem(db, fx.projectA, other.contentItemId, nestedScores, {
      now: () => NOW,
    });
    expect(nestedResult.passed).toBe(true);
  });

  it('refuses a missing criterion with EVALUATION_FAILED and leaves the item Draft with no stored evaluation', async () => {
    const item = await anItem();
    await updateItemState(db, fx.projectA, item.contentItemId, 'Evaluating');
    const hub = stubHub(() =>
      hubResponse('openai', 'gpt-eval', {
        hook: 0.8,
        relevance: 0.8,
        brand: 0.8,
        quality: 0.8,
      }),
    );
    const captured = captureLogger();

    const error = await expectContentError(
      evaluateItem(db, fx.projectA, item.contentItemId, hub, {
        now: () => NOW,
        logger: captured.logger,
      }),
      'EVALUATION_FAILED',
    );
    expect(error.failureReasons).toEqual(['MISSING_CTA']);
    expect(error.details?.['failureReasons']).toEqual(['MISSING_CTA']);

    const after = await getItem(db, fx.projectA, item.contentItemId);
    expect(after?.state).toBe('Draft');
    expect(await db.select().from(contentEvaluations)).toHaveLength(0);
    expect(await latestPassedEvaluation(db, fx.projectA, item.contentItemId)).toBeNull();
    expect(await db.select().from(reviewItems)).toHaveLength(0);

    const event = captured.lines.find((line) => line.event === 'content.evaluate');
    expect(event?.fields).toMatchObject({
      passed: false,
      failureReasons: ['MISSING_CTA'],
      provider: 'openai',
      model: 'gpt-eval',
    });
    expect(JSON.stringify(captured.lines)).not.toContain('SECRET_EVALUATION_CAPTION');

    const audits = await auditRows(db, fx.projectA);
    expect(
      audits.some(
        (row) =>
          row.action === 'content.evaluation_failed' && row.subjectId === item.contentItemId,
      ),
    ).toBe(true);
  });

  it('refuses an out-of-range criterion and leaves the item Draft', async () => {
    const item = await anItem();
    const hub = passingHub(passingOutput({ hook: 1.5 }));
    const error = await expectContentError(
      evaluateItem(db, fx.projectA, item.contentItemId, hub, { now: () => NOW }),
      'EVALUATION_FAILED',
    );
    expect(error.failureReasons).toEqual(['INVALID_HOOK']);
    expect((await getItem(db, fx.projectA, item.contentItemId))?.state).toBe('Draft');
    expect(await db.select().from(contentEvaluations)).toHaveLength(0);
  });

  it('stores failureReasons for a below-threshold criterion, keeps Draft and refuses with reasons', async () => {
    const item = await anItem('SECRET_FAILED_CAPTION');
    const hub = stubHub(() =>
      hubResponse(
        'openai',
        'gpt-eval',
        passingOutput({ hook: 0.2, cta: 0.55 }),
        { costActualMinor: 50 },
      ),
    );
    const captured = captureLogger();

    const error = await expectContentError(
      evaluateItem(db, fx.projectA, item.contentItemId, hub, {
        now: () => NOW,
        logger: captured.logger,
      }),
      'EVALUATION_FAILED',
    );
    expect(error.failureReasons).toEqual(['LOW_HOOK', 'LOW_CTA']);
    expect(error.details?.['evaluationId']).toBeTruthy();

    const rows = await db.select().from(contentEvaluations);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.passed).toBe(false);
    expect(rows[0]?.failureReasons).toEqual(['LOW_HOOK', 'LOW_CTA']);
    expect(rows[0]?.hook).toBe(0.2);
    expect(rows[0]?.cta).toBe(0.55);

    const after = await getItem(db, fx.projectA, item.contentItemId);
    expect(after?.state).toBe('Draft');
    expect(await latestPassedEvaluation(db, fx.projectA, item.contentItemId)).toBeNull();

    const event = captured.lines.find((line) => line.event === 'content.evaluate');
    expect(event?.fields).toMatchObject({
      passed: false,
      hook: 0.2,
      cta: 0.55,
      failureReasons: ['LOW_HOOK', 'LOW_CTA'],
      provider: 'openai',
      model: 'gpt-eval',
      costActualMinor: 50,
    });
    expect(JSON.stringify(captured.lines)).not.toContain('SECRET_FAILED_CAPTION');

    const audits = await auditRows(db, fx.projectA);
    expect(
      audits.some(
        (row) =>
          row.action === 'content.evaluation_failed' && row.subjectId === item.contentItemId,
      ),
    ).toBe(true);
  });

  it('honours a custom threshold and passes exactly at the 0.6 default boundary', async () => {
    const strictItem = await anItem();
    const strictHub = passingHub(
      passingOutput({ hook: 0.75, relevance: 0.75, brand: 0.75, quality: 0.75, cta: 0.75 }),
    );
    const strictError = await expectContentError(
      evaluateItem(db, fx.projectA, strictItem.contentItemId, strictHub, {
        threshold: 0.8,
        now: () => NOW,
      }),
      'EVALUATION_FAILED',
    );
    expect(strictError.failureReasons).toEqual([
      'LOW_HOOK',
      'LOW_RELEVANCE',
      'LOW_BRAND',
      'LOW_QUALITY',
      'LOW_CTA',
    ]);

    const boundaryItem = await anItem();
    const boundaryHub = passingHub(
      passingOutput({ hook: 0.6, relevance: 0.6, brand: 0.6, quality: 0.6, cta: 0.6 }),
    );
    const result = await evaluateItem(db, fx.projectA, boundaryItem.contentItemId, boundaryHub, {
      now: () => NOW,
    });
    expect(result.passed).toBe(true);
    expect((await getItem(db, fx.projectA, boundaryItem.contentItemId))?.state).toBe('Ready');
  });

  it('treats an evaluation as stale after an edit and requires a fresh pass for the new version', async () => {
    const item = await anItem();
    const firstHub = passingHub();
    const first = await evaluateItem(db, fx.projectA, item.contentItemId, firstHub, {
      now: () => NOW,
    });
    expect(first.passed).toBe(true);
    expect((await getItem(db, fx.projectA, item.contentItemId))?.state).toBe('Ready');

    const edited = await editItem(db, fx.projectA, item.contentItemId, {
      caption: 'Edited after the evaluation',
    });
    expect(edited.version).toBe(2);
    expect(edited.state).toBe('Draft');
    expect(await latestPassedEvaluation(db, fx.projectA, item.contentItemId)).toBeNull();

    const secondHub = passingHub();
    const second = await evaluateItem(db, fx.projectA, item.contentItemId, secondHub, {
      now: () => new Date(NOW.getTime() + 60_000),
    });
    expect(second.version).toBe(2);
    expect(second.contentHash).toBe(edited.contentHash);
    expect(second.evaluationId).not.toBe(first.evaluationId);
    const latest = await latestPassedEvaluation(db, fx.projectA, item.contentItemId);
    expect(latest?.evaluationId).toBe(second.evaluationId);
    expect((await getItem(db, fx.projectA, item.contentItemId))?.state).toBe('Ready');

    const rows = await db.select().from(contentEvaluations);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.version).sort()).toEqual([1, 2]);
  });

  it('refuses to record an evaluation for a stale version if the item changes during the hub call', async () => {
    const item = await anItem();
    const hub = stubHub(async () => {
      await editItem(db, fx.projectA, item.contentItemId, { caption: 'Changed mid-evaluation' });
      return hubResponse('openai', 'gpt-eval', passingOutput());
    });

    await expect(
      evaluateItem(db, fx.projectA, item.contentItemId, hub, { now: () => NOW }),
    ).rejects.toThrow();
    const after = await getItem(db, fx.projectA, item.contentItemId);
    expect(after?.version).toBe(2);
    expect(after?.state).toBe('Draft');
    expect(await db.select().from(contentEvaluations)).toHaveLength(0);
    expect(await latestPassedEvaluation(db, fx.projectA, item.contentItemId)).toBeNull();
  });

  it('leaves the item Draft and writes no evaluation when the provider hub fails', async () => {
    const item = await anItem('SECRET_HUB_ERROR_CAPTION');
    await updateItemState(db, fx.projectA, item.contentItemId, 'Evaluating');
    const hub = stubHub(() => {
      throw new ProviderError({
        code: 'PROVIDER_UNAVAILABLE',
        message: 'provider down',
        retryable: true,
        provider: 'openai',
      });
    });
    const captured = captureLogger();

    await expect(
      evaluateItem(db, fx.projectA, item.contentItemId, hub, {
        now: () => NOW,
        logger: captured.logger,
      }),
    ).rejects.toBeInstanceOf(ProviderError);

    const after = await getItem(db, fx.projectA, item.contentItemId);
    expect(after?.state).toBe('Draft');
    expect(after?.version).toBe(1);
    expect(await db.select().from(contentEvaluations)).toHaveLength(0);
    expect(await latestPassedEvaluation(db, fx.projectA, item.contentItemId)).toBeNull();

    const event = captured.lines.find((line) => line.event === 'content.evaluate');
    expect(event?.fields).toMatchObject({
      passed: false,
      failureReasons: ['PROVIDER_UNAVAILABLE'],
    });
    expect(JSON.stringify(captured.lines)).not.toContain('SECRET_HUB_ERROR_CAPTION');

    const audits = await auditRows(db, fx.projectA);
    expect(
      audits.some(
        (row) =>
          row.action === 'content.evaluation_failed' && row.subjectId === item.contentItemId,
      ),
    ).toBe(true);
  });

  it('refuses another project’s item as NOT_FOUND without calling the hub', async () => {
    const item = await anItem();
    const hub = passingHub();
    await expectContentError(
      evaluateItem(db, fx.projectB, item.contentItemId, hub, { now: () => NOW }),
      'NOT_FOUND',
    );
    expect(hub.requests).toHaveLength(0);
  });
});
