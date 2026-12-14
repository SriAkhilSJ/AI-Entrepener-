/**
 * The angle (u3-mind, plan Step 8; functional-spec §2 step 4).
 *
 * One run, one angle, and its basis is either a playbook entry with its evidence or
 * a stated hypothesis. A scattergun run cannot be judged, so "exactly one" is the
 * assertion, and the basis is what the run record keeps for the next week.
 */

import { describe, expect, it } from 'vitest';
import type { PlaybookEntryRow } from '../../src/db/schema';
import { chooseAngle } from '../../src/foundation/mind/angle';
import { NOW } from './helpers';

function entry(overrides: Partial<PlaybookEntryRow> = {}): PlaybookEntryRow {
  return {
    playbookEntryId: '00000000-0000-4000-8000-000000000001',
    pattern: 'the topic #invoices',
    kind: 'topic',
    evidencePostRefs: ['post-12'],
    evidenceSummary: '6 posts, 9 clicks, 2 sales',
    confidence: 'strong',
    uses: 6,
    wins: 3,
    firstSeenAt: NOW,
    lastUsedAt: NOW,
    retiredAt: null,
    ...overrides,
  } as PlaybookEntryRow;
}

describe('one basis', () => {
  it('follows the strongest active playbook entry, with its id', () => {
    const angle = chooseAngle({
      playbook: [
        entry({ pattern: 'the topic #motivation', confidence: 'weak', wins: 0 }),
        entry({ pattern: 'the topic #invoices', confidence: 'strong', wins: 3 }),
      ],
      comments: [],
      planChange: null,
    });

    expect(angle.sentence).toBe('the topic #invoices');
    expect(angle.basis).toEqual({ kind: 'playbook', playbookEntryId: '00000000-0000-4000-8000-000000000001' });
    expect(angle.basisLabel).toBe('playbook entry: the topic #invoices');
  });

  it('never follows a retired entry, even when it is the only one', () => {
    const angle = chooseAngle({
      playbook: [entry({ retiredAt: NOW })],
      comments: [],
      planChange: null,
    });

    expect(angle.basis.kind).toBe('new');
    expect(angle.basisLabel).toContain('testing something new');
  });

  it('answers a follower’s question as the stated hypothesis when there is no entry', () => {
    const angle = chooseAngle({
      playbook: [],
      comments: [{ commentId: 'c-1', author: '@rhea.builds', body: 'How do I price a first retainer, honestly?' }],
      planChange: null,
    });

    expect(angle.sentence).toContain('How do I price a first retainer');
    expect(angle.basis).toEqual({ kind: 'new' });
    expect(angle.basisLabel).toContain('@rhea.builds');
  });

  it('states a hypothesis rather than inventing an entry when there is nothing to go on', () => {
    const angle = chooseAngle({ playbook: [], comments: [], planChange: null });

    expect(angle.sentence).toContain('Test one new post angle');
    expect(angle.basis).toEqual({ kind: 'new' });
    expect(angle.basisLabel).toContain('no playbook evidence yet');
  });
});

describe('an approved change', () => {
  it('points at the matching playbook entry when the words line up', () => {
    const angle = chooseAngle({
      playbook: [entry()],
      comments: [],
      planChange: {
        moreOf: 'invoice routine posts',
        stopDoing: 'generic motivation posts',
        tryInstead: 'one walkthrough a week',
        evidence: 'invoice posts averaged 7 clicks, motivation posts 1.',
      },
    });

    expect(angle.sentence).toContain('Follow the approved change');
    expect(angle.basis.kind).toBe('playbook');
    expect(angle.basisLabel).toContain('approved change');
  });

  it('takes the change itself as the hypothesis when no entry matches', () => {
    const angle = chooseAngle({
      playbook: [entry({ pattern: 'the topic #motivation' })],
      comments: [],
      planChange: {
        moreOf: 'walkthrough posts',
        stopDoing: 'motivation posts',
        tryInstead: 'one walkthrough a week',
        evidence: 'walkthroughs drew more saves.',
      },
    });

    expect(angle.basis).toEqual({ kind: 'new' });
    expect(angle.sentence).toContain('walkthrough posts');
  });
});
