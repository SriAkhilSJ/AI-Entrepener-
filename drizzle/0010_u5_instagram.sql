-- u5-instagram: Instagram publication intents, insight snapshots, comments,
-- DM conversations/messages and webhook dedupe. Additive only.
--
-- Table names carry the `instagram_` prefix because the retired foundation
-- already owns tables named `publication` (0001_voice) and `comment` (0000_init).

CREATE TYPE "public"."instagram_publication_kind" AS ENUM('image', 'carousel', 'reel');--> statement-breakpoint
CREATE TYPE "public"."instagram_publication_state" AS ENUM('Pending', 'Publishing', 'Reconciling', 'RateLimited', 'ManualReview', 'Published', 'Failed', 'BlockedReconnect');--> statement-breakpoint
CREATE TYPE "public"."instagram_insight_level" AS ENUM('account', 'media');--> statement-breakpoint
CREATE TYPE "public"."instagram_insight_source" AS ENUM('instagram_native_insight', 'instagram_story_link_click');--> statement-breakpoint
CREATE TYPE "public"."instagram_comment_kind" AS ENUM('comment', 'mention');--> statement-breakpoint
CREATE TYPE "public"."instagram_comment_state" AS ENUM('New', 'Reviewed', 'Replied', 'Ignored');--> statement-breakpoint
CREATE TYPE "public"."instagram_conversation_state" AS ENUM('Open', 'WindowExpired', 'Closed');--> statement-breakpoint
CREATE TYPE "public"."instagram_conversation_outcome" AS ENUM('None', 'Qualified', 'NotQualified', 'LinkShared', 'Purchased', 'Declined');--> statement-breakpoint
CREATE TYPE "public"."instagram_dm_direction" AS ENUM('inbound', 'outbound');--> statement-breakpoint
CREATE TYPE "public"."instagram_dm_state" AS ENUM('Received', 'Pending', 'Reconciling', 'RateLimited', 'ManualReview', 'Sent', 'Failed', 'BlockedReconnect');--> statement-breakpoint
CREATE TYPE "public"."instagram_webhook_field" AS ENUM('comments', 'messages', 'mentions');--> statement-breakpoint

CREATE TABLE "instagram_publication" (
	"publication_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"operation_ref" text NOT NULL,
	"review_item_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"content_hash" text NOT NULL,
	"kind" "instagram_publication_kind" NOT NULL,
	"payload" jsonb NOT NULL,
	"operation_marker" text NOT NULL,
	"state" "instagram_publication_state" DEFAULT 'Pending' NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"platform_post_id" text,
	"permalink" text,
	"failure_code" text,
	"failure_reason" text,
	"next_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	CONSTRAINT "instagram_publication_version_check" CHECK ("version" >= 1),
	CONSTRAINT "instagram_publication_attempt_check" CHECK ("attempt" >= 1 AND "attempt" <= 3),
	CONSTRAINT "instagram_publication_nonblank_check" CHECK (length(btrim("operation_ref")) > 0 AND length(btrim("content_hash")) > 0 AND length(btrim("operation_marker")) > 0),
	CONSTRAINT "instagram_publication_published_check" CHECK ("state" <> 'Published' OR ("platform_post_id" IS NOT NULL AND length(btrim("platform_post_id")) > 0 AND "permalink" IS NOT NULL AND length(btrim("permalink")) > 0 AND "published_at" IS NOT NULL)),
	CONSTRAINT "instagram_publication_failed_check" CHECK ("state" <> 'Failed' OR ("failure_code" IS NOT NULL AND length(btrim("failure_code")) > 0 AND "failure_reason" IS NOT NULL AND length(btrim("failure_reason")) > 0)),
	CONSTRAINT "instagram_publication_blocked_check" CHECK ("state" <> 'BlockedReconnect' OR "failure_code" = 'TOKEN_REVOKED'),
	CONSTRAINT "instagram_publication_ratelimited_check" CHECK ("state" <> 'RateLimited' OR ("next_attempt_at" IS NOT NULL AND "failure_code" = 'RATE_LIMITED')),
	CONSTRAINT "instagram_publication_manualreview_check" CHECK ("state" <> 'ManualReview' OR ("failure_code" IS NOT NULL AND length(btrim("failure_code")) > 0 AND "failure_reason" IS NOT NULL AND length(btrim("failure_reason")) > 0))
);
--> statement-breakpoint
CREATE INDEX "instagram_publication_project_state_updated_idx" ON "instagram_publication" USING btree ("project_id","state","updated_at" DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX "instagram_publication_project_operation_ref_unique" ON "instagram_publication" USING btree ("project_id","operation_ref");
--> statement-breakpoint
CREATE INDEX "instagram_publication_project_review_version_hash_idx" ON "instagram_publication" USING btree ("project_id","review_item_id","version","content_hash");
--> statement-breakpoint
CREATE UNIQUE INDEX "instagram_publication_project_platform_post_unique" ON "instagram_publication" USING btree ("project_id","platform_post_id") WHERE "platform_post_id" IS NOT NULL;
--> statement-breakpoint

CREATE TABLE "instagram_insight_snapshot" (
	"snapshot_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"level" "instagram_insight_level" NOT NULL,
	"publication_id" uuid,
	"provider_object_id" text,
	"source" "instagram_insight_source" NOT NULL,
	"metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"window_end" timestamp with time zone NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"dedupe_key" text NOT NULL,
	CONSTRAINT "instagram_insight_level_link_check" CHECK (("level" = 'account' AND "publication_id" IS NULL) OR ("level" = 'media' AND "publication_id" IS NOT NULL)),
	CONSTRAINT "instagram_insight_metrics_object_check" CHECK (jsonb_typeof("metrics") = 'object'),
	CONSTRAINT "instagram_insight_window_check" CHECK ("window_end" > "window_start"),
	CONSTRAINT "instagram_insight_dedupe_nonblank_check" CHECK (length(btrim("dedupe_key")) > 0)
);
--> statement-breakpoint
CREATE INDEX "instagram_insight_project_level_fetched_idx" ON "instagram_insight_snapshot" USING btree ("project_id","level","fetched_at" DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX "instagram_insight_dedupe_key_unique" ON "instagram_insight_snapshot" USING btree ("dedupe_key");
--> statement-breakpoint

CREATE TABLE "instagram_comment" (
	"comment_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"provider_comment_id" text NOT NULL,
	"provider_media_id" text,
	"publication_id" uuid,
	"author_ref" text NOT NULL,
	"text" text NOT NULL,
	"kind" "instagram_comment_kind" NOT NULL,
	"posted_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"state" "instagram_comment_state" DEFAULT 'New' NOT NULL,
	CONSTRAINT "instagram_comment_provider_id_nonblank_check" CHECK (length(btrim("provider_comment_id")) > 0)
);
--> statement-breakpoint
CREATE INDEX "instagram_comment_project_received_idx" ON "instagram_comment" USING btree ("project_id","received_at" DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX "instagram_comment_project_provider_id_unique" ON "instagram_comment" USING btree ("project_id","provider_comment_id");
--> statement-breakpoint

CREATE TABLE "instagram_conversation" (
	"conversation_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"participant_ref" text NOT NULL,
	"state" "instagram_conversation_state" DEFAULT 'Open' NOT NULL,
	"last_inbound_at" timestamp with time zone NOT NULL,
	"window_expires_at" timestamp with time zone NOT NULL,
	"qualified" boolean DEFAULT false NOT NULL,
	"outcome" "instagram_conversation_outcome" DEFAULT 'None' NOT NULL,
	"outcome_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "instagram_conversation_participant_nonblank_check" CHECK (length(btrim("participant_ref")) > 0),
	CONSTRAINT "instagram_conversation_window_check" CHECK ("window_expires_at" = "last_inbound_at" + interval '24 hours')
);
--> statement-breakpoint
CREATE INDEX "instagram_conversation_project_updated_idx" ON "instagram_conversation" USING btree ("project_id","updated_at" DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX "instagram_conversation_project_participant_unique" ON "instagram_conversation" USING btree ("project_id","participant_ref");
--> statement-breakpoint

CREATE TABLE "instagram_dm_message" (
	"message_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL REFERENCES "instagram_conversation"("conversation_id") ON DELETE CASCADE,
	"direction" "instagram_dm_direction" NOT NULL,
	"provider_message_id" text,
	"text" text NOT NULL,
	"operation_ref" text,
	"operation_marker" text,
	"review_item_id" uuid,
	"content_hash" text,
	"state" "instagram_dm_state" NOT NULL,
	"attempt" integer,
	"failure_code" text,
	"failure_reason" text,
	"next_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "instagram_dm_message_attempt_check" CHECK ("attempt" IS NULL OR ("attempt" >= 1 AND "attempt" <= 3)),
	CONSTRAINT "instagram_dm_message_inbound_received_check" CHECK ("direction" <> 'inbound' OR ("state" = 'Received' AND "provider_message_id" IS NOT NULL AND length(btrim("provider_message_id")) > 0)),
	CONSTRAINT "instagram_dm_message_sent_check" CHECK ("state" <> 'Sent' OR ("direction" = 'outbound' AND "provider_message_id" IS NOT NULL AND length(btrim("provider_message_id")) > 0 AND "sent_at" IS NOT NULL)),
	CONSTRAINT "instagram_dm_message_pending_check" CHECK ("state" <> 'Pending' OR ("direction" = 'outbound' AND "operation_ref" IS NOT NULL AND length(btrim("operation_ref")) > 0 AND "operation_marker" IS NOT NULL AND length(btrim("operation_marker")) > 0 AND "attempt" IS NOT NULL)),
	CONSTRAINT "instagram_dm_message_failed_check" CHECK ("state" <> 'Failed' OR ("failure_code" IS NOT NULL AND length(btrim("failure_code")) > 0 AND "failure_reason" IS NOT NULL AND length(btrim("failure_reason")) > 0)),
	CONSTRAINT "instagram_dm_message_blocked_check" CHECK ("state" <> 'BlockedReconnect' OR "failure_code" = 'TOKEN_REVOKED'),
	CONSTRAINT "instagram_dm_message_ratelimited_check" CHECK ("state" <> 'RateLimited' OR ("next_attempt_at" IS NOT NULL AND "failure_code" = 'RATE_LIMITED')),
	CONSTRAINT "instagram_dm_message_manualreview_check" CHECK ("state" <> 'ManualReview' OR ("failure_code" IS NOT NULL AND length(btrim("failure_code")) > 0 AND "failure_reason" IS NOT NULL AND length(btrim("failure_reason")) > 0)),
	CONSTRAINT "instagram_dm_message_provider_id_nonblank_check" CHECK ("provider_message_id" IS NULL OR length(btrim("provider_message_id")) > 0)
);
--> statement-breakpoint
CREATE INDEX "instagram_dm_project_state_updated_idx" ON "instagram_dm_message" USING btree ("project_id","state","updated_at" DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX "instagram_dm_project_provider_message_unique" ON "instagram_dm_message" USING btree ("project_id","provider_message_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "instagram_dm_project_operation_ref_unique" ON "instagram_dm_message" USING btree ("project_id","operation_ref") WHERE "operation_ref" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "instagram_dm_project_conversation_created_idx" ON "instagram_dm_message" USING btree ("project_id","conversation_id","created_at" DESC);
--> statement-breakpoint

CREATE TABLE "instagram_webhook_event" (
	"event_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"provider_event_id" text NOT NULL,
	"field" "instagram_webhook_field" NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	CONSTRAINT "instagram_webhook_provider_event_nonblank_check" CHECK (length(btrim("provider_event_id")) > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "instagram_webhook_project_provider_event_unique" ON "instagram_webhook_event" USING btree ("project_id","provider_event_id");
--> statement-breakpoint
