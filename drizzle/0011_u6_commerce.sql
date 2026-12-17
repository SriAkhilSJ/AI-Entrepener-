-- u6-commerce: offers/listings, affiliate links, clicks, buyers, checkout/sale,
-- delivery, durable refund operations, commission imports, content deals,
-- retention/privacy and the transactional C7 fact outbox. Additive only.
--
-- All fifteen tables carry the `commerce_` prefix so no retired table
-- (sale, refund, delivery, click_out, publication, comment) is touched or
-- collides. The delivery-state enum is named `commerce_delivery_state` because
-- the retired schema already owns the `delivery_state` enum.

CREATE TYPE "public"."offer_kind" AS ENUM('affiliate', 'own_product', 'content_deal');--> statement-breakpoint
CREATE TYPE "public"."listing_state" AS ENUM('Draft', 'InReview', 'Approved', 'Archived');--> statement-breakpoint
CREATE TYPE "public"."click_source" AS ENUM('own_go_redirect');--> statement-breakpoint
CREATE TYPE "public"."checkout_state" AS ENUM('Pending', 'Confirmed', 'Expired');--> statement-breakpoint
CREATE TYPE "public"."sale_state" AS ENUM('Paid', 'DeliveryPending', 'Delivered', 'PartiallyRefunded', 'Refunded');--> statement-breakpoint
CREATE TYPE "public"."commerce_delivery_state" AS ENUM('Issued', 'Downloaded', 'Exhausted', 'Expired', 'Revoked');--> statement-breakpoint
CREATE TYPE "public"."refund_state" AS ENUM('Requested', 'Dispatching', 'Uncertain', 'Processing', 'Succeeded', 'Failed');--> statement-breakpoint
CREATE TYPE "public"."commission_source" AS ENUM('program_report', 'owner_csv');--> statement-breakpoint
CREATE TYPE "public"."commission_status" AS ENUM('estimate', 'confirmed');--> statement-breakpoint
CREATE TYPE "public"."content_deal_state" AS ENUM('Draft', 'Active', 'DeliverablesSubmitted', 'Approved', 'Paid', 'Completed', 'Cancelled');--> statement-breakpoint
CREATE TYPE "public"."retention_data_type" AS ENUM('buyer_contact', 'dm_conversation', 'comment_author', 'click_meta', 'sale_record', 'refund_record', 'delivery_record');--> statement-breakpoint
CREATE TYPE "public"."retention_action" AS ENUM('delete', 'anonymize', 'retain_financial');--> statement-breakpoint
CREATE TYPE "public"."data_request_kind" AS ENUM('export', 'deletion');--> statement-breakpoint
CREATE TYPE "public"."data_request_format" AS ENUM('json', 'csv');--> statement-breakpoint
CREATE TYPE "public"."data_request_state" AS ENUM('Requested', 'ExportReady', 'Completed', 'Failed');--> statement-breakpoint
CREATE TYPE "public"."outbox_state" AS ENUM('Pending', 'Sent');--> statement-breakpoint

CREATE TABLE "commerce_offer" (
	"offer_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"kind" "offer_kind" NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"price_minor" integer,
	"currency" text DEFAULT 'INR' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commerce_offer_price_non_negative_check" CHECK ("price_minor" IS NULL OR "price_minor" >= 0),
	CONSTRAINT "commerce_offer_own_product_price_check" CHECK ("kind" <> 'own_product' OR "price_minor" IS NOT NULL),
	CONSTRAINT "commerce_offer_nonblank_check" CHECK (length(btrim("title")) > 0 AND length(btrim("currency")) > 0)
);
--> statement-breakpoint
CREATE INDEX "commerce_offer_project_created_idx" ON "commerce_offer" USING btree ("project_id","created_at" DESC);
--> statement-breakpoint
CREATE INDEX "commerce_offer_project_kind_idx" ON "commerce_offer" USING btree ("project_id","kind");
--> statement-breakpoint

CREATE TABLE "commerce_listing" (
	"listing_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"offer_id" uuid NOT NULL REFERENCES "commerce_offer"("offer_id"),
	"review_item_id" uuid,
	"approval_id" uuid,
	"title" text NOT NULL,
	"price_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"what_buyer_receives" text NOT NULL,
	"checkout_path" text NOT NULL,
	"file_media_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"content_hash" text NOT NULL,
	"state" "listing_state" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commerce_listing_price_non_negative_check" CHECK ("price_minor" >= 0),
	CONSTRAINT "commerce_listing_version_check" CHECK ("version" >= 1),
	CONSTRAINT "commerce_listing_nonblank_check" CHECK (length(btrim("title")) > 0 AND length(btrim("what_buyer_receives")) > 0 AND length(btrim("checkout_path")) > 0 AND length(btrim("content_hash")) > 0 AND length(btrim("currency")) > 0),
	CONSTRAINT "commerce_listing_approved_linkage_check" CHECK ("state" <> 'Approved' OR ("review_item_id" IS NOT NULL AND "approval_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX "commerce_listing_project_state_updated_idx" ON "commerce_listing" USING btree ("project_id","state","updated_at" DESC);
--> statement-breakpoint
CREATE INDEX "commerce_listing_project_offer_idx" ON "commerce_listing" USING btree ("project_id","offer_id");
--> statement-breakpoint

CREATE TABLE "commerce_affiliate_link" (
	"link_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"offer_id" uuid NOT NULL REFERENCES "commerce_offer"("offer_id"),
	"token" text NOT NULL,
	"target_url" text NOT NULL,
	"program" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commerce_affiliate_link_nonblank_check" CHECK (length(btrim("token")) > 0 AND length(btrim("target_url")) > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_affiliate_link_token_unique" ON "commerce_affiliate_link" USING btree ("token");
--> statement-breakpoint
CREATE INDEX "commerce_affiliate_link_project_offer_idx" ON "commerce_affiliate_link" USING btree ("project_id","offer_id");
--> statement-breakpoint
CREATE INDEX "commerce_affiliate_link_project_active_idx" ON "commerce_affiliate_link" USING btree ("project_id","active");
--> statement-breakpoint

CREATE TABLE "commerce_click_out" (
	"click_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"link_id" uuid NOT NULL REFERENCES "commerce_affiliate_link"("link_id"),
	"token" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"source" "click_source" NOT NULL,
	"referrer_class" text,
	"utm" jsonb,
	CONSTRAINT "commerce_click_out_nonblank_check" CHECK (length(btrim("token")) > 0)
);
--> statement-breakpoint
CREATE INDEX "commerce_click_out_project_occurred_idx" ON "commerce_click_out" USING btree ("project_id","occurred_at" DESC);
--> statement-breakpoint
CREATE INDEX "commerce_click_out_project_link_occurred_idx" ON "commerce_click_out" USING btree ("project_id","link_id","occurred_at");
--> statement-breakpoint

CREATE TABLE "commerce_buyer" (
	"buyer_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"buyer_ref" text NOT NULL,
	"email_masked" text,
	"name_masked" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"anonymized_at" timestamp with time zone,
	CONSTRAINT "commerce_buyer_ref_nonblank_check" CHECK (length(btrim("buyer_ref")) > 0)
);
--> statement-breakpoint
CREATE INDEX "commerce_buyer_project_ref_idx" ON "commerce_buyer" USING btree ("project_id","buyer_ref");
--> statement-breakpoint
CREATE INDEX "commerce_buyer_project_created_idx" ON "commerce_buyer" USING btree ("project_id","created_at");
--> statement-breakpoint

CREATE TABLE "commerce_checkout" (
	"checkout_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"listing_id" uuid NOT NULL REFERENCES "commerce_listing"("listing_id"),
	"listing_version" integer NOT NULL,
	"listing_content_hash" text NOT NULL,
	"provider" text NOT NULL,
	"provider_ref" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"state" "checkout_state" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"expired_at" timestamp with time zone,
	"sale_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "commerce_checkout_listing_version_check" CHECK ("listing_version" >= 1),
	CONSTRAINT "commerce_checkout_amount_non_negative_check" CHECK ("amount_minor" >= 0),
	CONSTRAINT "commerce_checkout_expired_check" CHECK ("state" <> 'Expired' OR "expired_at" IS NOT NULL),
	CONSTRAINT "commerce_checkout_confirmed_check" CHECK ("state" <> 'Confirmed' OR ("sale_id" IS NOT NULL AND "completed_at" IS NOT NULL)),
	CONSTRAINT "commerce_checkout_unconfirmed_no_sale_check" CHECK ("state" = 'Confirmed' OR "sale_id" IS NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_checkout_provider_ref_unique" ON "commerce_checkout" USING btree ("provider","provider_ref");
--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_checkout_sale_unique" ON "commerce_checkout" USING btree ("sale_id");
--> statement-breakpoint
CREATE INDEX "commerce_checkout_project_state_expires_idx" ON "commerce_checkout" USING btree ("project_id","state","expires_at");
--> statement-breakpoint

CREATE TABLE "commerce_sale" (
	"sale_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"checkout_id" uuid NOT NULL REFERENCES "commerce_checkout"("checkout_id"),
	"listing_id" uuid NOT NULL REFERENCES "commerce_listing"("listing_id"),
	"listing_version" integer NOT NULL,
	"listing_content_hash" text NOT NULL,
	"buyer_id" uuid NOT NULL REFERENCES "commerce_buyer"("buyer_id"),
	"provider" text NOT NULL,
	"provider_payment_id" text NOT NULL,
	"provider_ref" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"state" "sale_state" NOT NULL,
	"paid_at" timestamp with time zone,
	"refunded_minor" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commerce_sale_listing_version_check" CHECK ("listing_version" >= 1),
	CONSTRAINT "commerce_sale_amount_non_negative_check" CHECK ("amount_minor" >= 0),
	CONSTRAINT "commerce_sale_refunded_non_negative_check" CHECK ("refunded_minor" >= 0),
	CONSTRAINT "commerce_sale_refunded_within_amount_check" CHECK ("refunded_minor" <= "amount_minor"),
	CONSTRAINT "commerce_sale_refunded_state_check" CHECK ("state" <> 'Refunded' OR "refunded_minor" = "amount_minor"),
	CONSTRAINT "commerce_sale_partially_refunded_state_check" CHECK ("state" <> 'PartiallyRefunded' OR ("refunded_minor" > 0 AND "refunded_minor" < "amount_minor"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_sale_checkout_unique" ON "commerce_sale" USING btree ("checkout_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_sale_provider_payment_unique" ON "commerce_sale" USING btree ("provider","provider_payment_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_sale_provider_ref_unique" ON "commerce_sale" USING btree ("provider","provider_ref");
--> statement-breakpoint
CREATE INDEX "commerce_sale_project_created_idx" ON "commerce_sale" USING btree ("project_id","created_at" DESC);
--> statement-breakpoint
CREATE INDEX "commerce_sale_project_updated_idx" ON "commerce_sale" USING btree ("project_id","updated_at" DESC);
--> statement-breakpoint

CREATE TABLE "commerce_delivery" (
	"delivery_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"sale_id" uuid NOT NULL REFERENCES "commerce_sale"("sale_id"),
	"media_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"max_downloads" integer DEFAULT 5 NOT NULL,
	"download_count" integer DEFAULT 0 NOT NULL,
	"state" "commerce_delivery_state" NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"last_download_at" timestamp with time zone,
	CONSTRAINT "commerce_delivery_max_downloads_check" CHECK ("max_downloads" > 0),
	CONSTRAINT "commerce_delivery_download_count_check" CHECK ("download_count" >= 0),
	CONSTRAINT "commerce_delivery_downloads_within_max_check" CHECK ("download_count" <= "max_downloads")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_delivery_sale_unique" ON "commerce_delivery" USING btree ("sale_id");
--> statement-breakpoint
CREATE INDEX "commerce_delivery_project_sale_idx" ON "commerce_delivery" USING btree ("project_id","sale_id");
--> statement-breakpoint
CREATE INDEX "commerce_delivery_project_state_expires_idx" ON "commerce_delivery" USING btree ("project_id","state","expires_at");
--> statement-breakpoint
CREATE INDEX "commerce_delivery_project_issued_idx" ON "commerce_delivery" USING btree ("project_id","issued_at");
--> statement-breakpoint

CREATE TABLE "commerce_refund" (
	"refund_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"sale_id" uuid NOT NULL REFERENCES "commerce_sale"("sale_id"),
	"provider" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"reason" text NOT NULL,
	"operation_key" text NOT NULL,
	"refund_ref" text,
	"dispatch_started_at" timestamp with time zone,
	"provider_refund_id" text,
	"state" "refund_state" NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	"failure_code" text,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_refund_amount_non_negative_check" CHECK ("amount_minor" >= 0),
	CONSTRAINT "commerce_refund_operation_key_nonblank_check" CHECK (length(btrim("operation_key")) > 0),
	CONSTRAINT "commerce_refund_requested_no_dispatch_check" CHECK ("state" <> 'Requested' OR "dispatch_started_at" IS NULL),
	CONSTRAINT "commerce_refund_dispatched_needs_time_check" CHECK ("state" NOT IN ('Dispatching', 'Uncertain', 'Processing') OR "dispatch_started_at" IS NOT NULL),
	CONSTRAINT "commerce_refund_succeeded_needs_completed_check" CHECK ("state" <> 'Succeeded' OR "completed_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_refund_operation_key_unique" ON "commerce_refund" USING btree ("operation_key");
--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_refund_provider_refund_unique" ON "commerce_refund" USING btree ("provider","provider_refund_id") WHERE "provider_refund_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_refund_one_unresolved_per_sale_unique" ON "commerce_refund" USING btree ("sale_id") WHERE "state" IN ('Requested', 'Dispatching', 'Uncertain', 'Processing');
--> statement-breakpoint
CREATE INDEX "commerce_refund_project_sale_idx" ON "commerce_refund" USING btree ("project_id","sale_id");
--> statement-breakpoint
CREATE INDEX "commerce_refund_project_state_updated_idx" ON "commerce_refund" USING btree ("project_id","state","updated_at");
--> statement-breakpoint
CREATE INDEX "commerce_refund_project_requested_idx" ON "commerce_refund" USING btree ("project_id","requested_at");
--> statement-breakpoint
CREATE INDEX "commerce_refund_state_updated_idx" ON "commerce_refund" USING btree ("state","updated_at");
--> statement-breakpoint

CREATE TABLE "commerce_commission_import" (
	"import_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"offer_id" uuid NOT NULL REFERENCES "commerce_offer"("offer_id"),
	"source" "commission_source" NOT NULL,
	"status" "commission_status" NOT NULL,
	"amount_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"period_start" timestamp with time zone,
	"period_end" timestamp with time zone,
	"row_ref" text NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commerce_commission_amount_non_negative_check" CHECK ("amount_minor" >= 0),
	CONSTRAINT "commerce_commission_nonblank_check" CHECK (length(btrim("row_ref")) > 0 AND length(btrim("currency")) > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_commission_project_row_ref_unique" ON "commerce_commission_import" USING btree ("project_id","row_ref");
--> statement-breakpoint
CREATE INDEX "commerce_commission_project_imported_idx" ON "commerce_commission_import" USING btree ("project_id","imported_at" DESC);
--> statement-breakpoint

CREATE TABLE "commerce_content_deal" (
	"deal_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"offer_id" uuid NOT NULL REFERENCES "commerce_offer"("offer_id"),
	"client_ref" text NOT NULL,
	"title" text NOT NULL,
	"deliverables" jsonb NOT NULL,
	"amount_minor" integer NOT NULL,
	"currency" text NOT NULL,
	"state" "content_deal_state" NOT NULL,
	"owner_confirmed_payment" boolean DEFAULT false NOT NULL,
	"owner_confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commerce_content_deal_amount_non_negative_check" CHECK ("amount_minor" >= 0),
	CONSTRAINT "commerce_content_deal_nonblank_check" CHECK (length(btrim("client_ref")) > 0 AND length(btrim("title")) > 0 AND length(btrim("currency")) > 0),
	CONSTRAINT "commerce_content_deal_deliverables_check" CHECK (jsonb_typeof("deliverables") = 'array' AND jsonb_array_length("deliverables") > 0),
	CONSTRAINT "commerce_content_deal_paid_confirm_check" CHECK ("state" <> 'Paid' OR ("owner_confirmed_payment" = true AND "owner_confirmed_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX "commerce_content_deal_project_state_updated_idx" ON "commerce_content_deal" USING btree ("project_id","state","updated_at");
--> statement-breakpoint

CREATE TABLE "commerce_retention_policy" (
	"policy_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"data_type" "retention_data_type" NOT NULL,
	"retention_days" integer NOT NULL,
	"action" "retention_action" NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commerce_retention_policy_days_check" CHECK ("retention_days" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_retention_policy_active_unique" ON "commerce_retention_policy" USING btree ("project_id","data_type") WHERE "active" = true;
--> statement-breakpoint

CREATE TABLE "commerce_data_request" (
	"request_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"kind" "data_request_kind" NOT NULL,
	"subject_ref" text NOT NULL,
	"format" "data_request_format",
	"state" "data_request_state" NOT NULL,
	"result_ref" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"error_code" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commerce_data_request_subject_nonblank_check" CHECK (length(btrim("subject_ref")) > 0),
	CONSTRAINT "commerce_data_request_export_format_check" CHECK ("kind" <> 'export' OR "format" IS NOT NULL),
	CONSTRAINT "commerce_data_request_deletion_format_check" CHECK ("kind" <> 'deletion' OR "format" IS NULL)
);
--> statement-breakpoint
CREATE INDEX "commerce_data_request_project_state_updated_idx" ON "commerce_data_request" USING btree ("project_id","state","updated_at");
--> statement-breakpoint
CREATE INDEX "commerce_data_request_project_subject_idx" ON "commerce_data_request" USING btree ("project_id","subject_ref");
--> statement-breakpoint

CREATE TABLE "commerce_webhook_event" (
	"event_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"provider_event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	CONSTRAINT "commerce_webhook_event_nonblank_check" CHECK (length(btrim("provider_event_id")) > 0 AND length(btrim("event_type")) > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_webhook_project_event_unique" ON "commerce_webhook_event" USING btree ("project_id","provider_event_id");
--> statement-breakpoint
CREATE INDEX "commerce_webhook_project_received_idx" ON "commerce_webhook_event" USING btree ("project_id","received_at" DESC);
--> statement-breakpoint

CREATE TABLE "commerce_fact_outbox" (
	"fact_id" text PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "project"("project_id"),
	"kind" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"payload" jsonb NOT NULL,
	"state" "outbox_state" DEFAULT 'Pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commerce_fact_outbox_kind_check" CHECK ("kind" IN ('click', 'sale')),
	CONSTRAINT "commerce_fact_outbox_attempts_check" CHECK ("attempts" >= 0)
);
--> statement-breakpoint
CREATE INDEX "commerce_fact_outbox_state_next_idx" ON "commerce_fact_outbox" USING btree ("state","next_attempt_at");
--> statement-breakpoint
CREATE INDEX "commerce_fact_outbox_project_state_next_idx" ON "commerce_fact_outbox" USING btree ("project_id","state","next_attempt_at");
