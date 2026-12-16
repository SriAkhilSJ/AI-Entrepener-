-- u7-learning: the C7 MetricsVault projection (fact + derived daily rollup),
-- the append-only playbook (entries + immutable evidence rows), weekly analyses,
-- plan changes and experiments. Additive only; every table is prefixed
-- `learning_` so no retired table (playbook_entry, weekly_analysis, plan_change,
-- stop_loss_state) is touched or collides.

CREATE TYPE "public"."learning_fact_kind" AS ENUM('impression', 'reach', 'click', 'sale', 'spend', 'comment', 'dm');--> statement-breakpoint
CREATE TYPE "public"."learning_pattern_kind" AS ENUM('weak_gate', 'hook', 'format', 'angle', 'offer', 'cta');--> statement-breakpoint
CREATE TYPE "public"."learning_gate" AS ENUM('reach', 'engagement', 'clicks', 'sales');--> statement-breakpoint
CREATE TYPE "public"."learning_confidence" AS ENUM('low', 'medium', 'high');--> statement-breakpoint
CREATE TYPE "public"."learning_playbook_state" AS ENUM('Active', 'Retired');--> statement-breakpoint
CREATE TYPE "public"."learning_evidence_outcome" AS ENUM('improved', 'worse', 'neutral');--> statement-breakpoint
CREATE TYPE "public"."learning_analysis_state" AS ENUM('NotEnoughData', 'Ready');--> statement-breakpoint
CREATE TYPE "public"."learning_plan_scope" AS ENUM('offer', 'format', 'angle', 'niche');--> statement-breakpoint
CREATE TYPE "public"."learning_plan_state" AS ENUM('Proposed', 'Approved', 'Applied', 'Succeeded', 'Failed', 'Inconclusive', 'Rejected', 'Superseded');--> statement-breakpoint
CREATE TYPE "public"."learning_experiment_state" AS ENUM('Planned', 'Running', 'Succeeded', 'Failed', 'Inconclusive');--> statement-breakpoint

CREATE TABLE "learning_metric_fact" (
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"fact_id" text NOT NULL,
	"kind" "learning_fact_kind" NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	PRIMARY KEY ("project_id", "fact_id"),
	CONSTRAINT "learning_metric_fact_fact_id_check" CHECK (length(btrim("fact_id")) between 1 and 200),
	CONSTRAINT "learning_metric_fact_payload_object_check" CHECK (jsonb_typeof("payload") = 'object')
);
--> statement-breakpoint
CREATE INDEX "learning_metric_fact_project_occurred_idx" ON "learning_metric_fact" USING btree ("project_id","occurred_at","fact_id");--> statement-breakpoint
CREATE INDEX "learning_metric_fact_project_recorded_idx" ON "learning_metric_fact" USING btree ("project_id","recorded_at");--> statement-breakpoint

CREATE TABLE "learning_metric_daily" (
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"date" text NOT NULL,
	"kind" "learning_fact_kind" NOT NULL,
	"count" bigint DEFAULT 0 NOT NULL,
	"amount_minor" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "learning_metric_daily_date_check" CHECK ("date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
	CONSTRAINT "learning_metric_daily_unsigned_safe_check" CHECK ("count" >= 0 AND "count" <= 9007199254740991 AND "amount_minor" >= 0 AND "amount_minor" <= 9007199254740991)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "learning_metric_daily_project_date_kind_unique" ON "learning_metric_daily" USING btree ("project_id","date","kind");--> statement-breakpoint

CREATE TABLE "learning_playbook_entry" (
	"entry_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"pattern_key" text NOT NULL,
	"kind" "learning_pattern_kind" NOT NULL,
	"gate" "learning_gate",
	"pattern" text NOT NULL,
	"confidence" "learning_confidence" NOT NULL,
	"state" "learning_playbook_state" NOT NULL,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_playbook_entry_nonblank_check" CHECK (length(btrim("pattern_key")) > 0 AND length(btrim("pattern")) > 0),
	CONSTRAINT "learning_playbook_entry_retired_at_check" CHECK ("state" <> 'Retired' OR "retired_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "learning_playbook_entry_project_pattern_unique" ON "learning_playbook_entry" USING btree ("project_id","pattern_key");--> statement-breakpoint
CREATE INDEX "learning_playbook_entry_project_state_idx" ON "learning_playbook_entry" USING btree ("project_id","state");--> statement-breakpoint
CREATE INDEX "learning_playbook_entry_project_created_idx" ON "learning_playbook_entry" USING btree ("project_id","created_at","entry_id");--> statement-breakpoint

CREATE TABLE "learning_playbook_evidence" (
	"evidence_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"playbook_entry_id" uuid NOT NULL REFERENCES "learning_playbook_entry"("entry_id"),
	"analysis_id" uuid,
	"experiment_id" uuid,
	"plan_change_id" uuid,
	"decision_id" uuid,
	"observed" text NOT NULL,
	"expected" text NOT NULL,
	"outcome" "learning_evidence_outcome",
	"recorded_at" timestamp with time zone NOT NULL,
	CONSTRAINT "learning_playbook_evidence_nonblank_check" CHECK (length(btrim("observed")) > 0 AND length(btrim("expected")) > 0)
);
--> statement-breakpoint
CREATE INDEX "learning_playbook_evidence_project_entry_recorded_idx" ON "learning_playbook_evidence" USING btree ("project_id","playbook_entry_id","recorded_at","evidence_id");--> statement-breakpoint
CREATE FUNCTION "learning_playbook_evidence_immutable"() RETURNS trigger LANGUAGE plpgsql AS $body$
BEGIN
	RAISE EXCEPTION 'learning_playbook_evidence is append-only: % is refused', TG_OP
		USING ERRCODE = 'restrict_violation';
END;
$body$;--> statement-breakpoint
CREATE TRIGGER "learning_playbook_evidence_write_once" BEFORE UPDATE OR DELETE ON "learning_playbook_evidence" FOR EACH ROW EXECUTE FUNCTION "learning_playbook_evidence_immutable"();--> statement-breakpoint

CREATE TABLE "learning_weekly_analysis" (
	"analysis_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"week_key" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"window_end" timestamp with time zone NOT NULL,
	"state" "learning_analysis_state" NOT NULL,
	"weakest_gate" "learning_gate",
	"gate_numbers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"pattern_summary" text,
	"proposed_plan_change_id" uuid,
	"experiment_id" uuid,
	"owner_input_required" boolean DEFAULT false NOT NULL,
	"owner_question" text,
	"owner_answer" text,
	"answered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_weekly_analysis_week_key_check" CHECK ("week_key" ~ '^[0-9]{4}-W[0-9]{2}$'),
	CONSTRAINT "learning_weekly_analysis_window_check" CHECK ("window_end" > "window_start"),
	CONSTRAINT "learning_weekly_analysis_not_enough_data_check" CHECK ("state" <> 'NotEnoughData' OR ("weakest_gate" IS NULL AND "proposed_plan_change_id" IS NULL AND "experiment_id" IS NULL AND "owner_input_required" = false)),
	CONSTRAINT "learning_weekly_analysis_ready_check" CHECK ("state" <> 'Ready' OR ("weakest_gate" IS NOT NULL AND "gate_numbers" <> '{}'::jsonb)),
	CONSTRAINT "learning_weekly_analysis_owner_question_check" CHECK ("owner_input_required" = false OR ("owner_question" IS NOT NULL AND length(btrim("owner_question")) > 0)),
	CONSTRAINT "learning_weekly_analysis_owner_answer_check" CHECK ("owner_answer" IS NULL OR (length(btrim("owner_answer")) between 1 and 500 AND "answered_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "learning_weekly_analysis_project_week_unique" ON "learning_weekly_analysis" USING btree ("project_id","week_key");--> statement-breakpoint
CREATE UNIQUE INDEX "learning_weekly_analysis_proposed_plan_unique" ON "learning_weekly_analysis" USING btree ("proposed_plan_change_id");--> statement-breakpoint
CREATE INDEX "learning_weekly_analysis_project_created_idx" ON "learning_weekly_analysis" USING btree ("project_id","created_at","analysis_id");--> statement-breakpoint

CREATE TABLE "learning_plan_change" (
	"plan_change_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"scope" "learning_plan_scope" NOT NULL,
	"decision_id" uuid NOT NULL,
	"current" text NOT NULL,
	"proposed" text NOT NULL,
	"evidence" jsonb NOT NULL,
	"attempt" integer NOT NULL,
	"state" "learning_plan_state" NOT NULL,
	"review_item_id" uuid NOT NULL,
	"approval_id" uuid,
	"content_hash" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"applied_at" timestamp with time zone,
	"evaluated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_plan_change_attempt_check" CHECK ("attempt" between 1 and 3),
	CONSTRAINT "learning_plan_change_version_check" CHECK ("version" >= 1),
	CONSTRAINT "learning_plan_change_nonblank_check" CHECK (length(btrim("current")) > 0 AND length(btrim("proposed")) > 0 AND length(btrim("content_hash")) > 0),
	CONSTRAINT "learning_plan_change_evidence_shape_check" CHECK (jsonb_typeof("evidence") = 'object' AND jsonb_typeof("evidence"->'decisionId') = 'string' AND length(btrim("evidence"->>'decisionId')) > 0 AND jsonb_typeof("evidence"->'observed') = 'string' AND length(btrim("evidence"->>'observed')) > 0 AND jsonb_typeof("evidence"->'expected') = 'string' AND length(btrim("evidence"->>'expected')) > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "learning_plan_change_project_review_unique" ON "learning_plan_change" USING btree ("project_id","review_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "learning_plan_change_one_active_project_idx" ON "learning_plan_change" USING btree ("project_id") WHERE "state" IN ('Proposed', 'Approved', 'Applied');--> statement-breakpoint
CREATE UNIQUE INDEX "learning_plan_change_attempt_one_decision_idx" ON "learning_plan_change" USING btree ("project_id","decision_id") WHERE "attempt" = 1 AND "decision_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "learning_plan_change_project_state_idx" ON "learning_plan_change" USING btree ("project_id","state");--> statement-breakpoint
CREATE INDEX "learning_plan_change_project_created_idx" ON "learning_plan_change" USING btree ("project_id","created_at","plan_change_id");--> statement-breakpoint

CREATE TABLE "learning_experiment" (
	"experiment_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"plan_change_id" uuid NOT NULL REFERENCES "learning_plan_change"("plan_change_id"),
	"analysis_id" uuid NOT NULL REFERENCES "learning_weekly_analysis"("analysis_id"),
	"hypothesis" text NOT NULL,
	"gate" "learning_gate" NOT NULL,
	"baseline_value" double precision NOT NULL,
	"target_value" double precision NOT NULL,
	"status" "learning_experiment_state" NOT NULL,
	"started_at" timestamp with time zone,
	"evaluated_at" timestamp with time zone,
	"result_value" double precision,
	"failure_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_experiment_hypothesis_check" CHECK (length(btrim("hypothesis")) > 0),
	CONSTRAINT "learning_experiment_baseline_check" CHECK ("baseline_value" >= 0),
	CONSTRAINT "learning_experiment_target_check" CHECK ("target_value" >= 0),
	CONSTRAINT "learning_experiment_result_check" CHECK ("result_value" IS NULL OR "result_value" >= 0),
	CONSTRAINT "learning_experiment_running_started_check" CHECK ("status" <> 'Running' OR "started_at" IS NOT NULL),
	CONSTRAINT "learning_experiment_evaluated_result_check" CHECK ("status" NOT IN ('Succeeded', 'Failed') OR ("evaluated_at" IS NOT NULL AND "result_value" IS NOT NULL)),
	CONSTRAINT "learning_experiment_inconclusive_evaluated_check" CHECK ("status" <> 'Inconclusive' OR "evaluated_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "learning_experiment_plan_change_unique" ON "learning_experiment" USING btree ("plan_change_id");--> statement-breakpoint
CREATE INDEX "learning_experiment_project_created_idx" ON "learning_experiment" USING btree ("project_id","created_at","experiment_id");--> statement-breakpoint
CREATE INDEX "learning_experiment_project_status_idx" ON "learning_experiment" USING btree ("project_id","status");--> statement-breakpoint
CREATE INDEX "learning_experiment_project_started_idx" ON "learning_experiment" USING btree ("project_id","started_at");--> statement-breakpoint
