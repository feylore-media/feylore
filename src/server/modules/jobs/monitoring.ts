import type pg from "pg";
import { statfs } from "node:fs/promises";
import os from "node:os";
import type { OperationsObservation } from "../../../shared/operations-monitoring.js";

/** On-demand observations: no metric writer, bounded historical samples. */
export async function observeOperations(
  pool: pg.Pool,
  queues: string[],
): Promise<OperationsObservation> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SET LOCAL statement_timeout='3000ms'");
    const observedAt = (
      await client.query("SELECT now() AS observed_at")
    ).rows[0].observed_at.toISOString();

    const current = (
      await client.query(`SELECT
        count(*) FILTER(WHERE status='queued' AND boss_job_id IS NULL)::int pending,
        count(*) FILTER(WHERE status='queued' AND boss_job_id IS NOT NULL)::int dispatched,
        count(*) FILTER(WHERE status='running')::int active,
        extract(epoch FROM now()-min(created_at) FILTER(WHERE status='queued' AND boss_job_id IS NULL))::float8 oldest
        FROM job_runs WHERE status IN ('queued','running')`)
    ).rows[0];

    const queue = (
      await client.query(
        `SELECT state::text, count(*)::int count,
                extract(epoch FROM now()-min(created_on))::float8 "oldestSeconds"
         FROM pgboss.job
         WHERE name = ANY($1) AND state IN ('created','retry','active')
         GROUP BY state`,
        [[...new Set([...queues, "feylore.dispatch"])]],
      )
    ).rows;

    const resources = (
      await client.query(
        `SELECT resource, coalesce(processor_id, type) processor, count(*)::int used
         FROM job_runs
         WHERE status IN ('queued','running') AND boss_job_id IS NOT NULL
         GROUP BY resource, coalesce(processor_id, type)
         LIMIT 256`,
      )
    ).rows;

    const attempts = (
      await client.query(`WITH sample AS (
        SELECT id, started_at, outcome, run_id FROM job_execution_attempts
        WHERE started_at >= now() - interval '1 hour' AND finished_at IS NOT NULL
        ORDER BY started_at DESC, id DESC LIMIT 5001
      )
      SELECT count(*)::int count,
             count(*) FILTER(WHERE outcome IN ('transient','permanent'))::int failures,
             count(*) FILTER(WHERE EXISTS(
               SELECT 1 FROM job_execution_attempts prior
               WHERE prior.run_id = sample.run_id
                 AND (prior.started_at, prior.id) < (sample.started_at, sample.id)
             ))::int retries
      FROM sample`)
    ).rows[0];

    const activity = (
      await client.query(`WITH sample AS (
        SELECT outcome, created_at FROM import_activity
        WHERE created_at >= now() - interval '1 hour'
        ORDER BY created_at DESC LIMIT 5001
      )
      SELECT count(*)::int count,
             count(*) FILTER(WHERE outcome = 'registered')::int published
      FROM sample`)
    ).rows[0];

    const workers = (
      await client.query(
        `SELECT id, heartbeat_at, draining, handlers,
                heartbeat_at < now() - interval '30 seconds' stale
         FROM task_workers ORDER BY heartbeat_at DESC LIMIT 100`,
      )
    ).rows.map((r) => ({
      id: r.id,
      heartbeatAt: r.heartbeat_at.toISOString(),
      draining: r.draining,
      handlers: r.handlers,
      stale: r.stale,
    }));

    await client.query("COMMIT");

    let freeBytes: number | null = null;
    try {
      const fsInfo = await statfs(os.tmpdir());
      freeBytes = fsInfo.bavail * fsInfo.bsize;
    } catch {
      // Unsupported host observation remains unavailable.
    }

    return {
      observedAt,
      windowSeconds: 3600,
      sampleLimit: 5001,
      sampleTruncated:
        attempts.count === 5001 ||
        activity.count === 5001 ||
        resources.length === 256 ||
        workers.length === 100,
      pending: current.pending,
      dispatched: current.dispatched,
      active: current.active,
      oldestPendingSeconds: current.oldest ?? null,
      queue,
      resources,
      ingestion: {
        pending: 0,
        waiting: 0,
        published: activity.published,
        sampleCount: activity.count,
        truncated: activity.count === 5001,
        publicationsPerMinute: activity.published / 60,
      },
      attempts: {
        ...attempts,
        failureRate: attempts.count ? attempts.failures / attempts.count : null,
        retryRate: attempts.count ? attempts.retries / attempts.count : null,
      },
      stages: [],
      temporary: {
        recordedBytes: 0,
        reservedBytes: 0,
        freeBytes,
      },
      workers,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
