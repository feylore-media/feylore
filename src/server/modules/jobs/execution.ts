import { randomUUID } from "node:crypto";
import type pg from "pg";
import type PgBoss from "pg-boss";
import { executionScope, type Execution } from "../../db/execution-fence.js";
import {
  replenishIngestion,
  reconcileIngestionControls,
  ingestionEnabled,
  alignmentEnabled,
  ingestionGroupBlocked,
} from "./ingestion-dispatch.js";
import type { TaskRegistry, Outcome } from "./registry.js";
import {
  DEFAULT_RESOURCE_POLICY,
  RESOURCE_POLICY_KEY,
  resourcePolicySchema,
} from "../../../shared/resource-policy.js";

type Handler = (
  payload: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<void>;
const leaseSeconds = 15;

export class TaskFailure extends Error {
  constructor(readonly outcome: Exclude<Outcome, "success">) {
    super(outcome);
  }
}

export class JobExecution {
  private readonly workerId = randomUUID();
  private readonly handlers = new Map<string, Handler>();
  private nextRetentionCheck = 0;
  private timer?: ReturnType<typeof setInterval>;
  private reconcileWork?: Promise<void>;
  private stopped = false;
  get workerIdentity() {
    return this.workerId;
  }

  constructor(
    private pool: pg.Pool,
    private boss: PgBoss,
    readonly registry: TaskRegistry,
    private historyDays: number,
    private ingestionWindow = 32,
  ) {}

  async replenishIngestion() {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(1178949965)");
      await replenishIngestion(client, this.ingestionWindow);
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }

  async register(key: string, handler: Handler) {
    const definition = this.registry.get(key);
    if (this.handlers.has(key)) throw new Error("Handler already registered");
    const registration = await this.pool.connect();
    try {
      await registration.query("SELECT pg_advisory_lock(1178949966)");
      await this.boss.createQueue(definition.queue);
    } finally {
      await registration.query("SELECT pg_advisory_unlock(1178949966)");
      registration.release();
    }
    this.handlers.set(key, handler);
    await this.boss.work<{ runId: string }>(
      definition.queue,
      { pollingIntervalSeconds: 0.5 },
      async (jobs) => {
        for (const delivery of jobs)
          await this.deliver(key, delivery.id, delivery.data.runId);
      },
    );
    if (!this.timer)
      this.timer = setInterval(() => {
        void this.reconcile().catch(() =>
          console.error(JSON.stringify({ event: "job.reconcile.failed" })),
        );
      }, 1000);
  }

  async stop() {
    this.stopped = true;
    clearInterval(this.timer);
    await this.reconcileWork;
  }

  reconcile() {
    if (this.stopped) return Promise.resolve();
    this.reconcileWork ??= this.dispatch().finally(() => {
      this.reconcileWork = undefined;
    });
    return this.reconcileWork;
  }

  private async dispatch() {
    if (!this.handlers.size) return;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      // Serialize admission only. Handlers and external I/O run after commit.
      await client.query("SELECT pg_advisory_xact_lock(1178949965)");
      if (this.handlers.has("ingest.process")) {
        await reconcileIngestionControls(client, this.boss);
        await replenishIngestion(client, this.ingestionWindow);
      }
      if (Date.now() >= this.nextRetentionCheck) {
        await client.query(
          `DELETE FROM job_execution_attempts WHERE id IN (
          SELECT id FROM job_execution_attempts a WHERE outcome='success'
          AND NOT EXISTS(SELECT 1 FROM ingestion_stage_attempts s WHERE s.execution_id=a.id)
          AND finished_at < now()-make_interval(days=>$1) ORDER BY finished_at LIMIT 256)`,
          [this.historyDays],
        );
        this.nextRetentionCheck = Date.now() + 60_000;
      }
      const expired =
        await client.query(`SELECT * FROM job_runs WHERE status='running'
        AND lease_until <= clock_timestamp() ORDER BY lease_until LIMIT 32 FOR UPDATE SKIP LOCKED`);
      for (const row of expired.rows) {
        if (["ingest.process", "ingest.convert"].includes(row.type)) {
          const done = await client.query(
            `SELECT terminal_state FROM ingest_items WHERE dispatch_key::text=$1
            AND id=$2 AND status='completed'`,
            [row.operation_key, row.correlation_id],
          );
          if (done.rowCount) {
            if (row.boss_job_id)
              await this.boss.cancel(
                this.registry.get(row.type).queue,
                row.boss_job_id,
                { db: { executeSql: (q, v) => client.query(q, v) } },
              );
            const state = done.rows[0].terminal_state;
            const outcome =
              !state || state === "duplicate"
                ? "success"
                : state === "needs_attention"
                  ? "blocked"
                  : "permanent";
            await this.finish(
              client,
              row.id,
              row.execution_id,
              outcome,
              "item_already_settled",
              false,
            );
            continue;
          }
        }
        const cancelled = !!row.cancel_requested_at;
        const retry =
          !cancelled &&
          this.handlers.has(row.type) &&
          row.attempt_count < this.registry.get(row.type).maxAttempts;
        if (!cancelled && !this.handlers.has(row.type)) continue;
        if (row.boss_job_id)
          await this.boss.cancel(
            this.registry.get(row.type).queue,
            row.boss_job_id,
            { db: { executeSql: (q, v) => client.query(q, v) } },
          );
        await this.finish(
          client,
          row.id,
          row.execution_id,
          cancelled ? "cancelled" : retry ? "transient" : "blocked",
          "lease_expired",
          retry,
        );
      }

      const keys = [...this.handlers.keys()];
      // Repair a delivery that expired or was removed before any worker claimed it.
      const unclaimed = await client.query(
        `SELECT id,type,boss_job_id FROM job_runs
        WHERE type=ANY($1) AND status='queued' AND boss_job_id IS NOT NULL
        AND updated_at < now() - interval '30 seconds' ORDER BY updated_at LIMIT 16 FOR UPDATE SKIP LOCKED`,
        [keys],
      );
      for (const row of unclaimed.rows) {
        const job = await this.boss.getJobById(
          this.registry.get(row.type).queue,
          row.boss_job_id,
          {
            db: { executeSql: (query, values) => client.query(query, values) },
            includeArchive: false,
          },
        );
        const pending = job && ["created", "retry"].includes(job.state);
        if (job?.state === "active")
          await this.boss.cancel(
            this.registry.get(row.type).queue,
            row.boss_job_id,
            { db: { executeSql: (q, v) => client.query(q, v) } },
          );
        await client.query(
          "UPDATE job_runs SET boss_job_id=$2,updated_at=now() WHERE id=$1",
          [row.id, pending ? row.boss_job_id : null],
        );
      }
      const configured = await client.query(
        "SELECT value FROM system_settings WHERE key=$1",
        [RESOURCE_POLICY_KEY],
      );
      const resources = resourcePolicySchema.parse(
        configured.rows[0]?.value ?? DEFAULT_RESOURCE_POLICY,
      );
      const instanceConcurrency = resources.globalConcurrency;
      for (let i = 0; i < instanceConcurrency; i++) {
        const physical = await client.query(
          "SELECT count(*)::int n FROM pgboss.job WHERE name=ANY($1) AND state IN ('created','retry','active')",
          [this.registry.list().map((d) => d.queue)],
        );
        if (physical.rows[0].n >= instanceConcurrency) break;
        const slots =
          await client.query(`SELECT resource, count(*)::int AS used FROM job_runs
          WHERE status IN ('queued','running') AND boss_job_id IS NOT NULL GROUP BY resource`);
        const occupied = new Map<string, number>(
          slots.rows.map((r) => [r.resource, r.used]),
        );
        if (slots.rows.reduce((n, r) => n + r.used, 0) >= instanceConcurrency)
          break;
        const eligible = keys.filter((key) => {
          const def = this.registry.get(key);
          const configuredLimit =
            resources.classes[def.resource as keyof typeof resources.classes];
          return (
            (occupied.get(def.resource) ?? 0) <
            (configuredLimit ?? def.concurrency)
          );
        });
        const next = await client.query(
          `SELECT id,type FROM job_runs WHERE type=ANY($1) AND status='queued'
          AND boss_job_id IS NULL AND eligible_at <= now()
          AND (type<>'ingest.align' OR ((${alignmentEnabled}) AND (${ingestionEnabled})))
          AND (type<>'ingest.convert' OR NOT EXISTS(SELECT 1 FROM job_runs predecessor WHERE predecessor.type='ingest.process' AND predecessor.correlation_id=job_runs.correlation_id AND predecessor.status IN ('queued','running')))
          AND (type NOT IN ('ingest.process','ingest.convert') OR NOT EXISTS(
            SELECT 1 FROM ingestion_group_members own JOIN ingestion_group_members peer ON peer.group_id=own.group_id
            JOIN ingestion_groups g ON g.id=own.group_id AND g.module IS NOT NULL
            JOIN job_runs other ON other.correlation_id=peer.item_id AND other.type IN ('ingest.process','ingest.convert')
            WHERE own.item_id=job_runs.correlation_id AND other.id<>job_runs.id AND other.status IN ('queued','running') AND other.boss_job_id IS NOT NULL))
          AND (type NOT IN ('ingest.process','ingest.convert') OR ((${ingestionEnabled}) AND NOT (${ingestionGroupBlocked}) AND NOT EXISTS(
            SELECT 1 FROM ingest_items i JOIN ingestion_batches b ON b.id=i.batch_id WHERE i.id=job_runs.correlation_id AND b.control_state<>'active')))
          ORDER BY created_at - CASE WHEN priority='interactive' THEN interval '30 seconds' ELSE interval '0' END,id
          LIMIT 1 FOR UPDATE SKIP LOCKED`,
          [eligible],
        );
        const row = next.rows[0];
        if (!row) break;
        const queue = this.registry.get(row.type).queue;
        const delivery = await this.boss.send(
          queue,
          { runId: row.id },
          {
            retryLimit: 3,
            retryDelay: 1,
            retryBackoff: true,
            db: { executeSql: (query, values) => client.query(query, values) },
          },
        );
        if (!delivery) throw new Error("Queue submission failed");
        await client.query(
          "UPDATE job_runs SET boss_job_id=$2,updated_at=now() WHERE id=$1",
          [row.id, delivery],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async deliver(key: string, delivery: string, runId: string) {
    const handler = this.handlers.get(key);
    if (!handler || !runId) return;
    const definition = this.registry.get(key);
    const attemptId = randomUUID();
    const claim = await this.pool.query(
      `WITH claimed AS (
      UPDATE job_runs SET status='running', execution_id=$3, attempt_count=attempt_count+1,
      updated_at=now(), lease_until=now()+make_interval(secs=>$4)
      WHERE id=$1 AND boss_job_id=$2 AND type=$5 AND status='queued' AND cancel_requested_at IS NULL
      AND (type<>'ingest.align' OR ((${alignmentEnabled}) AND (${ingestionEnabled})))
      AND (type NOT IN ('ingest.process','ingest.convert') OR ((${ingestionEnabled}) AND NOT (${ingestionGroupBlocked}) AND NOT EXISTS(
        SELECT 1 FROM ingest_items i JOIN ingestion_batches b ON b.id=i.batch_id WHERE i.id=job_runs.correlation_id AND b.control_state<>'active')))
      RETURNING *)
      , attempt AS (INSERT INTO job_execution_attempts(id,run_id,worker_id)
        SELECT execution_id,id,$6 FROM claimed)
      SELECT * FROM claimed`,
      [runId, delivery, attemptId, leaseSeconds, key, this.workerId],
    );
    const row = claim.rows[0];
    if (!row) return;
    const execution: Execution = {
      runId,
      attemptId,
      correlationId: row.correlation_id,
      priority: row.priority,
      controller: new AbortController(),
    };
    let renewing = false;
    const heartbeat = setInterval(() => {
      if (renewing) return;
      renewing = true;
      void this.pool
        .query(
          `UPDATE job_runs SET lease_until=now()+make_interval(secs=>$3)
        WHERE id=$1 AND execution_id=$2 AND status='running' AND lease_until>clock_timestamp()
        RETURNING cancel_requested_at`,
          [runId, attemptId, leaseSeconds],
        )
        .then((result) => {
          if (!result.rowCount || result.rows[0].cancel_requested_at)
            execution.controller.abort();
        })
        .catch(() => execution.controller.abort())
        .finally(() => {
          renewing = false;
        });
    }, 1000);
    const started = Date.now();
    let outcome: Outcome = "success";
    let reason = "handler_completed";
    try {
      if (row.definition_version !== definition.version)
        throw new TaskFailure("blocked");
      const input = definition.input.safeParse(row.payload);
      if (!input.success) throw new TaskFailure("permanent");
      await executionScope.run(execution, () =>
        handler(
          { ...input.data, feyloreJobId: runId },
          execution.controller.signal,
        ),
      );
      outcome = execution.controller.signal.aborted
        ? "blocked"
        : (execution.outcome ?? "success");
      if (outcome !== "success") reason = "handler_reported_failure";
    } catch (err) {
      outcome =
        err instanceof TaskFailure
          ? err.outcome
          : definition.maxAttempts > 1
            ? "transient"
            : "permanent";
      reason = "handler_failed";
    } finally {
      clearInterval(heartbeat);
    }
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const owner = await client.query(
        `SELECT cancel_requested_at FROM job_runs WHERE id=$1
        AND execution_id=$2 AND lease_until>clock_timestamp() AND status='running' FOR UPDATE`,
        [runId, attemptId],
      );
      if (owner.rowCount) {
        if (owner.rows[0].cancel_requested_at) {
          outcome = "cancelled";
          reason = "cancel_requested";
        }
        await this.finish(
          client,
          runId,
          attemptId,
          outcome,
          reason,
          outcome === "transient" && row.attempt_count < definition.maxAttempts,
        );
      }
      await client.query("COMMIT");
      if (owner.rowCount)
        console.info(
          JSON.stringify({
            event: "job.finished",
            task: key,
            runId,
            attemptId,
            workerId: this.workerId,
            correlationId: row.correlation_id,
            ingestItemId:
              key === "ingest.process" ? row.correlation_id : undefined,
            outcome,
            reason,
            resource: definition.resource,
            durationMs: Date.now() - started,
          }),
        );
      if (owner.rowCount)
        setTimeout(() => {
          void this.reconcile().catch(() =>
            console.error(JSON.stringify({ event: "job.reconcile.failed" })),
          );
        }, 10).unref();
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async finish(
    client: pg.PoolClient,
    id: string,
    attempt: string,
    outcome: Outcome,
    reason: string,
    retry: boolean,
  ) {
    const status = retry
      ? "queued"
      : outcome === "success"
        ? "completed"
        : outcome === "cancelled"
          ? "cancelled"
          : "failed";
    if (!retry && outcome !== "success") {
      await client.query(
        `UPDATE ingest_items i SET status='completed',execution_state='settled',terminal_state=coalesce(i.terminal_state,CASE WHEN $3='permanent' THEN 'failed'::ingest_terminal_state ELSE 'needs_attention'::ingest_terminal_state END),
        error=coalesce(i.error,$2),updated_at=now(),completed_at=now() FROM job_runs j WHERE j.id=$1 AND j.type IN ('ingest.process','ingest.convert')
        AND j.operation_key=i.dispatch_key::text AND i.status <> 'completed'`,
        [id, reason, outcome],
      );
    }
    await client.query(
      `UPDATE job_execution_attempts SET finished_at=now(),outcome=$2,reason=$3 WHERE id=$1`,
      [attempt, outcome, reason],
    );
    await client.query(
      `UPDATE job_runs SET status=$2,outcome=$3,execution_id=NULL,lease_until=NULL,
      boss_job_id=CASE WHEN $4 THEN NULL ELSE boss_job_id END,
      eligible_at=CASE WHEN $4 THEN now()+make_interval(secs=>least(60,attempt_count*2)) ELSE eligible_at END,
      updated_at=now(),completed_at=CASE WHEN $4 THEN NULL ELSE now() END,
      error=CASE WHEN $3='success' THEN NULL ELSE $5 END WHERE id=$1 AND execution_id=$6`,
      [id, status, outcome, retry, reason, attempt],
    );
    if (!retry)
      await client.query(
        `INSERT INTO job_runs(id,type,task_key,operation_key,correlation_id,resource,priority,payload)
       SELECT gen_random_uuid(),'ingest.cleanup',j.correlation_id::text,'alignment-cleanup:'||j.id::text,
       j.correlation_id,'library','bulk',jsonb_build_object('ingestItemId',j.correlation_id::text)
       FROM job_runs j WHERE j.id=$1 AND j.type='ingest.align' ON CONFLICT DO NOTHING`,
        [id],
      );
  }
}
