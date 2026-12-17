import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { closeTestDb, freshDb, openTestDb } from '../setup';
import { GET, __setReadyChecksForTest } from '../../src/app/api/ready/route';
import { createDefaultReadinessChecks, evaluateReadiness } from '../../src/foundation/operations/readiness';
import { middleware } from '../../src/middleware';

let dbReady = false;
let dbRef: Parameters<typeof freshDb>[0];

beforeAll(async () => {
  dbRef = await openTestDb();
  dbReady = true;
});
afterAll(async () => {
  if (dbReady) await closeTestDb();
});
beforeEach(async () => {
  await freshDb(dbRef);
  __setReadyChecksForTest(null);
});
afterEach(() => {
  __setReadyChecksForTest(null);
});

function captureLogger() {
  const records: Array<Record<string, unknown>> = [];
  return {
    records,
    logger: (record: Record<string, unknown>) => {
      records.push(record);
    },
  };
}

describe('GET /api/ready (C16)', () => {
  it('returns exact C16 200 body with closed checks when all services pass', async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'test';
    const response = await GET();
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['checks', 'status']);
    expect(body).toEqual({ status: 'ok', checks: { database: 'ok', storage: 'ok', queue: 'ok' } });
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('returns 503 closed degraded shape for each failing check without throwing', async () => {
    const failing = [
      { checks: { database: async () => { throw new Error('db PLANTED'); }, storage: async () => undefined, queue: async () => undefined }, expected: 'database' },
      { checks: { database: async () => undefined, storage: async () => { throw new Error('storage PLANTED'); }, queue: async () => undefined }, expected: 'storage' },
      { checks: { database: async () => undefined, storage: async () => undefined, queue: async () => { throw new Error('queue PLANTED'); } }, expected: 'queue' },
    ];
    for (const item of failing) {
      __setReadyChecksForTest(item.checks as never);
      const response = await GET();
      expect(response.status).toBe(503);
      const body = (await response.json()) as { status: string; checks: Record<string, string> };
      expect(body.status).toBe('degraded');
      expect(body.checks[item.expected]).toBe('fail');
      expect(JSON.stringify(body)).not.toContain('PLANTED');
    }
  });

  it('runs checks in parallel and enforces an independent hard timeout returning closed 503', async () => {
    let started = 0;
    let maxConcurrent = 0;
    const slow = () => new Promise<void>((resolve) => {
      started += 1;
      maxConcurrent = Math.max(maxConcurrent, started);
      setTimeout(() => { started -= 1; resolve(); }, 40);
    });
    const start = Date.now();
    const result = await evaluateReadiness({
      checks: { database: slow, storage: slow, queue: slow },
      timeoutMs: 20,
    });
    const elapsed = Date.now() - start;
    expect(result).toEqual({ status: 'degraded', checks: { database: 'fail', storage: 'fail', queue: 'fail' } });
    expect(maxConcurrent).toBe(3);
    expect(elapsed).toBeLessThan(150);
  });

  it('emits only closed ops.ready_failed log fields with a closed error code', async () => {
    const logs = captureLogger();
    const result = await evaluateReadiness({
      checks: {
        database: async () => undefined,
        storage: async () => { throw new Error('storage PLANTED'); },
        queue: async () => undefined,
      },
      timeoutMs: 50,
      logger: logs.logger,
    });
    expect(result.status).toBe('degraded');
    expect(logs.records).toEqual([{ event: 'ops.ready_failed', operation: 'ready', state: 'degraded', errorCode: 'STORAGE_UNAVAILABLE' }]);
    expect(JSON.stringify(logs.records)).not.toContain('PLANTED');
  });

  it('emits CHECK_TIMEOUT when a check times out', async () => {
    const logs = captureLogger();
    await evaluateReadiness({
      checks: {
        database: async () => undefined,
        storage: () => new Promise(() => undefined),
        queue: async () => undefined,
      },
      timeoutMs: 10,
      logger: logs.logger,
    });
    expect(logs.records[0]).toMatchObject({ event: 'ops.ready_failed', errorCode: 'CHECK_TIMEOUT' });
  });

  it('default storage check probes the owning storage interface and fails closed when unavailable', async () => {
    const result = await evaluateReadiness({
      checks: createDefaultReadinessChecks({
        SUPABASE_URL: 'https://storage.invalid/PLANTED_URL',
        SUPABASE_SERVICE_ROLE_KEY: 'PLANTED_KEY',
        SUPABASE_MEDIA_BUCKET: 'PLANTED_BUCKET',
      }),
      timeoutMs: 100,
    });
    expect(result.checks.storage).toBe('fail');
  });
});

describe('readiness/health middleware boundary', () => {
  it('allows /api/health and /api/ready unauthenticated while other APIs keep their guards', async () => {
    for (const path of ['/api/health', '/api/ready']) {
      const response = await middleware(new NextRequest(`http://127.0.0.1:3100${path}`));
      expect(response.status).toBe(200);
      expect(response.headers.get('x-middleware-next')).toBe('1');
    }
    const protectedPage = await middleware(new NextRequest('http://127.0.0.1:3100/console'));
    expect(protectedPage.status).toBeGreaterThanOrEqual(300);
    expect(protectedPage.status).toBeLessThan(400);
  });

  it('does not expose secret/url/error details in response text on degraded', async () => {
    __setReadyChecksForTest({
      database: async () => undefined,
      storage: async () => { throw new Error('https://secret.bucket/PLANTED_KEY'); },
      queue: async () => undefined,
    } as never);
    const response = await GET();
    const text = await response.text();
    expect(text).toBe(JSON.stringify({ status: 'degraded', checks: { database: 'ok', storage: 'fail', queue: 'ok' } }));
    expect(text).not.toContain('secret.bucket');
    expect(text).not.toContain('PLANTED');
  });
});
