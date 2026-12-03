ALTER TYPE ingest_source_kind ADD VALUE 'derived';
--> statement-breakpoint
ALTER TABLE ingest_items
 ADD COLUMN parent_item_id uuid REFERENCES ingest_items(id),
 ADD COLUMN source_artifact_id uuid REFERENCES ingestion_artifacts(id),
 ADD CONSTRAINT ingestion_derived_source CHECK((source_kind::text='derived' AND parent_item_id IS NOT NULL AND source_artifact_id IS NOT NULL) OR (source_kind::text<>'derived' AND parent_item_id IS NULL AND source_artifact_id IS NULL)),
 ADD CONSTRAINT ingestion_source_parent_distinct CHECK(parent_item_id IS DISTINCT FROM id);
--> statement-breakpoint
CREATE UNIQUE INDEX ingestion_derived_artifact ON ingest_items(source_artifact_id) WHERE source_artifact_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX ingestion_child_publication ON ingest_items(parent_item_id,publication_state) WHERE parent_item_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX ingestion_artifact_parent ON ingestion_artifacts(id,item_id);
--> statement-breakpoint
ALTER TABLE ingest_items ADD CONSTRAINT ingestion_source_artifact_parent FOREIGN KEY(source_artifact_id,parent_item_id) REFERENCES ingestion_artifacts(id,item_id);
