/**
 * The indexes performance-design.md names, in one list.
 *
 * They are *declared* on the tables in `schema.ts` (drizzle-kit generates them
 * from there); this file is the single readable register of them, and
 * `tests/db/schema.test.ts` asserts every name here exists in `pg_indexes`.
 * That way a dropped index fails a test instead of quietly costing a scan.
 */

export type IndexRegister = {
  name: string;
  table: string;
  columns: string[];
  why: string;
};

export const INDEXES: IndexRegister[] = [
  {
    name: 'queue_item_state_scheduled_idx',
    table: 'queue_item',
    columns: ['state', 'scheduled_for'],
    why: 'peekDue and sweepExpired filter on state and time (PF4, PF5).',
  },
  {
    name: 'queue_item_created_at_idx',
    table: 'queue_item',
    columns: ['created_at'],
    why: 'the two-day expiry scans by age (Q2).',
  },
  {
    name: 'decision_item_decided_idx',
    table: 'decision',
    columns: ['queue_item_id', 'decided_at'],
    why: 'the approval rule reads the latest decision per item (C1, C14).',
  },
  {
    name: 'attempt_one_open_per_item_idx',
    table: 'attempt',
    columns: ['queue_item_id'],
    why: 'only one open attempt per item (entities.md invariant 4).',
  },
  {
    name: 'attempt_state_started_idx',
    table: 'attempt',
    columns: ['state', 'started_at'],
    why: 'recoverStranded scans open attempts by age (T5).',
  },
  {
    name: 'sales_fact_sale_at_idx',
    table: 'sales_fact',
    columns: ['sale_id_ref', 'at'],
    why: 'money folding groups one sale with its delivery and refund (M1–M4).',
  },
  {
    name: 'activity_entry_at_idx',
    table: 'activity_entry',
    columns: ['at'],
    why: 'the activity screen reads in time order (C12).',
  },
  {
    name: 'comment_seen_at_idx',
    table: 'comment',
    columns: ['seen_at'],
    why: "factsSince queries each fact kind on its own timestamp (PF6).",
  },
  {
    name: 'reach_snapshot_captured_at_idx',
    table: 'reach_snapshot',
    columns: ['captured_at'],
    why: 'reach reads its own timestamp column (PF6).',
  },
  {
    name: 'visit_fact_at_idx',
    table: 'visit_fact',
    columns: ['at'],
    why: 'visits read their own timestamp column (PF6).',
  },
  {
    name: 'usage_fact_at_idx',
    table: 'usage_fact',
    columns: ['at'],
    why: 'the daily token cap sums one day (CO3).',
  },
  {
    name: 'heartbeat_at_idx',
    table: 'heartbeat',
    columns: ['at'],
    why: 'heartbeatStatus reads the last row (HB1).',
  },
  {
    name: 'session_expires_at_idx',
    table: 'session',
    columns: ['expires_at'],
    why: 'expired sessions are swept by time (S4).',
  },
  {
    name: 'schedule_one_per_item_idx',
    table: 'schedule',
    columns: ['queue_item_id'],
    why: 'one schedule per item, so a time is never handed out twice (Q6).',
  },
  {
    name: 'finding_subject_idx',
    table: 'finding',
    columns: ['subject_ref'],
    why: 'a refusal is looked up by the draft it refused (C11).',
  },
  {
    name: 'product_item_idx',
    table: 'product',
    columns: ['queue_item_id'],
    why: 'publishing checks the product record for a listing (C6d).',
  },
];

/** The unique keys the schema promises, asserted the same way. */
export const UNIQUE_KEYS: { name: string; table: string; columns: string[] }[] = [
  { name: 'comment_event_id_unique', table: 'comment', columns: ['event_id'] },
  { name: 'reach_snapshot_event_id_unique', table: 'reach_snapshot', columns: ['event_id'] },
  { name: 'visit_fact_event_id_unique', table: 'visit_fact', columns: ['event_id'] },
  { name: 'sales_fact_event_id_unique', table: 'sales_fact', columns: ['event_id'] },
  { name: 'usage_fact_event_id_unique', table: 'usage_fact', columns: ['event_id'] },
  { name: 'schedule_one_per_item_idx', table: 'schedule', columns: ['queue_item_id'] },
  { name: 'account_email_unique', table: 'account', columns: ['email'] },
];
