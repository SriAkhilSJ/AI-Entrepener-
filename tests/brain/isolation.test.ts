/**
 * Project isolation (plan Step 6): another project's report is NotFound.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../src/db/client';
import {
  BrainError,
  finishReport,
  getReport,
  listReports,
  requireReport,
} from '../../src/foundation/brain/brainRepo';
import { createStrategy } from '../../src/foundation/brain/strategyMaker';
import { PROJECT_A, PROJECT_B, seedU2 } from '../fixtures/u2';
import { clearBrainTables, closeTestDb, openTestDb } from '../setup';
import { aCompleteResearch, hubResponse, stubHub } from './helpers';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  await seedU2(db);
  await clearBrainTables(db);
});

const SECTIONS = {
  problems: [{ claim: 'p', url: 'https://example.org/p' }],
  demand: [{ claim: 'd', url: 'https://example.org/d' }],
  competitors: [{ claim: 'c', url: 'https://example.org/c' }],
  trends: [{ claim: 't', url: 'https://example.org/t' }],
  gaps: [{ claim: 'g', url: 'https://example.org/g' }],
};

describe('brain isolation', () => {
  it('treats another project’s report as NotFound everywhere it is addressed', async () => {
    const { result } = await aCompleteResearch(db, PROJECT_A);
    const reportId = result.report.reportId;

    expect(await getReport(db, PROJECT_B, reportId)).toBeNull();
    expect(await listReports(db, PROJECT_B)).toEqual([]);

    const requireError = await requireReport(db, PROJECT_B, reportId).then(
      () => null,
      (error: unknown) => error,
    );
    expect(requireError).toBeInstanceOf(BrainError);
    expect((requireError as BrainError).code).toBe('NOT_FOUND');

    const finishError = await finishReport(db, PROJECT_B, reportId, {
      status: 'Complete',
      sections: SECTIONS,
    }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(finishError).toBeInstanceOf(BrainError);
    expect((finishError as BrainError).code).toBe('NOT_FOUND');

    const reasoningHub = stubHub(() => hubResponse('openai', 'gpt-a', {}));
    const strategyError = await createStrategy(
      db,
      PROJECT_B,
      reasoningHub,
      reportId,
    ).then(
      () => null,
      (error: unknown) => error,
    );
    expect(strategyError).toBeInstanceOf(BrainError);
    expect((strategyError as BrainError).code).toBe('NOT_FOUND');
    expect(reasoningHub.requests).toHaveLength(0);

    const stillThere = await requireReport(db, PROJECT_A, reportId);
    expect(stillThere.status).toBe('Complete');
  });
});
