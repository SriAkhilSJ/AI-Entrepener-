CREATE TYPE "public"."change_outcome" AS ENUM('improved', 'flat', 'worse');--> statement-breakpoint
CREATE TYPE "public"."funnel_gate" AS ENUM('impressions', 'engagement', 'clicks', 'visits', 'sales');--> statement-breakpoint
CREATE TYPE "public"."plan_change_state" AS ENUM('proposed', 'approved', 'applied', 'reverted', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."playbook_confidence" AS ENUM('weak', 'moderate', 'strong');--> statement-breakpoint
CREATE TYPE "public"."playbook_kind" AS ENUM('hook', 'format', 'timing', 'price', 'topic', 'length');--> statement-breakpoint
CREATE TYPE "public"."run_state" AS ENUM('running', 'produced', 'nothing', 'defect', 'failed', 'missed');--> statement-breakpoint
CREATE TYPE "public"."run_trigger" AS ENUM('daily', 'manual', 'catch_up');--> statement-breakpoint
CREATE TABLE "plan_change" (
	"plan_change_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"analysis_id" uuid NOT NULL,
	"queue_item_id" uuid,
	"weakest_gate" "funnel_gate" NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"chosen" text NOT NULL,
	"expected_effect" text NOT NULL,
	"baseline_sales_count" integer NOT NULL,
	"baseline_gate_value" double precision NOT NULL,
	"state" "plan_change_state" DEFAULT 'proposed' NOT NULL,
	"applied_at" timestamp with time zone,
	"outcome_measured_at" timestamp with time zone,
	"outcome" "change_outcome"
);
--> statement-breakpoint
CREATE TABLE "playbook_entry" (
	"playbook_entry_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pattern" text NOT NULL,
	"kind" "playbook_kind" NOT NULL,
	"evidence_post_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"evidence_summary" text NOT NULL,
	"confidence" "playbook_confidence" NOT NULL,
	"uses" integer DEFAULT 0 NOT NULL,
	"wins" integer DEFAULT 0 NOT NULL,
	"first_seen_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"retired_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "run" (
	"run_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trigger" "run_trigger" NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"state" "run_state" DEFAULT 'running' NOT NULL,
	"angle" text,
	"angle_basis" text,
	"tokens_used" integer DEFAULT 0 NOT NULL,
	"post_drafts" integer DEFAULT 0 NOT NULL,
	"reply_drafts" integer DEFAULT 0 NOT NULL,
	"listing_drafts" integer DEFAULT 0 NOT NULL,
	"refused_drafts" integer DEFAULT 0 NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "stop_loss_state" (
	"stop_loss_state_id" text PRIMARY KEY DEFAULT 'primary' NOT NULL,
	"consecutive_zero_sale_weeks" integer DEFAULT 0 NOT NULL,
	"fired_at" timestamp with time zone,
	"reason" text,
	"last_counted_week_start" date,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "weekly_analysis" (
	"analysis_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"week_start" date NOT NULL,
	"week_end" date NOT NULL,
	"sales_count" integer NOT NULL,
	"revenue_paise" integer NOT NULL,
	"clicks" integer NOT NULL,
	"visits" integer NOT NULL,
	"reach" integer NOT NULL,
	"engagement" integer DEFAULT 0 NOT NULL,
	"weakest_gate" "funnel_gate" NOT NULL,
	"gate_numbers" text NOT NULL,
	"per_post" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sentence" text NOT NULL,
	"compared_to_analysis_id" uuid,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plan_change" ADD CONSTRAINT "plan_change_analysis_id_weekly_analysis_analysis_id_fk" FOREIGN KEY ("analysis_id") REFERENCES "public"."weekly_analysis"("analysis_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plan_change_analysis_idx" ON "plan_change" USING btree ("analysis_id");--> statement-breakpoint
CREATE UNIQUE INDEX "playbook_entry_pattern_kind_idx" ON "playbook_entry" USING btree ("pattern","kind");--> statement-breakpoint
CREATE INDEX "run_started_at_idx" ON "run" USING btree ("started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "weekly_analysis_week_start_idx" ON "weekly_analysis" USING btree ("week_start");--> statement-breakpoint
CREATE INDEX "weekly_analysis_created_at_idx" ON "weekly_analysis" USING btree ("created_at");