/**
 * Deterministic u2-runtime fixtures: one owner, two projects, cap setup and
 * provider configuration/evaluation helpers.
 *
 * Every test resets the money tables with `resetU2`, which uses the same
 * audit-trigger-aware truncate as the u1 fixtures (the audit table refuses
 * TRUNCATE by design) and leaves the database in one known empty state.
 */

import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';

import type { Db } from '../../src/db/client';
import { projects } from '../../src/foundation/db/schema';
import {
  capStates,
  qualityEvaluations,
  providerConfigs,
  type Capability,
} from '../../src/foundation/db/u2-schema';
import {
  DEFAULT_DAILY_LIMIT_MINOR,
  DEFAULT_PORTFOLIO_LIMIT_MINOR,
  istDayKey,
} from '../../src/foundation/ledger/ledger';
import { putSecret } from '../../src/foundation/secret/store';
import { clearU2Tables } from '../setup';
import { resetU1 } from './u1';

export const NOW = new Date('2026-12-10T09:00:00.000+05:30');
export const DAY_MS = 24 * 60 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;
export const MINUTE_MS = 60 * 1000;

export const OWNER_ID = '11111111-1111-4111-8111-111111111111';
export const PROJECT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const PROJECT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

export type U2Fixture = {
  ownerId: string;
  projectA: string;
  projectB: string;
};

export async function resetU2(db: Db): Promise<void> {
  await resetU1(db);
  await clearU2Tables(db);
}

async function insertProject(
  db: Db,
  projectId: string,
  ownerId: string,
  name: string,
): Promise<void> {
  await db.insert(projects).values({
    projectId,
    ownerId,
    name,
    niche: 'Personal finance for salaried Indians',
    businessModel: 'content',
    autonomyMode: 'Assisted',
    createdAt: NOW,
    updatedAt: NOW,
  });
}

export type SeedU2Options = {
  /** The fixture "today"; also selects the project cap row's IST day. */
  now?: Date;
  portfolioLimitMinor?: number;
  dailyLimitMinor?: number;
};

/**
 * Two clean projects owned by the fixed fixture owner, plus the portfolio cap
 * row and today's project-A daily cap row. `NOW` is the deterministic "today".
 */
export async function seedU2(db: Db, options: SeedU2Options = {}): Promise<U2Fixture> {
  await resetU2(db);
  await insertProject(db, PROJECT_A, OWNER_ID, 'Alpha');
  await insertProject(db, PROJECT_B, OWNER_ID, 'Beta');
  const today = options.now ?? NOW;
  await db.insert(capStates).values([
    {
      scope: 'portfolio',
      projectId: null,
      day: null,
      limitMinor: options.portfolioLimitMinor ?? DEFAULT_PORTFOLIO_LIMIT_MINOR,
    },
    {
      scope: 'project',
      projectId: PROJECT_A,
      day: istDayKey(today),
      limitMinor: options.dailyLimitMinor ?? DEFAULT_DAILY_LIMIT_MINOR,
    },
  ]);
  return { ownerId: OWNER_ID, projectA: PROJECT_A, projectB: PROJECT_B };
}

export function aProjectId(): string {
  return randomUUID();
}

export type ProviderEntryInput = {
  provider: string;
  model?: string;
  estimateMinor?: number;
  baseUrl?: string;
  supportsHardLimit?: boolean;
};

/** Upserts the ordered provider list for one project capability. */
export async function configureProvider(
  db: Db,
  projectId: string,
  capability: Capability,
  providers: Array<ProviderEntryInput | string>,
  taskTypes: string[] = [],
): Promise<void> {
  const values = providers.map((entry) =>
    typeof entry === 'string'
      ? { provider: entry, model: entry, estimateMinor: 0, supportsHardLimit: true }
      : {
          provider: entry.provider,
          model: entry.model ?? entry.provider,
          estimateMinor: entry.estimateMinor ?? 0,
          ...(entry.baseUrl === undefined ? {} : { baseUrl: entry.baseUrl }),
          supportsHardLimit: entry.supportsHardLimit ?? true,
        },
  );

  await db
    .insert(providerConfigs)
    .values({
      projectId,
      capability,
      providers: values,
      taskTypes,
    })
    .onConflictDoUpdate({
      target: [providerConfigs.projectId, providerConfigs.capability],
      set: { providers: values, taskTypes },
    });
}

export type EvaluationInput = {
  capability: Capability;
  provider: string;
  score: number;
  basis?: string;
  evaluatedAt?: Date;
  expiresAt?: Date;
};

/** Inserts one measured quality score; defaults to a fresh score evaluated yesterday. */
export async function evaluateProvider(db: Db, input: EvaluationInput): Promise<string> {
  const evaluatedAt = input.evaluatedAt ?? new Date(NOW.getTime() - DAY_MS);
  const expiresAt = input.expiresAt ?? new Date(evaluatedAt.getTime() + 30 * DAY_MS);
  const [row] = await db
    .insert(qualityEvaluations)
    .values({
      capability: input.capability,
      provider: input.provider,
      score: input.score,
      basis: input.basis ?? 'owner judged 10 sampled tasks',
      evaluatedAt,
      expiresAt,
    })
    .returning({ evaluationId: qualityEvaluations.evaluationId });
  if (!row) throw new Error('quality evaluation insert returned no row');
  return row.evaluationId;
}

/** Stores the project's provider_key through u1's SecretStore (audited). */
export async function putProviderKey(
  db: Db,
  projectId: string,
  value: string,
  ownerId: string = OWNER_ID,
): Promise<void> {
  await putSecret(db, { ownerId, projectId }, 'provider_key', value, { now: NOW });
}

/** Reads a single table row count for assertions. */
export async function countRows(db: Db, table: string): Promise<number> {
  const result = (await db.execute(sql.raw(`SELECT count(*)::int AS count FROM "${table}"`))) as unknown as {
    rows?: Array<{ count: number }>;
  };
  return result.rows?.[0]?.count ?? 0;
}

/** Assert helper for a cap row's values by id. */
export async function capRow(
  db: Db,
  capRowId: string,
): Promise<{ limitMinor: number; spentMinor: number; reservedMinor: number }> {
  const result = (await db.execute(
    sql`SELECT limit_minor, spent_minor, reserved_minor FROM cap_state WHERE cap_row_id = ${capRowId}`,
  )) as unknown as { rows?: Array<{ limit_minor: number; spent_minor: number; reserved_minor: number }> };
  const row = result.rows?.[0];
  if (!row) throw new Error(`cap row ${capRowId} not found`);
  return { limitMinor: row.limit_minor, spentMinor: row.spent_minor, reservedMinor: row.reserved_minor };
}

export { sql };
