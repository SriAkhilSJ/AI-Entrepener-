import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Db } from '../../src/db/client';
import { auditEntries } from '../../src/foundation/db/schema';
import { sealCookieValue, SESSION_COOKIE } from '../../src/foundation/auth/session';
import { sessionStore } from '../../src/foundation/session/store';
import { logger } from '../../src/shared/logger';
import { plainError, errorCodeOf, consoleLogFields } from '../../src/foundation/console/errors';
import { POST as createProject } from '../../src/app/api/console/projects/route';
import { POST as instagramConnect } from '../../src/app/api/console/instagram/connect/route';
import { POST as learningAnswer } from '../../src/app/api/console/learning/answer/route';
import { POST as brainAsk } from '../../src/app/api/console/brain/ask/route';
import { insertWeeklyAnalysis } from '../../src/foundation/learning/repo';
import { closeTestDb, openTestDb, NOW } from '../setup';
import { freshConsoleDb, type ConsoleFixture } from '../console/helpers';

const ORIGIN = 'http://127.0.0.1:3100';
const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret-0123456789abcdef';
let db: Db;
let fx: ConsoleFixture;
let cookie: string;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  process.env.APP_ORIGIN = ORIGIN;
  fx = await freshConsoleDb(db);
  const session = await sessionStore(db).issue(fx.ownerId, { now: new Date() });
  const sealed = await sealCookieValue(session.sessionId, SECRET);
  cookie = `${SESSION_COOKIE}=${sealed}`;
});

function req(path: string, body: unknown): Request {
  return new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, cookie },
    body: JSON.stringify(body),
  });
}

describe('console NFR logging/error/security shapes', () => {
  it('maps known error codes to plain sentences and never returns a stack or SQL', () => {
    const mapped = plainError({ code: 'CAP_REACHED' });
    expect(mapped).toMatch(/cap/i);
    expect(mapped).not.toMatch(/code|SQL|stack/i);
    expect(plainError(new Error('SELECT * FROM secret WHERE token=xyz'), 'Fallback.')).toBe('Fallback.');
    expect(errorCodeOf({ code: 'OVER_CAP_NOT_AUTHORIZED' })).toBe('OVER_CAP_NOT_AUTHORIZED');
    expect(errorCodeOf(new Error('x'))).toBe('INTERNAL');
  });

  it('consoleLogFields emits only closed fields and never a planted secret', () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    consoleLogFields({
      route: '/api/console/instagram/connect',
      action: 'connect',
      projectId: fx.projectId,
      errorCode: 'INVALID_INPUT',
    });
    expect(warn).toHaveBeenCalledTimes(1);
    const [event, fields] = warn.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(event).toBe('console.request_failed');
    expect(Object.keys(fields).sort()).toEqual(['action', 'errorCode', 'projectId', 'route']);
    warn.mockRestore();
  });

  it('planted token/answer/PII never reach logs, responses or audit rows', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
    const token = 'PLANTED_IG_SECRET_ABC123';
    const connectRes = await instagramConnect(
      req('/api/console/instagram/connect', {
        projectId: fx.projectId,
        providerAccountId: 'ig-nfr-1',
        username: '@nfr',
        token,
      }),
    );
    expect(connectRes.status).toBe(200);
    expect(await connectRes.text()).not.toContain(token);

    const analysis = await insertWeeklyAnalysis(db, {
      projectId: fx.projectId,
      weekKey: '2026-W50',
      windowStart: new Date(NOW.getTime() - 7 * 86_400_000),
      windowEnd: NOW,
      state: 'Ready',
      weakestGate: 'clicks',
      gateNumbers: {
        reach: 10,
        engagement: 5,
        clicks: 1,
        sales: 0,
        rates: { engagement: 0.5, clicks: 0.2, sales: 0 },
        factsUsed: 3,
      },
      ownerInputRequired: true,
      ownerQuestion: 'Question?',
      now: NOW,
    });
    const answer = 'PLANTED_ANSWER_SECRET_456';
    const answerRes = await learningAnswer(
      req('/api/console/learning/answer', {
        projectId: fx.projectId,
        analysisId: analysis.analysisId,
        answer,
      }),
    );
    expect(answerRes.status).toBe(200);
    expect(await answerRes.text()).not.toContain(answer);

    const question = 'PLANTED_QUESTION_SECRET_789';
    const askRes = await brainAsk(req('/api/console/brain/ask', { projectId: fx.projectId, question }));
    expect([404, 422]).toContain(askRes.status);
    expect(await askRes.text()).not.toContain(question);

    const audits = await db.select().from(auditEntries);
    const auditText = JSON.stringify(audits);
    expect(auditText).not.toContain(token);
    expect(auditText).not.toContain(answer);
    expect(auditText).not.toContain(question);

    const logged = JSON.stringify([...warn.mock.calls, ...info.mock.calls]);
    expect(logged).not.toContain(token);
    expect(logged).not.toContain(answer);
    expect(logged).not.toContain(question);
    for (const call of warn.mock.calls) {
      const fields = call[1] as Record<string, unknown>;
      if (call[0] === 'console.request_failed') {
        for (const key of Object.keys(fields)) {
          expect(['route', 'action', 'projectId', 'errorCode']).toContain(key);
        }
      }
    }
    warn.mockRestore();
    info.mockRestore();
  });

  it('refusals return plain error envelopes with no stack/SQL and no external fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no live fetch'));
    const bad = await createProject(req('/api/console/projects', { name: '', niche: '', businessModel: 'content' }));
    expect(bad.status).toBe(400);
    const text = await bad.text();
    expect(text).not.toMatch(/SELECT|INSERT|stack|at Object/i);
    expect(JSON.parse(text)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT', retryable: false } });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('no console route exposes GET (no command bypass via query string)', async () => {
    const mod = await import('../../src/app/api/console/projects/route');
    expect((mod as Record<string, unknown>)['GET']).toBeUndefined();
    const runMod = await import('../../src/app/api/console/run/route');
    expect((runMod as Record<string, unknown>)['GET']).toBeUndefined();
  });
});
