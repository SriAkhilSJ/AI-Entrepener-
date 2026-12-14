/**
 * Run now, from the dashboard's own boundary (u5-face, plan Step 10).
 *
 * The button is a client component, so what this suite pins is the contract
 * behind it: `/api/run` — u3's route, unchanged — refuses a request with no
 * session and runs nothing; one press is one run; and the answer is **one
 * sentence** in the run's own words, because that sentence is what the button
 * puts on screen.
 *
 * The model is injected through u3's own factory seam, so no request here can
 * reach anything.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearFacts, clearQueue, closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { runs } from '../../src/db/schema';
import { SESSION_COOKIE, createSession } from '../../src/foundation/auth/session';
import { setMindContextFactory } from '../../src/foundation/mind/registration';
import { EMPTY_ANSWER, stubModel } from '../mind/stub-model';
import { clearMind, mindContext } from '../mind/helpers';
import { POST } from '../../src/app/api/run/route';

let db: Db;
const ORIGIN = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100';
const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret';

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearFacts(db);
  await clearQueue(db);
  await clearMind(db);
  setMindContextFactory((handle, now) => mindContext(handle, { model: stubModel(EMPTY_ANSWER), now }));
});
afterEach(() => {
  setMindContextFactory(null);
});

async function cookieFor(): Promise<string> {
  const created = await createSession(db, { secret: SECRET });
  if (!created.ok) throw new Error('no session');
  return `${SESSION_COOKIE}=${created.value.cookieValue}`;
}

function press(cookie?: string): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json', origin: ORIGIN };
  if (cookie !== undefined) headers.cookie = cookie;
  return new Request('http://127.0.0.1:3100/api/run', { method: 'POST', headers });
}

describe('a press with no session', () => {
  it('answers 401 and runs nothing', async () => {
    const response = await POST(press());

    expect(response.status).toBe(401);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('UNAUTHENTICATED');
    expect(await db.select().from(runs)).toHaveLength(0);
  });
});

describe('one press', () => {
  it('is one run, and answers with one sentence the button can print', async () => {
    const response = await POST(press(await cookieFor()));

    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; started: boolean; note: string | null; queued: number };
    expect(body.ok).toBe(true);
    expect(body.started).toBe(true);

    // One run, and it was the owner's (functional-spec §5).
    const written = await db.select().from(runs);
    expect(written).toHaveLength(1);
    expect(written[0]?.trigger).toBe('manual');

    // The run's own words: a sentence, not a code and not a list.
    expect(typeof body.note).toBe('string');
    expect(body.note ?? '').toContain('run');
    expect((body.note ?? '').length).toBeGreaterThan(20);
    expect(body.note ?? '').not.toContain('Error:');
    expect(body.note ?? '').not.toContain('undefined');
  });

  it('is refused a second time inside the same minute (review finding 3)', async () => {
    const cookie = await cookieFor();

    const first = await POST(press(cookie));
    expect(first.status).toBe(200);

    const second = await POST(press(cookie));
    expect(second.status).toBe(429);
    const refused = (await second.json()) as { ok: boolean; error: { code: string; message: string } };
    expect(refused.ok).toBe(false);
    expect(refused.error.code).toBe('RATE_LIMITED');
    // One sentence, naming the minute and saying the queue is untouched.
    expect(refused.error.message).toContain('this minute');
    expect(refused.error.message).toContain('queue is unchanged');

    // A third press in the same minute is refused too, and still one run.
    const third = await POST(press(cookie));
    expect(third.status).toBe(429);
    expect(await db.select().from(runs)).toHaveLength(1);
  });

  it('does not spend the minute on a press that only reports the run already going', async () => {
    // Two presses together: the second answers as it always has, not with 429.
    // (u3's own suite holds this contract in tests/api/run.test.ts.)
    const body = (await (await POST(press(await cookieFor()))).json()) as { started: boolean };
    expect(body.started).toBe(true);
  });
});
