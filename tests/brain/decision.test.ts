/**
 * Decision records (plan Step 10, W4, BR3.8, BR3.9, BR3.10).
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Db } from '../../src/db/client';
import { BrainError } from '../../src/foundation/brain/brainRepo';
import {
  attachProposedChange,
  createDecision,
  getDecision,
  listDecisions,
  recordDecisionOutcome,
  requireDecision,
  withdrawDecision,
} from '../../src/foundation/brain/decisionStore';
import { decisionRecords } from '../../src/foundation/db/u3-schema';
import { projects } from '../../src/foundation/db/schema';
import { planChanges } from '../../src/db/schema';
import { PROJECT_A, PROJECT_B, seedU2 } from '../fixtures/u2';
import { refusal } from '../fixtures/u1';
import { NOW, clearBrainTables, closeTestDb, openTestDb } from '../setup';
import { NICHE, aCompleteStrategy } from './helpers';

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

async function aBaseDecision(projectId = PROJECT_A, strategyId?: string): Promise<{
  decisionId: string;
  strategyId: string;
}> {
  const resolvedStrategy = strategyId ?? (await aCompleteStrategy(db, projectId)).strategy.strategyId;
  const decision = await createDecision(
    db,
    projectId,
    {
      strategyId: resolvedStrategy,
      objective: 'Raise saves on the carousel',
      hypothesis: 'Hypothesis: a checklist format raises saves.',
      evidence: [{ note: 'existing research' }],
      expected: 'Saves rise within two weeks of posting.',
      provider: 'openai',
      model: 'gpt-a',
    },
    { now: () => NOW },
  );
  return { decisionId: decision.decisionId, strategyId: resolvedStrategy };
}

describe('decision store', () => {
  it('creates an Open decision record with evidence, expected and provider/model and reads it back scoped to the project', async () => {
    const { decisionId, strategyId } = await aBaseDecision();

    const record = await requireDecision(db, PROJECT_A, decisionId);
    expect(record.state).toBe('Open');
    expect(record.strategyId).toBe(strategyId);
    expect(record.objective).toBe('Raise saves on the carousel');
    expect(record.hypothesis).toMatch(/^Hypothesis:/);
    expect(record.expected).toBe('Saves rise within two weeks of posting.');
    expect(record.provider).toBe('openai');
    expect(record.model).toBe('gpt-a');
    expect(record.proposedChange).toBeNull();
    expect(record.actual).toBeNull();
    expect(record.evaluation).toBeNull();

    const list = await listDecisions(db, PROJECT_A);
    expect(list.map((entry) => entry.decisionId)).toEqual([decisionId]);
    expect(await getDecision(db, PROJECT_B, decisionId)).toBeNull();

    const error = await requireDecision(db, PROJECT_B, decisionId).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(BrainError);
    expect((error as BrainError).code).toBe('NOT_FOUND');

    await expect(
      createDecision(
        db,
        PROJECT_A,
        {
          strategyId,
          objective: 'o',
          hypothesis: 'h',
          expected: 'e',
          provider: 'openai',
        },
        { now: () => NOW },
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('holds at most one proposedChange: a second attach and direct SQL replacement or clear are refused', async () => {
    const { decisionId, strategyId } = await aBaseDecision();
    const firstProposal = {
      scope: 'format',
      isNicheChange: false,
      current: 'single image',
      proposed: 'carousel',
      evidence: { decisionId, observed: 'low saves', expected: 'higher saves' },
    };

    const attached = await attachProposedChange(db, PROJECT_A, decisionId, firstProposal);
    expect(attached.state).toBe('Proposed');
    expect(attached.proposedChange).toEqual(firstProposal);

    const second = await attachProposedChange(db, PROJECT_A, decisionId, {
      ...firstProposal,
      scope: 'offer',
    }).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(second).toBeInstanceOf(BrainError);
    expect((second as BrainError).code).toBe('INVALID_STATUS');

    const changed = await refusal(
      db.execute(
        sql`update decision_record set proposed_change = ${JSON.stringify({
          ...firstProposal,
          scope: 'offer',
        })}::jsonb where decision_id = ${decisionId}`,
      ),
    );
    expect(changed).toMatch(/at most one proposed|proposedChange|proposed_change/i);

    const cleared = await refusal(
      db.execute(
        sql`update decision_record set proposed_change = null where decision_id = ${decisionId}`,
      ),
    );
    expect(cleared).toMatch(/at most one proposed|proposedChange|proposed_change/i);

    const reread = await requireDecision(db, PROJECT_A, decisionId);
    expect(reread.proposedChange).toEqual(firstProposal);
    expect(reread.state).toBe('Proposed');
    expect(await db.select().from(decisionRecords)).toHaveLength(1);
    expect(strategyId).toBeTruthy();
  });

  it('stores a niche change as a proposal only, never writing the project niche or a PlanChange', async () => {
    const { decisionId } = await aBaseDecision();
    const [before] = await db
      .select({ niche: projects.niche })
      .from(projects)
      .where(eq(projects.projectId, PROJECT_A));
    expect(before?.niche).toBe(NICHE);

    const nicheProposal = {
      scope: 'niche',
      isNicheChange: true,
      current: NICHE,
      proposed: 'Freelance finance for designers',
      evidence: {
        decisionId,
        observed: 'low saves on the current niche',
        expected: 'higher saves on a narrower niche',
      },
    };
    const attached = await attachProposedChange(db, PROJECT_A, decisionId, nicheProposal);

    expect(attached.state).toBe('Proposed');
    expect(attached.proposedChange?.scope).toBe('niche');
    expect(attached.proposedChange?.isNicheChange).toBe(true);
    expect(attached.proposedChange?.proposed).toBe('Freelance finance for designers');

    const [after] = await db
      .select({ niche: projects.niche })
      .from(projects)
      .where(eq(projects.projectId, PROJECT_A));
    expect(after?.niche).toBe(NICHE);
    expect(await db.select().from(planChanges)).toHaveLength(0);
  });

  it('validates the exact proposedChange shape and niche invariant', async () => {
    const { decisionId } = await aBaseDecision();
    const base = {
      scope: 'niche',
      isNicheChange: true,
      current: 'a',
      proposed: 'b',
      evidence: { decisionId, observed: 'o', expected: 'e' },
    };

    for (const bad of [
      { ...base, isNicheChange: false },
      { ...base, scope: 'offer', isNicheChange: true },
      { ...base, extra: 'not allowed' },
      { ...base, current: '   ' },
      { ...base, evidence: { decisionId, observed: 'o' } },
    ]) {
      const error = await attachProposedChange(db, PROJECT_A, decisionId, bad).then(
        () => null,
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(BrainError);
      expect((error as BrainError).code).toBe('INVALID_INPUT');
    }
    const stored = await requireDecision(db, PROJECT_A, decisionId);
    expect(stored.proposedChange).toBeNull();
    expect(stored.state).toBe('Open');
  });

  it('moves Proposed to Withdrawn, records actual/evaluation to Decided, and keeps expected immutable', async () => {
    const { decisionId: proposedId } = await aBaseDecision();
    await attachProposedChange(db, PROJECT_A, proposedId, {
      scope: 'angle',
      isNicheChange: false,
      current: 'old angle',
      proposed: 'new angle',
      evidence: { decisionId: proposedId, observed: 'o', expected: 'e' },
    });
    const withdrawn = await withdrawDecision(db, PROJECT_A, proposedId);
    expect(withdrawn.state).toBe('Withdrawn');
    expect(withdrawn.proposedChange?.scope).toBe('angle');

    const withdrawAgain = await withdrawDecision(db, PROJECT_A, proposedId).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(withdrawAgain).toBeInstanceOf(BrainError);
    expect((withdrawAgain as BrainError).code).toBe('INVALID_STATUS');

    const { decisionId: openId } = await aBaseDecision();
    const decided = await recordDecisionOutcome(db, PROJECT_A, openId, {
      actual: 'Saves rose from 4 to 9.',
      evaluation: 'Improved: the change met its expected outcome.',
      next: 'Keep the format.',
    });
    expect(decided.state).toBe('Decided');
    expect(decided.actual).toContain('Saves rose');
    expect(decided.evaluation).toContain('Improved');
    expect(decided.next).toBe('Keep the format.');
    expect(decided.expected).toBe('Saves rise within two weeks of posting.');

    const outcomeAgain = await recordDecisionOutcome(db, PROJECT_A, openId, {
      actual: 'different',
      evaluation: 'different',
    }).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(outcomeAgain).toBeInstanceOf(BrainError);
    expect((outcomeAgain as BrainError).code).toBe('INVALID_STATUS');

    const expectedChanged = await refusal(
      db.execute(
        sql`update decision_record set expected = 'rewritten' where decision_id = ${openId}`,
      ),
    );
    expect(expectedChanged).toMatch(/expected is immutable|expected_immutable|expected is set once/i);

    const still = await requireDecision(db, PROJECT_A, openId);
    expect(still.expected).toBe('Saves rise within two weeks of posting.');
    expect(still.actual).toContain('Saves rose');
  });

  it('refuses direct creation as Decided or Withdrawn, allowing state changes only through their transitions', async () => {
    const { strategyId } = await aBaseDecision();
    const base = {
      strategyId,
      objective: 'o',
      hypothesis: 'h',
      expected: 'e',
    };

    const decidedAtCreation = await createDecision(db, PROJECT_A, {
      ...base,
      state: 'Decided',
      actual: 'actual',
      evaluation: 'evaluation',
    }).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(decidedAtCreation).toBeInstanceOf(BrainError);
    expect((decidedAtCreation as BrainError).code).toBe('INVALID_INPUT');

    const withdrawnAtCreation = await createDecision(db, PROJECT_A, {
      ...base,
      state: 'Withdrawn',
    }).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(withdrawnAtCreation).toBeInstanceOf(BrainError);
    expect((withdrawnAtCreation as BrainError).code).toBe('INVALID_INPUT');

    const proposedWithoutChange = await createDecision(db, PROJECT_A, {
      ...base,
      state: 'Proposed',
    }).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(proposedWithoutChange).toBeInstanceOf(BrainError);
    expect((proposedWithoutChange as BrainError).code).toBe('INVALID_INPUT');
  });

  it('no u3-brain module writes the project niche or a PlanChange (module-graph test)', () => {
    const brainDir = join(process.cwd(), 'src', 'foundation', 'brain');
    const files = readdirSync(brainDir)
      .filter((file) => file.endsWith('.ts'))
      .map((file) => ({
        file: join(brainDir, file),
        source: readFileSync(join(brainDir, file), 'utf8'),
      }));
    const routeSource = readFileSync(
      join(process.cwd(), 'src', 'app', 'api', 'brain', 'route.ts'),
      'utf8',
    );

    for (const { file, source } of files) {
      expect(source, `${file} imports project/workspace writers`).not.toMatch(
        /from\s+['"][^'"]*(project\/|workspace\/|project\/repo|workspace\/settings)/,
      );
      expect(source, `${file} references setNiche`).not.toMatch(/setNiche/);
      expect(source, `${file} references projects table`).not.toMatch(/\bprojects\b/);
      expect(source, `${file} references PlanChange`).not.toMatch(/planChanges|plan_change/i);
      expect(source, `${file} updates project niche`).not.toMatch(/update\s+project\b/i);
    }

    expect(routeSource).not.toMatch(/setNiche|updateSettings|setLifecycle/);
    expect(routeSource).not.toMatch(/planChanges|plan_change/i);
    expect(routeSource).not.toMatch(/update\s+project\b/i);
    expect(routeSource).not.toMatch(/from\s+['"][^'"]*workspace\//);
    const repoCalls = routeSource.match(/projectRepo\(/g) ?? [];
    expect(repoCalls.length).toBeGreaterThan(0);
    expect(routeSource).not.toMatch(/projectRepo\([^)]*\)\.(create|updateSettings|setLifecycle)/);
  });
});
