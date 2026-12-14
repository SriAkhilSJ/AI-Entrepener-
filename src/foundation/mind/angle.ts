/**
 * The angle (u3-mind, functional-spec §2 step 4; `angle.ts`).
 *
 * One run, one angle. Its basis is either a playbook entry — with its evidence —
 * or "testing something new" with a stated hypothesis. A scattergun run cannot
 * be judged, which is why this module returns exactly one and never a list.
 *
 * It never invents a playbook entry: an entry only exists because `playbook.ts`
 * computed it from figures.
 */

import type { PlaybookEntryRow } from '../../db/schema';
import type { AngleBasis } from './drafts';

export type Angle = {
  /** One sentence: what today is about. */
  sentence: string;
  /** What the draft cites: a playbook entry, or the new thing being tested. */
  basis: AngleBasis;
  /** The plain phrase that goes into the prompt and the run record. */
  basisLabel: string;
};

export type ApprovedChange = {
  moreOf: string;
  stopDoing: string;
  tryInstead: string;
  evidence: string;
};

export type AngleInput = {
  playbook: readonly PlaybookEntryRow[];
  comments: readonly { commentId: string; author: string; body: string }[];
  planChange: ApprovedChange | null;
};

const CONFIDENCE_SCORE: Record<string, number> = { strong: 3, moderate: 2, weak: 1 };

function excerpt(text: string, words = 10): string {
  return text.replace(/\s+/g, ' ').trim().split(' ').slice(0, words).join(' ');
}

function strongest(entries: readonly PlaybookEntryRow[]): PlaybookEntryRow | null {
  const active = entries.filter((entry) => entry.retiredAt === null);
  if (active.length === 0) return null;
  return [...active].sort((a, b) => {
    const score = (CONFIDENCE_SCORE[b.confidence] ?? 0) - (CONFIDENCE_SCORE[a.confidence] ?? 0);
    if (score !== 0) return score;
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.uses !== a.uses) return b.uses - a.uses;
    return a.pattern.localeCompare(b.pattern);
  })[0]!;
}

/** The entry an approved change points at, matched on the words `moreOf` carries. */
function entryForChange(
  entries: readonly PlaybookEntryRow[],
  change: ApprovedChange,
): PlaybookEntryRow | null {
  const target = change.moreOf.toLowerCase();
  const words = target.split(/\s+/).filter((word) => word.length > 3);
  return (
    entries.find((entry) => {
      if (entry.retiredAt !== null) return false;
      const pattern = entry.pattern.toLowerCase();
      return words.some((word) => pattern.includes(word));
    }) ?? null
  );
}

export function chooseAngle(input: AngleInput): Angle {
  if (input.planChange !== null) {
    const entry = entryForChange(input.playbook, input.planChange);
    if (entry !== null) {
      return {
        sentence: `Follow the approved change: ${entry.pattern}`,
        basis: { kind: 'playbook', playbookEntryId: entry.playbookEntryId },
        basisLabel: `approved change, playbook entry: ${entry.pattern}`,
      };
    }
    return {
      sentence: `Follow the approved change: ${input.planChange.moreOf}`,
      basis: { kind: 'new' },
      basisLabel: `approved change, testing: ${excerpt(input.planChange.moreOf)}`,
    };
  }

  const entry = strongest(input.playbook);
  if (entry !== null) {
    return {
      sentence: entry.pattern,
      basis: { kind: 'playbook', playbookEntryId: entry.playbookEntryId },
      basisLabel: `playbook entry: ${entry.pattern}`,
    };
  }

  const question = input.comments[0];
  if (question !== undefined) {
    const asked = excerpt(question.body, 12);
    return {
      sentence: `Answer the question a follower asked: “${asked}”`,
      basis: { kind: 'new' },
      basisLabel: `testing something new: answering a question from ${question.author}`,
    };
  }

  return {
    sentence: 'Test one new post angle, so next Monday has something to measure',
    basis: { kind: 'new' },
    basisLabel: 'testing something new: a fresh angle with no playbook evidence yet',
  };
}
