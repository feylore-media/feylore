CREATE TABLE maintenance_reports (
 run_id uuid PRIMARY KEY REFERENCES job_runs(id), scope jsonb NOT NULL,
 checkpoint jsonb NOT NULL DEFAULT '{}', examined bigint NOT NULL DEFAULT 0,
 updated bigint NOT NULL DEFAULT 0, skipped bigint NOT NULL DEFAULT 0, unresolved bigint NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE job_runs ADD COLUMN conflict_scopes text[] NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE search_documents ADD COLUMN indexed_at timestamptz NOT NULL DEFAULT 'epoch';
--> statement-breakpoint
ALTER TABLE search_documents ALTER COLUMN indexed_at SET DEFAULT now();
--> statement-breakpoint
CREATE TABLE maintenance_findings (
 id uuid PRIMARY KEY,run_id uuid NOT NULL REFERENCES maintenance_reports(run_id),
 finding_key text NOT NULL, reason text NOT NULL,subject_type text,subject_id text,
 UNIQUE(run_id,finding_key,reason)
);
--> statement-breakpoint
CREATE INDEX maintenance_findings_page ON maintenance_findings(run_id,id);
--> statement-breakpoint
CREATE TABLE maintenance_alert_states (
 task text NOT NULL,scope_key text NOT NULL,signature text NOT NULL,generation bigint NOT NULL DEFAULT 0,active boolean NOT NULL DEFAULT false,
 PRIMARY KEY(task,scope_key)
);
--> statement-breakpoint
CREATE TABLE maintenance_directories (
 run_id uuid NOT NULL REFERENCES maintenance_reports(run_id),storage_id uuid NOT NULL REFERENCES storage_locations(id),
 relative_path text NOT NULL,complete boolean NOT NULL DEFAULT false,PRIMARY KEY(run_id,storage_id,relative_path)
);
--> statement-breakpoint
CREATE TABLE maintenance_scan_entries (
 run_id uuid NOT NULL REFERENCES maintenance_reports(run_id),storage_id uuid NOT NULL REFERENCES storage_locations(id),
 relative_path text NOT NULL,PRIMARY KEY(run_id,storage_id,relative_path)
);
--> statement-breakpoint
CREATE TABLE database_backups (
 id uuid PRIMARY KEY,run_id uuid NOT NULL REFERENCES job_runs(id),storage_id uuid NOT NULL REFERENCES storage_locations(id),
 relative_path text NOT NULL,state text NOT NULL CHECK(state IN ('writing','created','verified','failed','retired','review')),
 evidence jsonb NOT NULL DEFAULT '{}',checksum text,size bigint,created_at timestamptz NOT NULL DEFAULT now(),
 verified_at timestamptz,verification_run_id uuid REFERENCES job_runs(id),reason text
);
--> statement-breakpoint
CREATE INDEX database_backups_retention ON database_backups(storage_id,state,created_at DESC);
--> statement-breakpoint
ALTER TABLE ingestion_batches ADD COLUMN deferred_retry_checked_at timestamptz;
--> statement-breakpoint
CREATE TABLE metadata_dataset_activation_work (
 version_id uuid PRIMARY KEY REFERENCES metadata_dataset_versions(id) ON DELETE CASCADE,provider_key text NOT NULL,
 actor_user_id uuid REFERENCES users(id),cursor_type text,cursor_id text,completed_at timestamptz
);
--> statement-breakpoint
INSERT INTO system_settings(key,value) VALUES('maintenance.policy.v1','{"version":1,"revision":0}') ON CONFLICT DO NOTHING;
