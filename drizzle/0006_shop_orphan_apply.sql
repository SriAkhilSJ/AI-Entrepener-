ALTER TABLE "shop_orphan" ADD COLUMN "payment_ref" text;--> statement-breakpoint
ALTER TABLE "shop_orphan" ADD COLUMN "amount_paise" integer;--> statement-breakpoint
ALTER TABLE "shop_orphan" ADD COLUMN "applied_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "shop_orphan_payment_ref_idx" ON "shop_orphan" USING btree ("payment_ref");--> statement-breakpoint
ALTER TABLE "shop_orphan" ADD CONSTRAINT "shop_orphan_refund_needs_amount_check" CHECK ("shop_orphan"."kind" <> 'refund' OR ("shop_orphan"."amount_paise" IS NOT NULL AND "shop_orphan"."amount_paise" > 0));