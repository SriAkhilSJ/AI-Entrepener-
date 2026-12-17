/**
 * The project repository (C1, BR1.1–BR1.6, BR1.11, BR1.14).
 *
 * Every method is bound to one owner at construction and to one project at the
 * call: `list()` can only ever answer with that owner's projects (BR1.14), and
 * `get`/`updateSettings`/`setLifecycle` answer `null`/`NotFound` for a project of
 * another owner — never a row (AT32).
 *
 * The returned `Project` is always the composed C1 shape: the `lifecycle_state`
 * row is folded in, so no consumer has to know that two tables make one project.
 *
 * Three signature notes against the C1 sketch, all in the direction of the later
 * functional design:
 *
 * - `create(input)` takes no `ownerId` argument: the repository already holds the
 *   owner, and a per-call owner would be a second place to get it wrong.
 * - `updateSettings`/`setLifecycle` return the updated `Project` rather than
 *   `Project` / `void`, because entities.md says they do and the console then has
 *   the C1 shape without a second read (NFR1.3).
 * - Every mutation goes through `withAudit`, so it commits with exactly one audit
 *   entry or not at all (BR1.11).
 */

import { and, asc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

import { withAudit } from '../audit/unit-of-work';
import { appendAudit } from '../audit/writer';
import { getDb, transaction, type Db, type Tx } from '../db/client';
import {
  businessModelValue,
  autonomyModeValue,
  lifecycleStates,
  projectLifecycle,
  projectSettings,
  projects,
  type AutonomyMode,
  type BusinessModel,
  type LifecycleStateRow,
  type LifecycleStateValue,
  type ProjectRow,
} from '../db/schema';
import { scope, type ProjectId } from '../db/tenancy';
import { canTransition, IllegalTransition, requiresReason } from './lifecycle';
import { PLAIN_MESSAGES } from '../../shared/errors';

/** Re-exported so a consumer imports the branded id from the same module as the repo. */
export type { ProjectId };

/* -------------------------------------------------------------------------- *
 * The contract types (C1).
 * -------------------------------------------------------------------------- */

/** What every consumer of this unit sees. `createdAt` is ISO-8601 UTC. */
export type Project = {
  projectId: ProjectId;
  name: string;
  niche: string;
  businessModel: BusinessModel;
  autonomyMode: AutonomyMode;
  lifecycle: LifecycleStateValue;
  lifecycleReason: string;
  createdAt: string;
};

export type CreateProjectInput = {
  name: string;
  niche: string;
  businessModel: BusinessModel;
  autonomyMode?: AutonomyMode;
};

export type ProjectSettingsPatch = {
  postingCadence?: string;
  approvalSlaHours?: number;
  /** BR1.6: an update, never a rewrite — the previous value is recorded. */
  businessModel?: BusinessModel;
};

export type LifecycleTransitionHook = (
  tx: Tx,
  transition: { from: LifecycleStateValue; to: LifecycleStateValue },
) => Promise<void>;

export type SetLifecycleOptions = {
  /**
   * Optional side effects that must commit or roll back with the lifecycle
   * transition itself (for example U4 pause/resume holds and invalidations).
   */
  onTransition?: LifecycleTransitionHook;
};

export interface ProjectRepo {
  get(projectId: ProjectId): Promise<Project | null>;
  list(): Promise<Project[]>;
  create(input: CreateProjectInput): Promise<Project>;
  updateSettings(projectId: ProjectId, patch: ProjectSettingsPatch): Promise<Project>;
  setLifecycle(
    projectId: ProjectId,
    state: LifecycleStateValue,
    reason: string,
    options?: SetLifecycleOptions,
  ): Promise<Project>;
}

export type ProjectRepoOptions = { db?: Db; now?: () => Date };

/* -------------------------------------------------------------------------- *
 * Refusals. Each carries its code, and a message the owner can read.
 * -------------------------------------------------------------------------- */

/** C1's `NOT_FOUND`: the project is not this owner's, or is not there at all. */
export class ProjectNotFound extends Error {
  readonly code = 'NOT_FOUND' as const;
  readonly retryable = false;
  readonly projectId: string;

  constructor(projectId: string) {
    super(PLAIN_MESSAGES.NOT_FOUND);
    this.name = 'ProjectNotFound';
    this.projectId = projectId;
  }
}

/** BR1.3: a refused field, named. */
export class InvalidProjectInput extends Error {
  readonly code = 'INVALID_INPUT' as const;
  readonly retryable = false;
  readonly field: string;

  constructor(field: string, detail: string) {
    super(`${PLAIN_MESSAGES.INVALID_INPUT} (${field}: ${detail})`);
    this.name = 'InvalidProjectInput';
    this.field = field;
  }
}

/* -------------------------------------------------------------------------- *
 * The boundary schemas, built from the enum the database enforces so the two
 * cannot drift. `.strict()` refuses an unknown field rather than dropping it.
 * -------------------------------------------------------------------------- */

export const businessModelSchema = z.enum(businessModelValue.enumValues);
export const autonomyModeSchema = z.enum(autonomyModeValue.enumValues);
export const lifecycleStateSchema = z.enum(projectLifecycle.enumValues);

export const createProjectSchema = z
  .object({
    name: z.string().trim().min(1, 'a project needs a name').max(80, 'must be 80 characters or fewer'),
    niche: z.string().trim().min(1, 'a project needs a niche').max(200, 'must be 200 characters or fewer'),
    businessModel: businessModelSchema,
    autonomyMode: autonomyModeSchema.optional(),
  })
  .strict();

export const projectSettingsPatchSchema = z
  .object({
    postingCadence: z.string().trim().min(1, 'must not be blank').optional(),
    approvalSlaHours: z.number().int().min(1).max(168).optional(),
    businessModel: businessModelSchema.optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'needs at least one setting',
  });

function parseWith<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const field = issue && issue.path.length > 0 ? issue.path.join('.') : 'input';
  throw new InvalidProjectInput(field, issue?.message ?? 'is not valid');
}

/* -------------------------------------------------------------------------- *
 * Composition — two rows, one Project.
 * -------------------------------------------------------------------------- */

function compose(row: ProjectRow, state: LifecycleStateRow | undefined): Project {
  return {
    projectId: row.projectId as ProjectId,
    name: row.name,
    niche: row.niche,
    businessModel: row.businessModel,
    autonomyMode: row.autonomyMode,
    lifecycle: state?.state ?? 'Not Started',
    lifecycleReason: state?.reason ?? '',
    createdAt: row.createdAt.toISOString(),
  };
}

const DEFAULT_CADENCE = 'daily';
const DEFAULT_SLA_HOURS = 24;

/**
 * Confirms the project is this owner's, and returns its scoped id — or throws
 * `ProjectNotFound`.
 *
 * This is the boundary `ProjectRepo.get` draws, made reusable: anything else that
 * takes a `projectId` from a caller (a store, a route, a future unit) calls this
 * first, so "is this project mine?" has one implementation instead of one per
 * module. A missing or malformed id is `MissingProjectScope`, before any query.
 */
export async function requireOwnedProject(
  db: Db,
  ownerId: string,
  projectId: string,
): Promise<ProjectId> {
  if (typeof ownerId !== 'string' || ownerId.trim() === '') {
    throw new InvalidProjectInput('ownerId', 'an owner is required');
  }
  const guard = scope(projectId);
  const [row] = await db
    .select({ projectId: projects.projectId })
    .from(projects)
    .where(and(eq(projects.projectId, guard.projectId), eq(projects.ownerId, ownerId.trim())))
    .limit(1);
  if (!row) throw new ProjectNotFound(guard.projectId);
  return guard.projectId;
}

/* -------------------------------------------------------------------------- *
 * The repository.
 * -------------------------------------------------------------------------- */

/**
 * Builds the repository for one owner.
 *
 * `options.now` is the clock seam: a test (or a replayed import) supplies the
 * time, so no assertion depends on the wall clock.
 */
/* -------------------------------------------------------------------------- *
 * Additive C1 typed port: apply an owner-approved niche change (contract
 * addendum recorded before U7 code generation). U1 owns the project write and
 * the `project.niche_changed` audit entry; U7 never writes `project` directly.
 * -------------------------------------------------------------------------- */

export type ApprovedNicheChangeInput = {
  niche: string;
  planChangeId: string;
  approvalId: string;
  contentHash: string;
};

export type ApprovedNicheChangeResult = {
  projectId: string;
  previousNiche: string;
  niche: string;
  changed: boolean;
  changedAt: string;
};

export async function applyApprovedNicheChange(
  db: Db,
  ownerId: string,
  rawProjectId: string,
  input: ApprovedNicheChangeInput,
  options: { now?: () => Date } = {},
): Promise<ApprovedNicheChangeResult> {
  const guard = scope(rawProjectId);
  if (typeof ownerId !== 'string' || ownerId.trim() === '') {
    throw new ProjectNotFound(guard.projectId);
  }
  const owner = ownerId.trim();
  if (typeof input.niche !== 'string' || input.niche.trim().length < 1) {
    throw new InvalidProjectInput('niche', 'a niche needs 1 to 200 characters');
  }
  const niche = input.niche.trim();
  if (niche.length > 200) {
    throw new InvalidProjectInput('niche', 'must be 200 characters or fewer');
  }
  const clean = (value: unknown, field: string): string => {
    if (typeof value !== 'string' || value.trim() === '') {
      throw new InvalidProjectInput(field, 'must not be blank');
    }
    return value.trim();
  };
  const planChangeId = clean(input.planChangeId, 'planChangeId');
  const approvalId = clean(input.approvalId, 'approvalId');
  const contentHash = clean(input.contentHash, 'contentHash');
  const now = options.now ?? (() => new Date());

  return transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(projects)
      .where(and(eq(projects.projectId, guard.projectId), eq(projects.ownerId, owner)))
      .limit(1);
    if (!row) throw new ProjectNotFound(guard.projectId);
    if (row.niche === niche) {
      return {
        projectId: guard.projectId,
        previousNiche: row.niche,
        niche,
        changed: false,
        changedAt: row.updatedAt.toISOString(),
      };
    }
    const at = now();
    const [updated] = await tx
      .update(projects)
      .set({ niche, updatedAt: at })
      .where(and(eq(projects.projectId, guard.projectId), eq(projects.ownerId, owner)))
      .returning();
    if (!updated) throw new Error('the project niche update wrote no row');
    await appendAudit(tx, {
      projectId: guard.projectId,
      actor: 'owner',
      action: 'project.niche_changed',
      subjectKind: 'project',
      subjectId: guard.projectId,
      details: { from: row.niche, to: niche, planChangeId, approvalId, contentHash },
      occurredAt: at,
    });
    return {
      projectId: guard.projectId,
      previousNiche: row.niche,
      niche,
      changed: true,
      changedAt: at.toISOString(),
    };
  }, db);
}

/* -------------------------------------------------------------------------- *
 * Additive U8 Console port: change a project's autonomy mode (audited).
 * Owned by U1: updates only `project` and appends `project.autonomy_mode_changed`
 * in the same transaction only when the value actually changes.
 * -------------------------------------------------------------------------- */

export async function setAutonomyMode(
  db: Db,
  ownerId: string,
  rawProjectId: string,
  mode: string,
  options: { now?: () => Date } = {},
): Promise<Project> {
  const guard = scope(rawProjectId);
  const parsedMode = parseWith(autonomyModeSchema, mode);
  if (typeof ownerId !== 'string' || ownerId.trim() === '') {
    throw new ProjectNotFound(guard.projectId);
  }
  const owner = ownerId.trim();
  const now = options.now ?? (() => new Date());

  return transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(projects)
      .where(and(eq(projects.projectId, guard.projectId), eq(projects.ownerId, owner)))
      .limit(1);
    if (!row) throw new ProjectNotFound(guard.projectId);
    const [state] = await tx
      .select()
      .from(lifecycleStates)
      .where(guard.where(lifecycleStates))
      .limit(1);
    if (row.autonomyMode === parsedMode) {
      return compose(row, state);
    }
    const at = now();
    const [updated] = await tx
      .update(projects)
      .set({ autonomyMode: parsedMode, updatedAt: at })
      .where(and(eq(projects.projectId, guard.projectId), eq(projects.ownerId, owner)))
      .returning();
    if (!updated) throw new Error('the project autonomy update wrote no row');
    await appendAudit(tx, {
      projectId: guard.projectId,
      actor: 'owner',
      action: 'project.autonomy_mode_changed',
      subjectKind: 'project',
      subjectId: guard.projectId,
      details: { from: row.autonomyMode, to: parsedMode },
      occurredAt: at,
    });
    return compose(updated, state);
  }, db);
}

export function projectRepo(ownerId: string, options: ProjectRepoOptions = {}): ProjectRepo {
  const db = options.db ?? getDb();
  const now = options.now ?? (() => new Date());
  if (typeof ownerId !== 'string' || ownerId.trim() === '') {
    throw new InvalidProjectInput('ownerId', 'a project needs an owner');
  }
  const owner = ownerId.trim();

  /** The owner-scoped read: a project of another owner is not a project here. */
  async function ownedRow(tx: Db, projectId: ProjectId): Promise<ProjectRow> {
    const [row] = await tx
      .select()
      .from(projects)
      .where(and(eq(projects.projectId, projectId), eq(projects.ownerId, owner)))
      .limit(1);
    if (!row) throw new ProjectNotFound(projectId);
    return row;
  }

  return {
    async get(rawProjectId) {
      const guard = scope(rawProjectId);
      const [row] = await db
        .select()
        .from(projects)
        .where(and(eq(projects.projectId, guard.projectId), eq(projects.ownerId, owner)))
        .limit(1);
      if (!row) return null;
      const [state] = await db
        .select()
        .from(lifecycleStates)
        .where(guard.where(lifecycleStates))
        .limit(1);
      return compose(row, state);
    },

    async list() {
      const rows = await db
        .select()
        .from(projects)
        .where(eq(projects.ownerId, owner))
        .orderBy(asc(projects.createdAt));
      if (rows.length === 0) return [];
      // One batched read rather than one per project (NFR1.2).
      const states = await db
        .select()
        .from(lifecycleStates)
        .where(inArray(lifecycleStates.projectId, rows.map((row) => row.projectId)));
      const byProject = new Map(states.map((state) => [state.projectId, state]));
      return rows.map((row) => compose(row, byProject.get(row.projectId)));
    },

    async create(input) {
      const clean = parseWith(createProjectSchema, input);
      const projectId = randomUUID();
      const at = now();

      return withAudit(db, async (tx, audit) => {
        const [row] = await tx
          .insert(projects)
          .values({
            projectId,
            ownerId: owner,
            name: clean.name,
            niche: clean.niche,
            businessModel: clean.businessModel,
            autonomyMode: clean.autonomyMode ?? 'Assisted',
            createdAt: at,
            updatedAt: at,
          })
          .returning();
        if (!row) throw new Error('the project insert wrote no row');

        // A project is never created without its settings and its starting state,
        // so no later read has to cope with a half-made project.
        await tx
          .insert(projectSettings)
          .values({ projectId, postingCadence: DEFAULT_CADENCE, approvalSlaHours: DEFAULT_SLA_HOURS, updatedAt: at });

        // W2 §3: a new project starts at `Initializing`, with its settings row
        // and its state written in the same transaction as the project itself.
        const [state] = await tx
          .insert(lifecycleStates)
          .values({ projectId, state: 'Initializing', reason: '', changedAt: at })
          .returning();

        await audit({
          projectId: row.projectId as ProjectId,
          actor: 'owner',
          action: 'project.created',
          subjectKind: 'project',
          subjectId: row.projectId,
          details: {
            name: row.name,
            businessModel: row.businessModel,
            autonomyMode: row.autonomyMode,
          },
          occurredAt: at,
        });

        return compose(row, state);
      });
    },

    async updateSettings(rawProjectId, patch) {
      const guard = scope(rawProjectId);
      const clean = parseWith(projectSettingsPatchSchema, patch);

      return withAudit(db, async (tx, audit) => {
        const projectRow = await ownedRow(tx, guard.projectId);
        const at = now();

        const changed: string[] = [];
        let current = projectRow;
        let modelChange: { from: BusinessModel; to: BusinessModel } | undefined;

        if (clean.businessModel !== undefined && clean.businessModel !== projectRow.businessModel) {
          modelChange = { from: projectRow.businessModel, to: clean.businessModel };
          changed.push('businessModel');
          const [row] = await tx
            .update(projects)
            .set({ businessModel: clean.businessModel, updatedAt: at })
            .where(guard.where(projects))
            .returning();
          if (row) current = row;
        }

        // The row as it stands *inside* this transaction, so the entry names what
        // actually moved rather than what the request carried.
        const [settingsRow] = await tx
          .select()
          .from(projectSettings)
          .where(guard.where(projectSettings))
          .limit(1);

        const update: Record<string, unknown> = { updatedAt: at };
        if (clean.postingCadence !== undefined && clean.postingCadence !== settingsRow?.postingCadence) {
          update['postingCadence'] = clean.postingCadence;
          changed.push('postingCadence');
        }
        if (clean.approvalSlaHours !== undefined && clean.approvalSlaHours !== settingsRow?.approvalSlaHours) {
          update['approvalSlaHours'] = clean.approvalSlaHours;
          changed.push('approvalSlaHours');
        }

        // Upsert: a missing settings row is created with the defaults plus this
        // patch, which is the "created on first read or write" constraint. When the
        // request moved nothing, the existing row is left exactly as it is — the one
        // audit entry below records the request, not a change that did not happen.
        const statement = tx.insert(projectSettings).values({
          projectId: guard.projectId,
          postingCadence: clean.postingCadence ?? DEFAULT_CADENCE,
          approvalSlaHours: clean.approvalSlaHours ?? DEFAULT_SLA_HOURS,
          updatedAt: at,
        });
        if (changed.length === 0) {
          await statement.onConflictDoNothing({ target: projectSettings.projectId });
        } else {
          await statement.onConflictDoUpdate({ target: projectSettings.projectId, set: update });
        }

        const [state] = await tx
          .select()
          .from(lifecycleStates)
          .where(guard.where(lifecycleStates))
          .limit(1);

        await audit({
          projectId: guard.projectId,
          actor: 'owner',
          action: 'project.settings_updated',
          subjectKind: 'project',
          subjectId: guard.projectId,
          details: {
            changed,
            ...(modelChange ? { businessModel: modelChange } : {}),
          },
          occurredAt: at,
        });

        return compose(current, state);
      });
    },

    async setLifecycle(rawProjectId, state, reason, options = {}) {
      const guard = scope(rawProjectId);
      parseWith(lifecycleStateSchema, state);
      const cleanReason = typeof reason === 'string' ? reason.trim() : '';
      if (cleanReason.length > 280) {
        throw new InvalidProjectInput('reason', 'must be 280 characters or fewer');
      }
      if (requiresReason(state) && cleanReason === '') {
        throw new InvalidProjectInput('reason', 'a move to Error needs a reason');
      }

      /**
       * The move is checked inside the transaction, so two moves cannot both read
       * the same "before" and each believe they are allowed. A refusal leaves the
       * transaction with its result unchanged — the state row is not touched — and
       * the refusal entry is appended afterwards, in its own statement. It has to
       * be afterwards: a throw inside the transaction would roll the entry back
       * with it, and `W4` §3 requires the refusal to be recorded.
       */
      const outcome = await transaction(async (tx) => {
        const projectRow = await ownedRow(tx, guard.projectId);
        const [previous] = await tx
          .select()
          .from(lifecycleStates)
          .where(guard.where(lifecycleStates))
          .limit(1);
        const from = previous?.state ?? 'Not Started';
        const at = now();

        if (!canTransition(from, state)) {
          return { project: null, refusedFrom: from };
        }

        const [next] = await tx
          .insert(lifecycleStates)
          .values({ projectId: guard.projectId, state, reason: cleanReason, changedAt: at })
          .onConflictDoUpdate({
            target: lifecycleStates.projectId,
            set: { state, reason: cleanReason, changedAt: at },
          })
          .returning();

        await appendAudit(tx, {
          projectId: guard.projectId,
          actor: 'owner',
          action: 'project.lifecycle_changed',
          subjectKind: 'project',
          subjectId: guard.projectId,
          details: { from, to: state, reason: cleanReason },
          occurredAt: at,
        });

        if (options.onTransition !== undefined) {
          await options.onTransition(tx, { from, to: state });
        }

        return { project: compose(projectRow, next), refusedFrom: null };
      }, db);

      if (outcome.refusedFrom !== null) {
        await appendAudit(db, {
          projectId: guard.projectId,
          actor: 'owner',
          action: 'project.lifecycle_refused',
          subjectKind: 'project',
          subjectId: guard.projectId,
          details: { from: outcome.refusedFrom, to: state, reason: cleanReason },
          occurredAt: now(),
        });
        throw new IllegalTransition(outcome.refusedFrom, state);
      }

      return outcome.project;
    },
  };
}

/** Read-only U1 port used by U7 runtime to resolve a project owner without raw table access. */
export async function findProjectOwnerId(db: Db, rawProjectId: string): Promise<string | null> {
  const guard = scope(rawProjectId);
  const [row] = await db
    .select({ ownerId: projects.ownerId })
    .from(projects)
    .where(and(eq(projects.projectId, guard.projectId)))
    .limit(1);
  return row ? String(row.ownerId) : null;
}

export type LearningTickProject = {
  projectId: string;
  ownerId: string;
  autonomyMode: AutonomyMode;
};

/**
 * Read-only U1 port for the U7 learning tick: Active Assisted/Autonomous
 * projects ordered by creation, optionally excluding projects already analysed
 * for the current week, plus the total eligible count for bounded deferred
 * reporting. U7 never queries U1 tables directly.
 */
export async function listLearningTickProjects(
  db: Db,
  options: { excludeProjectIds?: string[]; limit?: number } = {},
): Promise<{ projects: LearningTickProject[]; totalEligible: number }> {
  const exclude = (options.excludeProjectIds ?? []).filter(
    (id) => typeof id === 'string' && id.trim() !== '',
  );
  const limit = Math.min(1000, Math.max(1, Math.trunc(options.limit ?? 20)));
  const filter =
    exclude.length > 0
      ? and(
          eq(lifecycleStates.state, 'Active'),
          inArray(projects.autonomyMode, ['Assisted', 'Autonomous']),
          notInArray(projects.projectId, exclude),
        )
      : and(
          eq(lifecycleStates.state, 'Active'),
          inArray(projects.autonomyMode, ['Assisted', 'Autonomous']),
        );
  const rows = await db
    .select({
      projectId: projects.projectId,
      ownerId: projects.ownerId,
      autonomyMode: projects.autonomyMode,
    })
    .from(projects)
    .innerJoin(lifecycleStates, eq(lifecycleStates.projectId, projects.projectId))
    .where(filter)
    .orderBy(asc(projects.createdAt), asc(projects.projectId))
    .limit(limit);
  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(projects)
    .innerJoin(lifecycleStates, eq(lifecycleStates.projectId, projects.projectId))
    .where(filter);
  return {
    projects: rows.map((row) => ({
      projectId: String(row.projectId),
      ownerId: String(row.ownerId),
      autonomyMode: row.autonomyMode as AutonomyMode,
    })),
    totalEligible: Number(countRow?.count ?? 0),
  };
}
