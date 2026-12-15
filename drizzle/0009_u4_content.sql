-- u4-content: content plans and items, render jobs, evaluations, ReviewDesk
-- (review_item), approvals and authorizations. Additive only.
--
-- Every record carries project_id. The approval table is immutable in its bound
-- tuple (project_id, item_id, version, content_hash, approved_at, scheduled_at):
-- only Active -> Invalidated with the first invalidated_at is allowed. One
-- Active approval exists per (item_id, version, content_hash) via the partial
-- unique index.

CREATE TYPE "public"."content_format" AS ENUM('single_image', 'carousel', 'reel');--> statement-breakpoint
CREATE TYPE "public"."content_item_state" AS ENUM('Draft', 'Evaluating', 'Ready', 'InReview', 'Approved', 'Rejected');--> statement-breakpoint
CREATE TYPE "public"."renderer_kind" AS ENUM('local', 'canva', 'gemini_omni');--> statement-breakpoint
CREATE TYPE "public"."render_status" AS ENUM('Queued', 'Running', 'Succeeded', 'Failed');--> statement-breakpoint
CREATE TYPE "public"."review_kind" AS ENUM('content', 'listing', 'dm_reply', 'plan_change', 'niche_change', 'quality_override', 'refund');--> statement-breakpoint
CREATE TYPE "public"."review_state" AS ENUM('Waiting', 'Approved', 'Rejected', 'Superseded');--> statement-breakpoint
CREATE TYPE "public"."approval_state" AS ENUM('Active', 'Invalidated');--> statement-breakpoint
CREATE TYPE "public"."authority_action" AS ENUM('publish', 'sell', 'reply', 'refund', 'quality_override', 'over_cap');--> statement-breakpoint
CREATE TABLE "content_plan" (
	"plan_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"strategy_id" uuid NOT NULL,
	"objective" text NOT NULL,
	"pillars" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"calendar" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"campaigns" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_plan_objective_check" CHECK (length(btrim("objective")) > 0),
	CONSTRAINT "content_plan_pillars_array_check" CHECK (jsonb_typeof("pillars") = 'array' AND jsonb_array_length("pillars") <= 50),
	CONSTRAINT "content_plan_calendar_array_check" CHECK (jsonb_typeof("calendar") = 'array' AND jsonb_array_length("calendar") <= 30),
	CONSTRAINT "content_plan_campaigns_array_check" CHECK (jsonb_typeof("campaigns") = 'array')
);
--> statement-breakpoint
CREATE TABLE "content_item" (
	"content_item_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"brief_id" uuid NOT NULL,
	"objective" text NOT NULL,
	"format" "content_format" NOT NULL,
	"caption" text NOT NULL,
	"first_comment" text,
	"location_id" text,
	"is_affiliate" boolean DEFAULT false NOT NULL,
	"disclosure" text,
	"media" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"link_url" text,
	"version" integer DEFAULT 1 NOT NULL,
	"content_hash" text NOT NULL,
	"state" "content_item_state" DEFAULT 'Draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_item_objective_check" CHECK (length(btrim("objective")) > 0),
	CONSTRAINT "content_item_caption_check" CHECK (length(btrim("caption")) > 0),
	CONSTRAINT "content_item_version_check" CHECK ("version" >= 1),
	CONSTRAINT "content_item_content_hash_check" CHECK (length(btrim("content_hash")) > 0),
	CONSTRAINT "content_item_media_array_check" CHECK (jsonb_typeof("media") = 'array'),
	CONSTRAINT "content_item_media_format_check" CHECK (jsonb_typeof("media") = 'array' AND (("format" = 'single_image' AND jsonb_array_length("media") = 1) OR ("format" = 'carousel' AND jsonb_array_length("media") >= 2) OR ("format" = 'reel' AND jsonb_array_length("media") >= 1))),
	CONSTRAINT "content_item_affiliate_disclosure_check" CHECK (("is_affiliate" = true AND "disclosure" IS NOT NULL AND length(btrim("disclosure")) > 0 AND split_part(replace("caption", E'\r\n', E'\n'), E'\n', 1) = "disclosure") OR ("is_affiliate" = false AND "disclosure" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "render_job" (
	"render_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"content_item_id" uuid NOT NULL,
	"format" "content_format" NOT NULL,
	"renderer" "renderer_kind" NOT NULL,
	"status" "render_status" DEFAULT 'Queued' NOT NULL,
	"output_media_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"failure_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "render_job_output_media_array_check" CHECK (jsonb_typeof("output_media_ids") = 'array'),
	CONSTRAINT "render_job_succeeded_needs_output_check" CHECK ("status" <> 'Succeeded' OR jsonb_array_length("output_media_ids") >= 1),
	CONSTRAINT "render_job_failed_needs_reason_check" CHECK ("status" <> 'Failed' OR ("failure_reason" IS NOT NULL AND length(btrim("failure_reason")) > 0)),
	CONSTRAINT "render_job_failed_no_output_check" CHECK ("status" <> 'Failed' OR jsonb_array_length("output_media_ids") = 0),
	CONSTRAINT "render_job_non_failed_clean_reason_check" CHECK ("status" = 'Failed' OR "failure_reason" IS NULL)
);
--> statement-breakpoint
CREATE TABLE "content_evaluation" (
	"evaluation_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"content_item_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"content_hash" text NOT NULL,
	"hook" double precision NOT NULL,
	"relevance" double precision NOT NULL,
	"brand" double precision NOT NULL,
	"quality" double precision NOT NULL,
	"cta" double precision NOT NULL,
	"passed" boolean DEFAULT false NOT NULL,
	"failure_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rubric_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_evaluation_version_check" CHECK ("version" >= 1),
	CONSTRAINT "content_evaluation_content_hash_check" CHECK (length(btrim("content_hash")) > 0),
	CONSTRAINT "content_evaluation_hook_check" CHECK ("hook" >= 0 AND "hook" <= 1),
	CONSTRAINT "content_evaluation_relevance_check" CHECK ("relevance" >= 0 AND "relevance" <= 1),
	CONSTRAINT "content_evaluation_brand_check" CHECK ("brand" >= 0 AND "brand" <= 1),
	CONSTRAINT "content_evaluation_quality_check" CHECK ("quality" >= 0 AND "quality" <= 1),
	CONSTRAINT "content_evaluation_cta_check" CHECK ("cta" >= 0 AND "cta" <= 1),
	CONSTRAINT "content_evaluation_failure_reasons_array_check" CHECK (jsonb_typeof("failure_reasons") = 'array'),
	CONSTRAINT "content_evaluation_rubric_version_check" CHECK (length(btrim("rubric_version")) > 0),
	CONSTRAINT "content_evaluation_passed_clean_check" CHECK ("passed" = false OR "failure_reasons" = '[]'::jsonb)
);
--> statement-breakpoint
CREATE TABLE "review_item" (
	"item_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" "review_kind" NOT NULL,
	"subject_id" text NOT NULL,
	"content_hash" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"state" "review_state" DEFAULT 'Waiting' NOT NULL,
	"preview" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"rejection_reason" text,
	"held" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_item_subject_id_check" CHECK (length(btrim("subject_id")) > 0),
	CONSTRAINT "review_item_content_hash_check" CHECK (length(btrim("content_hash")) > 0),
	CONSTRAINT "review_item_version_check" CHECK ("version" >= 1),
	CONSTRAINT "review_item_preview_object_check" CHECK (jsonb_typeof("preview") = 'object'),
	CONSTRAINT "review_item_rejected_needs_reason_check" CHECK ("state" <> 'Rejected' OR ("rejection_reason" IS NOT NULL AND length(btrim("rejection_reason")) > 0 AND position(E'\n' in "rejection_reason") = 0 AND position(E'\r' in "rejection_reason") = 0)),
	CONSTRAINT "review_item_non_rejected_no_reason_check" CHECK ("state" = 'Rejected' OR "rejection_reason" IS NULL)
);
--> statement-breakpoint
CREATE TABLE "approval" (
	"approval_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"content_hash" text NOT NULL,
	"approved_at" timestamp with time zone NOT NULL,
	"scheduled_at" timestamp with time zone,
	"state" "approval_state" DEFAULT 'Active' NOT NULL,
	"invalidated_at" timestamp with time zone,
	CONSTRAINT "approval_version_check" CHECK ("version" >= 1),
	CONSTRAINT "approval_content_hash_check" CHECK (length(btrim("content_hash")) > 0),
	CONSTRAINT "approval_invalidated_needs_time_check" CHECK ("state" <> 'Invalidated' OR "invalidated_at" IS NOT NULL),
	CONSTRAINT "approval_active_no_invalidated_time_check" CHECK ("state" = 'Invalidated' OR "invalidated_at" IS NULL)
);
--> statement-breakpoint
CREATE TABLE "authorization" (
	"authorization_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"approval_id" uuid NOT NULL,
	"content_hash" text NOT NULL,
	"action" "authority_action" NOT NULL,
	"subject_id" text NOT NULL,
	"amount_minor" integer,
	"version" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"single_use" boolean DEFAULT true NOT NULL,
	"consumed_at" timestamp with time zone,
	CONSTRAINT "authorization_content_hash_check" CHECK (length(btrim("content_hash")) > 0),
	CONSTRAINT "authorization_subject_id_check" CHECK (length(btrim("subject_id")) > 0),
	CONSTRAINT "authorization_version_check" CHECK ("version" >= 1),
	CONSTRAINT "authorization_amount_non_negative_check" CHECK ("amount_minor" IS NULL OR "amount_minor" >= 0),
	CONSTRAINT "authorization_amount_required_check" CHECK ("action" NOT IN ('refund', 'over_cap') OR "amount_minor" IS NOT NULL),
	CONSTRAINT "authorization_single_use_check" CHECK ("single_use" = true)
);
--> statement-breakpoint
ALTER TABLE "content_plan" ADD CONSTRAINT "content_plan_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_plan" ADD CONSTRAINT "content_plan_strategy_id_strategy_strategy_id_fk" FOREIGN KEY ("strategy_id") REFERENCES "public"."strategy"("strategy_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_item" ADD CONSTRAINT "content_item_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_item" ADD CONSTRAINT "content_item_plan_id_content_plan_plan_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."content_plan"("plan_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_item" ADD CONSTRAINT "content_item_brief_id_creative_brief_brief_id_fk" FOREIGN KEY ("brief_id") REFERENCES "public"."creative_brief"("brief_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "render_job" ADD CONSTRAINT "render_job_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "render_job" ADD CONSTRAINT "render_job_content_item_id_content_item_content_item_id_fk" FOREIGN KEY ("content_item_id") REFERENCES "public"."content_item"("content_item_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_evaluation" ADD CONSTRAINT "content_evaluation_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_evaluation" ADD CONSTRAINT "content_evaluation_content_item_id_content_item_content_item_id_fk" FOREIGN KEY ("content_item_id") REFERENCES "public"."content_item"("content_item_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_item" ADD CONSTRAINT "review_item_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_item_id_review_item_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."review_item"("item_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "authorization" ADD CONSTRAINT "authorization_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "authorization" ADD CONSTRAINT "authorization_approval_id_approval_approval_id_fk" FOREIGN KEY ("approval_id") REFERENCES "public"."approval"("approval_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "content_plan_project_created_idx" ON "content_plan" USING btree ("project_id","created_at" DESC);--> statement-breakpoint
CREATE INDEX "content_item_project_state_updated_idx" ON "content_item" USING btree ("project_id","state","updated_at" DESC);--> statement-breakpoint
CREATE INDEX "content_item_plan_idx" ON "content_item" USING btree ("project_id","plan_id");--> statement-breakpoint
CREATE INDEX "render_job_project_item_idx" ON "render_job" USING btree ("project_id","content_item_id");--> statement-breakpoint
CREATE INDEX "render_job_status_created_idx" ON "render_job" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "content_evaluation_project_item_version_hash_idx" ON "content_evaluation" USING btree ("project_id","content_item_id","version","content_hash");--> statement-breakpoint
CREATE INDEX "review_item_project_state_updated_idx" ON "review_item" USING btree ("project_id","state","updated_at" DESC);--> statement-breakpoint
CREATE INDEX "review_item_project_updated_item_idx" ON "review_item" USING btree ("project_id","updated_at" DESC,"item_id");--> statement-breakpoint
CREATE INDEX "approval_project_item_version_hash_idx" ON "approval" USING btree ("project_id","item_id","version","content_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "approval_active_unique" ON "approval" USING btree ("item_id","version","content_hash") WHERE "state" = 'Active';--> statement-breakpoint
CREATE INDEX "authorization_project_approval_idx" ON "authorization" USING btree ("project_id","approval_id");--> statement-breakpoint
CREATE INDEX "authorization_project_expires_idx" ON "authorization" USING btree ("project_id","expires_at");--> statement-breakpoint
CREATE FUNCTION "approval_immutable_guard"() RETURNS trigger LANGUAGE plpgsql AS $body$
BEGIN
	IF NEW.project_id IS DISTINCT FROM OLD.project_id
		OR NEW.item_id IS DISTINCT FROM OLD.item_id
		OR NEW.version IS DISTINCT FROM OLD.version
		OR NEW.content_hash IS DISTINCT FROM OLD.content_hash
		OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
		OR NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at THEN
		RAISE EXCEPTION 'approval_immutable: the bound approval tuple is immutable'
			USING ERRCODE = 'restrict_violation';
	END IF;
	IF OLD.state = 'Invalidated' AND NEW.state IS DISTINCT FROM OLD.state THEN
		RAISE EXCEPTION 'approval_immutable: an invalidated approval is never reactivated'
			USING ERRCODE = 'restrict_violation';
	END IF;
	IF OLD.invalidated_at IS NOT NULL AND NEW.invalidated_at IS DISTINCT FROM OLD.invalidated_at THEN
		RAISE EXCEPTION 'approval_immutable: invalidated_at is set once and never changed'
			USING ERRCODE = 'restrict_violation';
	END IF;
	RETURN NEW;
END;
$body$;--> statement-breakpoint
CREATE TRIGGER "approval_immutable_trigger" BEFORE UPDATE ON "approval" FOR EACH ROW EXECUTE FUNCTION "approval_immutable_guard"();--> statement-breakpoint