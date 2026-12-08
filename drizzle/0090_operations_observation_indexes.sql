CREATE INDEX job_attempt_observation ON job_execution_attempts(started_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX ingestion_publication_stage_observation ON ingestion_stage_attempts(finished_at DESC,id DESC) WHERE stage='publication' AND outcome='completed';
--> statement-breakpoint
CREATE INDEX job_children_page ON job_runs(parent_run_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX ingestion_recent_observation ON ingest_items(created_at DESC,id DESC);
