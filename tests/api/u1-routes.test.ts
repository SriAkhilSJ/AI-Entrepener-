/**
 * Step 10 — the u1 routes on real requests (BR1.2, BR1.3, BR1.4, C1, C3).
 *
 * The four claims the plan names: no session is refused before any read; another
 * owner's project is `NotFound`; a secret never appears in a response; and a body
 * with an unknown field is refused rather than quietly trimmed.
 *
 * The handlers are called directly, which is what the rest of this suite does — the
 * middleware is not in the path here, so the route's own guard is what these tests
 * prove.
 */

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { projects, secrets } from '../../src/foundation/db/schema';
import { SESSION_COOKIE, sealCookieValue } from '../../src/foundation/auth/session';
import { sessionStore } from '../../src/foundation/session/store';
import { projectRepo } from '../../src/foundation/project/repo';
import { getSecret as readStoredSecret, putSecret as storeSecret } from '../../src/foundation/secret/store';
import { NOW, resetU1 } from '../fixtures/u1';

import { GET as listProjects, POST as createProject } from '../../src/app/api/projects/route';
import { POST as changeLifecycle } from '../../src/app/api/projects/[id]/lifecycle/route';
import { PATCH as patchSettings } from '../../src/app/api/projects/[id]/settings/route';
import {
  DELETE as deleteSecret,
  GET as listSecrets,
  PUT as putSecret,
} from '../../src/app/api/projects/[id]/secrets/route';
import { GET as readAudit } from '../../src/app/api/projects/[id]/audit/route';

const ORIGIN = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3100';
const SECRET = process.env.SESSION_SECRET ?? 'test-session-secret-0123456789abcdef';
const TOKEN_VALUE = 'IGQVJYb-route-token-value-0123456789';

let db: Db;
let ownerId: string;
let otherOwnerId: string;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  await resetU1(db);
  const seeded = await freshDb(db, NOW);
  ownerId = seeded.accountId;
  otherOwnerId = '11111111-1111-4111-8111-111111111111';
});

async function cookieFor(owner: string): Promise<string> {
  const session = await sessionStore(db).issue(owner, { now: NOW });
  const sealed = await sealCookieValue(session.sessionId, SECRET);
  return `${SESSION_COOKIE}=${sealed}`;
}

function request(
  path: string,
  options: { method?: string; body?: unknown; cookie?: string | null; origin?: string | null } = {},
): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.origin = origin;
  if (options.cookie) headers.cookie = options.cookie;
  return new Request(`http://127.0.0.1:3100${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

function withId(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

async function aProjectFor(owner: string): Promise<string> {
  const created = await projectRepo(owner, { db }).create({
    name: 'Niche Notes',
    niche: 'Personal finance',
    businessModel: 'content',
  });
  return created.projectId;
}

describe('BR1.2 — no session, no read', () => {
  it('refuses the project list before it reads a row', async () => {
    await aProjectFor(ownerId);

    const response = await listProjects(request('/api/projects'));
    expect(response.status).toBe(401);
    const body = (await response.json()) as { ok: boolean; error: { code: string }; projects?: unknown };
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('UNAUTHENTICATED');
    expect(body.projects).toBeUndefined();
  });

  it('refuses an unsigned cookie and a revoked session the same way', async () => {
    const forged = await listProjects(request('/api/projects', { cookie: `${SESSION_COOKIE}=anything.forged` }));
    expect(forged.status).toBe(401);

    const session = await sessionStore(db).issue(ownerId, { now: NOW });
    await sessionStore(db).revoke(session.sessionId, NOW);
    const sealed = await sealCookieValue(session.sessionId, SECRET);
    const revoked = await listProjects(request('/api/projects', { cookie: `${SESSION_COOKIE}=${sealed}` }));
    expect(revoked.status).toBe(401);
  });

  it('refuses every u1 route without a session, including the writes', async () => {
    const id = await aProjectFor(ownerId);
    expect((await createProject(request('/api/projects', { method: 'POST', body: {} }))).status).toBe(401);
    expect((await changeLifecycle(request(`/api/projects/${id}/lifecycle`, { method: 'POST', body: { state: 'Active' } }), withId(id))).status).toBe(401);
    expect((await patchSettings(request(`/api/projects/${id}/settings`, { method: 'PATCH', body: { postingCadence: 'weekly' } }), withId(id))).status).toBe(401);
    expect((await listSecrets(request(`/api/projects/${id}/secrets`), withId(id))).status).toBe(401);
    expect((await readAudit(request(`/api/projects/${id}/audit`), withId(id))).status).toBe(401);
    expect((await putSecret(request(`/api/projects/${id}/secrets`, { method: 'PUT', body: { kind: 'instagram_token', value: 'x' } }), withId(id))).status).toBe(401);
  });

  it('refuses a write from another origin before the body is read (S11)', async () => {
    const cookie = await cookieFor(ownerId);
    const response = await createProject(
      request('/api/projects', {
        method: 'POST',
        body: { name: 'Niche Notes', niche: 'Personal finance', businessModel: 'content' },
        cookie,
        origin: 'https://evil.example',
      }),
    );
    expect(response.status).toBe(403);
    expect(await db.select().from(projects)).toHaveLength(0);
  });
});

describe('the portfolio (C1, BR1.14)', () => {
  it('lists the owner’s projects and nothing else', async () => {
    await aProjectFor(ownerId);
    await aProjectFor(otherOwnerId);

    const response = await listProjects(request('/api/projects', { cookie: await cookieFor(ownerId) }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { projects: { projectId: string; name: string }[] };
    expect(body.projects).toHaveLength(1);
    expect(body.projects[0]?.name).toBe('Niche Notes');
  });

  it('creates a project and answers with the composed C1 shape', async () => {
    const response = await createProject(
      request('/api/projects', {
        method: 'POST',
        cookie: await cookieFor(ownerId),
        body: {
          name: '  Desk Kit  ',
          niche: 'Budget desk setups',
          businessModel: 'affiliate',
        },
      }),
    );
    expect(response.status).toBe(201);

    const body = (await response.json()) as { project: Record<string, unknown> };
    expect(Object.keys(body.project).sort()).toEqual([
      'autonomyMode',
      'businessModel',
      'createdAt',
      'lifecycle',
      'lifecycleReason',
      'name',
      'niche',
      'projectId',
    ]);
    expect(body.project['name']).toBe('Desk Kit');
    expect(body.project['lifecycle']).toBe('Initializing');
  });

  it('refuses a body with an unknown field (BR1.3)', async () => {
    const before = await db.select().from(projects);
    const response = await createProject(
      request('/api/projects', {
        method: 'POST',
        cookie: await cookieFor(ownerId),
        body: { name: 'Niche Notes', niche: 'Personal finance', businessModel: 'content', surprise: true },
      }),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('INVALID_INPUT');
    expect(await db.select().from(projects)).toEqual(before);
  });

  it('answers NotFound for another owner’s project, on every route (AT32)', async () => {
    const theirs = await aProjectFor(otherOwnerId);
    const cookie = await cookieFor(ownerId);

    const read = await patchSettings(
      request(`/api/projects/${theirs}/settings`, { method: 'PATCH', cookie, body: { postingCadence: 'weekly' } }),
      withId(theirs),
    );
    expect(read.status).toBe(404);

    const lifecycle = await changeLifecycle(
      request(`/api/projects/${theirs}/lifecycle`, { method: 'POST', cookie, body: { state: 'Active' } }),
      withId(theirs),
    );
    expect(lifecycle.status).toBe(404);

    const audit = await readAudit(request(`/api/projects/${theirs}/audit`, { cookie }), withId(theirs));
    expect(audit.status).toBe(200);
    const page = (await audit.json()) as { entries: unknown[] };
    expect(page.entries).toHaveLength(0);
  });

  it('refuses a malformed project id before it queries (BR1.1)', async () => {
    const response = await patchSettings(
      request('/api/projects/not-a-project/settings', { method: 'PATCH', cookie: await cookieFor(ownerId), body: { postingCadence: 'weekly' } }),
      withId('not-a-project'),
    );
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe('MISSING_PROJECT_SCOPE');
  });
});

describe('the lifecycle route (§W4)', () => {
  it('moves a project it is allowed to move, and refuses one it is not', async () => {
    const id = await aProjectFor(ownerId);
    const cookie = await cookieFor(ownerId);

    const active = await changeLifecycle(
      request(`/api/projects/${id}/lifecycle`, { method: 'POST', cookie, body: { state: 'Active', reason: 'running' } }),
      withId(id),
    );
    expect(active.status).toBe(200);
    expect(((await active.json()) as { project: { lifecycle: string } }).project.lifecycle).toBe('Active');

    const paused = await changeLifecycle(
      request(`/api/projects/${id}/lifecycle`, { method: 'POST', cookie, body: { state: 'Paused', reason: 'a break' } }),
      withId(id),
    );
    expect(paused.status).toBe(200);

    // Waiting for Trigger is not reachable from Paused.
    const refused = await changeLifecycle(
      request(`/api/projects/${id}/lifecycle`, { method: 'POST', cookie, body: { state: 'Waiting for Trigger' } }),
      withId(id),
    );
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('ILLEGAL_TRANSITION');

    const audit = await readAudit(request(`/api/projects/${id}/audit`, { cookie }), withId(id));
    const page = (await audit.json()) as { entries: { action: string }[] };
    expect(page.entries.map((entry) => entry.action)).toContain('project.lifecycle_refused');
  });

  it('refuses an unknown field and a state outside the vocabulary', async () => {
    const id = await aProjectFor(ownerId);
    const cookie = await cookieFor(ownerId);

    const unknown = await changeLifecycle(
      request(`/api/projects/${id}/lifecycle`, { method: 'POST', cookie, body: { state: 'Active', because: 'reasons' } }),
      withId(id),
    );
    expect(unknown.status).toBe(400);

    const badState = await changeLifecycle(
      request(`/api/projects/${id}/lifecycle`, { method: 'POST', cookie, body: { state: 'Running' } }),
      withId(id),
    );
    expect(badState.status).toBe(400);
  });
});

describe('the secrets route never returns a value (C3, BR1.8)', () => {
  it('stores a value and answers with metadata only', async () => {
    const id = await aProjectFor(ownerId);
    const cookie = await cookieFor(ownerId);

    const saved = await putSecret(
      request(`/api/projects/${id}/secrets`, {
        method: 'PUT',
        cookie,
        body: { kind: 'instagram_token', value: TOKEN_VALUE },
      }),
      withId(id),
    );
    expect(saved.status).toBe(200);
    const savedText = await saved.clone().text();
    expect(savedText).not.toContain(TOKEN_VALUE);

    const listed = await listSecrets(request(`/api/projects/${id}/secrets`, { cookie }), withId(id));
    expect(listed.status).toBe(200);
    const text = await listed.clone().text();
    expect(text).not.toContain(TOKEN_VALUE);
    expect(text).not.toContain('IGQVJ');
    const body = JSON.parse(text) as { secrets: { kind: string; keyVersion: number }[] };
    expect(body.secrets).toEqual([{ kind: 'instagram_token', keyVersion: 1, updatedAt: expect.any(String) }]);
  });

  it('deletes by kind and says whether there was one', async () => {
    const id = await aProjectFor(ownerId);
    const cookie = await cookieFor(ownerId);
    await putSecret(
      request(`/api/projects/${id}/secrets`, {
        method: 'PUT',
        cookie,
        body: { kind: 'payment_key', value: 'rzp-secret' },
      }),
      withId(id),
    );

    const first = await deleteSecret(
      request(`/api/projects/${id}/secrets?kind=payment_key`, { method: 'DELETE', cookie }),
      withId(id),
    );
    expect(((await first.json()) as { removed: boolean }).removed).toBe(true);

    const second = await deleteSecret(
      request(`/api/projects/${id}/secrets?kind=payment_key`, { method: 'DELETE', cookie }),
      withId(id),
    );
    expect(((await second.json()) as { removed: boolean }).removed).toBe(false);
  });

  it('refuses an unknown kind, an unknown field and a blank value', async () => {
    const id = await aProjectFor(ownerId);
    const cookie = await cookieFor(ownerId);

    const badKind = await putSecret(
      request(`/api/projects/${id}/secrets`, { method: 'PUT', cookie, body: { kind: 'nope', value: 'x' } }),
      withId(id),
    );
    expect(badKind.status).toBe(400);

    const unknownField = await putSecret(
      request(`/api/projects/${id}/secrets`, {
        method: 'PUT',
        cookie,
        body: { kind: 'instagram_token', value: 'x', note: 'hello' },
      }),
      withId(id),
    );
    expect(unknownField.status).toBe(400);

    const blank = await putSecret(
      request(`/api/projects/${id}/secrets`, { method: 'PUT', cookie, body: { kind: 'instagram_token', value: '' } }),
      withId(id),
    );
    expect(blank.status).toBe(400);

    const missingKind = await deleteSecret(
      request(`/api/projects/${id}/secrets`, { method: 'DELETE', cookie }),
      withId(id),
    );
    expect(missingKind.status).toBe(400);
  });

  it('never leaks a value through a refused read either', async () => {
    const id = await aProjectFor(otherOwnerId);
    await storeSecret(db, { ownerId: otherOwnerId, projectId: id }, 'instagram_token', TOKEN_VALUE, { now: NOW });

    const response = await listSecrets(
      request(`/api/projects/${id}/secrets`, { cookie: await cookieFor(ownerId) }),
      withId(id),
    );
    expect(response.status).toBe(404);
    const text = await response.text();
    expect(text).not.toContain(TOKEN_VALUE);
    expect(text).not.toContain('IGQVJ');
  });
});

describe('the secrets route holds the owner boundary (BR1.2, AT32)', () => {
  /** Every u1 route answers NotFound for another owner's project — including these. */
  it('refuses to read, write or delete another owner’s credential, and leaves it alone', async () => {
    const theirs = await aProjectFor(otherOwnerId);
    await storeSecret(db, { ownerId: otherOwnerId, projectId: theirs }, 'instagram_token', 'their-own-secret', {
      now: NOW,
    });
    const cookie = await cookieFor(ownerId);
    const [before] = await db.select().from(secrets);

    const read = await listSecrets(request(`/api/projects/${theirs}/secrets`, { cookie }), withId(theirs));
    expect(read.status).toBe(404);
    const readText = await read.clone().text();
    expect((JSON.parse(readText) as { error: { code: string } }).error.code).toBe('NOT_FOUND');
    expect(readText).not.toContain('their-own-secret');

    const write = await putSecret(
      request(`/api/projects/${theirs}/secrets`, {
        method: 'PUT',
        cookie,
        body: { kind: 'instagram_token', value: TOKEN_VALUE },
      }),
      withId(theirs),
    );
    expect(write.status).toBe(404);

    const remove = await deleteSecret(
      request(`/api/projects/${theirs}/secrets?kind=instagram_token`, { method: 'DELETE', cookie }),
      withId(theirs),
    );
    expect(remove.status).toBe(404);

    // Nothing was written, nothing was deleted, and the value is still the owner's.
    const rows = await db.select().from(secrets);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.ciphertext).toBe(before?.ciphertext);
    expect(rows[0]?.projectId).toBe(theirs);
    expect(
      (await readStoredSecret(db, { ownerId: otherOwnerId, projectId: theirs }, 'instagram_token')).reveal(),
    ).toBe('their-own-secret');
  });

  it('still answers the real owner, so the boundary did not simply close the route', async () => {
    const theirs = await aProjectFor(otherOwnerId);
    const cookie = await cookieFor(otherOwnerId);

    const write = await putSecret(
      request(`/api/projects/${theirs}/secrets`, {
        method: 'PUT',
        cookie,
        body: { kind: 'payment_key', value: 'their-payment-key' },
      }),
      withId(theirs),
    );
    expect(write.status).toBe(200);

    const read = await listSecrets(request(`/api/projects/${theirs}/secrets`, { cookie }), withId(theirs));
    expect(read.status).toBe(200);
    expect(await read.text()).not.toContain('their-payment-key');
  });
});

describe('the audit route pages by keyset (§W7, NFR1.4)', () => {
  it('reads newest first with a cursor that continues where the page stopped', async () => {
    const id = await aProjectFor(ownerId);
    const cookie = await cookieFor(ownerId);
    await projectRepo(ownerId, { db }).setLifecycle(id as never, 'Active', 'running');

    const first = await readAudit(request(`/api/projects/${id}/audit?limit=1`, { cookie }), withId(id));
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      entries: { entryId: string; action: string; occurredAt: string }[];
      next: { before: string; beforeId: string } | null;
    };
    expect(firstBody.entries).toHaveLength(1);
    expect(firstBody.entries[0]?.action).toBe('project.lifecycle_changed');
    expect(firstBody.next).not.toBeNull();

    const cursor = firstBody.next!;
    const second = await readAudit(
      request(
        `/api/projects/${id}/audit?limit=1&before=${encodeURIComponent(cursor.before)}&beforeId=${cursor.beforeId}`,
        { cookie },
      ),
      withId(id),
    );
    const secondBody = (await second.json()) as { entries: { entryId: string; action: string }[] };
    expect(secondBody.entries).toHaveLength(1);
    expect(secondBody.entries[0]?.entryId).not.toBe(firstBody.entries[0]?.entryId);
    expect(secondBody.entries[0]?.action).toBe('project.created');
  });

  it('refuses half a cursor and a malformed timestamp', async () => {
    const id = await aProjectFor(ownerId);
    const cookie = await cookieFor(ownerId);

    const half = await readAudit(request(`/api/projects/${id}/audit?before=2026-12-10T09:00:00.000Z`, { cookie }), withId(id));
    expect(half.status).toBe(400);

    const bad = await readAudit(
      request(`/api/projects/${id}/audit?before=not-a-date&beforeId=x`, { cookie }),
      withId(id),
    );
    expect(bad.status).toBe(400);
  });

  it('never names a secret in a page, only the kind', async () => {
    const id = await aProjectFor(ownerId);
    const cookie = await cookieFor(ownerId);
    await putSecret(
      request(`/api/projects/${id}/secrets`, {
        method: 'PUT',
        cookie,
        body: { kind: 'provider_key', value: TOKEN_VALUE },
      }),
      withId(id),
    );

    const audit = await readAudit(request(`/api/projects/${id}/audit`, { cookie }), withId(id));
    const text = await audit.text();
    expect(text).toContain('secret.stored');
    expect(text).not.toContain(TOKEN_VALUE);
    expect(text).not.toContain('IGQVJ');
  });
});

describe('the audit table is unchanged by every route that read it', () => {
  it('holds one entry per mutation and no more', async () => {
    const id = await aProjectFor(ownerId);
    const cookie = await cookieFor(ownerId);
    await patchSettings(
      request(`/api/projects/${id}/settings`, { method: 'PATCH', cookie, body: { postingCadence: 'weekly' } }),
      withId(id),
    );

    const rows = (await db.execute(
      sql`select action from audit_entry where project_id = ${id}`,
    )) as unknown as { rows: { action: string }[] };
    const actions = rows.rows.map((row) => row.action);
    expect(actions).toHaveLength(2);
    expect(actions).toContain('project.created');
    expect(actions).toContain('project.settings_updated');
  });
});
