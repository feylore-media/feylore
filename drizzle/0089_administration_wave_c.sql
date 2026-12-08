CREATE TABLE operational_logs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 observed_at timestamptz NOT NULL DEFAULT now(),
 severity text NOT NULL CHECK(severity IN ('info','warn','error')),
 component text NOT NULL,
 event text NOT NULL,
 repetitions integer NOT NULL DEFAULT 1,
 context jsonb NOT NULL DEFAULT '{}'
);
--> statement-breakpoint
CREATE INDEX operational_logs_page ON operational_logs(observed_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX operational_logs_run ON operational_logs((context->>'runId'),observed_at DESC);
--> statement-breakpoint
CREATE INDEX ingestion_stage_monitoring ON ingestion_stage_attempts(started_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX ingestion_publication_monitoring ON ingestion_publication_intents(created_at DESC,item_id DESC);
