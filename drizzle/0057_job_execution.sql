ALTER TABLE ingest_items ADD COLUMN dispatch_key uuid NOT NULL DEFAULT gen_random_uuid();
--> statement-breakpoint
ALTER TABLE job_runs
  ADD COLUMN definition_version integer NOT NULL DEFAULT 1,
  ADD COLUMN operation_key text,
  ADD COLUMN singleton_key text,
  ADD COLUMN correlation_id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN resource text NOT NULL DEFAULT 'general',
  ADD COLUMN priority text NOT NULL DEFAULT 'bulk',
  ADD COLUMN attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN execution_id uuid,
  ADD COLUMN lease_until timestamptz,
  ADD COLUMN cancel_requested_at timestamptz,
  ADD COLUMN eligible_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN outcome text;
--> statement-breakpoint
CREATE UNIQUE INDEX job_operation_key ON job_runs(type, operation_key);
--> statement-breakpoint
CREATE UNIQUE INDEX job_active_singleton ON job_runs(type, singleton_key) WHERE status IN ('queued','running');
--> statement-breakpoint
CREATE INDEX job_dispatch_ready ON job_runs(eligible_at, created_at) WHERE status = 'queued';
--> statement-breakpoint
CREATE INDEX job_running_lease ON job_runs(lease_until) WHERE status = 'running';
--> statement-breakpoint
CREATE TABLE job_execution_attempts (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES job_runs(id) ON DELETE CASCADE,
  worker_id uuid NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  outcome text,
  reason text
);
--> statement-breakpoint
CREATE INDEX job_execution_history ON job_execution_attempts(run_id, started_at);

--> statement-breakpoint
-- Stop pre-fence workers before applying this migration. Their in-flight effects
-- cannot be distinguished from completed effects without domain checkpoints.
UPDATE job_runs SET status='failed', outcome='blocked', error='cutover_review',
  completed_at=now(), updated_at=now() WHERE status IN ('queued','running');
--> statement-breakpoint
UPDATE ingest_items SET status='completed', terminal_state='needs_attention',
  error='cutover_review',completed_at=now(),updated_at=now()
  WHERE status NOT IN ('queued','discovered','completed') AND terminal_state IS NULL;
--> statement-breakpoint
CREATE INDEX ingest_source_location_path ON ingest_items(source_storage_location_id,source_path);
--> statement-breakpoint
CREATE INDEX job_attempt_retention ON job_execution_attempts(finished_at) WHERE outcome='success';
