-- u1-foundation: projects and tenancy, the owner session, encrypted secrets, the
-- immutable audit, the lifecycle state, the Instagram connection, and the indexes
-- performance-design names.
--
-- Additive only: every statement here creates something. Nothing is dropped,
-- renamed or altered, so this migration is safe to apply to a database that
-- already carries the retired implementation (which is why the two colliding
-- records are `owner_session` and `audit_entry` — see src/foundation/db/schema.ts).

CREATE TYPE "public"."business_model" AS ENUM('affiliate', 'own_product', 'content', 'both');--> statement-breakpoint
CREATE TYPE "public"."autonomy_mode" AS ENUM('Advisory', 'Assisted', 'Autonomous');--> statement-breakpoint
CREATE TYPE "public"."project_lifecycle" AS ENUM('Not Started', 'Initializing', 'Active', 'Working', 'Waiting for Approval', 'Waiting for Trigger', 'Paused', 'Error');--> statement-breakpoint
CREATE TYPE "public"."secret_kind" AS ENUM('instagram_token', 'payment_key', 'provider_key');--> statement-breakpoint
CREATE TYPE "public"."connection_state" AS ENUM('Disconnected', 'Connected', 'Revoked', 'Error');--> statement-breakpoint
CREATE TYPE "public"."audit_actor" AS ENUM('owner', 'system', 'worker');--> statement-breakpoint
CREATE TABLE "project" (
	"project_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"niche" text NOT NULL,
	"business_model" "business_model" NOT NULL,
	"autonomy_mode" "autonomy_mode" DEFAULT 'Assisted' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_name_check" CHECK (length(btrim("name")) between 1 and 80),
	CONSTRAINT "project_niche_check" CHECK (length(btrim("niche")) between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "project_settings" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"posting_cadence" text DEFAULT 'daily' NOT NULL,
	"approval_sla_hours" integer DEFAULT 24 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_settings_sla_check" CHECK ("approval_sla_hours" between 1 and 168)
);
--> statement-breakpoint
CREATE TABLE "lifecycle_state" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"state" "project_lifecycle" DEFAULT 'Not Started' NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lifecycle_state_reason_length_check" CHECK (length("reason") <= 280),
	CONSTRAINT "lifecycle_state_error_needs_reason_check" CHECK ("state" <> 'Error' OR length(btrim("reason")) > 0)
);
--> statement-breakpoint
CREATE TABLE "owner_session" (
	"session_id" text PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "owner_session_expiry_after_issue_check" CHECK ("expires_at" > "issued_at")
);
--> statement-breakpoint
CREATE TABLE "secret" (
	"secret_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" "secret_kind" NOT NULL,
	"ciphertext" text NOT NULL,
	"key_version" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "secret_key_version_check" CHECK ("key_version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "instagram_connection" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"provider_account_id" text NOT NULL,
	"username" text NOT NULL,
	"state" "connection_state" DEFAULT 'Disconnected' NOT NULL,
	"connected_at" timestamp with time zone,
	"last_checked_at" timestamp with time zone,
	CONSTRAINT "instagram_connection_username_check" CHECK (length(btrim("username")) > 0),
	CONSTRAINT "instagram_connection_connected_needs_time_check" CHECK ("state" <> 'Connected' OR "connected_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "audit_entry" (
	"entry_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid,
	"actor" "audit_actor" NOT NULL,
	"action" text NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_id" text NOT NULL,
	"details" jsonb,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "audit_entry_action_check" CHECK (length(btrim("action")) between 1 and 80),
	CONSTRAINT "audit_entry_subject_kind_check" CHECK (length(btrim("subject_kind")) between 1 and 80),
	CONSTRAINT "audit_entry_subject_id_check" CHECK (length(btrim("subject_id")) between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "project_settings" ADD CONSTRAINT "project_settings_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lifecycle_state" ADD CONSTRAINT "lifecycle_state_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "secret" ADD CONSTRAINT "secret_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_connection" ADD CONSTRAINT "instagram_connection_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_entry" ADD CONSTRAINT "audit_entry_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_owner_created_idx" ON "project" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE INDEX "owner_session_expires_at_idx" ON "owner_session" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "audit_entry_project_occurred_idx" ON "audit_entry" USING btree ("project_id","occurred_at" DESC NULLS LAST,"entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "secret_project_kind_unique" ON "secret" USING btree ("project_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "instagram_connection_provider_account_unique" ON "instagram_connection" USING btree ("provider_account_id");--> statement-breakpoint
CREATE FUNCTION "audit_entry_immutable"() RETURNS trigger LANGUAGE plpgsql AS $body$
BEGIN
	RAISE EXCEPTION 'audit_entry is write-once: % is refused (BR1.11)', TG_OP
		USING ERRCODE = 'restrict_violation';
END;
$body$;--> statement-breakpoint
CREATE TRIGGER "audit_entry_write_once" BEFORE UPDATE OR DELETE ON "audit_entry" FOR EACH ROW EXECUTE FUNCTION "audit_entry_immutable"();--> statement-breakpoint
CREATE TRIGGER "audit_entry_no_truncate" BEFORE TRUNCATE ON "audit_entry" FOR EACH STATEMENT EXECUTE FUNCTION "audit_entry_immutable"();--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_entry" FROM PUBLIC;
