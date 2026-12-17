/** Playbook: pattern upsert, append-only evidence, S/N/net confidence, retirement forever. */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/client';
import { closeTestDb, openTestDb } from '../setup';
import { auditRows } from '../fixtures/u1';
import {
  appendPlaybookEvidence,
  ensureWeakGatePattern,
  getPlaybookEntry,
  listPlaybookEntries,
  retirePlaybookEntry,
  upsertPatternEntry,
} from '../../src/foundation/learning/playbook';
import {
  configureLearningRuntime,
  resetLearningRuntime,
} from '../../src/foundation/learning/runtime';
import { LearningError } from '../../src/foundation/learning/errors';
import * as playbookModule from '../../src/foundation/learning/playbook';
import {
  NOW,
  PROJECT_A,
  PROJECT_B,
  captureLogger,
  seedLearning,
  type LearningFixture,
} from './helpers';

let db: Db;
let fx: LearningFixture;
let logs: ReturnType<typeof captureLogger>;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  fx = await seedLearning(db);
  logs = captureLogger(() => NOW);
  configureLearningRuntime({ now: () => NOW, logger: logs.logger });
});
afterEach(() => {
  resetLearningRuntime();
});

describe('playbook patterns and confidence', () => {
  it('upserts by (project, patternKey) and appends evidence rows atomically', async () => {
    const first = await upsertPatternEntry(db, {
      projectId: PROJECT_A,
      patternKey: 'weak-gate:clicks',
      kind: 'weak_gate',
      gate: 'clicks',
      pattern: 'Weakest gate is clicks; focus one change.',
      evidence: {
        analysisId: null,
        observed: 'weakest gate clicks with 10 facts',
        expected: 'improve clicks',
        outcome: 'improved',
      },
      now: NOW,
    });
    const second = await upsertPatternEntry(db, {
      projectId: PROJECT_A,
      patternKey: 'weak-gate:clicks',
      kind: 'weak_gate',
      gate: 'clicks',
      pattern: 'Ignored different text on upsert',
      evidence: { observed: 'again', expected: 'improve clicks', outcome: 'improved' },
      now: NOW,
    });
    expect(second.entryId).toBe(first.entryId);
    expect(second.evidence).toHaveLength(2);
    expect(second.confidence).toBe('high');
    // Same patternKey in another project is a separate entry.
    const other = await ensureWeakGatePattern(db, {
      projectId: PROJECT_B,
      gate: 'clicks',
      patternKey: 'weak-gate:clicks',
      observed: 'weakest gate clicks',
      expected: 'improve clicks',
      now: NOW,
    });
    expect(other.entryId).not.toBe(first.entryId);
    expect((await listPlaybookEntries(db, PROJECT_A)).items).toHaveLength(1);
    expect((await listPlaybookEntries(db, PROJECT_B)).items).toHaveLength(1);
  });

  it('computes confidence deterministically from S/N/net and ignores neutral outcomes', async () => {
    const created = await upsertPatternEntry(db, {
      projectId: PROJECT_A,
      patternKey: 'weak-gate:reach',
      kind: 'weak_gate',
      gate: 'reach',
      pattern: 'Reach pattern',
      evidence: { observed: 'obs', expected: 'exp', outcome: 'improved' },
      now: NOW,
    });
    expect(created.confidence).toBe('medium'); // S=1 N=0 net=1
    const high = await appendPlaybookEvidence(db, {
      projectId: PROJECT_A,
      entryId: created.entryId,
      evidence: { observed: 'obs', expected: 'exp', outcome: 'improved' },
      now: NOW,
    });
    expect(high.confidence).toBe('high'); // net=2
    const neutral = await appendPlaybookEvidence(db, {
      projectId: PROJECT_A,
      entryId: created.entryId,
      evidence: { observed: 'obs', expected: 'exp', outcome: 'neutral' },
      now: NOW,
    });
    expect(neutral.confidence).toBe('high');
    const nullOutcome = await appendPlaybookEvidence(db, {
      projectId: PROJECT_A,
      entryId: created.entryId,
      evidence: { observed: 'obs', expected: 'exp' },
      now: NOW,
    });
    expect(nullOutcome.confidence).toBe('high');
    const lower = await appendPlaybookEvidence(db, {
      projectId: PROJECT_A,
      entryId: created.entryId,
      evidence: { observed: 'obs', expected: 'exp', outcome: 'worse' },
      now: NOW,
    });
    expect(lower.confidence).toBe('medium'); // net=1
    const lowerAgain = await appendPlaybookEvidence(db, {
      projectId: PROJECT_A,
      entryId: created.entryId,
      evidence: { observed: 'obs', expected: 'exp', outcome: 'worse' },
      now: NOW,
    });
    expect(lowerAgain.confidence).toBe('low'); // net=0
    expect(lowerAgain.evidence).toHaveLength(6);
    await expect(
      appendPlaybookEvidence(db, {
        projectId: PROJECT_A,
        entryId: created.entryId,
        evidence: { observed: '   ', expected: 'exp' },
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      appendPlaybookEvidence(db, {
        projectId: PROJECT_B,
        entryId: created.entryId,
        evidence: { observed: 'obs', expected: 'exp' },
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('retires state-conditionally, keeps retired entries and evidence forever, and has no delete path', async () => {
    expect(Object.keys(playbookModule).some((name) => /delete|remove/i.test(name))).toBe(false);
    const entry = await upsertPatternEntry(db, {
      projectId: PROJECT_A,
      patternKey: 'weak-gate:sales',
      kind: 'weak_gate',
      gate: 'sales',
      pattern: 'Sales pattern',
      evidence: { observed: 'obs', expected: 'exp', outcome: 'improved' },
      now: NOW,
    });
    const firstRetire = await retirePlaybookEntry(db, PROJECT_A, entry.entryId, NOW);
    expect(firstRetire.changed).toBe(true);
    expect(firstRetire.entry.state).toBe('Retired');
    expect(firstRetire.entry.retiredAt).toBe(NOW.toISOString());
    expect(firstRetire.entry.evidence).toHaveLength(1);
    const logsAfterFirst = logs.lines.filter((line) => line.event === 'learning.playbook').length;
    const auditsAfterFirst = (await auditRows(db, PROJECT_A)).length;

    const secondRetire = await retirePlaybookEntry(db, PROJECT_A, entry.entryId, new Date(NOW.getTime() + 1000));
    expect(secondRetire.changed).toBe(false);
    expect(secondRetire.entry.state).toBe('Retired');
    expect(secondRetire.entry.evidence).toHaveLength(1);
    expect(logs.lines.filter((line) => line.event === 'learning.playbook').length).toBe(logsAfterFirst);
    expect((await auditRows(db, PROJECT_A)).length).toBe(auditsAfterFirst);

    await expect(
      appendPlaybookEvidence(db, {
        projectId: PROJECT_A,
        entryId: entry.entryId,
        evidence: { observed: 'obs', expected: 'exp' },
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    // A retired entry cannot be reactivated by an upsert.
    const upserted = await upsertPatternEntry(db, {
      projectId: PROJECT_A,
      patternKey: 'weak-gate:sales',
      kind: 'weak_gate',
      gate: 'sales',
      pattern: 'New text',
      now: NOW,
    });
    expect(upserted.state).toBe('Retired');
    const after = await getPlaybookEntry(db, PROJECT_A, entry.entryId);
    expect(after?.state).toBe('Retired');
    expect(after?.evidence).toHaveLength(1);
    await expect(retirePlaybookEntry(db, PROJECT_B, entry.entryId, NOW)).rejects.toBeInstanceOf(
      LearningError,
    );
  });

  it('lists project-scoped entries with bounded cursor pagination and assembled evidence', async () => {
    for (let i = 0; i < 3; i += 1) {
      await upsertPatternEntry(db, {
        projectId: PROJECT_A,
        patternKey: `p-${i}`,
        kind: 'hook',
        gate: null,
        pattern: `Pattern ${i}`,
        evidence: { observed: `obs-${i}`, expected: 'exp' },
        now: new Date(NOW.getTime() + i * 1000),
      });
    }
    const page1 = await listPlaybookEntries(db, PROJECT_A, { limit: 1 });
    expect(page1.items).toHaveLength(1);
    expect(page1.items[0]?.evidence).toHaveLength(1);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await listPlaybookEntries(db, PROJECT_A, {
      cursor: page1.nextCursor!,
      limit: 1,
    });
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0]?.entryId).not.toBe(page1.items[0]?.entryId);
    const clamped = await listPlaybookEntries(db, PROJECT_A, { limit: 999 });
    expect(clamped.items.length).toBeLessThanOrEqual(50);
    expect((await listPlaybookEntries(db, PROJECT_B)).items).toHaveLength(0);
    await expect(
      listPlaybookEntries(db, PROJECT_A, { cursor: 'bad-cursor' }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('emits closed log/audit shapes with no PII or secrets', async () => {
    const planted = 'secret-token-planted@example.com';
    const entry = await upsertPatternEntry(db, {
      projectId: PROJECT_A,
      patternKey: 'weak-gate:dm',
      kind: 'weak_gate',
      gate: null,
      pattern: planted,
      evidence: { observed: planted, expected: planted, outcome: 'improved' },
      now: NOW,
    });
    const logLines = logs.lines.filter((line) => line.event === 'learning.playbook');
    expect(logLines.length).toBeGreaterThan(0);
    for (const line of logLines) {
      expect(Object.keys(line.fields).sort()).toEqual([
        'confidence',
        'entryId',
        'patternKey',
        'projectId',
        'state',
      ]);
      expect(JSON.stringify(line.fields)).not.toContain(planted);
    }
    const audits = (await auditRows(db, PROJECT_A)).filter(
      (row) => row.action === 'learning.playbook',
    );
    expect(audits.length).toBeGreaterThan(0);
    for (const row of audits) {
      expect(row.subjectKind).toBe('learning_playbook');
      expect(JSON.stringify(row.details)).not.toContain(planted);
    }
    expect(entry.pattern).toBe(planted);
    void fx;
  });
});
