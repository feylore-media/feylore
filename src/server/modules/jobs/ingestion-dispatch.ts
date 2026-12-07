import type pg from "pg";
import type PgBoss from "pg-boss";

export const ingestionEnabled = `NOT EXISTS (SELECT 1 FROM system_settings WHERE key='ingestion.execution' AND value->>'paused'='true')`;
export const alignmentEnabled = `NOT EXISTS (SELECT 1 FROM system_settings WHERE key='modules.enabled'
  AND jsonb_array_length(value->'enabled')>0 AND NOT ((value->'enabled') ?& array['books','audiobooks']))`;
export const ingestionGroupBlocked = `EXISTS(SELECT 1 FROM ingestion_group_members gm JOIN ingestion_groups g ON g.id=gm.group_id WHERE gm.item_id=job_runs.correlation_id AND g.module IS NOT NULL AND (g.state IN ('collecting','needs-review') OR (gm.role<>'content' AND g.work_id IS NULL AND coalesce(g.definition->>'publication','incremental')<>'coordinated')))`;

// Caller holds the shared admission lock. Items, not queue rows, are the backlog.
export async function replenishIngestion(
  client: pg.PoolClient,
  window: number,
) {
  if (
    !(await client.query(`SELECT ${ingestionEnabled} enabled`)).rows[0].enabled
  )
    return;
  const used = Number(
    (
      await client.query(`SELECT count(*) n FROM job_runs j
   LEFT JOIN ingest_items i ON i.id=j.correlation_id LEFT JOIN ingestion_batches b ON b.id=i.batch_id
   WHERE j.type='ingest.process' AND j.status IN ('queued','running') AND coalesce(b.control_state,'active')='active'
   AND NOT EXISTS(SELECT 1 FROM ingestion_group_members gm JOIN ingestion_groups g ON g.id=gm.group_id WHERE gm.item_id=j.correlation_id AND g.module IS NOT NULL AND g.state IN ('collecting','needs-review'))`)
    ).rows[0].n,
  );
  const available = Math.max(0, window - used);
  if (!available) return;
  await client.query(
    `INSERT INTO job_runs(id,type,task_key,operation_key,correlation_id,resource,priority,payload,attempts)
 SELECT gen_random_uuid(),'ingest.process',i.id::text,i.dispatch_key::text,i.id,'library','bulk',jsonb_build_object('ingestItemId',i.id::text),i.retry_count+1
 FROM ingest_items i LEFT JOIN ingestion_batches b ON b.id=i.batch_id
 WHERE i.status='queued' AND i.terminal_state IS NULL AND i.policy_snapshot IS NOT NULL AND coalesce(b.control_state,'active')='active'
 AND (i.retry_eligible_at IS NULL OR i.retry_eligible_at<=now())
 AND NOT EXISTS(SELECT 1 FROM ingestion_group_members gm JOIN ingestion_groups g ON g.id=gm.group_id WHERE gm.item_id=i.id AND g.module IS NOT NULL AND (g.state IN ('collecting','needs-review') OR (gm.role<>'content' AND g.work_id IS NULL AND coalesce(g.definition->>'publication','incremental')<>'coordinated')))
 AND NOT EXISTS(SELECT 1 FROM job_runs j WHERE j.type='ingest.process' AND j.operation_key=i.dispatch_key::text)
 ORDER BY i.created_at,i.id LIMIT $1 ON CONFLICT DO NOTHING`,
    [available],
  );
}

export async function reconcileIngestionControls(
  client: pg.PoolClient,
  boss: PgBoss,
) {
  const paused =
    await client.query(`SELECT j.id,j.type,j.boss_job_id FROM job_runs j JOIN ingest_items i ON i.id=j.correlation_id
 LEFT JOIN ingestion_batches b ON b.id=i.batch_id WHERE j.type IN ('ingest.process','ingest.convert') AND j.status='queued' AND j.boss_job_id IS NOT NULL
 AND (coalesce(b.control_state,'active')<>'active' OR NOT (${ingestionEnabled}) OR EXISTS(SELECT 1 FROM ingestion_group_members gm JOIN ingestion_groups g ON g.id=gm.group_id WHERE gm.item_id=j.correlation_id AND g.module IS NOT NULL AND g.state IN ('collecting','needs-review'))) ORDER BY j.id LIMIT 32 FOR UPDATE OF j SKIP LOCKED`);
  if (paused.rowCount) {
    for (const type of new Set(paused.rows.map((row) => row.type)))
      await boss.cancel(
        type,
        paused.rows
          .filter((row) => row.type === type)
          .map((r) => r.boss_job_id),
        { db: { executeSql: (q, v) => client.query(q, v) } },
      );
    await client.query(
      "UPDATE job_runs SET boss_job_id=NULL WHERE id=ANY($1)",
      [paused.rows.map((r) => r.id)],
    );
  }
  await client.query(`UPDATE job_runs j SET cancel_requested_at=coalesce(cancel_requested_at,now()),
 status=CASE WHEN j.status='queued' THEN 'cancelled' ELSE j.status END,
 outcome=CASE WHEN j.status='queued' THEN 'cancelled' ELSE j.outcome END
 WHERE j.id IN (SELECT j.id FROM job_runs j JOIN ingest_items i ON i.id=j.correlation_id JOIN ingestion_batches b ON b.id=i.batch_id
 WHERE j.type IN ('ingest.process','ingest.convert') AND j.status IN ('queued','running') AND b.control_state='cancelled' LIMIT 100)`);
  await client.query(`UPDATE ingest_items SET status='completed',terminal_state='needs_attention',execution_state='settled',
 error='batch_cancelled',completed_at=now() WHERE id IN (
 SELECT i.id FROM ingest_items i JOIN ingestion_batches b ON b.id=i.batch_id WHERE b.control_state='cancelled'
 AND i.publication_state <> 'published' AND (i.status='queued' OR i.execution_state='waiting')
 AND NOT EXISTS(SELECT 1 FROM job_runs j WHERE j.type IN ('ingest.process','ingest.convert') AND j.correlation_id=i.id AND j.status='running')
 ORDER BY i.id LIMIT 100)`);
}
