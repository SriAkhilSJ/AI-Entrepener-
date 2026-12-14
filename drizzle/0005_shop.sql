CREATE TYPE "public"."link_token_kind" AS ENUM('buy', 'affiliate');--> statement-breakpoint
CREATE TYPE "public"."payment_provider_name" AS ENUM('razorpay');--> statement-breakpoint
CREATE TYPE "public"."price_origin" AS ENUM('ladder', 'owner');--> statement-breakpoint
CREATE TYPE "public"."product_format" AS ENUM('pdf_guide', 'ebook', 'prompt_pack', 'course');--> statement-breakpoint
CREATE TYPE "public"."shop_orphan_kind" AS ENUM('payment', 'refund');--> statement-breakpoint
CREATE TYPE "public"."shop_product_state" AS ENUM('manufacturing', 'ready', 'refused', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."shop_sale_state" AS ENUM('paid', 'delivered', 'paid_not_delivered', 'refunded');--> statement-breakpoint
CREATE TABLE "click_out" (
	"click_out_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"link_token" text NOT NULL,
	"post_ref" text,
	"platform" text,
	"target_url" text NOT NULL,
	"clicked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "click_out_target_https_check" CHECK ("click_out"."target_url" LIKE 'https://%' OR "click_out"."target_url" LIKE '/%')
);
--> statement-breakpoint
CREATE TABLE "delivery" (
	"delivery_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sale_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"downloads" integer DEFAULT 0 NOT NULL,
	"max_downloads" integer DEFAULT 5 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "delivery_downloads_within_cap_check" CHECK ("delivery"."downloads" >= 0),
	CONSTRAINT "delivery_max_downloads_positive_check" CHECK ("delivery"."max_downloads" > 0)
);
--> statement-breakpoint
CREATE TABLE "link_token" (
	"token" text PRIMARY KEY NOT NULL,
	"kind" "link_token_kind" NOT NULL,
	"queue_item_id" uuid,
	"target_url" text,
	"platform" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "link_token_target_https_check" CHECK ("link_token"."target_url" IS NULL OR "link_token"."target_url" LIKE 'https://%'),
	CONSTRAINT "link_token_affiliate_needs_target_check" CHECK ("link_token"."kind" <> 'affiliate' OR "link_token"."target_url" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "refund" (
	"refund_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sale_id" uuid NOT NULL,
	"provider_refund_id" text NOT NULL,
	"amount_paise" integer NOT NULL,
	"reason" text,
	"refunded_at" timestamp with time zone NOT NULL,
	CONSTRAINT "refund_provider_refund_id_unique" UNIQUE("provider_refund_id"),
	CONSTRAINT "refund_amount_positive_check" CHECK ("refund"."amount_paise" > 0)
);
--> statement-breakpoint
CREATE TABLE "sale" (
	"sale_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" "payment_provider_name" DEFAULT 'razorpay' NOT NULL,
	"provider_payment_id" text NOT NULL,
	"provider_order_id" text,
	"product_id" text NOT NULL,
	"amount_paise" integer NOT NULL,
	"currency" text DEFAULT 'INR' NOT NULL,
	"buyer_ref" text NOT NULL,
	"post_ref" text,
	"state" "shop_sale_state" DEFAULT 'paid' NOT NULL,
	"fact_pending" boolean DEFAULT true NOT NULL,
	"paid_at" timestamp with time zone NOT NULL,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sale_provider_payment_id_unique" UNIQUE("provider_payment_id"),
	CONSTRAINT "sale_amount_positive_check" CHECK ("sale"."amount_paise" > 0),
	CONSTRAINT "sale_delivered_needs_time_check" CHECK ("sale"."state" <> 'delivered' OR "sale"."delivered_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "shop_orphan" (
	"orphan_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "shop_orphan_kind" NOT NULL,
	"event_ref" text NOT NULL,
	"provider_ref" text NOT NULL,
	"sentence" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "shop_orphan_event_ref_unique" UNIQUE("event_ref")
);
--> statement-breakpoint
CREATE TABLE "shop_product" (
	"product_id" text PRIMARY KEY NOT NULL,
	"listing_queue_item_id" uuid NOT NULL,
	"format" "product_format" NOT NULL,
	"title" text NOT NULL,
	"file_ref" text,
	"file_bytes" integer,
	"price_paise" integer NOT NULL,
	"price_source" "price_origin" NOT NULL,
	"state" "shop_product_state" DEFAULT 'manufacturing' NOT NULL,
	"refusal_reason" text,
	"manufactured_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shop_product_price_positive_check" CHECK ("shop_product"."price_paise" > 0),
	CONSTRAINT "shop_product_ready_needs_file_check" CHECK ("shop_product"."state" <> 'ready' OR ("shop_product"."file_ref" IS NOT NULL AND "shop_product"."file_bytes" > 0)),
	CONSTRAINT "shop_product_refused_needs_reason_check" CHECK ("shop_product"."state" <> 'refused' OR "shop_product"."refusal_reason" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "delivery" ADD CONSTRAINT "delivery_sale_id_sale_sale_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sale"("sale_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "link_token" ADD CONSTRAINT "link_token_queue_item_id_queue_item_queue_item_id_fk" FOREIGN KEY ("queue_item_id") REFERENCES "public"."queue_item"("queue_item_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund" ADD CONSTRAINT "refund_sale_id_sale_sale_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sale"("sale_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_product_id_shop_product_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."shop_product"("product_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_product" ADD CONSTRAINT "shop_product_listing_queue_item_id_queue_item_queue_item_id_fk" FOREIGN KEY ("listing_queue_item_id") REFERENCES "public"."queue_item"("queue_item_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "click_out_token_clicked_idx" ON "click_out" USING btree ("link_token","clicked_at");--> statement-breakpoint
CREATE INDEX "delivery_sale_idx" ON "delivery" USING btree ("sale_id");--> statement-breakpoint
CREATE INDEX "delivery_expires_at_idx" ON "delivery" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "link_token_item_idx" ON "link_token" USING btree ("queue_item_id");--> statement-breakpoint
CREATE INDEX "refund_sale_idx" ON "refund" USING btree ("sale_id");--> statement-breakpoint
CREATE INDEX "sale_state_paid_idx" ON "sale" USING btree ("state","paid_at");--> statement-breakpoint
CREATE INDEX "sale_product_idx" ON "sale" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "shop_orphan_at_idx" ON "shop_orphan" USING btree ("at");--> statement-breakpoint
CREATE UNIQUE INDEX "shop_product_listing_idx" ON "shop_product" USING btree ("listing_queue_item_id");--> statement-breakpoint
CREATE INDEX "shop_product_state_idx" ON "shop_product" USING btree ("state");