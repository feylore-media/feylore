-- Deleting a representation or bibliographic level must not delete the intake
-- history or prevent removal of that representation. A bound group is retained
-- for review if a later arrival can no longer use its canonical destination.
ALTER TABLE ingestion_groups DROP CONSTRAINT ingestion_groups_expression_id_fkey;
--> statement-breakpoint
ALTER TABLE ingestion_groups ADD CONSTRAINT ingestion_groups_expression_id_fkey FOREIGN KEY(expression_id) REFERENCES creative_work_expressions(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE ingestion_groups DROP CONSTRAINT ingestion_groups_manifestation_id_fkey;
--> statement-breakpoint
ALTER TABLE ingestion_groups ADD CONSTRAINT ingestion_groups_manifestation_id_fkey FOREIGN KEY(manifestation_id) REFERENCES creative_work_manifestations(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE ingestion_groups DROP CONSTRAINT ingestion_groups_representation_id_fkey;
--> statement-breakpoint
ALTER TABLE ingestion_groups ADD CONSTRAINT ingestion_groups_representation_id_fkey FOREIGN KEY(representation_id) REFERENCES representations(id) ON DELETE SET NULL;
