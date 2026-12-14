CREATE TYPE "public"."account_link_state" AS ENUM('not_connected', 'connected', 'needs_reauthorisation');--> statement-breakpoint
CREATE TYPE "public"."connection_check_outcome" AS ENUM('ok', 'expired', 'revoked', 'unreachable');--> statement-breakpoint
CREATE TYPE "public"."publication_kind" AS ENUM('post', 'reply', 'listing', 'link');--> statement-breakpoint
CREATE TYPE "public"."publication_state" AS ENUM('pending', 'posted', 'failed', 'unknown');--> statement-breakpoint
CREATE TABLE "account_link" (
	"account_link_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"platform" text DEFAULT 'instagram' NOT NULL,
	"account_ref" text NOT NULL,
	"display_name" text,
	"token_ciphertext" text,
	"token_expires_at" timestamp with time zone,
	"state" "account_link_state" DEFAULT 'not_connected' NOT NULL,
	"last_comment_read_at" timestamp with time zone,
	"last_checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_link_token_pair_check" CHECK (("account_link"."token_ciphertext" IS NULL) = ("account_link"."token_expires_at" IS NULL)),
	CONSTRAINT "account_link_connected_needs_token_check" CHECK ("account_link"."state" <> 'connected' OR "account_link"."token_ciphertext" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "connection_check" (
	"connection_check_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_link_id" uuid NOT NULL,
	"outcome" "connection_check_outcome" NOT NULL,
	"detail" text,
	"checked_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "publication" (
	"publication_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"queue_item_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"account_link_id" uuid,
	"kind" "publication_kind" NOT NULL,
	"platform_post_id" text,
	"platform_comment_id" text,
	"state" "publication_state" DEFAULT 'pending' NOT NULL,
	"failure_reason" text,
	"attempted_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"last_reach_read_at" timestamp with time zone,
	"reach_reads" integer DEFAULT 0 NOT NULL,
	"confirmed_by_owner" boolean DEFAULT false NOT NULL,
	CONSTRAINT "publication_attempt_id_unique" UNIQUE("attempt_id")
);
--> statement-breakpoint
ALTER TABLE "connection_check" ADD CONSTRAINT "connection_check_account_link_id_account_link_account_link_id_fk" FOREIGN KEY ("account_link_id") REFERENCES "public"."account_link"("account_link_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_account_link_id_account_link_account_link_id_fk" FOREIGN KEY ("account_link_id") REFERENCES "public"."account_link"("account_link_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_link_platform_account_idx" ON "account_link" USING btree ("platform","account_ref");--> statement-breakpoint
CREATE INDEX "connection_check_link_checked_idx" ON "connection_check" USING btree ("account_link_id","checked_at");--> statement-breakpoint
CREATE INDEX "publication_state_attempted_idx" ON "publication" USING btree ("state","attempted_at");--> statement-breakpoint
CREATE INDEX "publication_item_idx" ON "publication" USING btree ("queue_item_id");