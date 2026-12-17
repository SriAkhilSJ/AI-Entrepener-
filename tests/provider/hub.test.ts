import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { createLogger } from '../../src/shared/logger';
import {
  MoneyError,
  readCaps,
  reserve,
  setCap,
  settle,
} from '../../src/foundation/ledger/ledger';
import { createProviderHub } from '../../src/foundation/provider/hub';
import { createHttpProviderClient } from '../../src/foundation/provider/clients/http';
import { ProviderError, type ProviderCallRequest, type ProviderCallContext, type ProviderClient } from '../../src/foundation/provider/types';
import { moneyExceptions, operations, reservations, settlements } from '../../src/foundation/db/u2-schema';
import {
  NOW,
  PROJECT_A,
  configureProvider,
  evaluateProvider,
  putProviderKey,
  seedU2,
} from '../fixtures/u2';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await seedU2(db);
});

const KEY = 'sk-planted-secret-key-0123456789abcdef';

type StubClient = ProviderClient & {
  calls: ProviderCallRequest[];
  contexts: ProviderCallContext[];
};

function stubClient(
  provider: string,
  handler: (request: ProviderCallRequest, context: ProviderCallContext) => Promise<{
    provider?: string;
    model?: string;
    output: unknown;
    costActualMinor: number;
    usage?: Record<string, unknown>;
    providerRef?: string;
  }> | {
    provider?: string;
    model?: string;
    output: unknown;
    costActualMinor: number;
    usage?: Record<string, unknown>;
    providerRef?: string;
  },
  supportsHardLimit = true,
): StubClient {
  const calls: ProviderCallRequest[] = [];
  const contexts: ProviderCallContext[] = [];
  return {
    provider,
    supportsHardLimit,
    calls,
    contexts,
    async call(request, context) {
      calls.push(request);
      contexts.push(context);
      return handler(request, context);
    },
  };
}

type FetchCall = { url: string; init?: RequestInit };

function stubFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): { fetchImpl: typeof fetch; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function headerOf(init: RequestInit | undefined, name: string): string | undefined {
  const headers = init?.headers;
  if (!headers) return undefined;
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  if (Array.isArray(headers)) {
    const found = headers.find(([key]) => key.toLowerCase() === name.toLowerCase());
    return found?.[1];
  }
  const record = headers as Record<string, string>;
  const key = Object.keys(record).find((entry) => entry.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : record[key];
}

async function prepareProvider(
  provider = 'stub-p1',
  options: { model?: string; estimateMinor?: number; score?: number } = {},
): Promise<void> {
  await configureProvider(db, PROJECT_A, 'reasoning', [
    {
      provider,
      model: options.model ?? 'stub-model-1',
      estimateMinor: options.estimateMinor ?? 120,
      supportsHardLimit: true,
    },
  ]);
  await evaluateProvider(db, {
    capability: 'reasoning',
    provider,
    score: options.score ?? 0.92,
    basis: 'owner judged 10 sampled tasks',
  });
  await putProviderKey(db, PROJECT_A, KEY);
}

describe('ProviderHub', () => {
  it('makes no provider call without a reservation', async () => {
    await prepareProvider();
    await setCap(
      db,
      { scope: 'project', projectId: PROJECT_A, limitMinor: 0, note: 'test' },
      { now: () => NOW },
    );
    const client = stubClient('stub-p1', () => ({
      output: { text: 'never' },
      costActualMinor: 100,
    }));
    const hub = createProviderHub({
      db,
      now: () => NOW,
      clients: { 'stub-p1': client },
      logger: createLogger(() => undefined),
    });

    let refusal: unknown;
    try {
      await hub.complete({
        projectId: PROJECT_A,
        capability: 'reasoning',
        operationRef: 'hub-no-reserve',
        qualityTarget: 'best',
        costCeilingMinor: 1_000,
        input: { prompt: 'hello' },
      });
    } catch (error) {
      refusal = error;
    }

    expect(refusal).toBeInstanceOf(MoneyError);
    expect((refusal as MoneyError).code).toBe('CAP_REACHED');
    expect(client.calls).toHaveLength(0);
    expect(client.contexts).toHaveLength(0);
    expect(await db.select().from(reservations)).toHaveLength(0);
    expect(await db.select().from(operations)).toHaveLength(0);
    expect(await db.select().from(settlements)).toHaveLength(0);
  });

  it('records provider, model, quality evidence, actual cost and usage on every call', async () => {
    await prepareProvider('stub-p1', { model: 'stub-model-1', estimateMinor: 120, score: 0.92 });
    const client = stubClient('stub-p1', () => ({
      provider: 'stub-p1',
      model: 'stub-model-2',
      output: { text: 'done' },
      costActualMinor: 110,
      usage: { inputTokens: 10, outputTokens: 5, units: 1 },
      providerRef: 'ref-hub-1',
    }));
    const hub = createProviderHub({
      db,
      now: () => NOW,
      clients: { 'stub-p1': client },
      logger: createLogger(() => undefined),
    });

    const response = await hub.complete({
      projectId: PROJECT_A,
      capability: 'reasoning',
      operationRef: 'hub-record-all',
      qualityTarget: 'best',
      costCeilingMinor: 1_000,
      input: { prompt: 'hello' },
    });

    expect(response.provider).toBe('stub-p1');
    expect(response.model).toBe('stub-model-2');
    expect(response.qualityEvidence.score).toBe(0.92);
    expect(response.costActualMinor).toBe(110);
    expect(response.overageMinor).toBe(0);
    expect(response.hardLimitBreached).toBe(false);
    expect(response.usage).toMatchObject({ inputTokens: 10, outputTokens: 5 });
    expect(response.output).toEqual({ text: 'done' });
    expect(response.reservationId).toBeTruthy();

    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]?.hardLimit.budgetMinor).toBe(120);
    expect(client.calls[0]?.qualityEvidence.score).toBe(0.92);

    const [operation] = await db
      .select()
      .from(operations)
      .where(
        and(
          eq(operations.projectId, PROJECT_A),
          eq(operations.operationRef, 'hub-record-all'),
        ),
      );
    expect(operation?.provider).toBe('stub-p1');
    expect(operation?.model).toBe('stub-model-2');
    expect(operation?.qualityEvidence).toMatchObject({ score: 0.92, basis: 'owner judged 10 sampled tasks' });
    expect(operation?.usage).toMatchObject({ inputTokens: 10, outputTokens: 5 });
    expect(operation?.state).toBe('settled');

    const [settlement] = await db.select().from(settlements);
    expect(settlement?.actualMinor).toBe(110);
    expect(settlement?.providerRef).toBe('ref-hub-1');

    const [reservation] = await db.select().from(reservations);
    expect(reservation?.reservedMinor).toBe(120);
    expect(reservation?.settledAt).not.toBeNull();

    const caps = await readCaps(db, PROJECT_A, { now: () => NOW });
    expect(caps.portfolio.spentMinor).toBe(110);
    expect(caps.portfolio.reservedMinor).toBe(0);
  });

  it('surfaces a typed failure and never silently falls back to a lower-scoring provider', async () => {
    await configureProvider(db, PROJECT_A, 'reasoning', [
      { provider: 'top', model: 'top-model', estimateMinor: 100, supportsHardLimit: true },
      { provider: 'backup', model: 'backup-model', estimateMinor: 100, supportsHardLimit: true },
    ]);
    await evaluateProvider(db, { capability: 'reasoning', provider: 'top', score: 0.95 });
    await evaluateProvider(db, { capability: 'reasoning', provider: 'backup', score: 0.7 });
    await putProviderKey(db, PROJECT_A, KEY);

    const top = stubClient('top', () => {
      throw new ProviderError({
        code: 'PROVIDER_UNAVAILABLE',
        retryable: false,
        provider: 'top',
        preSend: true,
        message: 'connection refused before bytes were sent',
      });
    });
    const backup = stubClient('backup', () => ({
      output: { fallback: true },
      costActualMinor: 100,
    }));
    const hub = createProviderHub({
      db,
      now: () => NOW,
      clients: { top, backup },
      logger: createLogger(() => undefined),
    });

    let thrown: unknown;
    try {
      await hub.complete({
        projectId: PROJECT_A,
        capability: 'reasoning',
        operationRef: 'hub-no-downgrade',
        qualityTarget: 'best',
        costCeilingMinor: 1_000,
        input: { prompt: 'hello' },
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ProviderError);
    expect((thrown as ProviderError).code).toBe('PROVIDER_UNAVAILABLE');
    expect(top.calls).toHaveLength(1);
    expect(backup.calls).toHaveLength(0);

    const [reservation] = await db.select().from(reservations);
    expect(reservation?.releasedAt).not.toBeNull();
    const caps = await readCaps(db, PROJECT_A, { now: () => NOW });
    expect(caps.portfolio.reservedMinor).toBe(0);
    expect(caps.portfolio.spentMinor).toBe(0);
    const [operation] = await db.select().from(operations);
    expect(operation?.state).toBe('released');
  });

  it('turns an unexpected client failure into a typed error and opens a money exception, never releasing on assumption', async () => {
    await prepareProvider();
    const client = stubClient('stub-p1', () => {
      throw new Error('boom after request was sent');
    });
    const hub = createProviderHub({
      db,
      now: () => NOW,
      clients: { 'stub-p1': client },
      logger: createLogger(() => undefined),
    });

    let thrown: unknown;
    try {
      await hub.complete({
        projectId: PROJECT_A,
        capability: 'reasoning',
        operationRef: 'hub-typed-failure',
        qualityTarget: 'best',
        costCeilingMinor: 1_000,
        input: { prompt: 'hello' },
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ProviderError);
    expect((thrown as ProviderError).code).toBe('PROVIDER_UNAVAILABLE');
    expect((thrown as Error).message).not.toContain('boom');

    const exceptions = await db.select().from(moneyExceptions);
    expect(exceptions).toHaveLength(1);
    expect(exceptions[0]?.resolvedAt).toBeNull();
    const [operation] = await db.select().from(operations);
    expect(operation?.state).toBe('exception');

    // The reservation is still held conservatively; nothing was reported as spent.
    const caps = await readCaps(db, PROJECT_A, { now: () => NOW });
    expect(caps.portfolio.spentMinor).toBe(0);
    expect(caps.portfolio.reservedMinor).toBe(120);
  });

  it('puts the key only in the Authorization header and never in a log, body, URL or response', async () => {
    await configureProvider(db, PROJECT_A, 'reasoning', [
      { provider: 'stub-http', model: 'http-model', estimateMinor: 100, supportsHardLimit: true },
    ]);
    await evaluateProvider(db, {
      capability: 'reasoning',
      provider: 'stub-http',
      score: 0.9,
      basis: 'owner judged',
    });
    await putProviderKey(db, PROJECT_A, KEY);

    const { fetchImpl, calls } = stubFetch(() =>
      new Response(
        JSON.stringify({
          model: 'http-model',
          output: { text: 'ok' },
          costActualMinor: 100,
          usage: { inputTokens: 3 },
          providerRef: 'ref-http',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const client = createHttpProviderClient({
      provider: 'stub-http',
      baseUrl: 'https://api.provider.test/v1/call',
      allowedHosts: ['api.provider.test'],
      fetchImpl,
      supportsHardLimit: true,
    });
    const lines: unknown[] = [];
    const logger = createLogger((line) => lines.push(line));
    const hub = createProviderHub({
      db,
      now: () => NOW,
      clients: { 'stub-http': client },
      logger,
    });

    const response = await hub.complete({
      projectId: PROJECT_A,
      capability: 'reasoning',
      operationRef: 'hub-key-handling',
      qualityTarget: 'best',
      costCeilingMinor: 1_000,
      input: { prompt: 'hello' },
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).not.toContain(KEY);
    expect(headerOf(calls[0]?.init, 'authorization')).toBe(`Bearer ${KEY}`);
    const body = typeof calls[0]?.init?.body === 'string' ? calls[0].init.body : '';
    expect(body).not.toContain(KEY);
    expect(JSON.stringify(response)).not.toContain(KEY);
    expect(JSON.stringify(lines)).not.toContain(KEY);
  });

  it('scrubs a provider error body containing the key and prompt from the error and every log line', async () => {
    await configureProvider(db, PROJECT_A, 'reasoning', [
      { provider: 'stub-http', model: 'http-model', estimateMinor: 100, supportsHardLimit: true },
    ]);
    await evaluateProvider(db, {
      capability: 'reasoning',
      provider: 'stub-http',
      score: 0.9,
      basis: 'owner judged',
    });
    await putProviderKey(db, PROJECT_A, KEY);

    const { fetchImpl, calls } = stubFetch(() =>
      new Response(
        JSON.stringify({
          error: { code: 'UPSTREAM_BAD', message: `bad key ${KEY} and prompt SECRET-PROMPT` },
        }),
        { status: 500, headers: { 'content-type': 'application/json' } },
      ),
    );
    const client = createHttpProviderClient({
      provider: 'stub-http',
      baseUrl: 'https://api.provider.test/v1/call',
      allowedHosts: ['api.provider.test'],
      fetchImpl,
      supportsHardLimit: true,
    });
    const lines: unknown[] = [];
    const logger = createLogger((line) => lines.push(line));
    const hub = createProviderHub({
      db,
      now: () => NOW,
      clients: { 'stub-http': client },
      logger,
      sleep: async () => undefined,
    });

    let thrown: unknown;
    try {
      await hub.complete({
        projectId: PROJECT_A,
        capability: 'reasoning',
        operationRef: 'hub-error-scrub',
        qualityTarget: 'best',
        costCeilingMinor: 1_000,
        input: { prompt: 'SECRET-PROMPT' },
      });
    } catch (error) {
      thrown = error;
    }

    expect(calls).toHaveLength(3);
    expect(thrown).toBeInstanceOf(ProviderError);
    expect((thrown as ProviderError).code).toBe('PROVIDER_UNAVAILABLE');
    const serializedError = JSON.stringify({
      name: (thrown as Error).name,
      message: (thrown as Error).message,
      code: (thrown as ProviderError).code,
      providerCode: (thrown as ProviderError).providerCode,
    });
    expect(serializedError).not.toContain(KEY);
    expect(serializedError).not.toContain('SECRET-PROMPT');
    const logText = JSON.stringify(lines);
    expect(logText).not.toContain(KEY);
    expect(logText).not.toContain('SECRET-PROMPT');

    const [operation] = await db.select().from(operations);
    expect(operation?.state).toBe('exception');
    expect(await db.select().from(moneyExceptions)).toHaveLength(1);
  });

  it('returns the existing settlement on a repeated operationRef after settlement with no provider call', async () => {
    await prepareProvider();
    const client = stubClient('stub-p1', () => ({
      provider: 'stub-p1',
      model: 'stub-model-1',
      output: { text: 'first response' },
      costActualMinor: 110,
      usage: { inputTokens: 10, outputTokens: 5 },
      providerRef: 'ref-hub-replay',
    }));
    const hub = createProviderHub({
      db,
      now: () => NOW,
      clients: { 'stub-p1': client },
      logger: createLogger(() => undefined),
    });
    const request = {
      projectId: PROJECT_A,
      capability: 'reasoning' as const,
      operationRef: 'hub-replay-settled',
      qualityTarget: 'best' as const,
      costCeilingMinor: 1_000,
      input: { prompt: 'hello' },
    };

    const first = await hub.complete(request);
    const replay = await hub.complete(request);

    expect(client.calls).toHaveLength(1);
    expect(replay.reservationId).toBe(first.reservationId);
    expect(replay.provider).toBe('stub-p1');
    expect(replay.model).toBe('stub-model-1');
    expect(replay.costActualMinor).toBe(110);
    expect(replay.overageMinor).toBe(first.overageMinor);
    expect(replay.hardLimitBreached).toBe(first.hardLimitBreached);
    expect(replay.qualityEvidence.score).toBe(0.92);
    expect(replay.usage).toMatchObject({ inputTokens: 10, outputTokens: 5 });

    expect(await db.select().from(settlements)).toHaveLength(1);
    const caps = await readCaps(db, PROJECT_A, { now: () => NOW });
    expect(caps.portfolio.spentMinor).toBe(110);
    expect(caps.portfolio.reservedMinor).toBe(0);
  });

  it('refuses a repeated operationRef after release with RESERVATION_CLOSED and never rewrites the operation', async () => {
    await prepareProvider();
    const client = stubClient('stub-p1', () => {
      throw new ProviderError({
        code: 'PROVIDER_UNAVAILABLE',
        retryable: false,
        provider: 'stub-p1',
        preSend: true,
        message: 'connection refused before bytes were sent',
      });
    });
    const hub = createProviderHub({
      db,
      now: () => NOW,
      clients: { 'stub-p1': client },
      logger: createLogger(() => undefined),
    });
    const request = {
      projectId: PROJECT_A,
      capability: 'reasoning' as const,
      operationRef: 'hub-replay-released',
      qualityTarget: 'best' as const,
      costCeilingMinor: 1_000,
      input: { prompt: 'hello' },
    };

    await expect(hub.complete(request)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    expect(client.calls).toHaveLength(1);
    const [operationAfterRelease] = await db.select().from(operations);
    expect(operationAfterRelease?.state).toBe('released');
    const [reservationAfterRelease] = await db.select().from(reservations);
    expect(reservationAfterRelease?.releasedAt).not.toBeNull();

    let thrown: unknown;
    try {
      await hub.complete(request);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ProviderError);
    expect((thrown as ProviderError).code).toBe('RESERVATION_CLOSED');
    expect(client.calls).toHaveLength(1);
    const [operationAfterReplay] = await db.select().from(operations);
    expect(operationAfterReplay?.state).toBe('released');
    expect(await db.select().from(settlements)).toHaveLength(0);
  });

  it('refuses a retry while a money exception is open and makes no second provider call', async () => {
    await prepareProvider();
    const client = stubClient('stub-p1', () => {
      throw new Error('boom after request was sent');
    });
    const hub = createProviderHub({
      db,
      now: () => NOW,
      clients: { 'stub-p1': client },
      logger: createLogger(() => undefined),
    });
    const request = {
      projectId: PROJECT_A,
      capability: 'reasoning' as const,
      operationRef: 'hub-retry-open-exception',
      qualityTarget: 'best' as const,
      costCeilingMinor: 1_000,
      input: { prompt: 'hello' },
    };

    await expect(hub.complete(request)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    expect(client.calls).toHaveLength(1);
    expect(await db.select().from(moneyExceptions)).toHaveLength(1);

    let thrown: unknown;
    try {
      await hub.complete(request);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ProviderError);
    expect((thrown as ProviderError).code).toBe('MONEY_EXCEPTION_OPEN');
    expect(client.calls).toHaveLength(1);
    expect(await db.select().from(moneyExceptions)).toHaveLength(1);
  });

  it('refuses dispatch while an unacknowledged overage holds the project', async () => {
    await prepareProvider();
    const client = stubClient('stub-p1', () => ({
      output: { text: 'never' },
      costActualMinor: 50,
    }));
    const hub = createProviderHub({
      db,
      now: () => NOW,
      clients: { 'stub-p1': client },
      logger: createLogger(() => undefined),
    });
    const expiresAt = new Date(NOW.getTime() + 10 * 60_000);
    const open = await reserve(db, PROJECT_A, 100, 'hub-overage-open', expiresAt, {
      now: () => NOW,
    });
    const source = await reserve(db, PROJECT_A, 100, 'hub-overage-source', expiresAt, {
      now: () => NOW,
    });
    await settle(db, source.reservationId, 150, 'ref-overage-source', { now: () => NOW });
    expect(open.reservedMinor).toBe(100);

    let thrown: unknown;
    try {
      await hub.complete({
        projectId: PROJECT_A,
        capability: 'reasoning',
        operationRef: 'hub-overage-open',
        qualityTarget: 'best',
        costCeilingMinor: 1_000,
        input: { prompt: 'hello' },
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ProviderError);
    expect((thrown as ProviderError).code).toBe('OVERAGE_UNACKNOWLEDGED');
    expect(client.calls).toHaveLength(0);
  });

  it('never writes the provider key into a log line', async () => {
    await prepareProvider();
    const client = stubClient('stub-p1', () => ({
      output: { text: 'ok' },
      costActualMinor: 100,
    }));
    const lines: unknown[] = [];
    const logger = createLogger((line) => lines.push(line));
    const hub = createProviderHub({
      db,
      now: () => NOW,
      clients: { 'stub-p1': client },
      logger,
    });

    await hub.complete({
      projectId: PROJECT_A,
      capability: 'reasoning',
      operationRef: 'hub-key-log-lines',
      qualityTarget: 'best',
      costCeilingMinor: 1_000,
      input: { prompt: 'hello' },
    });

    expect(client.contexts[0]?.apiKey).toBe(KEY);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(JSON.stringify(line)).not.toContain(KEY);
    }
  });
});
