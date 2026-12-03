CREATE TABLE ingestion_batches (
 id uuid PRIMARY KEY, owner_id uuid REFERENCES users(id), discovery_closed boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE ingest_items ADD COLUMN batch_id uuid REFERENCES ingestion_batches(id),
 ADD COLUMN policy_snapshot jsonb,
 ADD COLUMN execution_state text NOT NULL DEFAULT 'queued' CHECK (execution_state IN ('queued','running','waiting','settled')),
 ADD COLUMN publication_state text NOT NULL DEFAULT 'unpublished' CHECK (publication_state IN ('unpublished','pending','published')),
 ADD COLUMN enrichment_state text NOT NULL DEFAULT 'none' CHECK (enrichment_state IN ('none','pending','completed','failed')),
 ADD COLUMN retry_eligible_at timestamptz;
--> statement-breakpoint
CREATE INDEX ingestion_batch_items ON ingest_items(batch_id,created_at,id);
--> statement-breakpoint
CREATE INDEX ingestion_retry_ready ON ingest_items(retry_eligible_at) WHERE execution_state='waiting';
--> statement-breakpoint
CREATE TABLE ingestion_groups (
 id uuid PRIMARY KEY, batch_id uuid NOT NULL REFERENCES ingestion_batches(id), kind text NOT NULL
);
--> statement-breakpoint
CREATE TABLE ingestion_group_members (
 group_id uuid NOT NULL REFERENCES ingestion_groups(id) ON DELETE CASCADE,
 item_id uuid NOT NULL REFERENCES ingest_items(id) ON DELETE CASCADE,
 position integer NOT NULL CHECK(position>=0), PRIMARY KEY(group_id,item_id), UNIQUE(group_id,position)
);
--> statement-breakpoint
CREATE INDEX ingestion_member_item ON ingestion_group_members(item_id);
--> statement-breakpoint
CREATE TABLE ingestion_stage_attempts (
 id uuid PRIMARY KEY, item_id uuid NOT NULL REFERENCES ingest_items(id) ON DELETE CASCADE,
 operation_key text NOT NULL, stage text NOT NULL, implementation text NOT NULL,
 implementation_version text NOT NULL, contract_version text NOT NULL, configuration_version text NOT NULL,
 run_id uuid REFERENCES job_runs(id), execution_id uuid REFERENCES job_execution_attempts(id),
 outcome text NOT NULL DEFAULT 'running' CHECK(outcome IN ('running','completed','skipped','blocked','needs-review','failed','cancelled')),
 checkpoint jsonb, reason text, started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
 UNIQUE(item_id,operation_key,execution_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX ingestion_active_operation ON ingestion_stage_attempts(item_id,operation_key) WHERE outcome='running';
--> statement-breakpoint
CREATE INDEX ingestion_attempt_history ON ingestion_stage_attempts(item_id,started_at,id);
--> statement-breakpoint
CREATE TABLE ingestion_artifacts (
 id uuid PRIMARY KEY, item_id uuid NOT NULL REFERENCES ingest_items(id) ON DELETE CASCADE,
 artifact_key text NOT NULL, owner text NOT NULL CHECK(owner IN ('source','temporary','managed','external')),
 lifecycle text NOT NULL CHECK(lifecycle IN ('observed','prepared','verified','retained','retired')),
 storage_id uuid NOT NULL REFERENCES storage_locations(id), relative_path text NOT NULL,
 checksum text, size bigint CHECK(size>=0), evidence jsonb NOT NULL,
 producer_attempt_id uuid REFERENCES ingestion_stage_attempts(id), UNIQUE(item_id,artifact_key)
);
--> statement-breakpoint
CREATE TABLE ingestion_transfer_intents (
 item_id uuid PRIMARY KEY REFERENCES ingest_items(id) ON DELETE CASCADE,
 source_artifact_id uuid NOT NULL REFERENCES ingestion_artifacts(id),
 destination_storage_id uuid NOT NULL REFERENCES storage_locations(id),
 destination_path text NOT NULL, temporary_path text NOT NULL,
 state text NOT NULL CHECK(state IN ('reserved','prepared','verified','finalized','registered','cleanup-pending','settled')),
 evidence jsonb NOT NULL DEFAULT '{}', UNIQUE(destination_storage_id,destination_path)
);
--> statement-breakpoint
CREATE TABLE ingestion_publication_intents (
 item_id uuid PRIMARY KEY REFERENCES ingest_items(id) ON DELETE CASCADE,
 artifact_id uuid NOT NULL REFERENCES ingestion_artifacts(id),
 state text NOT NULL CHECK(state IN ('pending','committed','indexed')),
 work_type text, work_id text, indexing_run_id uuid REFERENCES job_runs(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
