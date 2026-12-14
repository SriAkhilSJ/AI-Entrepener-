-- u2-runtime: the fourteen records of the job runner, provider hub, ledger and
-- project-scoped media store. Additive only.
--
-- The reservation table is inserted as a *claim* with only project_id,
-- operation_ref and expires_at; the same transaction fills estimate_id,
-- reserved_minor and the two cap-row anchors before commit. The deferred
-- constraint trigger below is what makes a committed half-claim impossible.

CREATE TYPE "public"."job_status" AS ENUM('queued', 'running', 'succeeded', 'failed', 'timed_out', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."capability" AS ENUM('reasoning', 'copy', 'image', 'video', 'search', 'render');--> statement-breakpoint
CREATE TYPE "public"."cap_scope" AS ENUM('portfolio', 'project');--> statement-breakpoint
CREATE TYPE "public"."over_cap_kind" AS ENUM('portfolio_lifetime', 'project_daily');--> statement-breakpoint
CREATE TYPE "public"."operation_state" AS ENUM('dispatched', 'settled', 'released', 'exception');--> statement-breakpoint
CREATE TYPE "public"."media_kind" AS ENUM('image', 'carousel_slide', 'reel', 'product_file');--> statement-breakpoint
CREATE TABLE "job" (
	"job_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" "job_status" DEFAULT 'queued' NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"leased_until" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_attempt_range_check" CHECK ("attempt" between 1 and 3),
	CONSTRAINT "job_kind_check" CHECK (length(btrim("kind")) > 0)
);
--> statement-breakpoint
CREATE TABLE "provider_config" (
	"project_id" uuid NOT NULL,
	"capability" "capability" NOT NULL,
	"providers" jsonb NOT NULL,
	"task_types" jsonb NOT NULL,
	CONSTRAINT "provider_config_pkey" PRIMARY KEY("project_id","capability"),
	CONSTRAINT "provider_config_providers_array_check" CHECK (jsonb_typeof("providers") = 'array'),
	CONSTRAINT "provider_config_task_types_array_check" CHECK (jsonb_typeof("task_types") = 'array')
);
--> statement-breakpoint
CREATE TABLE "quality_evaluation" (
	"evaluation_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"capability" "capability" NOT NULL,
	"provider" text NOT NULL,
	"score" double precision NOT NULL,
	"basis" text NOT NULL,
	"evaluated_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "quality_evaluation_score_range_check" CHECK ("score" >= 0 AND "score" <= 1),
	CONSTRAINT "quality_evaluation_basis_check" CHECK (length(btrim("basis")) > 0),
	CONSTRAINT "quality_evaluation_expiry_check" CHECK ("expires_at" > "evaluated_at")
);
--> statement-breakpoint
CREATE TABLE "cost_estimate" (
	"estimate_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"capability" "capability" NOT NULL,
	"estimate_minor" integer NOT NULL,
	"ceiling_minor" integer NOT NULL,
	CONSTRAINT "cost_estimate_estimate_non_negative_check" CHECK ("estimate_minor" >= 0),
	CONSTRAINT "cost_estimate_ceiling_non_negative_check" CHECK ("ceiling_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "cap_state" (
	"cap_row_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" "cap_scope" NOT NULL,
	"project_id" uuid,
	"day" text,
	"limit_minor" integer NOT NULL,
	"spent_minor" integer DEFAULT 0 NOT NULL,
	"reserved_minor" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "cap_state_limit_non_negative_check" CHECK ("limit_minor" >= 0),
	CONSTRAINT "cap_state_spent_non_negative_check" CHECK ("spent_minor" >= 0),
	CONSTRAINT "cap_state_reserved_non_negative_check" CHECK ("reserved_minor" >= 0),
	CONSTRAINT "cap_state_scope_shape_check" CHECK (("scope" = 'portfolio' AND "project_id" IS NULL AND "day" IS NULL)
        OR ("scope" = 'project' AND "project_id" IS NOT NULL AND "day" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "reservation" (
	"reservation_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"operation_ref" text NOT NULL,
	"estimate_id" uuid,
	"reserved_minor" integer,
	"drawn_portfolio_row" uuid,
	"drawn_project_day" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"expired_at" timestamp with time zone,
	"settled_at" timestamp with time zone,
	"released_at" timestamp with time zone,
	CONSTRAINT "reservation_reserved_non_negative_check" CHECK ("reserved_minor" IS NULL OR "reserved_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "settlement" (
	"settlement_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" uuid NOT NULL,
	"operation_ref" text NOT NULL,
	"project_id" uuid NOT NULL,
	"actual_minor" integer NOT NULL,
	"overage_minor" integer DEFAULT 0 NOT NULL,
	"hard_limit_breached" boolean DEFAULT false NOT NULL,
	"late_settlement" boolean DEFAULT false NOT NULL,
	"corrects_release" boolean DEFAULT false NOT NULL,
	"provider_ref" text NOT NULL,
	"settled_at" timestamp with time zone NOT NULL,
	CONSTRAINT "settlement_actual_non_negative_check" CHECK ("actual_minor" >= 0),
	CONSTRAINT "settlement_overage_non_negative_check" CHECK ("overage_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "money_exception" (
	"exception_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"operation_ref" text NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"owner_note" text
);
--> statement-breakpoint
CREATE TABLE "ops_hold" (
	"hold_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"exception_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"held_minor" integer NOT NULL,
	"drawn_portfolio_row" uuid NOT NULL,
	"drawn_project_day" uuid NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"released_at" timestamp with time zone,
	CONSTRAINT "ops_hold_held_non_negative_check" CHECK ("held_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "overage" (
	"overage_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"reservation_id" uuid NOT NULL,
	"delta_minor" integer NOT NULL,
	"hard_limit_breached" boolean DEFAULT false NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"acknowledged_at" timestamp with time zone,
	CONSTRAINT "overage_delta_non_negative_check" CHECK ("delta_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "operation" (
	"operation_ref" text NOT NULL,
	"project_id" uuid NOT NULL,
	"job_id" uuid,
	"provider" text NOT NULL,
	"model" text,
	"quality_evidence" jsonb,
	"usage" jsonb,
	"state" "operation_state" DEFAULT 'dispatched' NOT NULL,
	"dispatched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "operation_pkey" PRIMARY KEY("project_id","operation_ref"),
	CONSTRAINT "operation_provider_check" CHECK (length(btrim("provider")) > 0)
);
--> statement-breakpoint
CREATE TABLE "over_cap_authorization" (
	"authorization_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"operation_ref" text NOT NULL,
	"cap_kind" "over_cap_kind" NOT NULL,
	"amount_minor" integer NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	CONSTRAINT "over_cap_authorization_amount_non_negative_check" CHECK ("amount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "media_object" (
	"media_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" "media_kind" NOT NULL,
	"key" text NOT NULL,
	"bytes" integer NOT NULL,
	"content_type" text NOT NULL,
	"owner_kind" text NOT NULL,
	"owner_id" text NOT NULL,
	"expires_at" timestamp with time zone,
	"retention_days" integer,
	CONSTRAINT "media_object_bytes_non_negative_check" CHECK ("bytes" >= 0),
	CONSTRAINT "media_object_retention_days_check" CHECK ("retention_days" IS NULL OR "retention_days" > 0)
);
--> statement-breakpoint
CREATE TABLE "delivery_grant" (
	"grant_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"max_downloads" integer NOT NULL,
	"downloads" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "delivery_grant_max_downloads_positive_check" CHECK ("max_downloads" >= 1),
	CONSTRAINT "delivery_grant_downloads_range_check" CHECK ("downloads" >= 0 AND "downloads" <= "max_downloads")
);
--> statement-breakpoint
ALTER TABLE "reservation" ADD CONSTRAINT "reservation_estimate_id_cost_estimate_estimate_id_fk" FOREIGN KEY ("estimate_id") REFERENCES "public"."cost_estimate"("estimate_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation" ADD CONSTRAINT "reservation_drawn_portfolio_row_cap_state_cap_row_id_fk" FOREIGN KEY ("drawn_portfolio_row") REFERENCES "public"."cap_state"("cap_row_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation" ADD CONSTRAINT "reservation_drawn_project_day_cap_state_cap_row_id_fk" FOREIGN KEY ("drawn_project_day") REFERENCES "public"."cap_state"("cap_row_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement" ADD CONSTRAINT "settlement_reservation_id_reservation_reservation_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservation"("reservation_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ops_hold" ADD CONSTRAINT "ops_hold_exception_id_money_exception_exception_id_fk" FOREIGN KEY ("exception_id") REFERENCES "public"."money_exception"("exception_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ops_hold" ADD CONSTRAINT "ops_hold_drawn_portfolio_row_cap_state_cap_row_id_fk" FOREIGN KEY ("drawn_portfolio_row") REFERENCES "public"."cap_state"("cap_row_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ops_hold" ADD CONSTRAINT "ops_hold_drawn_project_day_cap_state_cap_row_id_fk" FOREIGN KEY ("drawn_project_day") REFERENCES "public"."cap_state"("cap_row_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "overage" ADD CONSTRAINT "overage_reservation_id_reservation_reservation_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservation"("reservation_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_grant" ADD CONSTRAINT "delivery_grant_media_id_media_object_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media_object"("media_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_status_created_at_idx" ON "job" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "quality_evaluation_capability_provider_idx" ON "quality_evaluation" USING btree ("capability","provider","evaluated_at" DESC);--> statement-breakpoint
CREATE UNIQUE INDEX "cap_state_scope_project_day_unique" ON "cap_state" USING btree ("scope","project_id","day") NULLS NOT DISTINCT;--> statement-breakpoint
CREATE UNIQUE INDEX "reservation_project_operation_unique" ON "reservation" USING btree ("project_id","operation_ref");--> statement-breakpoint
CREATE INDEX "reservation_expires_at_idx" ON "reservation" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "settlement_reservation_unique" ON "settlement" USING btree ("reservation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "settlement_project_operation_unique" ON "settlement" USING btree ("project_id","operation_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "money_exception_open_unique" ON "money_exception" USING btree ("project_id","operation_ref") WHERE "resolved_at" IS NULL;--> statement-breakpoint
CREATE INDEX "money_exception_project_open_idx" ON "money_exception" USING btree ("project_id","resolved_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ops_hold_exception_unique" ON "ops_hold" USING btree ("exception_id");--> statement-breakpoint
CREATE UNIQUE INDEX "overage_reservation_unique" ON "overage" USING btree ("reservation_id");--> statement-breakpoint
CREATE INDEX "overage_project_unack_idx" ON "overage" USING btree ("project_id","acknowledged_at");--> statement-breakpoint
CREATE INDEX "operation_state_dispatched_at_idx" ON "operation" USING btree ("state","dispatched_at");--> statement-breakpoint
CREATE UNIQUE INDEX "over_cap_authorization_project_operation_unique" ON "over_cap_authorization" USING btree ("project_id","operation_ref");--> statement-breakpoint
CREATE INDEX "media_object_project_idx" ON "media_object" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "media_object_key_unique" ON "media_object" USING btree ("key");--> statement-breakpoint
CREATE INDEX "delivery_grant_media_idx" ON "delivery_grant" USING btree ("media_id");--> statement-breakpoint
CREATE FUNCTION "reservation_claim_complete"() RETURNS trigger LANGUAGE plpgsql AS $body$
DECLARE
	complete boolean;
BEGIN
	-- Re-read the row at commit time: a deferred trigger queued by the claim
	-- INSERT must see the same transaction's completion UPDATE, not the stale
	-- NEW snapshot from the moment of the claim.
	SELECT (estimate_id IS NOT NULL
		AND reserved_minor IS NOT NULL
		AND drawn_portfolio_row IS NOT NULL
		AND drawn_project_day IS NOT NULL)
	INTO complete
	FROM reservation
	WHERE reservation_id = NEW.reservation_id;
	IF complete IS DISTINCT FROM true THEN
		RAISE EXCEPTION 'reservation_claim_complete_check: a committed reservation must carry its estimate, amount and both drawn cap rows' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$body$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "reservation_claim_complete_trigger"
	AFTER INSERT OR UPDATE ON "reservation"
	DEFERRABLE INITIALLY DEFERRED
	FOR EACH ROW EXECUTE FUNCTION "reservation_claim_complete"();--> statement-breakpoint
