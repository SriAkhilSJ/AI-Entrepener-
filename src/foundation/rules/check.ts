/**
 * C11: one check, three moments, one shape.
 *
 * A refusal is a `Finding` — append-only, naming the moment and the rule — plus
 * one activity line, so a refusal is visible in the app rather than only in a log.
 *
 * **A rule-engine error counts as not allowed** (ADR-3, fail closed). The publish
 * gate is the last thing between model text and a public post; if the check cannot
 * run, the answer is no.
 */

import type { Db } from '../../db/client';
import { findings } from '../../db/schema';
import { PLAIN_MESSAGES } from '../../shared/errors';
import { fail, ok, type Failure, type Result } from '../../shared/result';
import type { Claim, RuleRefusal } from '../../shared/schemas';
import { append } from '../chronicle/append';
import { firstRefusal, RULES, type Rule } from './rules';

export type CheckMoment = 'draft' | 'product' | 'publish';

export type CheckInput = {
  /** What is about to be published or manufactured. */
  text: string;
  claims: readonly Claim[];
  moment: CheckMoment;
  /** The draft, product or queue item this check is about. */
  subjectRef: string;
};

export type CheckOutcome =
  /** Passed. */
  | { ok: true; allowed: true }
  /**
   * Refused. It carries both shapes the contract names: `allowed: false` with
   * `rule` and `plainReason`, and the `Failure` every boundary returns.
   */
  | { ok: false; allowed: false; rule: string; plainReason: string; error: Failure };

export type CheckDeps = {
  /** Replaced in tests to prove an engine error fails closed. */
  rules?: readonly Rule[];
  now?: () => Date;
};

/**
 * The shape a refusal takes when it crosses a boundary: C4's
 * `{refused: true, rule, plainReason}`, plus the three `Failure` fields every
 * boundary in this app answers in. The schema lives in `src/shared/schemas.ts`,
 * because it is the hand-off u3 reads — the field is `plainReason`, spelled that
 * way, and `message` repeats it for a caller that only knows `Failure`.
 */
export type { RuleRefusal } from '../../shared/schemas';

export function refusedFailure(outcome: Extract<CheckOutcome, { ok: false }>): RuleRefusal {
  return {
    code: outcome.error.code,
    message: outcome.error.message,
    retryable: false,
    refused: true,
    rule: outcome.rule,
    plainReason: outcome.plainReason,
  };
}

function refusal(rule: string, plainReason: string, code: string): CheckOutcome {
  const error: Failure = { code, message: plainReason, retryable: false };
  return {
    ok: false,
    allowed: false,
    rule,
    plainReason,
    error,
  };
}

export async function check(db: Db, input: CheckInput, deps: CheckDeps = {}): Promise<CheckOutcome> {
  const now = deps.now ?? (() => new Date());
  const rules = deps.rules ?? RULES;

  let refused: Rule | null;
  try {
    refused = firstRefusal({ text: input.text, claims: input.claims }, rules);
  } catch {
    // Fail closed. This branch is the whole reason the check is not a pure function.
    return refusal('ENGINE', PLAIN_MESSAGES.ENGINE_ERROR, 'ENGINE_ERROR');
  }

  if (refused === null) return { ok: true, allowed: true };

  const outcome = refusal(refused.id, refused.plainReason, 'REFUSED');

  try {
    await db.insert(findings).values({
      subjectRef: input.subjectRef,
      moment: input.moment,
      rule: refused.id,
      plainReason: refused.plainReason,
      createdAt: now(),
    });
    await append(db, {
      at: now(),
      actor: 'system',
      action: 'refused',
      itemRef: input.subjectRef,
      reason: `${input.moment}: ${refused.plainReason}`,
    });
  } catch {
    // A finding that cannot be written still refuses: the refusal is the answer.
  }

  return outcome;
}

/** The `Result` a caller that only wants pass/fail should hold. */
export function toResult(outcome: CheckOutcome): Result<{ allowed: true }> {
  return outcome.ok ? ok({ allowed: true }) : fail(outcome.error);
}

