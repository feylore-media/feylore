import { retainTaskHistory } from "./retention.js";
import { OperationalLogs } from "./operational-logs.js";
import { taskConflictScopes } from "./conflicts.js";
import { randomUUID } from "node:crypto";
import { taskEligibility } from "./eligibility.js";
import {
  reconcileSchedules,
  TASK_ADMISSION_OPEN,
  definitionSnapshot,
} from "./scheduling.js";
import { temporaryAdmission } from "./temporary-admission.js";
import pg from "pg";
import type PgBoss from "pg-boss";
import { executionScope, type Execution } from "../../db/execution-fence.js";
import type { TaskRegistry, Outcome } from "./registry.js";
import {
  DEFAULT_RESOURCE_POLICY,
  RESOURCE_POLICY_KEY,
  resourcePolicySchema,
} from "../../../shared/resource-policy.js";
import {
  applyDefaultTestTimingProfile,
  getJobTimingProfile,
} from "./timing-profile.js";

const SHARED_DISPATCH_QUEUE = "feylore.dispatch";
const JOB_NOTIFY_CHANNEL = "feylore_jobs";
const SETTINGS_CACHE_TTL_MS = 30_000;

type Handler = (
  payload: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<void>;

applyDefaultTestTimingProfile();

function postgresErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== "object") return undefined;
  const code = (err as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

function isTransientError(err: unknown): boolean {
  const code = postgresErrorCode(err);
  if (code && ["40P01", "40001", "55P03", "57P01", "08006"].includes(code)) {
    return true;
  }
  const msg = err instanceof Error ? err.message : "";
  return /ECONNRESET|ETIMEDOUT|EAI_AGAIN|deadlock|connection terminated/i.test(
    msg,
  );
}

export class TaskFailure extends Error {
  constructor(readonly outcome: Exclude<Outcome, "success">) {
    super(outcome);
  }
}

export class JobExecution {
  readonly logs: OperationalLogs;
  private readonly workerId = randomUUID();
  private readonly handlers = new Map<string, Handler>();
  private nextRetentionCheck = 0;
  private timer?: ReturnType<typeof setInterval>;
  private reconcileWork?: Promise<void>;
  private stopped = false;
  private dispatchWorkerStarted = false;
  private metadataCacheScheduleEnsured = false;
  private listenClient?: pg.Client;
  private settingsCache = new Map<
    string,
    { value: unknown; expiresAt: number }
  >();

  get workerIdentity() {
    return this.workerId;
  }

  constructor(
    private pool: pg.Pool,
    private boss: PgBoss,
    readonly registry: TaskRegistry,
    private historyDays: number,
    private connectionString?: string,
  ) {
    this.logs = new OperationalLogs(pool);
  }

  invalidateSettingsCache(key?: string) {
    if (key) this.settingsCache.delete(key);
    else this.settingsCache.clear();
  }

  private async getCachedSetting(
    client: Pick<pg.PoolClient, "query">,
    key: string,
  ): Promise<unknown> {
    const cached = this.settingsCache.get(key);
    if (cached && Date.now() < cached.expiresAt) return cached.value;
    const value = (
      await client.query("SELECT value FROM system_settings WHERE key=$1", [
        key,
      ])
    ).rows[0]?.value;
    const ttl = Math.min(
      SETTINGS_CACHE_TTL_MS,
      Math.max(250, getJobTimingProfile().reconcileIntervalMs),
    );
    this.settingsCache.set(key, {
      value,
      expiresAt: Date.now() + ttl,
    });
    return value;
  }

  eligibility(
    key: string,
    payload: Record<string, unknown>,
    actor?: string | null,
  ) {
    return taskEligibility(this.pool, this.registry, key, payload, actor);
  }

  async notifyJobActivity() {
    await this.pool
      .query(`SELECT pg_notify('${JOB_NOTIFY_CHANNEL}', '')`)
      .catch(() => {});
  }

  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private reconnectAttempt = 0;

  private async startNotificationListener() {
    if (this.listenClient || !this.connectionString || this.stopped) return;
    const client = new pg.Client({ connectionString: this.connectionString });
    this.listenClient = client;
    client.on("notification", () => {
      if (this.stopped) return;
      void this.reconcile()
        .then(() => this.pollSharedQueueImmediately())
        .catch(() => {});
    });
    const scheduleReconnect = () => {
      if (this.listenClient === client) this.listenClient = undefined;
      void client.end().catch(() => {});
      if (this.stopped || this.reconnectTimer) return;
      const delayMs = Math.min(30_000, 1_000 * 2 ** this.reconnectAttempt);
      this.reconnectAttempt = Math.min(5, this.reconnectAttempt + 1);
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = undefined;
        void this.startNotificationListener();
      }, delayMs);
      this.reconnectTimer.unref();
    };
    client.on("error", scheduleReconnect);
    client.on("end", scheduleReconnect);
    try {
      await client.connect();
      await client.query(`LISTEN ${JOB_NOTIFY_CHANNEL}`);
      this.reconnectAttempt = 0;
    } catch {
      scheduleReconnect();
    }
  }

  private async pollSharedQueueImmediately() {
    if (this.stopped || !this.dispatchWorkerStarted) return;
    const jobs = await this.boss
      .fetch<{ key: string; runId: string }>(SHARED_DISPATCH_QUEUE, {
        batchSize: 4,
      })
      .catch(() => []);
    for (const delivery of jobs ?? []) {
      void this.deliver(delivery.data.key, delivery.id, delivery.data.runId)
        .then(() => this.boss.complete(SHARED_DISPATCH_QUEUE, delivery.id))
        .catch(() => {});
    }
  }

  async register(key: string, handler: Handler) {
    this.registry.get(key);
    if (this.handlers.has(key)) throw new Error("Handler already registered");
    this.handlers.set(key, handler);

    if (!this.dispatchWorkerStarted) {
      this.dispatchWorkerStarted = true;
      const registration = await this.pool.connect();
      try {
        await registration.query("SELECT pg_advisory_lock(1178949966)");
        await this.boss.createQueue(SHARED_DISPATCH_QUEUE);
      } finally {
        await registration.query("SELECT pg_advisory_unlock(1178949966)");
        registration.release();
      }
      const timing = getJobTimingProfile();
      await this.boss.work<{ key: string; runId: string }>(
        SHARED_DISPATCH_QUEUE,
        { pollingIntervalSeconds: timing.pollingIntervalSeconds },
        async (jobs) => {
          for (const delivery of jobs) {
            await this.deliver(
              delivery.data.key,
              delivery.id,
              delivery.data.runId,
            );
          }
        },
      );
      await this.startNotificationListener();
      void this.reconcile().catch(() => {});
    }

    if (!this.timer) {
      const timing = getJobTimingProfile();
      this.timer = setInterval(() => {
        void this.reconcile().catch(
          () => void this.logs.record("error", "jobs", "job.reconcile.failed"),
        );
      }, timing.reconcileIntervalMs);
      this.timer.unref();
    }
  }

  async stop() {
    this.stopped = true;
    clearInterval(this.timer);
    if (this.listenClient) {
      const c = this.listenClient;
      this.listenClient = undefined;
      await c.end().catch(() => {});
    }
    await this.reconcileWork;
    await this.pool.query(
      "UPDATE task_workers SET draining=true,heartbeat_at=now() WHERE id=$1",
      [this.workerId],
    );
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
      await client.query("SELECT pg_advisory_xact_lock(1178949965)");
      await client.query(
        "INSERT INTO task_workers(id,heartbeat_at,handlers) VALUES($1,now(),$2) ON CONFLICT(id) DO UPDATE SET heartbeat_at=now(),handlers=excluded.handlers,draining=false",
        [this.workerId, JSON.stringify([...this.handlers.keys()])],
      );

      if (
        !this.metadataCacheScheduleEnsured &&
        this.handlers.has("metadata.cache.cleanup")
      ) {
        this.metadataCacheScheduleEnsured = true;
        await client.query(`INSERT INTO task_schedules(id,name,task,definition_version,trigger_kind,interval_minutes,timezone,enabled,missed,payload,configuration,next_run,preset_key)
          VALUES(gen_random_uuid(),'Hourly metadata cache cleanup','metadata.cache.cleanup',1,'interval',60,'UTC',true,'run_once','{}','{}',now(),'builtin:metadata-cache-hourly') ON CONFLICT(preset_key) DO NOTHING`);
      }

      // Fast idle check: only run schedule reconciliation, retention, or dispatch when work exists
      const activityCheck = (
        await client.query<{
          has_jobs: boolean;
          has_due_schedules: boolean;
        }>(`SELECT
          EXISTS(SELECT 1 FROM job_runs WHERE status IN ('queued','running') LIMIT 1) AS has_jobs,
          EXISTS(SELECT 1 FROM task_schedules WHERE enabled AND next_run <= now() LIMIT 1) AS has_due_schedules`)
      ).rows[0]!;

      const retentionDue = Date.now() >= this.nextRetentionCheck;
      if (
        !activityCheck.has_jobs &&
        !activityCheck.has_due_schedules &&
        !retentionDue
      ) {
        await client.query("COMMIT");
        return;
      }

      if (activityCheck.has_due_schedules) {
        await reconcileSchedules(client, this.registry, (key, payload, actor) =>
          taskEligibility(client, this.registry, key, payload, actor),
        );
      }

      const platform = (await this.getCachedSetting(
        client,
        "tasks.platform.v1",
      )) as { historyDays?: number; paused?: boolean } | undefined;

      if (retentionDue) {
        await client.query("SELECT pg_advisory_xact_lock(1178949975)");
        await this.logs.retain(client, await this.logs.policy(client));
        await retainTaskHistory(
          client,
          platform?.historyDays ?? this.historyDays,
        );
        this.nextRetentionCheck = Date.now() + 60_000;
      }

      if (!activityCheck.has_jobs && !activityCheck.has_due_schedules) {
        await client.query("COMMIT");
        return;
      }

      const expired = await client.query(
        `SELECT * FROM job_runs WHERE status='running'
         AND lease_until <= clock_timestamp()
         ORDER BY lease_until LIMIT 32 FOR UPDATE SKIP LOCKED`,
      );
      for (const row of expired.rows) {
        const cancelled = !!row.cancel_requested_at;
        const retry =
          !cancelled &&
          this.handlers.has(row.type) &&
          row.attempt_count < this.registry.get(row.type).maxAttempts;
        if (!cancelled && !this.handlers.has(row.type)) continue;
        if (row.boss_job_id) {
          await this.boss
            .cancel(SHARED_DISPATCH_QUEUE, row.boss_job_id, {
              db: { executeSql: (q, v) => client.query(q, v) },
            })
            .catch(() => {});
        }
        await this.finish(
          client,
          row.id,
          row.execution_id,
          cancelled ? "cancelled" : retry ? "transient" : "blocked",
          cancelled ? "cancel_requested" : "lease_expired",
          retry,
        );
      }

      const keys = [...this.handlers.keys()];
      const unclaimed = await client.query(
        `SELECT id,type,boss_job_id FROM job_runs
         WHERE type=ANY($1) AND status='queued' AND boss_job_id IS NOT NULL
         AND updated_at < now() - interval '30 seconds'
         ORDER BY updated_at LIMIT 16 FOR UPDATE SKIP LOCKED`,
        [keys],
      );
      for (const row of unclaimed.rows) {
        const job = await this.boss.getJobById(
          SHARED_DISPATCH_QUEUE,
          row.boss_job_id,
          {
            db: { executeSql: (query, values) => client.query(query, values) },
            includeArchive: false,
          },
        );
        const pending = job && ["created", "retry"].includes(job.state);
        if (job?.state === "active") {
          await this.boss
            .cancel(SHARED_DISPATCH_QUEUE, row.boss_job_id, {
              db: { executeSql: (q, v) => client.query(q, v) },
            })
            .catch(() => {});
        }
        await client.query(
          "UPDATE job_runs SET boss_job_id=$2,updated_at=now() WHERE id=$1",
          [row.id, pending ? row.boss_job_id : null],
        );
      }

      const configured = await this.getCachedSetting(
        client,
        RESOURCE_POLICY_KEY,
      );
      const resources = resourcePolicySchema.parse(
        configured ?? DEFAULT_RESOURCE_POLICY,
      );
      const instanceConcurrency = resources.globalConcurrency;

      let dispatchedAny = false;
      for (let i = 0; i < instanceConcurrency; i++) {
        if (platform?.paused) break;
        const physical = await client.query(
          "SELECT count(*)::int n FROM pgboss.job WHERE name=$1 AND state IN ('created','retry','active')",
          [SHARED_DISPATCH_QUEUE],
        );
        if (physical.rows[0].n >= instanceConcurrency) break;
        const slots = await client.query(
          `SELECT resource, count(*)::int AS used FROM job_runs
           WHERE status IN ('queued','running') AND boss_job_id IS NOT NULL
           GROUP BY resource`,
        );
        const occupied = new Map<string, number>(
          slots.rows.map((r) => [r.resource, r.used]),
        );
        if (slots.rows.reduce((n, r) => n + r.used, 0) >= instanceConcurrency) {
          break;
        }
        const eligible = keys.filter((key) => {
          const def = this.registry.get(key);
          const configuredLimit =
            resources.classes[def.resource as keyof typeof resources.classes];
          return (
            (occupied.get(def.resource) ?? 0) <
            (configuredLimit ?? def.concurrency)
          );
        });
        const constrained = keys.filter((key) => !eligible.includes(key));
        if (constrained.length) {
          await client.query(
            "UPDATE job_runs SET blocked_reason='resource_class_limit' WHERE type=ANY($1) AND status='queued' AND boss_job_id IS NULL",
            [constrained],
          );
        }
        if (!eligible.length) break;

        const next = await client.query(
          `SELECT id,type,payload,actor_user_id,processor_id FROM job_runs
           WHERE type=ANY($1) AND status='queued'
             AND boss_job_id IS NULL AND eligible_at <= now()
             AND control_state='active'
             AND NOT EXISTS (
               WITH RECURSIVE parents AS (
                 SELECT id,parent_run_id,control_state FROM job_runs ancestor WHERE ancestor.id=job_runs.parent_run_id
                 UNION ALL
                 SELECT j.id,j.parent_run_id,j.control_state FROM job_runs j JOIN parents p ON j.id=p.parent_run_id
               )
               SELECT 1 FROM parents WHERE control_state<>'active'
             )
           ORDER BY created_at - CASE priority
             WHEN 'interactive' THEN interval '30 seconds'
             WHEN 'normal' THEN interval '15 seconds'
             WHEN 'maintenance' THEN interval '-15 seconds'
             ELSE interval '0' END, id
           LIMIT 1 FOR UPDATE SKIP LOCKED`,
          [eligible],
        );
        const row = next.rows[0];
        if (!row) break;

        let reason = await taskEligibility(
          client,
          this.registry,
          row.type,
          row.payload,
          row.actor_user_id,
        );
        const def = this.registry.get(row.type);
        const backupRaw = (await this.getCachedSetting(
          client,
          "maintenance.policy.v1",
        )) as
          | {
              backup?: { storageLocationId?: string };
              integrity?: { sampleEnabled?: boolean };
            }
          | undefined;
        const conflicts = taskConflictScopes(
          row.type,
          row.payload,
          backupRaw?.backup?.storageLocationId,
          backupRaw?.integrity?.sampleEnabled === true,
        );
        if (conflicts.length) {
          const busy = await client.query(
            `SELECT 1 FROM job_runs WHERE id<>$1 AND status IN ('queued','running') AND boss_job_id IS NOT NULL
             AND (conflict_scopes && $2::text[]
                  OR ('storage:*'=ANY(conflict_scopes) AND EXISTS(SELECT 1 FROM unnest($2::text[]) s WHERE s LIKE 'storage:%'))
                  OR ('storage:*'=ANY($2::text[]) AND EXISTS(SELECT 1 FROM unnest(conflict_scopes) s WHERE s LIKE 'storage:%')))
             LIMIT 1`,
            [row.id, conflicts],
          );
          if (busy.rowCount) reason = "maintenance_conflict";
        }
        await client.query(
          "UPDATE job_runs SET conflict_scopes=$2 WHERE id=$1",
          [row.id, conflicts],
        );

        const processor = row.processor_id ?? def.capability ?? row.type;
        const processorLimit =
          resources.processors[processor] ?? resources.processors[row.type];
        if (processorLimit !== undefined) {
          const used = await client.query(
            "SELECT count(*)::int n FROM job_runs WHERE coalesce(processor_id,type)=$1 AND boss_job_id IS NOT NULL AND status IN ('queued','running')",
            [processor],
          );
          if (used.rows[0].n >= processorLimit) reason = "processor_limit";
        }
        if (
          !reason &&
          ["publication-conversion", "publication-alignment"].includes(
            def.resource,
          )
        ) {
          reason = await temporaryAdmission(resources);
        }
        if (reason) {
          await client.query(
            "UPDATE job_runs SET blocked_reason=$2,eligible_at=now()+interval '5 seconds' WHERE id=$1",
            [row.id, reason],
          );
          continue;
        }

        await client.query(
          "UPDATE job_runs SET processor_id=$2,blocked_reason=NULL,definition_snapshot=CASE WHEN definition_snapshot='{}'::jsonb THEN $3 ELSE definition_snapshot END WHERE id=$1",
          [row.id, processor, definitionSnapshot(def)],
        );
        const delivery = await this.boss.send(
          SHARED_DISPATCH_QUEUE,
          { key: row.type, runId: row.id },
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
        dispatchedAny = true;
      }
      await client.query("COMMIT");
      if (dispatchedAny) {
        void this.pollSharedQueueImmediately().catch(() => {});
      }
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async deliver(key: string, delivery: string, runId: string) {
    const handler = this.handlers.get(key);
    if (!handler || !runId) return;
    const definition = this.registry.get(key);
    const pending = (
      await this.pool.query(
        "SELECT payload,actor_user_id FROM job_runs WHERE id=$1",
        [runId],
      )
    ).rows[0];
    if (!pending) return;

    const unavailable = await this.eligibility(
      key,
      pending.payload,
      pending.actor_user_id,
    );
    if (unavailable) {
      await this.pool.query(
        "UPDATE job_runs SET boss_job_id=NULL,blocked_reason=$2,eligible_at=now()+interval '5 seconds' WHERE id=$1 AND status='queued' AND boss_job_id=$3",
        [runId, unavailable, delivery],
      );
      return;
    }

    const attemptId = randomUUID();
    const claim = await this.pool.query(
      `WITH claimed AS (
        UPDATE job_runs SET status='running', execution_id=$3, attempt_count=attempt_count+1,
          updated_at=now(), lease_until=now()+make_interval(secs=>$4)
        WHERE id=$1 AND boss_job_id=$2 AND type=$5 AND status='queued' AND cancel_requested_at IS NULL
          AND control_state='active' AND (${TASK_ADMISSION_OPEN})
          AND NOT EXISTS (
            WITH RECURSIVE parents AS (
              SELECT id,parent_run_id,control_state FROM job_runs ancestor WHERE ancestor.id=job_runs.parent_run_id
              UNION ALL
              SELECT j.id,j.parent_run_id,j.control_state FROM job_runs j JOIN parents p ON j.id=p.parent_run_id
            )
            SELECT 1 FROM parents WHERE control_state<>'active'
          )
        RETURNING *
      ), attempt AS (
        INSERT INTO job_execution_attempts(id,run_id,worker_id)
        SELECT execution_id,id,$6 FROM claimed
      )
      SELECT * FROM claimed`,
      [
        runId,
        delivery,
        attemptId,
        getJobTimingProfile().leaseSeconds,
        key,
        this.workerId,
      ],
    );
    const row = claim.rows[0];
    if (!row) {
      await this.pool.query(
        "UPDATE job_runs SET boss_job_id=NULL,blocked_reason='admission_paused' WHERE id=$1 AND status='queued' AND boss_job_id=$2",
        [runId, delivery],
      );
      return;
    }

    const execution: Execution = {
      runId,
      attemptId,
      correlationId: row.correlation_id,
      priority: row.priority,
      controller: new AbortController(),
    };
    let renewing = false;
    const timing = getJobTimingProfile();
    const heartbeat = setInterval(() => {
      if (renewing) return;
      renewing = true;
      void this.pool
        .query(
          `UPDATE job_runs SET lease_until=now()+make_interval(secs=>$3)
           WHERE id=$1 AND execution_id=$2 AND status='running' AND lease_until>clock_timestamp()
           RETURNING cancel_requested_at`,
          [runId, attemptId, timing.leaseSeconds],
        )
        .then((result) => {
          if (!result.rowCount || result.rows[0].cancel_requested_at) {
            execution.controller.abort();
          }
        })
        .catch(() => execution.controller.abort())
        .finally(() => {
          renewing = false;
        });
    }, timing.heartbeatIntervalMs);
    heartbeat.unref();

    const started = Date.now();
    let outcome: Outcome = "success";
    let reason = "handler_completed";

    try {
      if (row.definition_version !== definition.version) {
        throw new TaskFailure("blocked");
      }
      const configuration = definition.configuration!.safeParse(
        row.configuration_snapshot ?? {},
      );
      if (!configuration.success) throw new TaskFailure("blocked");
      execution.configuration = configuration.data;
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
      const pgCode = postgresErrorCode(err);
      if (pgCode) {
        void this.logs.record("warn", "jobs", "job.postgres.error", {
          runId,
          attemptId,
          task: key,
          pgErrorCode: pgCode,
          durationMs: Date.now() - started,
        });
      }
      if (err instanceof TaskFailure) {
        outcome = err.outcome;
      } else if (execution.controller.signal.aborted) {
        outcome = "cancelled";
      } else if (isTransientError(err) && definition.maxAttempts > 1) {
        outcome = "transient";
      } else {
        outcome = "permanent";
      }
      reason = `handler_failed${pgCode ? `:pg:${pgCode}` : ""}`;
    } finally {
      clearInterval(heartbeat);
    }

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const owner = await client.query(
        `SELECT cancel_requested_at FROM job_runs
         WHERE id=$1 AND execution_id=$2 AND lease_until>clock_timestamp() AND status='running'
         FOR UPDATE`,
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
      if (owner.rowCount && outcome !== "success") {
        await this.logs.record("warn", "jobs", "job.finished", {
          jobId: delivery,
          processor: row.processor_id,
          task: key,
          runId,
          attemptId,
          workerId: this.workerId,
          correlationId: row.correlation_id,
          outcome,
          reason,
          resource: definition.resource,
          durationMs: Date.now() - started,
        });
      }
      if (owner.rowCount) {
        setTimeout(() => {
          void this.reconcile().catch(
            () =>
              void this.logs.record("error", "jobs", "job.reconcile.failed"),
          );
        }, 10).unref();
      }
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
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
    await client.query(
      `UPDATE job_execution_attempts SET finished_at=now(),outcome=$2,reason=$3 WHERE id=$1`,
      [attempt, outcome, reason],
    );
    const timing = getJobTimingProfile();
    await client.query(
      `UPDATE job_runs SET status=$2,outcome=$3,execution_id=NULL,lease_until=NULL,
         boss_job_id=CASE WHEN $4 THEN NULL ELSE boss_job_id END,
         eligible_at=CASE WHEN $4 THEN now()+make_interval(secs=>least($7::double precision,attempt_count*$8::double precision)) ELSE eligible_at END,
         updated_at=now(),
         completed_at=CASE WHEN $4 THEN NULL ELSE now() END,
         error=CASE WHEN $3='success' THEN NULL ELSE $5 END
       WHERE id=$1 AND execution_id=$6`,
      [
        id,
        status,
        outcome,
        retry,
        reason,
        attempt,
        timing.retryBackoffMaxSeconds,
        timing.retryBackoffBaseSeconds,
      ],
    );
  }
}
