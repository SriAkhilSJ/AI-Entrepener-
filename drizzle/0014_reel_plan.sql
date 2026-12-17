ALTER TABLE "content_item" ADD COLUMN IF NOT EXISTS "reel_plan" jsonb;--> statement-breakpoint
ALTER TABLE "content_item" ADD CONSTRAINT "content_item_reel_plan_object_check" CHECK ("reel_plan" IS NULL OR (jsonb_typeof("reel_plan") = 'object' AND "format" = 'reel'));--> statement-breakpoint
