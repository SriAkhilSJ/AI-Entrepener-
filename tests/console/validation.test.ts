import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  askBodySchema,
  capsOvercapBodySchema,
  capsRaiseBodySchema,
  confirmBodySchema,
  createProjectBodySchema,
  dataRequestBodySchema,
  decideBodySchema,
  firstValidationError,
  instagramConnectBodySchema,
  learningAnswerBodySchema,
  lifecycleBodySchema,
  providerSwitchBodySchema,
  refundBodySchema,
  settingsBodySchema,
  validateCreateProjectDraft,
} from '../../src/foundation/console/validation';

const id = randomUUID();
const futureIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

describe('console validation', () => {
  it('createProjectBodySchema accepts valid input, rejects unknown fields (including startFirstRun) and enforces name 80/niche 200', () => {
    expect(
      createProjectBodySchema.parse({
        name: '  Alpha  ',
        niche: 'Finance for freelancers',
        businessModel: 'content',
        connect: { providerAccountId: 'ig-1', username: '@alpha', token: 'secret-token-value' },
      }),
    ).toMatchObject({ name: 'Alpha' });
    expect(createProjectBodySchema.safeParse({ name: 'A', niche: 'N', businessModel: 'content', startFirstRun: true }).success).toBe(false);
    expect(createProjectBodySchema.safeParse({ name: 'a'.repeat(81), niche: 'N', businessModel: 'content' }).success).toBe(false);
    expect(createProjectBodySchema.safeParse({ name: 'A', niche: 'n'.repeat(201), businessModel: 'content' }).success).toBe(false);
    expect(createProjectBodySchema.safeParse({ name: 'A', niche: 'N', businessModel: 'nope' }).success).toBe(false);
    expect(createProjectBodySchema.safeParse({ name: 'A', niche: 'N', businessModel: 'content', extra: 1 }).success).toBe(false);
  });

  it('create draft validation keeps field-named errors and Mode B connect/connect-later rule', () => {
    expect(validateCreateProjectDraft({ mode: 'A', name: '', niche: '', businessModel: '' })).toMatchObject({
      name: expect.any(String),
      niche: expect.any(String),
      businessModel: expect.any(String),
    });
    expect(
      validateCreateProjectDraft({ mode: 'B', name: 'A', niche: 'N', businessModel: 'content', connectLater: false }),
    ).toHaveProperty('connectLater');
    expect(
      validateCreateProjectDraft({ mode: 'B', name: 'A', niche: 'N', businessModel: 'content', connectLater: true }),
    ).toEqual({});
    expect(
      validateCreateProjectDraft({
        mode: 'B',
        name: 'A',
        niche: 'N',
        businessModel: 'content',
        connectEnabled: true,
        providerAccountId: '',
        username: '',
        token: '',
      }),
    ).toMatchObject({ providerAccountId: expect.any(String), username: expect.any(String), token: expect.any(String) });
    const errors = validateCreateProjectDraft({
      mode: 'A',
      name: '',
      niche: '',
      businessModel: '',
      connectEnabled: true,
      token: 'planted-secret-value',
    });
    expect(JSON.stringify(errors)).not.toContain('planted-secret-value');
  });

  it('decide schema enforces approve tuple, future-ish ISO schedule, edit patch rules and one-line reject reason', () => {
    const base = { projectId: id, itemId: randomUUID(), version: 1, contentHash: 'h'.repeat(64), action: 'approve' as const };
    expect(decideBodySchema.safeParse({ ...base, scheduledAt: futureIso }).success).toBe(true);
    expect(decideBodySchema.safeParse({ ...base, scheduledAt: 'not-a-date' }).success).toBe(false);
    expect(decideBodySchema.safeParse({ ...base, action: 'edit', patch: {} }).success).toBe(false);
    expect(decideBodySchema.safeParse({ ...base, action: 'edit', patch: { caption: 'New caption' } }).success).toBe(true);
    expect(decideBodySchema.safeParse({ ...base, action: 'edit', patch: { evil: 'x' } }).success).toBe(false);
    expect(decideBodySchema.safeParse({ ...base, action: 'edit', patch: { priceMinor: -1 } }).success).toBe(false);
    expect(decideBodySchema.safeParse({ ...base, action: 'reject' }).success).toBe(false);
    expect(decideBodySchema.safeParse({ ...base, action: 'reject', reason: 'line1\nline2' }).success).toBe(false);
    expect(decideBodySchema.safeParse({ ...base, action: 'reject', reason: 'off brand' }).success).toBe(true);
    expect(decideBodySchema.safeParse({ ...base, extra: true }).success).toBe(false);
  });

  it('ask/answer/refund/caps/overcap/provider/instagram/data/lifecycle/settings rules and boundaries', () => {
    expect(askBodySchema.safeParse({ projectId: id, question: 'q'.repeat(1000) }).success).toBe(true);
    expect(askBodySchema.safeParse({ projectId: id, question: 'q'.repeat(1001) }).success).toBe(false);
    expect(askBodySchema.safeParse({ projectId: id, question: '   ' }).success).toBe(false);
    expect(learningAnswerBodySchema.safeParse({ projectId: id, analysisId: randomUUID(), answer: 'a' }).success).toBe(true);
    expect(learningAnswerBodySchema.safeParse({ projectId: id, analysisId: randomUUID(), answer: 'a'.repeat(501) }).success).toBe(false);
    expect(refundBodySchema.safeParse({ projectId: id, saleId: randomUUID(), amountMinor: 1, reason: 'r' }).success).toBe(true);
    expect(refundBodySchema.safeParse({ projectId: id, saleId: randomUUID(), amountMinor: 0, reason: 'r' }).success).toBe(false);
    expect(refundBodySchema.safeParse({ projectId: id, saleId: randomUUID(), amountMinor: 1.5, reason: 'r' }).success).toBe(false);
    expect(capsRaiseBodySchema.safeParse({ projectId: id, newLimitMinor: 0, note: 'n' }).success).toBe(true);
    expect(capsRaiseBodySchema.safeParse({ projectId: id, newLimitMinor: -1, note: 'n' }).success).toBe(false);
    expect(capsOvercapBodySchema.safeParse({ projectId: id, operationRef: 'op', estimateMinor: 1 }).success).toBe(true);
    expect(capsOvercapBodySchema.safeParse({ projectId: id, operationRef: 'op', estimateMinor: 0 }).success).toBe(false);
    expect(capsOvercapBodySchema.safeParse({ projectId: id, operationRef: 'o'.repeat(201), estimateMinor: 1 }).success).toBe(false);
    expect(providerSwitchBodySchema.safeParse({ projectId: id, capability: 'reasoning', provider: 'p' }).success).toBe(true);
    expect(providerSwitchBodySchema.safeParse({ projectId: id, capability: 'bogus', provider: 'p' }).success).toBe(false);
    expect(instagramConnectBodySchema.safeParse({ projectId: id, providerAccountId: 'a', username: 'u', token: 't' }).success).toBe(true);
    expect(instagramConnectBodySchema.safeParse({ projectId: id, providerAccountId: 'a', username: 'u', token: '  ' }).success).toBe(false);
    expect(dataRequestBodySchema.safeParse({ projectId: id, kind: 'export', format: 'csv', subjectRef: 'buyer-1' }).success).toBe(true);
    expect(dataRequestBodySchema.safeParse({ projectId: id, kind: 'export' }).success).toBe(false);
    expect(dataRequestBodySchema.safeParse({ projectId: id, kind: 'deletion', subjectRef: 'buyer-1', confirm: 'DELETE' }).success).toBe(true);
    expect(dataRequestBodySchema.safeParse({ projectId: id, kind: 'deletion', subjectRef: 'buyer-1', confirm: 'delete' }).success).toBe(false);
    expect(lifecycleBodySchema.safeParse({ state: 'Paused', reason: 'rest' }).success).toBe(true);
    expect(lifecycleBodySchema.safeParse({ state: 'Error' }).success).toBe(false);
    expect(settingsBodySchema.safeParse({ projectId: id, autonomyMode: 'Advisory' }).success).toBe(true);
    expect(settingsBodySchema.safeParse({ projectId: id }).success).toBe(false);
    expect(confirmBodySchema.safeParse({ projectId: id, operationRef: 'op', kind: 'run', estimateMinor: 0, note: 'n' }).success).toBe(true);
    expect(confirmBodySchema.safeParse({ projectId: id, operationRef: 'op', kind: 'publish', estimateMinor: 0, note: 'n' }).success).toBe(false);
  });

  it('firstValidationError names the field and never echoes the secret value', () => {
    const parsed = instagramConnectBodySchema.safeParse({
      projectId: id,
      providerAccountId: 'a',
      username: 'u',
      token: 'planted_token_SECRET',
      extra: 1,
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const failure = firstValidationError(parsed.error);
      expect(failure.field).toBe('input');
      expect(JSON.stringify(failure)).not.toContain('planted_token_SECRET');
    }
  });
});
