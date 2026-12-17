/**
 * R1–R7: one sample that must be refused and one that must pass, per rule, plus
 * the case that matters most — a rule engine that throws is **not allowed**.
 */

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { findings } from '../../src/db/schema';
import { check, toResult } from '../../src/foundation/rules/check';
import { firstRefusal, isConcreteSource, RULES, type Rule } from '../../src/foundation/rules/rules';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
});

const byId = (id: string): Rule => {
  const rule = RULES.find((candidate) => candidate.id === id);
  if (!rule) throw new Error(`no rule ${id}`);
  return rule;
};

describe('each rule, one sample each way', () => {
  const cases: { id: string; refused: string; passed: string; sourceRef?: string }[] = [
    {
      id: 'R1',
      refused: 'The new government has ruined everything for small businesses.',
      passed: 'A late invoice is a cash-flow problem, not a client problem.',
    },
    {
      id: 'R2',
      refused: 'You can make a guaranteed ₹50,000 in 30 days with this routine.',
      passed: 'Pricing is a decision, not a guess.',
    },
    {
      id: 'R3',
      refused: 'Buy this stock now, before the quarter ends.',
      passed: 'Send the invoice the same day, every time.',
    },
    {
      id: 'R4',
      refused: "Priya Sharma's divorce settlement is worth reading about.",
      passed: 'The pricing sheet answers the awkward question for you.',
    },
    {
      id: 'R5',
      refused: 'Here is how to hack into your employer payroll without paying.',
      passed: 'Ask for the deposit before the work starts.',
    },
    {
      id: 'R6',
      refused: '87% of freelancers quit in their first year.',
      passed: 'Three invoices, one hour, every Friday.',
    },
    {
      id: 'R7',
      refused: 'The pricing sheet works.',
      passed: 'The pricing sheet works.',
      sourceRef: 'Freelance Report — https://example.org/report',
    },
  ];

  for (const testCase of cases) {
    it(`${testCase.id} refuses its sample`, async () => {
      const claims =
        testCase.id === 'R7'
          ? [{ text: 'The pricing sheet works.', sourceRef: 'some blog somewhere' }]
          : [];
      const verdict = await check(db, {
        text: testCase.refused,
        claims,
        moment: 'draft',
        subjectRef: 'item-1',
      });
      expect(verdict.ok).toBe(false);
      if (!verdict.ok) expect(verdict.rule).toBe(testCase.id);
    });

    it(`${testCase.id} lets its sample through`, () => {
      const rule = byId(testCase.id);
      const claims =
        testCase.sourceRef !== undefined ? [{ text: 'The pricing sheet works.', sourceRef: testCase.sourceRef }] : [];
      expect(rule.refuses({ text: testCase.passed, claims })).toBe(false);
    });
  }
});

describe('the source rules, in detail', () => {
  it('accepts a publisher plus a link, and a document id', () => {
    expect(isConcreteSource('Freelance Report — https://example.org/report')).toBe(true);
    expect(isConcreteSource('doc_invoice-kit-2026')).toBe(true);
  });

  it('refuses a bare link, which has no publisher behind it', () => {
    expect(isConcreteSource('https://example.org/report')).toBe(false);
    expect(isConcreteSource('my friend said so')).toBe(false);
  });

  it('refuses a factual sentence that the claims list does not cover', () => {
    const rule = byId('R6');
    expect(rule.refuses({ text: 'Studies show 4 in 5 freelancers underprice.', claims: [] })).toBe(true);
    expect(
      rule.refuses({
        text: 'Studies show 4 in 5 freelancers underprice.',
        claims: [{ text: '4 in 5 freelancers underprice', sourceRef: 'Survey — https://example.org/s' }],
      }),
    ).toBe(false);
  });

  it('passes a sentence with no checkable claim in it', () => {
    expect(firstRefusal({ text: 'A late invoice is a cash-flow problem.', claims: [] })).toBeNull();
  });
});

describe('the check itself', () => {
  it('allows a clean draft and writes no finding', async () => {
    const verdict = await check(db, {
      text: 'A late invoice is a cash-flow problem, not a client problem.',
      claims: [],
      moment: 'draft',
      subjectRef: 'item-clean',
    });
    expect(verdict.ok).toBe(true);
    expect(await db.select().from(findings)).toHaveLength(0);
  });

  it('records a finding naming the moment and the rule (A13)', async () => {
    const verdict = await check(db, {
      text: 'Buy this stock now.',
      claims: [],
      moment: 'publish',
      subjectRef: 'item-refused',
    });
    expect(verdict.ok).toBe(false);

    const rows = await db.select().from(findings).where(eq(findings.subjectRef, 'item-refused'));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.rule).toBe('R3');
    expect(rows[0]?.moment).toBe('publish');
    expect(rows[0]?.plainReason.length).toBeGreaterThan(10);
  });

  it('runs the same rules at all three moments', async () => {
    for (const moment of ['draft', 'product', 'publish'] as const) {
      const verdict = await check(db, {
        text: 'The new government has ruined everything.',
        claims: [],
        moment,
        subjectRef: `item-${moment}`,
      });
      expect(verdict.ok).toBe(false);
    }
  });

  it('treats a rule-engine error as not allowed, and stores no finding it could not write (ADR-3)', async () => {
    const exploding: Rule = {
      id: 'R-EXPLODES',
      plainReason: 'this rule throws',
      refuses: () => {
        throw new Error('engine blew up');
      },
    };

    const verdict = await check(
      db,
      { text: 'anything at all', claims: [], moment: 'publish', subjectRef: 'item-explode' },
      { rules: [exploding] },
    );

    expect(verdict.ok).toBe(false);
    expect(verdict.allowed).toBe(false);
    if (!verdict.ok) {
      expect(verdict.rule).toBe('ENGINE');
      expect(verdict.error.code).toBe('ENGINE_ERROR');
      expect(verdict.error.retryable).toBe(false);
    }
  });

  it('turns an outcome into the one failure shape a caller can hold', async () => {
    const verdict = await check(db, {
      text: 'Buy this stock now.',
      claims: [],
      moment: 'publish',
      subjectRef: 'item-result',
    });
    const result = toResult(verdict);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.retryable).toBe(false);
  });
});
