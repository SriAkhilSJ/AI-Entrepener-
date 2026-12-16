/**
 * The records u1-foundation owns (functional-design/entities.md).
 *
 * Seven tables, one tenancy root: every record except the owner's session hangs
 * off `project.project_id`. Nothing in this module reads another unit's table,
 * and no other unit is meant to read these directly — the contract is C1/C2/C3.
 *
 * ## Two names differ from the entity names, on purpose
 *
 * This database already carries a retired implementation, and two of that
 * implementation's tables are called `session` and `activity_entry` with a
 * different identity (a browser session with no owner, an activity line with no
 * project and no subject). A table name is a global identifier in Postgres, so
 * the u1 records take distinct names: **`owner_session`** and **`audit_entry`**.
 *
 * Overloading the existing tables was the alternative and it is worse: their
 * `project_id`, `subject_kind` and `subject_id` would have to be nullable to
 * admit the older rows, and a nullable subject is exactly the hole BR1.11 closes
 * ("every mutation appends exactly one entry, naming its subject"). Two new
 * tables cost one line of explanation; one nullable invariant costs the rule.
 *
 * ## What the database enforces, so no code path can undo it
 *
 * - BR1.9 one Instagram account, one project: unique `provider_account_id`.
 * - BR1.7 one credential per kind per project: unique `(project_id, kind)`.
 * - BR1.11 audit entries are write-once: a trigger refuses UPDATE and DELETE.
 * - BR1.3 a project's name and niche are non-blank after trim.
 * - BR1.4 an `Error` state carries a reason.
 * - BR1.5 `Paused` never deletes anything: nothing here cascades from a pause,
 *   and no table has a delete path from `project` except settings, state,
 *   secrets and the connection — never an audit entry.
 */

import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/* -------------------------------------------------------------------------- *
 * The frozen vocabularies (FR1.3, FR1.4, FR12, FR13). No synonym is accepted
 * anywhere: the enum is the list.
 * -------------------------------------------------------------------------- */

export const businessModelValue = pgEnum('business_model', [
  'affiliate',
  'own_product',
  'content',
  'both',
]);

export const autonomyModeValue = pgEnum('autonomy_mode', ['Advisory', 'Assisted', 'Autonomous']);

/** C1's `LifecycleState`, exactly — including the states with a space in them. */
export const projectLifecycle = pgEnum('project_lifecycle', [
  'Not Started',
  'Initializing',
  'Active',
  'Working',
  'Waiting for Approval',
  'Waiting for Trigger',
  'Paused',
  'Error',
]);

export const secretKindValue = pgEnum('secret_kind', [
  'instagram_token',
  'payment_key',
  'provider_key',
]);

export const connectionStateValue = pgEnum('connection_state', [
  'Disconnected',
  'Connected',
  'Revoked',
  'Error',
]);

/** C2's three actors. `worker` is the scheduler, never a person. */
export const auditActorValue = pgEnum('audit_actor', ['owner', 'system', 'worker']);

/* -------------------------------------------------------------------------- *
 * Project — the tenancy root.
 * -------------------------------------------------------------------------- */

/**
 * The business the owner runs. `owner_id` points at the one owner row in the
 * AccessGate's `account` table; it is not a foreign key because that table
 * belongs to the install step, and u1 must be restorable into a store where the
 * credential row is written first (recovery import order, NFR1.5).
 */
export const projects = pgTable(
  'project',
  {
    projectId: uuid('project_id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull(),
    name: text('name').notNull(),
    niche: text('niche').notNull(),
    /** Fixed at creation; a later change is a settings update that keeps history (BR1.6). */
    businessModel: businessModelValue('business_model').notNull(),
    autonomyMode: autonomyModeValue('autonomy_mode').notNull().default('Assisted'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('project_owner_created_idx').on(table.ownerId, table.createdAt),
    check('project_name_check', sql`length(btrim(${table.name})) between 1 and 80`),
    check('project_niche_check', sql`length(btrim(${table.niche})) between 1 and 200`),
  ],
);

/**
 * The switches the console edits. One row per project; a missing row is created
 * with defaults by the first read or write (entities.md constraint).
 */
export const projectSettings = pgTable(
  'project_settings',
  {
    projectId: uuid('project_id')
      .primaryKey()
      .references(() => projects.projectId, { onDelete: 'cascade' }),
    postingCadence: text('posting_cadence').notNull().default('daily'),
    approvalSlaHours: integer('approval_sla_hours').notNull().default(24),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (table) => [check('project_settings_sla_check', sql`${table.approvalSlaHours} between 1 and 168`)],
);

/**
 * Where the project is in its life. One row per project; `ProjectRepo` composes
 * it into the C1 shape so consumers never see this table.
 *
 * The transition table (BR1.4) is code, not a constraint: which move is allowed
 * depends on which move came before it, and that is a rule about history rather
 * than a property of a row.
 */
export const lifecycleStates = pgTable(
  'lifecycle_state',
  {
    projectId: uuid('project_id')
      .primaryKey()
      .references(() => projects.projectId, { onDelete: 'cascade' }),
    state: projectLifecycle('state').notNull().default('Not Started'),
    reason: text('reason').notNull().default(''),
    changedAt: ts('changed_at').notNull().defaultNow(),
  },
  (table) => [
    check('lifecycle_state_reason_length_check', sql`length(${table.reason}) <= 280`),
    check(
      'lifecycle_state_error_needs_reason_check',
      sql`${table.state} <> 'Error' OR length(btrim(${table.reason})) > 0`,
    ),
  ],
);

/* -------------------------------------------------------------------------- *
 * Session — the owner's, not a browser's.
 * -------------------------------------------------------------------------- */

/**
 * An authenticated owner session. Named `owner_session` because the retired
 * AccessGate already owns a `session` table of a different shape (see the module
 * comment). Expiry and revocation are server-side facts: the row is the truth,
 * the cookie only carries the id (S4).
 */
export const ownerSessions = pgTable(
  'owner_session',
  {
    sessionId: text('session_id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    issuedAt: ts('issued_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
  },
  (table) => [
    index('owner_session_expires_at_idx').on(table.expiresAt),
    check('owner_session_expiry_after_issue_check', sql`${table.expiresAt} > ${table.issuedAt}`),
  ],
);

/* -------------------------------------------------------------------------- *
 * Secret and InstagramConnection — deliberately two records.
 * -------------------------------------------------------------------------- */

/**
 * A project-scoped credential, encrypted at rest (BR1.7, BR1.8).
 *
 * `ciphertext` holds the AES-256-GCM envelope (iv | auth tag | ciphertext) as
 * base64 text — the entity calls it binary, and base64 is that binary in the one
 * encoding both engines here carry identically. `key_version` names which key
 * encrypted it, so a rotation can re-wrap without guessing.
 *
 * No column here can ever be read into a response: nothing in this unit selects
 * it outside `SecretStore.get`, which decrypts in memory for one call and never
 * returns a row.
 */
export const secrets = pgTable(
  'secret',
  {
    secretId: uuid('secret_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.projectId, { onDelete: 'cascade' }),
    kind: secretKindValue('kind').notNull(),
    ciphertext: text('ciphertext').notNull(),
    keyVersion: integer('key_version').notNull(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('secret_project_kind_unique').on(table.projectId, table.kind),
    check('secret_key_version_check', sql`${table.keyVersion} >= 1`),
  ],
);

/**
 * The binding between one project and one Instagram account (BR1.9).
 *
 * The primary key is `project_id`, which is the "one connection row per project"
 * constraint; `provider_account_id` is globally unique, which is the "one project
 * per account" constraint. Both live in the database, so no two code paths can
 * race into a second binding.
 *
 * `Connected` requires `connected_at`: a connection that claims to be live but
 * was never established would let BR1.10 wave a publish through.
 */
export const instagramConnections = pgTable(
  'instagram_connection',
  {
    projectId: uuid('project_id')
      .primaryKey()
      .references(() => projects.projectId, { onDelete: 'cascade' }),
    providerAccountId: text('provider_account_id').notNull(),
    username: text('username').notNull(),
    state: connectionStateValue('state').notNull().default('Disconnected'),
    connectedAt: ts('connected_at'),
    lastCheckedAt: ts('last_checked_at'),
  },
  (table) => [
    uniqueIndex('instagram_connection_provider_account_unique').on(table.providerAccountId),
    check('instagram_connection_username_check', sql`length(btrim(${table.username})) > 0`),
    check(
      'instagram_connection_connected_needs_time_check',
      sql`${table.state} <> 'Connected' OR ${table.connectedAt} IS NOT NULL`,
    ),
  ],
);

/* -------------------------------------------------------------------------- *
 * AuditEntry — write-once.
 * -------------------------------------------------------------------------- */

/**
 * One append-only audit record (C2, BR1.11). Never updated, never deleted —
 * enforced by the `audit_entry_write_once` trigger in the migration, not by
 * convention. `occurred_at` is the caller's clock, so a replayed import keeps the
 * original time rather than the restore time.
 *
 * `project_id` is nullable because a portfolio-level event has no project; every
 * project event carries one. A foreign key with no cascade means deleting a
 * project cannot erase its history either.
 */
export const auditEntries = pgTable(
  'audit_entry',
  {
    entryId: uuid('entry_id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').references(() => projects.projectId),
    actor: auditActorValue('actor').notNull(),
    action: text('action').notNull(),
    subjectKind: text('subject_kind').notNull(),
    subjectId: text('subject_id').notNull(),
    details: jsonb('details').$type<Record<string, unknown>>(),
    occurredAt: ts('occurred_at').notNull(),
  },
  (table) => [
    index('audit_entry_project_occurred_idx').on(
      table.projectId,
      table.occurredAt.desc(),
      table.entryId,
    ),
    check('audit_entry_action_check', sql`length(btrim(${table.action})) between 1 and 80`),
    check('audit_entry_subject_kind_check', sql`length(btrim(${table.subjectKind})) between 1 and 80`),
    check('audit_entry_subject_id_check', sql`length(btrim(${table.subjectId})) between 1 and 200`),
  ],
);

/** The table map, for a drizzle handle that wants `db.query.*` on u1's tables. */
export const u1Schema = {
  projects,
  projectSettings,
  lifecycleStates,
  ownerSessions,
  secrets,
  instagramConnections,
  auditEntries,
};

export type ProjectRow = typeof projects.$inferSelect;
export type ProjectSettingsRow = typeof projectSettings.$inferSelect;
export type LifecycleStateRow = typeof lifecycleStates.$inferSelect;
export type OwnerSessionRow = typeof ownerSessions.$inferSelect;
export type SecretRow = typeof secrets.$inferSelect;
export type InstagramConnectionRow = typeof instagramConnections.$inferSelect;
export type AuditEntryRow = typeof auditEntries.$inferSelect;

export type BusinessModel = (typeof businessModelValue.enumValues)[number];
export type AutonomyMode = (typeof autonomyModeValue.enumValues)[number];
export type LifecycleStateValue = (typeof projectLifecycle.enumValues)[number];
export type SecretKind = (typeof secretKindValue.enumValues)[number];
export type ConnectionState = (typeof connectionStateValue.enumValues)[number];
export type AuditActor = (typeof auditActorValue.enumValues)[number];

/* u3-brain's and u4-content's records live beside u1's in `./u3-schema` and
 * `./u4-schema`; re-exported so a reader of the foundation schema sees every
 * unit's tables. */
export * from './u3-schema';
export * from './u4-schema';
export * from './u5-schema';
export * from './u6-schema';
export * from './u7-schema';
