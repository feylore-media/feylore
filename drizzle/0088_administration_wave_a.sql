ALTER TABLE storage_locations ADD COLUMN processing_enabled boolean NOT NULL DEFAULT true;
--> statement-breakpoint
ALTER TABLE storage_locations ADD COLUMN external_manager text;
--> statement-breakpoint
ALTER TABLE storage_locations ADD COLUMN revision integer NOT NULL DEFAULT 0;
