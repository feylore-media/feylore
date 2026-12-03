ALTER TABLE ingest_roots ADD COLUMN owner_user_id uuid REFERENCES users(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX ingest_roots_owner_idx ON ingest_roots(owner_user_id);
--> statement-breakpoint
CREATE INDEX ingestion_artifact_cleanup_idx ON ingestion_artifacts(item_id,owner,lifecycle);
