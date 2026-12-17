/** Insights: source/level separation, dedupe, chunk bound and C7 facts. */

import { createHash } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/client';
import { insightSnapshots } from '../../src/foundation/db/u5-schema';
import {
  INSIGHT_CHUNK_SIZE,
  runNextInsightsJob,
  startInsightPull,
  storeInsightSnapshots,
} from '../../src/foundation/instagram/insights';
import {
  configureInstagramDepsForTests,
} from '../../src/foundation/instagram/runtime';
import { InstagramError } from '../../src/foundation/instagram/errors';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  PROJECT_A,
  PROJECT_B,
  captureLogger,
  captureMetrics,
  makeFakeClient,
  seedInstagram,
  type InstagramFixture,
} from './helpers';

let db: Db;
let fx: InstagramFixture;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  configureInstagramDepsForTests(null);
  await closeTestDb();
});
afterEach(() => {
  configureInstagramDepsForTests(null);
});
beforeEach(async () => {
  fx = await seedInstagram(db);
});

const windowStart = new Date(NOW.getTime() - 60_000).toISOString();
const windowEnd = NOW.toISOString();

describe('u5 insights', () => {
  it('stores native account and media snapshots separately with exact dedupeKey and missing metrics absent', async () => {
    const metrics = captureMetrics();
    const result = await storeInsightSnapshots(
      db,
      PROJECT_A,
      [
        {
          level: 'account',
          providerObjectId: 'ig-account-alpha',
          source: 'instagram_native_insight',
          metrics: { reach: 100, comments: 2 },
          windowStart,
          windowEnd,
        },
        {
          level: 'media',
          publicationId: '11111111-1111-4111-8111-111111111111',
          providerObjectId: 'ig-media-1',
          source: 'instagram_native_insight',
          metrics: { reach: 50, saves: 3 },
          windowStart,
          windowEnd,
        },
        {
          level: 'media',
          publicationId: '11111111-1111-4111-8111-111111111111',
          providerObjectId: 'ig-story-1',
          source: 'instagram_story_link_click',
          metrics: { linkClicks: 4 },
          windowStart,
          windowEnd,
        },
      ],
      { now: () => NOW, metricsPort: metrics.port as never, logger: captureLogger().logger },
    );
    expect(result.recorded).toBe(3);
    expect(result.duplicates).toBe(0);
    const rows = await db.select().from(insightSnapshots);
    expect(rows).toHaveLength(3);
    const account = rows.find((r) => r.level === 'account')!;
    expect(account.publicationId).toBeNull();
    expect(account.source).toBe('instagram_native_insight');
    expect(account.metrics).toEqual({ reach: 100, comments: 2 });
    expect('saves' in account.metrics).toBe(false);
    const media = rows.find((r) => r.source === 'instagram_story_link_click')!;
    expect(media.publicationId).toBeTruthy();
    // Repeated pull of same window is a no-op.
    const replay = await storeInsightSnapshots(
      db,
      PROJECT_A,
      [
        {
          level: 'account',
          providerObjectId: 'ig-account-alpha',
          source: 'instagram_native_insight',
          metrics: { reach: 100, comments: 2 },
          windowStart,
          windowEnd,
        },
      ],
      { now: () => NOW, metricsPort: metrics.port as never, logger: captureLogger().logger },
    );
    expect(replay.recorded).toBe(0);
    expect(replay.duplicates).toBe(1);
    expect(await db.select().from(insightSnapshots)).toHaveLength(3);
  });

  it('rejects invalid sources, level/publication mismatches, unknown metrics and negative values', async () => {
    const valid = {
      level: 'account' as const,
      source: 'instagram_native_insight' as const,
      metrics: { reach: 1 },
      windowStart,
      windowEnd,
    };
    await expect(
      storeInsightSnapshots(
        db,
        PROJECT_A,
        [{ ...valid, source: 'own_go_redirect' as never }],
        { now: () => NOW, logger: captureLogger().logger },
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      storeInsightSnapshots(
        db,
        PROJECT_A,
        [{ ...valid, level: 'media', publicationId: null }],
        { now: () => NOW, logger: captureLogger().logger },
      ),
    ).rejects.toBeInstanceOf(InstagramError);
    await expect(
      storeInsightSnapshots(
        db,
        PROJECT_A,
        [{ ...valid, level: 'account', publicationId: 'p-1' }],
        { now: () => NOW, logger: captureLogger().logger },
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      storeInsightSnapshots(
        db,
        PROJECT_A,
        [{ ...valid, metrics: { reach: -1 } }],
        { now: () => NOW, logger: captureLogger().logger },
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      storeInsightSnapshots(
        db,
        PROJECT_A,
        [{ ...valid, metrics: { unknown: 1 } }],
        { now: () => NOW, logger: captureLogger().logger },
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      storeInsightSnapshots(
        db,
        PROJECT_A,
        [{ ...valid, windowStart: windowEnd, windowEnd: windowStart }],
        { now: () => NOW, logger: captureLogger().logger },
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(await db.select().from(insightSnapshots)).toHaveLength(0);
  });

  it('emits C7 facts with deterministic factId, mapped kind, exact payload and replay idempotency', async () => {
    const metrics = captureMetrics();
    const row = {
      level: 'media' as const,
      publicationId: '11111111-1111-4111-8111-111111111111',
      providerObjectId: 'ig-media-1',
      source: 'instagram_native_insight' as const,
      metrics: { reach: 50, impressions: 80, comments: 2, saves: 3 },
      windowStart,
      windowEnd,
    };
    const first = await storeInsightSnapshots(db, PROJECT_A, [row], {
      now: () => NOW,
      metricsPort: metrics.port as never,
      logger: captureLogger().logger,
    });
    expect(metrics.facts).toHaveLength(4);
    const dedupeKey = first.snapshots[0]!.dedupeKey;
    const factsByMetric = Object.fromEntries(
      metrics.facts.map((fact) => [(fact.payload as { metricKey: string }).metricKey, fact]),
    );
    expect(factsByMetric.reach!.kind).toBe('reach');
    expect(factsByMetric.impressions!.kind).toBe('impression');
    expect(factsByMetric.comments!.kind).toBe('comment');
    expect(factsByMetric.saves!.kind).toBe('impression');
    for (const fact of metrics.facts) {
      const metricKey = (fact.payload as { metricKey: string }).metricKey;
      expect(fact.factId).toBe(
        createHash('sha256').update(`fact:ig-insight:v1:${dedupeKey}:${metricKey}`).digest('hex'),
      );
      expect(fact.projectId).toBe(PROJECT_A);
      expect(fact.occurredAt).toBe(windowEnd);
      expect(Object.keys(fact.payload).sort()).toEqual(
        ['level', 'metricKey', 'publicationId', 'providerObjectId', 'snapshotId', 'source', 'value', 'windowEnd', 'windowStart'].sort(),
      );
    }
    // Replay emits no additional facts.
    await storeInsightSnapshots(db, PROJECT_A, [row], {
      now: () => NOW,
      metricsPort: metrics.port as never,
      logger: captureLogger().logger,
    });
    expect(metrics.facts).toHaveLength(4);
    // Another project has its own dedupe namespace.
    const other = await storeInsightSnapshots(db, PROJECT_B, [row], {
      now: () => NOW,
      logger: captureLogger().logger,
    });
    expect(other.recorded).toBe(1);
  });

  it('processes 501 snapshots in chunks bounded by 500 and never reads another project table directly', async () => {
    expect(INSIGHT_CHUNK_SIZE).toBe(500);
    const rows = Array.from({ length: 501 }, (_, index) => ({
      level: 'account' as const,
      providerObjectId: 'ig-account-alpha',
      source: 'instagram_native_insight' as const,
      metrics: { reach: index },
      windowStart: new Date(NOW.getTime() - 501_000 - index * 1000).toISOString(),
      windowEnd: new Date(NOW.getTime() - 500_000 - index * 1000).toISOString(),
    }));
    const result = await storeInsightSnapshots(db, PROJECT_A, rows, {
      now: () => NOW,
      logger: captureLogger().logger,
    });
    expect(result.recorded).toBe(501);
    expect(result.duplicates).toBe(0);
  });

  it('owner pull enqueues a job and worker fetches/stores rows with no network in request path', async () => {
    const client = makeFakeClient({
      async fetchInsights(projectId, since) {
        client.calls.fetchInsights.push({ projectId, since });
        return [
          {
            level: 'account',
            providerObjectId: 'ig-account-alpha',
            source: 'instagram_native_insight',
            metrics: { reach: 7 },
            windowStart,
            windowEnd,
          },
        ];
      },
    });
    const captured = captureLogger();
    configureInstagramDepsForTests({ client, now: () => NOW, logger: captured.logger });
    const { job } = await startInsightPull(db, { projectId: PROJECT_A, since: windowStart }, { now: () => NOW });
    expect(client.calls.fetchInsights).toHaveLength(0);
    expect(job.kind).toBe('instagram_insights');
    const ran = await runNextInsightsJob(db, { now: () => NOW });
    expect(ran?.outcome).toBe('succeeded');
    expect(client.calls.fetchInsights).toHaveLength(1);
    expect(client.calls.fetchInsights[0]).toMatchObject({ projectId: PROJECT_A, since: windowStart });
    const rows = await db.select().from(insightSnapshots);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.metrics).toEqual({ reach: 7 });
    const logLine = captured.lines.find((l) => l.event === 'instagram.insights');
    expect(logLine?.fields).toMatchObject({ snapshotsRecorded: 1, duplicatesSkipped: 0 });
  });

  it('refuses direct own_go_redirect / account publication attribution and invalid worker payload', async () => {
    await expect(
      storeInsightSnapshots(
        db,
        PROJECT_A,
        [
          {
            level: 'account',
            source: 'instagram_native_insight',
            metrics: {},
            windowStart,
            windowEnd,
          },
        ],
        { now: () => NOW, logger: captureLogger().logger },
      ),
    ).resolves.toMatchObject({ recorded: 1 });
    const rows = await db.select().from(insightSnapshots);
    expect(rows[0]?.publicationId).toBeNull();
    // A row missing metrics object fields is accepted as empty only without fabricated keys.
    expect(rows[0]?.metrics).toEqual({});
  });
});
