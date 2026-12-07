-- Reporting is a projection of existing execution/publication evidence, not another state machine.
ALTER TABLE ingestion_batches ADD COLUMN report_checked_at timestamptz;
--> statement-breakpoint
INSERT INTO notification_types(key,label_key,category,description,default_enabled)
VALUES('ingestion.report','typeIngestionReport','library','Import summaries and grouped exceptions.',true) ON CONFLICT DO NOTHING;
--> statement-breakpoint
CREATE TABLE ingestion_exception_acknowledgements (
 item_id uuid PRIMARY KEY REFERENCES ingest_items(id) ON DELETE CASCADE,
 revision text NOT NULL, action text NOT NULL CHECK(action IN ('dismiss','accept_partial')),
 user_id uuid NOT NULL REFERENCES users(id), acknowledged_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE VIEW ingestion_item_reports AS
SELECT i.*, s.stages, s.processing_ms, j.operations,
 CASE
  WHEN i.error IN ('cancel_requested','batch_cancelled','cancelled') THEN 'cancelled'
  WHEN i.terminal_state='duplicate' THEN 'duplicate'
  WHEN i.terminal_state='unsupported' THEN 'unsupported'
  WHEN i.terminal_state='needs_attention' THEN 'needs_attention'
  WHEN i.terminal_state='failed' THEN 'failed'
  WHEN i.status<>'completed' THEN NULL
  WHEN s.has_failure OR i.enrichment_state='failed' OR j.failed OR c.failed OR t.cleanup_state='review' OR t.retirement_state='review' THEN
    CASE WHEN i.publication_state='published' THEN 'partial' ELSE 'failed' END
  WHEN i.enrichment_state IN ('pending','processing') OR j.pending OR c.pending THEN 'completed_deferred'
  ELSE 'completed' END AS report_outcome,
 CASE WHEN i.error IN ('cancel_requested','batch_cancelled','cancelled') THEN NULL ELSE coalesce(s.failure_reason,CASE WHEN i.terminal_state IN ('needs_attention','failed','unsupported') THEN i.terminal_state::text END,
   CASE WHEN i.enrichment_state='failed' THEN 'metadata_enrichment_failed' WHEN j.failed OR c.failed THEN 'deferred_operation_failed' END,
   CASE WHEN t.cleanup_state='review' OR t.retirement_state='review' THEN t.cleanup_reason END) END AS exception_reason,
 md5(concat_ws(':',i.dispatch_key,i.terminal_state,CASE WHEN i.enrichment_state='failed' THEN 'metadata_enrichment_failed' END,s.revision,j.revision,
   CASE WHEN t.cleanup_state='review' OR t.retirement_state='review' THEN t.cleanup_reason END,c.revision)) AS report_revision
FROM ingest_items i
LEFT JOIN ingestion_transfer_intents t ON t.item_id=i.id
LEFT JOIN LATERAL (
 SELECT jsonb_agg(jsonb_build_object('id',a.id,'stage',a.stage,'outcome',CASE WHEN a.checkpoint->'result'->>'outcome'='fallback' THEN 'failed' ELSE a.outcome END,'reason',coalesce(a.reason,a.checkpoint->'result'->>'reason'),
   'runId',a.run_id,'executionId',a.execution_id,'startedAt',a.started_at,'finishedAt',a.finished_at,
   'durationMs',extract(epoch FROM (a.finished_at-a.started_at))*1000,
   'fallback',a.checkpoint->'result'->>'outcome'='fallback') ORDER BY a.started_at,a.id) stages,
  bool_or(a.outcome='failed' OR a.checkpoint->'result'->>'outcome'='fallback') has_failure,
  min(coalesce(a.reason,a.checkpoint->'result'->>'reason','stage_failed')) FILTER(WHERE a.outcome IN ('failed','needs-review') OR (a.outcome='blocked' AND a.reason NOT IN ('conversion_dispatched','group_waiting')) OR a.checkpoint->'result'->>'outcome'='fallback') failure_reason,
  (jsonb_agg(jsonb_build_array(a.id,a.outcome,a.reason,a.checkpoint->'result'->>'reason') ORDER BY a.stage)
    FILTER(WHERE a.outcome IN ('failed','needs-review') OR (a.outcome='blocked' AND a.reason NOT IN ('conversion_dispatched','group_waiting')) OR a.checkpoint->'result'->>'outcome'='fallback'))::text revision,
  sum(extract(epoch FROM (a.finished_at-a.started_at))*1000) processing_ms
 FROM (SELECT DISTINCT ON(stage) * FROM ingestion_stage_attempts WHERE item_id=i.id ORDER BY stage,started_at DESC,id DESC) a
) s ON true
LEFT JOIN LATERAL (
 SELECT bool_or(status IN ('queued','running')) pending, bool_or(status='failed') failed,
  max(id::text) FILTER(WHERE status='failed') revision,
  jsonb_agg(jsonb_build_object('id',id,'type',type,'status',status,'correlationId',correlation_id) ORDER BY type) operations
 FROM (SELECT DISTINCT ON(type) id,type,status,correlation_id,updated_at FROM job_runs
  WHERE correlation_id=i.id AND type IN ('ingest.align','ingest.reprocess') ORDER BY type,created_at DESC,id DESC) latest
) j ON true
LEFT JOIN LATERAL (
 SELECT bool_or(status<>'completed' AND terminal_state IS NULL) pending,
  bool_or(terminal_state IN ('failed','needs_attention','unsupported')) failed,max(dispatch_key::text) FILTER(WHERE terminal_state IN ('failed','needs_attention','unsupported')) revision
 FROM ingest_items WHERE parent_item_id=i.id AND (policy_snapshot ? 'convertedFrom' OR policy_snapshot ? 'enhancedFrom')
) c ON true;
