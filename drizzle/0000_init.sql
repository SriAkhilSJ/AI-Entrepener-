CREATE TYPE "public"."actor_kind" AS ENUM('ai', 'owner', 'clock', 'system');--> statement-breakpoint
CREATE TYPE "public"."attempt_state" AS ENUM('open', 'closed', 'stranded');--> statement-breakpoint
CREATE TYPE "public"."decision_action" AS ENUM('enqueue', 'approve', 'edit', 'reject', 'reschedule', 'expire', 'hold', 'publish_ok', 'publish_failed', 'publish_unknown', 'publish_missed');--> statement-breakpoint
CREATE TYPE "public"."delivery_state" AS ENUM('delivered', 'undelivered');--> statement-breakpoint
CREATE TYPE "public"."finding_moment" AS ENUM('draft', 'product', 'publish');--> statement-breakpoint
CREATE TYPE "public"."queue_kind" AS ENUM('post', 'reply', 'listing', 'link', 'plan_change');--> statement-breakpoint
CREATE TYPE "public"."queue_state" AS ENUM('waiting', 'approved', 'rejected', 'expired', 'publishing', 'published', 'applied', 'held', 'missed', 'reschedule_required', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."sale_kind" AS ENUM('sale', 'delivery', 'refund', 'click_out');--> statement-breakpoint
CREATE TYPE "public"."schedule_kind" AS ENUM('run', 'publish', 'manufacture', 'read', 'missed_run');--> statement-breakpoint
CREATE TABLE "account" (
	"account_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "activity_entry" (
	"entry_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"actor" "actor_kind" NOT NULL,
	"action" text NOT NULL,
	"run_id" text,
	"item_ref" text,
	"reason" text,
	"supersedes_entry_id" uuid
);
--> statement-breakpoint
CREATE TABLE "attempt" (
	"attempt_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"queue_item_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"state" "attempt_state" DEFAULT 'open' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "comment" (
	"comment_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" text NOT NULL,
	"platform_comment_id" text NOT NULL,
	"post_ref" text NOT NULL,
	"author" text NOT NULL,
	"body" text NOT NULL,
	"seen_at" timestamp with time zone NOT NULL,
	CONSTRAINT "comment_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
CREATE TABLE "decision" (
	"decision_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"queue_item_id" uuid NOT NULL,
	"action" "decision_action" NOT NULL,
	"body" text,
	"scheduled_for" timestamp with time zone,
	"reason" text,
	"decided_at" timestamp with time zone NOT NULL,
	"actor" "actor_kind" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finding" (
	"finding_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subject_ref" text NOT NULL,
	"moment" "finding_moment" NOT NULL,
	"rule" text NOT NULL,
	"plain_reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "heartbeat" (
	"heartbeat_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pending_trigger" (
	"trigger_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"queue_item_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"content_hash" text NOT NULL,
	"approved_body" text NOT NULL,
	"format" text NOT NULL,
	"title" text NOT NULL,
	"price" integer NOT NULL,
	"brief" text NOT NULL,
	"image_ref" text,
	"claims" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reason" text,
	"at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product" (
	"product_id" text PRIMARY KEY NOT NULL,
	"queue_item_id" uuid NOT NULL,
	"file_ref" text NOT NULL,
	"buy_url" text NOT NULL,
	"title" text NOT NULL,
	"format" text NOT NULL,
	"price" integer NOT NULL,
	"guardrail_passed" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "queue_item" (
	"queue_item_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "queue_kind" NOT NULL,
	"state" "queue_state" DEFAULT 'waiting' NOT NULL,
	"scheduled_for" timestamp with time zone,
	"schedule_consumed" boolean DEFAULT false NOT NULL,
	"body" text NOT NULL,
	"hashtags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"image_ref" text,
	"comment_ref" text,
	"claims" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"listing" jsonb,
	"link" jsonb,
	"plan_change" jsonb,
	"error_message" text,
	"last_rejection_reason" text,
	"edited_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_limit" (
	"bucket" text PRIMARY KEY NOT NULL,
	"window_started_at" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reach_snapshot" (
	"snapshot_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" text NOT NULL,
	"captured_at" timestamp with time zone NOT NULL,
	"post_ref" text NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	"likes" integer DEFAULT 0 NOT NULL,
	"comments_count" integer DEFAULT 0 NOT NULL,
	"follows" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"saves" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "reach_snapshot_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
CREATE TABLE "sales_fact" (
	"sales_fact_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" text NOT NULL,
	"sale_id_ref" text,
	"product_ref" text,
	"post_ref" text,
	"platform" text,
	"amount" integer NOT NULL,
	"kind" "sale_kind" NOT NULL,
	"delivery_state" "delivery_state",
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "sales_fact_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
CREATE TABLE "schedule" (
	"schedule_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"queue_item_id" uuid NOT NULL,
	"kind" "schedule_kind" NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"timezone" text DEFAULT 'Asia/Kolkata' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session" (
	"session_id" text PRIMARY KEY NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usage_fact" (
	"usage_fact_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"tokens_in" integer NOT NULL,
	"tokens_out" integer NOT NULL,
	"run_id" text,
	CONSTRAINT "usage_fact_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
CREATE TABLE "visit_fact" (
	"visit_fact_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" text NOT NULL,
	"post_ref" text NOT NULL,
	"visits" integer NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "visit_fact_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_settings" (
	"workspace_id" text PRIMARY KEY DEFAULT 'primary' NOT NULL,
	"niche" text DEFAULT '' NOT NULL,
	"niche_changed_at" timestamp with time zone,
	"model_base_url" text DEFAULT '' NOT NULL,
	"model_name" text DEFAULT '' NOT NULL,
	"key_ref" text DEFAULT '' NOT NULL,
	"payment_provider" text DEFAULT '' NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"paused_by" "actor_kind",
	"paused_reason" text,
	"daily_token_cap" integer DEFAULT 4000 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "attempt" ADD CONSTRAINT "attempt_queue_item_id_queue_item_queue_item_id_fk" FOREIGN KEY ("queue_item_id") REFERENCES "public"."queue_item"("queue_item_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision" ADD CONSTRAINT "decision_queue_item_id_queue_item_queue_item_id_fk" FOREIGN KEY ("queue_item_id") REFERENCES "public"."queue_item"("queue_item_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_queue_item_id_queue_item_queue_item_id_fk" FOREIGN KEY ("queue_item_id") REFERENCES "public"."queue_item"("queue_item_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule" ADD CONSTRAINT "schedule_queue_item_id_queue_item_queue_item_id_fk" FOREIGN KEY ("queue_item_id") REFERENCES "public"."queue_item"("queue_item_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_entry_at_idx" ON "activity_entry" USING btree ("at");--> statement-breakpoint
CREATE UNIQUE INDEX "attempt_one_open_per_item_idx" ON "attempt" USING btree ("queue_item_id") WHERE "attempt"."state" = 'open';--> statement-breakpoint
CREATE INDEX "attempt_state_started_idx" ON "attempt" USING btree ("state","started_at");--> statement-breakpoint
CREATE INDEX "comment_seen_at_idx" ON "comment" USING btree ("seen_at");--> statement-breakpoint
CREATE INDEX "decision_item_decided_idx" ON "decision" USING btree ("queue_item_id","decided_at");--> statement-breakpoint
CREATE INDEX "finding_subject_idx" ON "finding" USING btree ("subject_ref");--> statement-breakpoint
CREATE INDEX "heartbeat_at_idx" ON "heartbeat" USING btree ("at");--> statement-breakpoint
CREATE INDEX "product_item_idx" ON "product" USING btree ("queue_item_id");--> statement-breakpoint
CREATE INDEX "queue_item_state_scheduled_idx" ON "queue_item" USING btree ("state","scheduled_for");--> statement-breakpoint
CREATE INDEX "queue_item_created_at_idx" ON "queue_item" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "reach_snapshot_captured_at_idx" ON "reach_snapshot" USING btree ("captured_at");--> statement-breakpoint
CREATE INDEX "sales_fact_sale_at_idx" ON "sales_fact" USING btree ("sale_id_ref","at");--> statement-breakpoint
CREATE UNIQUE INDEX "schedule_one_per_item_idx" ON "schedule" USING btree ("queue_item_id");--> statement-breakpoint
CREATE INDEX "session_expires_at_idx" ON "session" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "usage_fact_at_idx" ON "usage_fact" USING btree ("at");--> statement-breakpoint
CREATE INDEX "visit_fact_at_idx" ON "visit_fact" USING btree ("at");