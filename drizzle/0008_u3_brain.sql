-- u3-brain: sourced research, the strategy and creative brief, and the decision
-- record. Additive only.
--
-- Research provenance is enforced here, not only in the repository: the
-- report's provider/model pair is set once from the first successful search call
-- and the BEFORE UPDATE trigger refuses any later change or clear (BR3.4).
-- An Incomplete report must persist what was missing and why (BR3.2).

CREATE TYPE "public"."research_report_status" AS ENUM('Running', 'Complete', 'Incomplete', 'StrategyReady');--> statement-breakpoint
CREATE TYPE "public"."creative_brief_format" AS ENUM('single_image', 'carousel', 'reel');--> statement-breakpoint
CREATE TYPE "public"."decision_record_state" AS ENUM('Open', 'Proposed', 'Decided', 'Withdrawn');--> statement-breakpoint
CREATE TABLE "research_report" (
	"report_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"niche" text NOT NULL,
	"status" "research_report_status" DEFAULT 'Running' NOT NULL,
	"provider" text,
	"model" text,
	"contributors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"problems" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"demand" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"competitors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"trends" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"gaps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"missing_sections" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"failure_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_report_niche_check" CHECK (length(btrim("niche")) between 1 and 200),
	CONSTRAINT "research_report_provider_pair_check" CHECK (("provider" IS NULL) = ("model" IS NULL)),
	CONSTRAINT "research_report_provider_non_blank_check" CHECK (("provider" IS NULL OR length(btrim("provider")) > 0) AND ("model" IS NULL OR length(btrim("model")) > 0)),
	CONSTRAINT "research_report_contributors_array_check" CHECK (jsonb_typeof("contributors") = 'array'),
	CONSTRAINT "research_report_sections_array_check" CHECK (jsonb_typeof("problems") = 'array' AND jsonb_typeof("demand") = 'array' AND jsonb_typeof("competitors") = 'array' AND jsonb_typeof("trends") = 'array' AND jsonb_typeof("gaps") = 'array'),
	CONSTRAINT "research_report_missing_sections_valid_check" CHECK (jsonb_typeof("missing_sections") = 'array' AND "missing_sections" <@ '["problems","demand","competitors","trends","gaps"]'::jsonb),
	CONSTRAINT "research_report_incomplete_needs_missing_check" CHECK ("status" <> 'Incomplete' OR (jsonb_typeof("missing_sections") = 'array' AND jsonb_array_length("missing_sections") >= 1 AND "failure_reason" IS NOT NULL AND length(btrim("failure_reason")) > 0)),
	CONSTRAINT "research_report_non_incomplete_clean_check" CHECK ("status" = 'Incomplete' OR ("missing_sections" = '[]'::jsonb AND "failure_reason" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "opportunity" (
	"opportunity_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"report_id" uuid NOT NULL,
	"title" text NOT NULL,
	"monetisation" text NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "opportunity_title_check" CHECK (length(btrim("title")) > 0),
	CONSTRAINT "opportunity_monetisation_check" CHECK (length(btrim("monetisation")) > 0),
	CONSTRAINT "opportunity_evidence_array_check" CHECK (jsonb_typeof("evidence") = 'array')
);
--> statement-breakpoint
CREATE TABLE "affiliate_candidate" (
	"candidate_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"report_id" uuid NOT NULL,
	"program" text NOT NULL,
	"commission" text,
	"payout_terms" text,
	"cookie_window_days" integer,
	"source_url" text NOT NULL,
	"missing_notes" jsonb,
	CONSTRAINT "affiliate_candidate_program_check" CHECK (length(btrim("program")) > 0),
	CONSTRAINT "affiliate_candidate_source_url_check" CHECK (length(btrim("source_url")) > 0),
	CONSTRAINT "affiliate_candidate_cookie_window_days_check" CHECK ("cookie_window_days" IS NULL OR "cookie_window_days" >= 0),
	CONSTRAINT "affiliate_candidate_missing_notes_object_check" CHECK ("missing_notes" IS NULL OR jsonb_typeof("missing_notes") = 'object')
);
--> statement-breakpoint
CREATE TABLE "source" (
	"source_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"report_id" uuid NOT NULL,
	"claim_key" text NOT NULL,
	"url" text NOT NULL,
	"title" text NOT NULL,
	"accessed_at" timestamp with time zone NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"excerpt" text,
	"reverified" boolean DEFAULT true NOT NULL,
	CONSTRAINT "source_claim_key_check" CHECK (length(btrim("claim_key")) > 0),
	CONSTRAINT "source_url_check" CHECK (length(btrim("url")) > 0),
	CONSTRAINT "source_title_check" CHECK (length(btrim("title")) > 0),
	CONSTRAINT "source_provider_check" CHECK (length(btrim("provider")) > 0),
	CONSTRAINT "source_model_check" CHECK (length(btrim("model")) > 0)
);
--> statement-breakpoint
CREATE TABLE "strategy" (
	"strategy_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"report_id" uuid NOT NULL,
	"niche" text NOT NULL,
	"audience" text NOT NULL,
	"offer" jsonb NOT NULL,
	"angle" text NOT NULL,
	"alternatives" jsonb NOT NULL,
	"sources" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "strategy_niche_check" CHECK (length(btrim("niche")) between 1 and 200),
	CONSTRAINT "strategy_audience_check" CHECK (length(btrim("audience")) > 0),
	CONSTRAINT "strategy_angle_check" CHECK (length(btrim("angle")) > 0),
	CONSTRAINT "strategy_offer_shape_check" CHECK (jsonb_typeof("offer") = 'object' AND "offer"->>'kind' IN ('affiliate', 'own_product', 'content') AND jsonb_typeof("offer"->'proposition') = 'string' AND length(btrim("offer"->>'proposition')) > 0),
	CONSTRAINT "strategy_alternatives_count_check" CHECK (jsonb_typeof("alternatives") = 'array' AND jsonb_array_length("alternatives") >= 2),
	CONSTRAINT "strategy_sources_non_empty_check" CHECK (jsonb_typeof("sources") = 'array' AND jsonb_array_length("sources") >= 1)
);
--> statement-breakpoint
CREATE TABLE "creative_brief" (
	"brief_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"strategy_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"format" "creative_brief_format" NOT NULL,
	"objective" text NOT NULL,
	"key_message" text NOT NULL,
	"call_to_action" text NOT NULL,
	"must_include" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"must_avoid" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "creative_brief_objective_check" CHECK (length(btrim("objective")) > 0),
	CONSTRAINT "creative_brief_key_message_check" CHECK (length(btrim("key_message")) > 0),
	CONSTRAINT "creative_brief_call_to_action_check" CHECK (length(btrim("call_to_action")) > 0),
	CONSTRAINT "creative_brief_must_include_array_check" CHECK (jsonb_typeof("must_include") = 'array'),
	CONSTRAINT "creative_brief_must_avoid_array_check" CHECK (jsonb_typeof("must_avoid") = 'array')
);
--> statement-breakpoint
CREATE TABLE "decision_record" (
	"decision_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"strategy_id" uuid NOT NULL,
	"state" "decision_record_state" DEFAULT 'Open' NOT NULL,
	"provider" text,
	"model" text,
	"objective" text NOT NULL,
	"hypothesis" text NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"expected" text NOT NULL,
	"actual" text,
	"evaluation" text,
	"next" text,
	"proposed_change" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "decision_record_provider_pair_check" CHECK (("provider" IS NULL) = ("model" IS NULL)),
	CONSTRAINT "decision_record_objective_check" CHECK (length(btrim("objective")) > 0),
	CONSTRAINT "decision_record_hypothesis_check" CHECK (length(btrim("hypothesis")) > 0),
	CONSTRAINT "decision_record_evidence_array_check" CHECK (jsonb_typeof("evidence") = 'array'),
	CONSTRAINT "decision_record_expected_check" CHECK (length(btrim("expected")) > 0),
	CONSTRAINT "decision_record_proposed_change_shape_check" CHECK ("proposed_change" IS NULL OR (jsonb_typeof("proposed_change") = 'object' AND "proposed_change" ? 'scope' AND "proposed_change" ? 'isNicheChange' AND "proposed_change" ? 'current' AND "proposed_change" ? 'proposed' AND "proposed_change" ? 'evidence' AND "proposed_change"->>'scope' IN ('offer', 'format', 'angle', 'niche') AND jsonb_typeof("proposed_change"->'isNicheChange') = 'boolean' AND jsonb_typeof("proposed_change"->'current') = 'string' AND jsonb_typeof("proposed_change"->'proposed') = 'string' AND jsonb_typeof("proposed_change"->'evidence') = 'object' AND (("proposed_change"->>'scope' = 'niche') = ("proposed_change"->>'isNicheChange')::boolean)))
);
--> statement-breakpoint
ALTER TABLE "research_report" ADD CONSTRAINT "research_report_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity" ADD CONSTRAINT "opportunity_report_id_research_report_report_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."research_report"("report_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "affiliate_candidate" ADD CONSTRAINT "affiliate_candidate_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "affiliate_candidate" ADD CONSTRAINT "affiliate_candidate_report_id_research_report_report_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."research_report"("report_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source" ADD CONSTRAINT "source_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source" ADD CONSTRAINT "source_report_id_research_report_report_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."research_report"("report_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy" ADD CONSTRAINT "strategy_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy" ADD CONSTRAINT "strategy_report_id_research_report_report_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."research_report"("report_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_brief" ADD CONSTRAINT "creative_brief_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_brief" ADD CONSTRAINT "creative_brief_strategy_id_strategy_strategy_id_fk" FOREIGN KEY ("strategy_id") REFERENCES "public"."strategy"("strategy_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_record" ADD CONSTRAINT "decision_record_project_id_project_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_record" ADD CONSTRAINT "decision_record_strategy_id_strategy_strategy_id_fk" FOREIGN KEY ("strategy_id") REFERENCES "public"."strategy"("strategy_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "research_report_project_created_idx" ON "research_report" USING btree ("project_id","created_at" DESC);--> statement-breakpoint
CREATE INDEX "opportunity_project_report_idx" ON "opportunity" USING btree ("project_id","report_id");--> statement-breakpoint
CREATE INDEX "affiliate_candidate_project_report_idx" ON "affiliate_candidate" USING btree ("project_id","report_id");--> statement-breakpoint
CREATE INDEX "source_project_report_idx" ON "source" USING btree ("project_id","report_id");--> statement-breakpoint
CREATE INDEX "strategy_project_report_idx" ON "strategy" USING btree ("project_id","report_id");--> statement-breakpoint
CREATE INDEX "strategy_project_created_idx" ON "strategy" USING btree ("project_id","created_at" DESC);--> statement-breakpoint
CREATE UNIQUE INDEX "strategy_report_unique" ON "strategy" USING btree ("report_id");--> statement-breakpoint
CREATE INDEX "creative_brief_project_strategy_idx" ON "creative_brief" USING btree ("project_id","strategy_id");--> statement-breakpoint
CREATE UNIQUE INDEX "creative_brief_strategy_unique" ON "creative_brief" USING btree ("strategy_id");--> statement-breakpoint
CREATE INDEX "decision_record_project_strategy_idx" ON "decision_record" USING btree ("project_id","strategy_id");--> statement-breakpoint
CREATE INDEX "decision_record_project_created_idx" ON "decision_record" USING btree ("project_id","created_at" DESC);--> statement-breakpoint
CREATE FUNCTION "research_report_provider_immutable"() RETURNS trigger LANGUAGE plpgsql AS $body$
BEGIN
	IF OLD.provider IS NOT NULL OR OLD.model IS NOT NULL THEN
		IF NEW.provider IS DISTINCT FROM OLD.provider OR NEW.model IS DISTINCT FROM OLD.model THEN
			RAISE EXCEPTION 'research_report_provider_set_once: provider and model are immutable once set from the first successful search call (BR3.4)'
				USING ERRCODE = 'restrict_violation';
		END IF;
	END IF;
	RETURN NEW;
END;
$body$;--> statement-breakpoint
CREATE TRIGGER "research_report_provider_set_once" BEFORE UPDATE ON "research_report" FOR EACH ROW EXECUTE FUNCTION "research_report_provider_immutable"();--> statement-breakpoint
CREATE FUNCTION "decision_record_guard"() RETURNS trigger LANGUAGE plpgsql AS $body$
BEGIN
	IF NEW.expected IS DISTINCT FROM OLD.expected THEN
		RAISE EXCEPTION 'decision_record expected is immutable (BR3.10)'
			USING ERRCODE = 'restrict_violation';
	END IF;
	IF OLD.proposed_change IS NOT NULL AND NEW.proposed_change IS DISTINCT FROM OLD.proposed_change THEN
		RAISE EXCEPTION 'decision_record holds at most one proposedChange (BR3.8)'
			USING ERRCODE = 'restrict_violation';
	END IF;
	RETURN NEW;
END;
$body$;--> statement-breakpoint
CREATE TRIGGER "decision_record_guard_trigger" BEFORE UPDATE ON "decision_record" FOR EACH ROW EXECUTE FUNCTION "decision_record_guard"();--> statement-breakpoint