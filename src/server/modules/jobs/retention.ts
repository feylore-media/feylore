import type pg from "pg";

/** Bounded retention pass preserving failed attempts and unresolved maintenance reports. */
export async function retainTaskHistory(
  client: Pick<pg.PoolClient, "query">,
  days: number,
) {
  const attempts = await client.query(
    `DELETE FROM job_execution_attempts
     WHERE id IN (
       SELECT a.id FROM job_execution_attempts a
       WHERE outcome = 'success'
         AND NOT EXISTS (SELECT 1 FROM maintenance_reports r WHERE r.run_id = a.run_id AND r.unresolved > 0)
         AND finished_at < now() - make_interval(days => $1)
       ORDER BY finished_at LIMIT 256
     )`,
    [days],
  );
  const occurrences = await client.query(
    `DELETE FROM task_schedule_occurrences
     WHERE (schedule_id, scheduled_at) IN (
       SELECT schedule_id, scheduled_at FROM task_schedule_occurrences
       WHERE created_at < now() - make_interval(days => $1)
         AND reason IN ('dispatched', 'overlap_skipped', 'missed_skipped')
       ORDER BY created_at LIMIT 256
     )`,
    [days],
  );
  await client.query(
    `DELETE FROM task_workers
     WHERE heartbeat_at < now() - interval '30 days'
       AND NOT EXISTS (SELECT 1 FROM job_execution_attempts a WHERE a.worker_id = task_workers.id AND a.outcome IS NULL)`,
  );
  return (attempts.rowCount ?? 0) + (occurrences.rowCount ?? 0);
}
