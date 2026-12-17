/**
 * Step 12 — `npm run ops -- status` (plan Step 11).
 *
 * The script is driven directly, through its own database seam, against the
 * in-process Postgres the rest of the suite uses — so this tests the real renderer
 * and the real SQL, not a stand-in.
 *
 * Three claims: it prints the seeded projects and their audit, it prints no secret,
 * and it refuses to guess when there is no database.
 */

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { seedU1 } from '../../src/db/seed-u1';
import { putSecret } from '../../src/foundation/secret/store';
import { runStatus, statusReport } from '../../scripts/ops.mjs';
import { NOW, resetU1 } from '../fixtures/u1';

const KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const SOURCE = { DATA_KEY_V1: KEY };
const TOKEN_VALUE = 'IGQVJYb-ops-token-value-0123456789';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  await resetU1(db);
});

/** The seam: raw SQL against the same handle the app uses. */
function createQuery() {
  return {
    query: async (text: string) =>
      (await db.execute(sql.raw(text))) as unknown as { rows: Record<string, unknown>[] },
    close: async () => undefined,
  };
}

function collect(): { write: (line: string) => void; writeErr: (line: string) => void; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, write: (line) => out.push(line), writeErr: (line) => err.push(line) };
}

describe('the status report', () => {
  it('prints each seeded project with its lifecycle, its connection and its audit', async () => {
    const seeded = await seedU1(db, NOW);
    expect(seeded.projectIds).toHaveLength(3);

    const sink = collect();
    const code = await runStatus({
      argv: ['status'],
      env: { DATABASE_URL: 'postgres://unused@localhost:5432/unused' },
      createQuery,
      write: sink.write,
      writeErr: sink.writeErr,
      now: NOW,
    });

    expect(code).toBe(0);
    expect(sink.err).toHaveLength(0);

    const text = sink.out.join('\n');
    expect(text).toContain('u1-foundation status');
    expect(text).toContain('3 projects');
    expect(text).toContain('Niche Notes');
    expect(text).toContain('Desk Kit');
    expect(text).toContain('Prompt Pantry');
    expect(text).toContain('lifecycle: Initializing');
    expect(text).toContain('instagram: Connected (@niche.notes)');
    expect(text).toContain('project.created');
    expect(text).toContain('connection.connected');
    // Projects with no connection say so rather than showing a blank.
    expect(text).toContain('instagram: not connected');
  });

  it('says there are no projects instead of printing an empty report', async () => {
    const sink = collect();
    const code = await runStatus({ argv: [], env: { DATABASE_URL: 'postgres://x' }, createQuery, write: sink.write, writeErr: sink.writeErr, now: NOW });

    expect(code).toBe(0);
    expect(sink.out.join('\n')).toContain('No projects yet.');
  });

  it('prints at most 20 audit entries per project, newest first', async () => {
    const seeded = await seedU1(db, NOW);
    const report = await statusReport({ query: createQuery().query, now: NOW });
    expect(report.projects.every((project) => project.audit.length <= 20)).toBe(true);

    const first = report.projects.find((project) => project.projectId === seeded.connectedProjectId);
    expect(first?.audit.length).toBeGreaterThan(1);
    const times = first?.audit.map((entry) => Date.parse(entry.occurredAt)) ?? [];
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it('prints no secret — not the value and not the ciphertext (BR1.8)', async () => {
    const seeded = await seedU1(db, NOW);
    const projectId = seeded.projectIds[0]!;
    await putSecret(db, { ownerId: seeded.ownerId, projectId }, 'instagram_token', TOKEN_VALUE, { source: SOURCE, now: NOW });
    await putSecret(db, { ownerId: seeded.ownerId, projectId }, 'payment_key', 'rzp-secret-value', { source: SOURCE, now: NOW });

    const sink = collect();
    await runStatus({ argv: ['status'], env: { DATABASE_URL: 'postgres://x' }, createQuery, write: sink.write, writeErr: sink.writeErr, now: NOW });

    const text = sink.out.join('\n');
    expect(text).not.toContain(TOKEN_VALUE);
    expect(text).not.toContain('rzp-secret-value');
    expect(text).not.toContain('IGQVJ');
    expect(text).not.toContain('ciphertext');
  });

  it('changes nothing: the store is identical after a read', async () => {
    await seedU1(db, NOW);
    const before = (await db.execute(sql`select count(*)::int as n from audit_entry`)) as unknown as {
      rows: { n: number }[];
    };

    const sink = collect();
    await runStatus({ argv: ['status'], env: { DATABASE_URL: 'postgres://x' }, createQuery, write: sink.write, writeErr: sink.writeErr, now: NOW });

    const after = (await db.execute(sql`select count(*)::int as n from audit_entry`)) as unknown as {
      rows: { n: number }[];
    };
    expect(after.rows[0]?.n).toBe(before.rows[0]?.n);
  });
});

describe('refusing to guess', () => {
  it('refuses without a database, and says so', async () => {
    const sink = collect();
    const code = await runStatus({ argv: ['status'], env: {}, write: sink.write, writeErr: sink.writeErr });

    expect(code).toBe(1);
    expect(sink.out).toHaveLength(0);
    expect(sink.err.join('\n')).toContain('no database is configured');
    expect(sink.err.join('\n')).toContain('DATABASE_URL');
  });

  it('refuses an unknown verb with the usage line', async () => {
    const sink = collect();
    const code = await runStatus({ argv: ['export'], env: { DATABASE_URL: 'postgres://x' }, createQuery, write: sink.write, writeErr: sink.writeErr });

    expect(code).toBe(2);
    expect(sink.err.join('\n')).toBe('usage: npm run ops -- status');
  });

  it('refuses when the database will not open, or will not answer', async () => {
    const unopenable = collect();
    const first = await runStatus({
      argv: ['status'],
      env: { DATABASE_URL: 'postgres://x' },
      createQuery: () => Promise.reject(new Error('connection refused')),
      write: unopenable.write,
      writeErr: unopenable.writeErr,
    });
    expect(first).toBe(1);
    expect(unopenable.err.join('\n')).toContain('could not be opened');

    const unreadable = collect();
    const second = await runStatus({
      argv: ['status'],
      env: { DATABASE_URL: 'postgres://x' },
      createQuery: () => ({
        query: () => Promise.reject(new Error('relation "project" does not exist')),
        close: async () => undefined,
      }),
      write: unreadable.write,
      writeErr: unreadable.writeErr,
    });
    expect(second).toBe(1);
    expect(unreadable.err.join('\n')).toContain('could not be read');
  });
});
