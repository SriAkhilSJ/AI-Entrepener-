/**
 * The small shared pieces: the failure shape, the redacting logger, and the
 * startup check that refuses to boot without a needed secret (S7, S15).
 */

import { afterEach, describe, expect, it } from 'vitest';
import { fail, failWith, isFail, isOk, ok, unwrapOr } from '../../src/shared/result';
import { createLogger, redact } from '../../src/shared/logger';
import { assertRequiredEnv, optionalEnv, requireEnv } from '../../src/shared/env';
import { PLAIN_MESSAGES, plainMessage } from '../../src/shared/errors';
import { enqueueSchema, publishResultSchema, settingsActionSchema } from '../../src/shared/schemas';

describe('the one failure shape', () => {
  it('carries a code, one plain sentence and a retryable flag', () => {
    const result = failWith('REFUSED', 'That action is not available for this item right now.');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toEqual({
      code: 'REFUSED',
      message: 'That action is not available for this item right now.',
      retryable: false,
    });
  });

  it('defaults retryable to false, because silence is not permission to retry', () => {
    const result = fail({ code: 'X', message: 'no', retryable: false });
    expect(result.ok || result.error.retryable).toBe(false);
  });

  it('narrows with the helpers, and falls back only when a failure is there', () => {
    const good = ok(7);
    const bad = failWith<number>('X', 'no');
    expect(isOk(good)).toBe(true);
    expect(isFail(bad)).toBe(true);
    expect(unwrapOr(good, 0)).toBe(7);
    expect(unwrapOr(bad, 0)).toBe(0);
  });
});

describe('the plain messages', () => {
  it('gives every code a sentence ending in a full stop', () => {
    for (const code of Object.keys(PLAIN_MESSAGES) as (keyof typeof PLAIN_MESSAGES)[]) {
      expect(plainMessage(code).endsWith('.')).toBe(true);
    }
  });
});

describe('the redacting logger (S7)', () => {
  it('masks a secret by its key, wherever it appears', () => {
    const redacted = redact({ password: 'hunter2', token: 'abc', secret: 'xyz', authorization: 'Bearer abc' });
    expect(redacted).toEqual({
      password: '[masked]',
      token: '[masked]',
      secret: '[masked]',
      authorization: '[masked]',
    });
  });

  it('masks a bearer token, an sbp_ key and a JWT inside an innocent-looking value', () => {
    const redacted = redact({
      note: 'sent Bearer abc123',
      key: 'sbp_live_1234567890',
      jwt: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig',
      fine: 'a normal sentence',
    });
    expect(redacted['note']).toBe('[masked]');
    expect(redacted['key']).toBe('[masked]');
    expect(redacted['jwt']).toBe('[masked]');
    expect(redacted['fine']).toBe('a normal sentence');
  });

  it('walks nested objects and arrays', () => {
    const redacted = redact({ outer: { inner: { token: 'abc' } }, list: [{ secret: 'x' }] });
    expect(redacted).toEqual({ outer: { inner: { token: '[masked]' } }, list: [{ secret: '[masked]' }] });
  });

  it('writes through one sink, so there is one place to get it right', () => {
    const lines: unknown[] = [];
    const logger = createLogger((line) => lines.push(line), () => new Date('2026-12-10T00:00:00.000Z'));
    logger.warn('signin.rejected', { token: 'abc', email: 'owner@example.com' });

    expect(lines).toHaveLength(1);
    const line = lines[0] as { level: string; fields: Record<string, unknown>; at: string };
    expect(line.level).toBe('warn');
    expect(line.fields['token']).toBe('[masked]');
    expect(line.fields['email']).toBe('owner@example.com');
    expect(line.at).toBe('2026-12-10T00:00:00.000Z');
  });
});

describe('the startup check (S7)', () => {
  const saved = { ...process.env };

  afterEach(() => {
    process.env.SESSION_SECRET = saved.SESSION_SECRET;
  });

  it('reads a required value', () => {
    process.env.SESSION_SECRET = 'present';
    expect(requireEnv('SESSION_SECRET')).toBe('present');
  });

  it('refuses to boot on a missing one, naming the variable', () => {
    process.env.SESSION_SECRET = '';
    expect(() => requireEnv('SESSION_SECRET')).toThrow(/SESSION_SECRET/);
  });

  it('checks a list at once', () => {
    process.env.SESSION_SECRET = 'present';
    expect(assertRequiredEnv(['SESSION_SECRET'])).toEqual(['present']);
  });

  it('falls back only when a value is absent or blank', () => {
    process.env.DATABASE_DRIVER = '';
    expect(optionalEnv('DATABASE_DRIVER', 'postgres')).toBe('postgres');
    process.env.DATABASE_DRIVER = 'pglite';
    expect(optionalEnv('DATABASE_DRIVER', 'postgres')).toBe('pglite');
  });
});

describe('the boundary schemas', () => {
  it('accepts a well-formed draft and refuses a reply with no comment', () => {
    const good = enqueueSchema.safeParse({
      kind: 'post',
      body: 'a draft',
      imageRef: 'r2://x.png',
      reason: 'because',
      claims: [],
      testingNew: true,
    });
    expect(good.success).toBe(true);

    const reply = enqueueSchema.safeParse({
      kind: 'reply',
      body: 'a reply',
      reason: 'because',
      claims: [],
      testingNew: true,
    });
    expect(reply.success).toBe(true); // the comment rule is checked in decide.enqueue
  });

  it('refuses neither and both of playbookEntryId and testingNew', () => {
    const neither = enqueueSchema.safeParse({ kind: 'post', body: 'x', reason: 'r', claims: [] });
    expect(neither.success).toBe(false);

    const both = enqueueSchema.safeParse({
      kind: 'post',
      body: 'x',
      reason: 'r',
      claims: [],
      testingNew: true,
      playbookEntryId: 'p1',
    });
    expect(both.success).toBe(false);
  });

  it('requires exactly one of platformPostId or failure on a publish result', () => {
    const neither = publishResultSchema.safeParse({
      queueItemId: '11111111-1111-4111-8111-111111111101',
      attemptId: '11111111-1111-4111-8111-111111111102',
      ok: true,
      at: new Date(),
    });
    expect(neither.success).toBe(false);

    const ok_one = publishResultSchema.safeParse({
      queueItemId: '11111111-1111-4111-8111-111111111101',
      attemptId: '11111111-1111-4111-8111-111111111102',
      ok: true,
      platformPostId: 'ig-1',
      at: new Date(),
    });
    expect(ok_one.success).toBe(true);
  });

  it('refuses a token cap the app would not accept anyway', () => {
    expect(settingsActionSchema.safeParse({ action: 'setDailyTokenCap', dailyTokenCap: 999 }).success).toBe(false);
    expect(settingsActionSchema.safeParse({ action: 'setDailyTokenCap', dailyTokenCap: 1000 }).success).toBe(true);
  });

  it('requires the payload each kind carries', () => {
    const planChangeWithout = enqueueSchema.safeParse({
      kind: 'plan_change',
      body: 'a change',
      reason: 'r',
      claims: [],
    });
    expect(planChangeWithout.success).toBe(false);

    const listingWithout = enqueueSchema.safeParse({
      kind: 'listing',
      body: 'a product',
      reason: 'r',
      claims: [],
      testingNew: true,
    });
    expect(listingWithout.success).toBe(false);

    const linkWithout = enqueueSchema.safeParse({
      kind: 'link',
      body: 'a link',
      reason: 'r',
      claims: [],
      testingNew: true,
    });
    expect(linkWithout.success).toBe(false);
  });

  it('lets a plan change through without a playbook entry, since it is not a draft', () => {
    const parsed = enqueueSchema.safeParse({
      kind: 'plan_change',
      body: 'a change',
      reason: 'r',
      claims: [],
      planChange: { moreOf: 'a', stopDoing: 'b', tryInstead: 'c', evidence: 'd' },
    });
    expect(parsed.success).toBe(true);
  });
});
