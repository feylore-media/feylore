CREATE INDEX "shelf_items_subject_shelf_idx"
  ON "shelf_items" USING btree ("subject_type", "subject_id", "shelf_id");

CREATE INDEX "media_order_revision_entries_subject_idx"
  ON "media_order_revision_entries" USING btree
  ("resolved_subject_type", "resolved_subject_id", "revision_id", "position")
  WHERE "resolution" = 'resolved';
