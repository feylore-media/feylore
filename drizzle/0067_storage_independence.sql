ALTER TABLE storage_locations ADD COLUMN hash_enabled boolean NOT NULL DEFAULT true;
--> statement-breakpoint
ALTER TABLE storage_locations ADD CONSTRAINT storage_managed_hash_required CHECK (kind <> 'managed' OR hash_enabled);
--> statement-breakpoint
ALTER TABLE files ADD COLUMN source_evidence jsonb;
--> statement-breakpoint
CREATE INDEX files_external_identity_idx ON files (storage_location_id, (source_evidence->'identity'->>'dev'), (source_evidence->'identity'->>'ino')) WHERE source_evidence IS NOT NULL;
