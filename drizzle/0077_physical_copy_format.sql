ALTER TABLE "physical_copies" ADD COLUMN "format" text;
--> statement-breakpoint
ALTER TABLE "physical_copies" ADD COLUMN "manifestation_id" uuid;
--> statement-breakpoint
UPDATE "physical_copies" AS pc
SET "manifestation_id" = ph."manifestation_id"
FROM "physical_holdings" AS ph
WHERE pc."holding_id" = ph."id"
  AND ph."manifestation_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "physical_copies"
ADD CONSTRAINT "physical_copies_manifestation_id_fk"
FOREIGN KEY ("manifestation_id")
REFERENCES "public"."creative_work_manifestations"("id")
ON DELETE SET NULL ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "physical_copies_format_idx" ON "physical_copies" USING btree ("format");
--> statement-breakpoint
CREATE INDEX "physical_copies_manifestation_idx" ON "physical_copies" USING btree ("manifestation_id");
