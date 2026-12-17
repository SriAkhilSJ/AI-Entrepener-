/**
 * The indexes performance-design.md names, in one list.
 *
 * They are *declared* on the tables in `./schema.ts` and created by
 * `drizzle/0001_u1_foundation.sql`; this file is the single readable register,
 * and `tests/db/u1-schema.test.ts` asserts every name here exists in
 * `pg_indexes`. A dropped index therefore fails a test instead of quietly
 * costing a scan — which at this size would go unnoticed until it mattered.
 *
 * Every entry names the query that needs it, because an index nobody reads from
 * is a write cost with no reader.
 */

export type IndexRegister = {
  name: string;
  table: string;
  columns: string[];
  why: string;
};

export const INDEXES: IndexRegister[] = [
  {
    name: 'project_owner_created_idx',
    table: 'project',
    columns: ['owner_id', 'created_at'],
    why: 'NFR1.2: `ProjectRepo.list` is one query filtered by owner, ordered by createdAt.',
  },
  {
    name: 'lifecycle_state_pkey',
    table: 'lifecycle_state',
    columns: ['project_id'],
    why: 'NFR1.2: `get` is two primary-key reads; the state row is looked up by project.',
  },
  {
    name: 'audit_entry_project_occurred_idx',
    table: 'audit_entry',
    columns: ['project_id', 'occurred_at', 'entry_id'],
    why: 'NFR1.4: the audit page is keyset-paginated on (projectId, occurredAt, entryId), never OFFSET.',
  },
  {
    name: 'owner_session_expires_at_idx',
    table: 'owner_session',
    columns: ['expires_at'],
    why: 'NFR1.1: an expired session is swept by time, and `verify` reads by expiry.',
  },
  {
    name: 'account_email_unique',
    table: 'account',
    columns: ['email'],
    why: 'NFR1.1: sign-in is one indexed read on the owner’s address. Declared by the AccessGate migration (0000_init) and reused here — u1 never creates a second owner table.',
  },
];

/**
 * The unique keys the schema promises, asserted the same way. Two of them are
 * rules, not tuning: `instagram_connection(provider_account_id)` is BR1.9 (one
 * account, one project) and `secret(project_id, kind)` is BR1.7 (one credential
 * per kind per project, so a rotation replaces rather than accumulates).
 */
export const UNIQUE_KEYS: { name: string; table: string; columns: string[] }[] = [
  {
    name: 'instagram_connection_provider_account_unique',
    table: 'instagram_connection',
    columns: ['provider_account_id'],
  },
  { name: 'secret_project_kind_unique', table: 'secret', columns: ['project_id', 'kind'] },
  { name: 'project_settings_pkey', table: 'project_settings', columns: ['project_id'] },
  { name: 'instagram_connection_pkey', table: 'instagram_connection', columns: ['project_id'] },
  { name: 'lifecycle_state_pkey', table: 'lifecycle_state', columns: ['project_id'] },
];
