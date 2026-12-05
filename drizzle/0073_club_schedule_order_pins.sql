ALTER TABLE "club_schedules"
  ADD COLUMN "media_order_id" uuid,
  ADD COLUMN "media_order_revision_number" integer,
  ADD CONSTRAINT "club_schedules_media_order_id_media_orders_id_fk"
    FOREIGN KEY ("media_order_id") REFERENCES "media_orders"("id")
    ON DELETE RESTRICT,
  ADD CONSTRAINT "club_schedules_order_revision_pair"
    CHECK (("media_order_id" IS NULL) = ("media_order_revision_number" IS NULL));

CREATE INDEX "club_schedules_order_idx"
  ON "club_schedules" USING btree ("media_order_id", "media_order_revision_number");

ALTER TABLE "club_schedule_occurrences"
  ADD COLUMN "media_order_entry_id" uuid,
  ADD COLUMN "media_order_revision_number" integer,
  ADD CONSTRAINT "club_schedule_occurrences_media_order_entry_id_media_order_entries_id_fk"
    FOREIGN KEY ("media_order_entry_id") REFERENCES "media_order_entries"("id")
    ON DELETE RESTRICT,
  ADD CONSTRAINT "club_schedule_occurrences_order_revision_pair"
    CHECK (("media_order_entry_id" IS NULL) = ("media_order_revision_number" IS NULL));

CREATE INDEX "club_schedule_occurrences_order_entry_idx"
  ON "club_schedule_occurrences" USING btree ("media_order_entry_id", "media_order_revision_number");