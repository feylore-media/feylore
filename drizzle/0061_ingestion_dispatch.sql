ALTER TABLE ingestion_batches ADD COLUMN control_state text NOT NULL DEFAULT 'active' CHECK(control_state IN ('active','paused','cancelled'));
--> statement-breakpoint
CREATE INDEX ingestion_batch_control ON ingestion_batches(control_state,id);
--> statement-breakpoint
CREATE INDEX ingestion_dispatch_pending ON ingest_items(created_at,id) WHERE status='queued' AND terminal_state IS NULL AND policy_snapshot IS NOT NULL;
--> statement-breakpoint
CREATE INDEX job_ingestion_window ON job_runs(status,correlation_id) WHERE type='ingest.process' AND status IN ('queued','running');
