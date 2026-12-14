-- u2-runtime: jobs, provider selection, the money gate (caps, reservations,
-- settlements, overage, holds, exceptions, over-cap authorizations) and media.
-- Additive only.

create table if not exists "job" (
  "job_id" uuid primary key,
  "project_id" uuid not null,
  "kind" text not null,
  "status" text not null default 'queued',
  "attempt" integer not null default 1,
  "leased_until" timestamptz,
  "started_at" timestamptz,
  "finished_at" timestamptz,
  "last_error" text,
  "created_at" timestamptz not null default now()
);
create index if not exists "job_status_created_idx" on "job" ("status", "created_at");

create table if not exists "provider_config" (
  "project_id" uuid not null,
  "capability" text not null,
  "providers" jsonb not null,
  "task_types" jsonb not null
);
create unique index if not exists "provider_config_project_capability_idx" on "provider_config" ("project_id", "capability");

create table if not exists "quality_evaluation" (
  "evaluation_id" uuid primary key,
  "capability" text not null,
  "provider" text not null,
  "score" numeric not null,
  "basis" text not null,
  "evaluated_at" timestamptz not null,
  "expires_at" timestamptz not null
);

create table if not exists "cost_estimate" (
  "estimate_id" uuid primary key,
  "project_id" uuid not null,
  "capability" text not null,
  "estimate_minor" integer not null,
  "ceiling_minor" integer not null
);

create table if not exists "cap_state" (
  "cap_row_id" uuid primary key,
  "scope" text not null,
  "project_id" uuid,
  "day" text,
  "limit_minor" integer not null,
  "spent_minor" integer not null default 0,
  "reserved_minor" integer not null default 0
);
create unique index if not exists "cap_state_scope_project_day_idx" on "cap_state" ("scope", "project_id", "day") nulls not distinct;

create table if not exists "reservation" (
  "reservation_id" uuid primary key,
  "estimate_id" uuid not null,
  "project_id" uuid not null,
  "operation_ref" text not null,
  "reserved_minor" integer,
  "drawn_portfolio_row" uuid,
  "drawn_project_day" uuid,
  "expires_at" timestamptz not null,
  "expired_at" timestamptz,
  "settled_at" timestamptz,
  "released_at" timestamptz,
  constraint "reservation_claim_complete" check ("expired_at" is null or "reserved_minor" is not null)
);
create unique index if not exists "reservation_project_ref_idx" on "reservation" ("project_id", "operation_ref");

create table if not exists "settlement" (
  "settlement_id" uuid primary key,
  "reservation_id" uuid not null unique,
  "project_id" uuid not null,
  "operation_ref" text not null,
  "actual_minor" integer not null,
  "overage_minor" integer not null default 0,
  "hard_limit_breached" boolean not null default false,
  "late_settlement" boolean not null default false,
  "corrects_release" boolean not null default false,
  "provider_ref" text not null,
  "settled_at" timestamptz not null
);
create unique index if not exists "settlement_project_ref_idx" on "settlement" ("project_id", "operation_ref");

create table if not exists "ops_hold" (
  "hold_id" uuid primary key,
  "exception_id" uuid not null unique,
  "project_id" uuid not null,
  "held_minor" integer not null,
  "drawn_portfolio_row" uuid not null,
  "drawn_project_day" uuid not null,
  "opened_at" timestamptz not null,
  "released_at" timestamptz
);

create table if not exists "overage" (
  "overage_id" uuid primary key,
  "project_id" uuid not null,
  "reservation_id" uuid not null unique,
  "delta_minor" integer not null,
  "hard_limit_breached" boolean not null default false,
  "opened_at" timestamptz not null,
  "acknowledged_at" timestamptz
);

create table if not exists "operation" (
  "operation_id" uuid primary key,
  "project_id" uuid not null,
  "operation_ref" text not null,
  "job_id" uuid,
  "provider" text not null,
  "model" text,
  "quality_evidence" jsonb,
  "usage" jsonb,
  "state" text not null,
  "dispatched_at" timestamptz not null
);
create unique index if not exists "operation_project_ref_idx" on "operation" ("project_id", "operation_ref");
create index if not exists "operation_state_dispatched_idx" on "operation" ("state", "dispatched_at");

create table if not exists "money_exception" (
  "exception_id" uuid primary key,
  "project_id" uuid not null,
  "operation_ref" text not null,
  "opened_at" timestamptz not null,
  "resolved_at" timestamptz,
  "owner_note" text
);
create unique index if not exists "money_exception_open_idx" on "money_exception" ("project_id", "operation_ref") where "resolved_at" is null;

create table if not exists "media_object" (
  "media_id" uuid primary key,
  "project_id" uuid not null,
  "kind" text not null,
  "key" text not null unique,
  "bytes" bigint not null,
  "content_type" text not null,
  "owner_kind" text not null,
  "owner_id" text not null,
  "expires_at" timestamptz,
  "retention_days" integer
);
create index if not exists "media_object_project_idx" on "media_object" ("project_id");

create table if not exists "delivery_grant" (
  "grant_id" uuid primary key,
  "project_id" uuid not null,
  "media_id" uuid not null,
  "expires_at" timestamptz not null,
  "max_downloads" integer not null,
  "downloads" integer not null default 0
);

create table if not exists "over_cap_authorization" (
  "authorization_id" uuid primary key,
  "project_id" uuid not null,
  "operation_ref" text not null,
  "cap_kind" text not null,
  "amount_minor" integer not null,
  "issued_at" timestamptz not null,
  "consumed_at" timestamptz
);
create unique index if not exists "over_cap_authorization_project_ref_idx" on "over_cap_authorization" ("project_id", "operation_ref");
