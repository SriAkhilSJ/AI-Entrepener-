/**
 * The Conductor's registry (C10): a handler that is registered is called, a
 * handler that is missing is `not_ready`, and a handler that throws does not take
 * the tick down with it.
 */

import { describe, expect, it } from 'vitest';
import {
  callJob,
  createRegistry,
  getPort,
  hasJob,
  JOB_KINDS,
  registerJob,
  registerPort,
  resetRegistry,
  registry,
} from '../../src/foundation/clock/registry';

describe('the job registry', () => {
  it('calls what is registered', async () => {
    const target = createRegistry();
    await registerJob(target, 'publish', async () => ({ ok: true, value: { ok: true } }));

    expect(hasJob(target, 'publish')).toBe(true);
    const result = await callJob(target, 'publish', { queueItemId: 'x' });
    expect(result.ok && result.value.ok).toBe(true);
  });

  it('reports a missing handler as not_ready rather than crashing', async () => {
    const target = createRegistry();
    const result = await callJob(target, 'manufacture', { queueItemId: 'x' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('NOT_READY');
      expect(result.error.message).toBe("That part isn't ready yet.");
    }
  });

  it('survives a handler that throws', async () => {
    const target = createRegistry();
    await registerJob(target, 'read', async () => {
      throw new Error('the platform is down');
    });
    const result = await callJob(target, 'read', {});
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('ENGINE_ERROR');
      expect(result.error.retryable).toBe(true);
    }
  });

  it('knows the five kinds the contract names', () => {
    expect([...JOB_KINDS]).toEqual(['run', 'publish', 'manufacture', 'read', 'missed_run']);
  });

  it('refuses a kind that is not one of the five', async () => {
    const target = createRegistry();
    const result = await registerJob(target, 'explode' as never, async () => ({ ok: true, value: { ok: true } }));
    expect(result.ok).toBe(false);
  });
});

describe('the port registry', () => {
  it('registers a port and reads it back', () => {
    const target = createRegistry();
    const port = { peekDue: () => [] };
    expect(registerPort(target, 'due', port).ok).toBe(true);
    expect(getPort<typeof port>(target, 'due')).toBe(port);
  });

  it('answers null for a port nobody registered', () => {
    expect(getPort(createRegistry(), 'readiness')).toBeNull();
  });

  it('hands out one process-wide registry, and can reset it', () => {
    resetRegistry();
    expect(registry().jobs.size).toBe(0);
    expect(registry()).toBe(registry());
  });
});
