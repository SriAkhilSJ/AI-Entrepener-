-- U2 additive schema for U8 Console W8 quality-first confirmations and
-- single-operation over-cap authorization expiry. Additive only; no existing
-- table or row is altered except the additive nullable expires_at column.

CREATE TABLE IF NOT EXISTS "operation_confirmation" (
  "authorization_ref" uuid PRIMARY KEY NOT NULL,
  "project_id" uuid NOT NULL,
  "operation_ref" text NOT NULL,
  "kind" text NOT NULL,
  "target_id" text,
  "capability" text NOT NULL,
  "provider" text NOT NULL,
  "model" text NOT NULL,
  "estimate_minor" integer NOT NULL,
  "quality_evaluation" jsonb NOT NULL,
  "expected_benefit" text NOT NULL,
  "snapshot_fingerprint" text NOT NULL,
  "over_cap_authorization_id" uuid,
  "note" text NOT NULL,
  "issued_at" timestamp with time zone NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "consumed_at" timestamp with time zone,
  CONSTRAINT "operation_confirmation_kind_check" CHECK ("kind" IN ('run', 'research', 'render')),
  CONSTRAINT "operation_confirmation_capability_check" CHECK ("capability" IN ('reasoning', 'search', 'render')),
  CONSTRAINT "operation_confirmation_operation_ref_check" CHECK (length(btrim("operation_ref")) BETWEEN 1 AND 200),
  CONSTRAINT "operation_confirmation_provider_check" CHECK (length(btrim("provider")) BETWEEN 1 AND 120),
  CONSTRAINT "operation_confirmation_model_check" CHECK (length(btrim("model")) BETWEEN 1 AND 160),
  CONSTRAINT "operation_confirmation_expected_benefit_check" CHECK (length(btrim("expected_benefit")) BETWEEN 1 AND 500),
  CONSTRAINT "operation_confirmation_fingerprint_check" CHECK (length(btrim("snapshot_fingerprint")) BETWEEN 1 AND 128),
  CONSTRAINT "operation_confirmation_note_check" CHECK (length(btrim("note")) BETWEEN 1 AND 500),
  CONSTRAINT "operation_confirmation_estimate_non_negative_check" CHECK ("estimate_minor" >= 0),
  CONSTRAINT "operation_confirmation_expiry_order_check" CHECK ("expires_at" > "issued_at"),
  CONSTRAINT "operation_confirmation_consumed_order_check" CHECK ("consumed_at" IS NULL OR "consumed_at" >= "issued_at"),
  CONSTRAINT "operation_confirmation_quality_object_check" CHECK (jsonb_typeof("quality_evaluation") = 'object')
);

CREATE INDEX IF NOT EXISTS "operation_confirmation_project_operation_idx"
  ON "operation_confirmation" ("project_id", "operation_ref");
CREATE INDEX IF NOT EXISTS "operation_confirmation_project_issued_idx"
  ON "operation_confirmation" ("project_id", "issued_at");

ALTER TABLE "over_cap_authorization" ADD COLUMN IF NOT EXISTS "expires_at" timestamp with time zone;
UPDATE "over_cap_authorization"
  SET "expires_at" = "issued_at" + interval '15 minutes'
  WHERE "expires_at" IS NULL;
CREATE INDEX IF NOT EXISTS "over_cap_authorization_project_issued_idx"
  ON "over_cap_authorization" ("project_id", "issued_at");
