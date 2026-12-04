ALTER TABLE "media_orders" ADD COLUMN "portable_id" text;--> statement-breakpoint
UPDATE "media_orders"
SET "portable_id" = 'order-' || replace(gen_random_uuid()::text, '-', '')
WHERE "portable_id" IS NULL;--> statement-breakpoint
ALTER TABLE "media_orders" ALTER COLUMN "portable_id" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "media_orders_portable_id_unique" ON "media_orders" USING btree ("portable_id");