CREATE TABLE metadata_enrichment_subjects (
 subject_type text NOT NULL,
 subject_id text NOT NULL,
 module text NOT NULL,
 requested_by uuid REFERENCES users(id) ON DELETE SET NULL,
 state text NOT NULL CHECK(state IN ('not_required','pending','processing','completed','failed','disabled')),
 policy jsonb NOT NULL,
 embedded jsonb NOT NULL DEFAULT '{}',
 evidence jsonb NOT NULL DEFAULT '{}',
 needs_apply boolean NOT NULL DEFAULT false,
 attempts integer NOT NULL DEFAULT 0,
 eligible_at timestamptz NOT NULL DEFAULT now(),
 run_id uuid REFERENCES job_runs(id) ON DELETE SET NULL,
 execution_id uuid,
 reason text,
 outcomes jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(subject_type,subject_id)
);
CREATE INDEX metadata_enrichment_subjects_eligible ON metadata_enrichment_subjects(state,module,eligible_at,created_at);
CREATE INDEX metadata_enrichment_subjects_run ON metadata_enrichment_subjects(run_id) WHERE state='processing';
CREATE TABLE metadata_enrichment_control (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 next_run_at timestamptz,
 run_id uuid REFERENCES job_runs(id) ON DELETE SET NULL,
 last_started_at timestamptz,
 last_completed_at timestamptz,
 last_outcomes jsonb NOT NULL DEFAULT '{}'
);
INSERT INTO metadata_enrichment_control(id) VALUES(true);
ALTER TABLE ingest_items DROP CONSTRAINT ingest_items_enrichment_state_check;
ALTER TABLE ingest_items ADD CONSTRAINT ingest_items_enrichment_state_check CHECK(enrichment_state IN ('none','not_required','pending','processing','completed','failed','disabled'));
CREATE INDEX ingest_items_enrichment_intake ON ingest_items(submitted_by_user_id,target_library_id,source_ingest_root_id,created_at);
