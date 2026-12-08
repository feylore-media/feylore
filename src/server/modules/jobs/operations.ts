import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { Database } from "../../db/client.js";
import type { JobService } from "./service.js";
import {
  taskPageSchema,
  taskPlatformSettingsSchema,
  maintenancePresetSchema,
  type TaskSchedulePublic,
  type TaskRunPublic,
  type TaskDefinitionPublic,
} from "../../../shared/task-platform.js";
import {
  nextOccurrence,
  validateSchedule,
  BALANCED_WEEK,
} from "./scheduling.js";
import {
  NotFoundError,
  ConflictError,
  ValidationError,
} from "../../../shared/errors.js";

export const safeReason = (value: unknown): string | null =>
  typeof value === "string"
    ? /^[a-z0-9_.-]{1,120}$/i.test(value)
      ? value
      : "task_failed"
    : null;
export function publicConfiguration(
  input: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(input).map(([key, value]) => [
      key,
      /secret|password|token|credential|cookie|authorization|path|url|key$/i.test(
        key,
      )
        ? "[redacted]"
        : value && typeof value === "object"
          ? Array.isArray(value)
            ? "[structured configuration]"
            : publicConfiguration(value as Record<string, unknown>)
          : value,
    ]),
  );
}
type ScheduleRow = {
  id: string;
  name: string;
  task: string;
  definition_version: 1;
  enabled: boolean;
  trigger_kind: "cron" | "interval";
  cron: string | null;
  interval_minutes: number | null;
  timezone: string;
  missed: "skip" | "run_once";
  payload: Record<string, unknown>;
  configuration: Record<string, unknown>;
  revision: number;
  next_run: Date;
  last_run: Date | null;
  reason: string | null;
};
function schedulePublic(r: ScheduleRow): TaskSchedulePublic {
  return {
    id: r.id,
    name: r.name,
    task: r.task,
    definitionVersion: r.definition_version,
    enabled: r.enabled,
    trigger: r.trigger_kind,
    cron: r.cron ?? undefined,
    intervalMinutes: r.interval_minutes ?? undefined,
    timezone: r.timezone,
    missed: r.missed,
    payload: r.payload,
    configuration: r.configuration,
    revision: r.revision,
    nextRun: r.next_run.toISOString(),
    lastRun: r.last_run?.toISOString() ?? null,
    reason: safeReason(r.reason),
  };
}

export class TaskOperations {
  constructor(
    private db: Database,
    private jobs: JobService,
  ) {}
  async settings() {
    return taskPlatformSettingsSchema.parse(
      (
        await this.db.$client.query(
          "SELECT value FROM system_settings WHERE key='tasks.platform.v1'",
        )
      ).rows[0]?.value ?? {},
    );
  }
  async saveSettings(raw: unknown) {
    const input = taskPlatformSettingsSchema.parse(raw);
    const result = await this.db.$client.query(
      `UPDATE system_settings SET value=$1,updated_at=now() WHERE key='tasks.platform.v1' AND (value->>'revision')::int=$2 RETURNING value`,
      [{ ...input, revision: input.revision + 1 }, input.revision],
    );
    if (!result.rowCount)
      throw new ConflictError("Task settings changed; reload");
    return result.rows[0].value;
  }
  async definitions(): Promise<TaskDefinitionPublic[]> {
    const rows = await this.db.$client.query(
        `SELECT j.type,max(a.started_at) last_run FROM (SELECT run_id,started_at FROM job_execution_attempts ORDER BY started_at DESC,id DESC LIMIT 5001) a JOIN job_runs j ON j.id=a.run_id GROUP BY j.type`,
      ),
      next = await this.db.$client.query(
        "SELECT task,min(next_run) next_run FROM task_schedules WHERE enabled GROUP BY task",
      );
    const result: TaskDefinitionPublic[] = [];
    const adaptive = (
      await this.db.$client.query(
        "SELECT next_run_at FROM metadata_enrichment_control WHERE id=true",
      )
    ).rows[0];
    for (const d of this.jobs.execution.registry.list()) {
      const reason = await this.jobs.execution.eligibility(d.key, {});
      result.push({
        key: d.key,
        version: d.version,
        owner: d.owner!,
        capability: d.capability ?? null,
        triggers: d.triggers!,
        cancellation: d.cancellation,
        resource: d.resource,
        available: !reason,
        reason,
        manual: !!d.manualPermission && !!d.triggers?.includes("manual"),
        configuration: publicConfiguration(
          d.configuration?.safeParse({}).success
            ? d.configuration.parse({})
            : {},
        ),
        lastRun:
          rows.rows.find((r) => r.type === d.key)?.last_run?.toISOString() ??
          null,
        nextRun:
          (d.key === "metadata.enrichment.cycle"
            ? adaptive?.next_run_at
            : next.rows.find((r) => r.task === d.key)?.next_run
          )?.toISOString() ?? null,
      });
    }
    return result;
  }
  async schedules(raw: unknown = {}) {
    const q = taskPageSchema.parse(raw);
    const rows = await this.db.$client.query(
      `SELECT s.*,previous.status previous_outcome,previous.run_id previous_run_id,previous.duration previous_duration FROM task_schedules s LEFT JOIN LATERAL(SELECT j.status,o.run_id,extract(epoch FROM j.completed_at-j.created_at)*1000 duration FROM task_schedule_occurrences o JOIN job_runs j ON j.id=o.run_id WHERE o.schedule_id=s.id ORDER BY o.scheduled_at DESC LIMIT 1) previous ON true WHERE ($1::uuid IS NULL OR s.id>$1) AND ($2::text IS NULL OR s.task=$2) ORDER BY s.id LIMIT $3`,
      [q.cursor ?? null, q.task ?? null, q.limit + 1],
    );
    return {
      data: await Promise.all(
        rows.rows.slice(0, q.limit).map(async (r) => {
          const reason = await this.jobs.execution.eligibility(
            r.task,
            r.payload,
          );
          return {
            ...schedulePublic(r),
            available: !reason,
            availabilityReason: reason,
            overlap:
              this.jobs.execution.registry.find(r.task)?.overlapScope ??
              "input",
            previousOutcome: r.previous_outcome ?? null,
            previousRunId: r.previous_run_id ?? null,
            previousDurationMs:
              r.previous_duration === null ? null : Number(r.previous_duration),
          };
        }),
      ),
      nextCursor: rows.rows.length > q.limit ? rows.rows[q.limit - 1].id : null,
    };
  }
  async saveSchedule(
    raw: unknown,
    actor: string,
    id?: string,
    executor: Pick<Database["$client"], "query"> = this.db.$client,
  ) {
    const input = validateSchedule(this.jobs.execution.registry, raw);
    const def = this.jobs.execution.registry.get(input.task);
    if (!def.manualPermission)
      throw new ValidationError("Task has no authorized scheduling permission");
    const reason = await this.jobs.execution.eligibility(
      input.task,
      input.payload,
      actor,
    );
    if (input.enabled && reason) throw new ValidationError(reason);
    const next = nextOccurrence(input, new Date()),
      scheduleId = id ?? randomUUID();
    const rows = id
      ? await executor.query(
          `UPDATE task_schedules SET name=$2,task=$3,definition_version=$4,trigger_kind=$5,cron=$6,interval_minutes=$7,timezone=$8,enabled=$9,missed=$10,payload=$11,configuration=$12,actor_user_id=$13,revision=revision+1,next_run=$14,reason=NULL,updated_at=now() WHERE id=$1 AND revision=$15 RETURNING *`,
          [
            scheduleId,
            input.name,
            input.task,
            input.definitionVersion,
            input.trigger,
            input.cron ?? null,
            input.intervalMinutes ?? null,
            input.timezone,
            input.enabled,
            input.missed,
            input.payload,
            input.configuration,
            actor,
            next,
            input.revision,
          ],
        )
      : await executor.query(
          `INSERT INTO task_schedules(id,name,task,definition_version,trigger_kind,cron,interval_minutes,timezone,enabled,missed,payload,configuration,actor_user_id,next_run) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
          [
            scheduleId,
            input.name,
            input.task,
            input.definitionVersion,
            input.trigger,
            input.cron ?? null,
            input.intervalMinutes ?? null,
            input.timezone,
            input.enabled,
            input.missed,
            input.payload,
            input.configuration,
            actor,
            next,
          ],
        );
    if (!rows.rowCount) throw new ConflictError("Schedule changed; reload");
    return schedulePublic(rows.rows[0]);
  }
  async runSchedule(id: string, actor: string) {
    const r = (
      await this.db.$client.query("SELECT * FROM task_schedules WHERE id=$1", [
        id,
      ])
    ).rows[0];
    if (!r) throw new NotFoundError("Schedule not found");
    validateSchedule(this.jobs.execution.registry, {
      name: r.name,
      task: r.task,
      definitionVersion: r.definition_version,
      enabled: r.enabled,
      trigger: r.trigger_kind,
      cron: r.cron ?? undefined,
      intervalMinutes: r.interval_minutes ?? undefined,
      timezone: r.timezone,
      missed: r.missed,
      payload: r.payload,
      configuration: r.configuration,
      revision: r.revision,
    });
    return this.jobs.enqueue(r.task, r.payload, {
      trigger: "manual",
      actorUserId: actor,
      configuration: r.configuration,
    });
  }
  async history(
    raw: unknown = {},
  ): Promise<{ data: TaskRunPublic[]; nextCursor: string | null }> {
    const q = taskPageSchema.parse(raw);
    const rows = await this.db.$client.query(
      `SELECT j.*,(SELECT batch_id FROM ingest_items i WHERE i.id=j.correlation_id) ingestion_batch_id,coalesce((SELECT count(*)::int FROM job_runs child WHERE child.parent_run_id=j.id),0) children FROM job_runs j WHERE ($1::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM job_runs WHERE id=$1)) AND ($2::text IS NULL OR type=$2) AND ($3::text IS NULL OR status::text=$3) AND ($4::bool=false OR status='failed') AND ($6::uuid IS NULL OR id=$6) AND ($7::uuid IS NULL OR parent_run_id=$7) ORDER BY created_at DESC,id DESC LIMIT $5`,
      [
        q.cursor ?? null,
        q.task ?? null,
        q.status ?? null,
        q.failures === "true",
        q.limit + 1,
        q.run ?? null,
        q.parent ?? null,
      ],
    );
    return {
      data: rows.rows.slice(0, q.limit).map((r) => ({
        retryEligible:
          ["failed", "cancelled"].includes(r.status) &&
          !r.type.startsWith("ingest.") &&
          !r.type.startsWith("metadata.enrichment.") &&
          !!this.jobs.execution.registry.find(r.type)?.manualPermission,
        id: r.id,
        bossJobId: r.boss_job_id,
        eligibleAt: r.eligible_at.toISOString(),
        attemptCount: r.attempt_count,
        ingestionBatchId: r.ingestion_batch_id ?? null,
        type: r.type,
        status: r.status,
        progress: r.progress,
        outcome: r.outcome,
        reason: safeReason(r.blocked_reason ?? r.error),
        priority: r.priority,
        resource: r.resource,
        parentId: r.parent_run_id,
        correlationId: r.correlation_id,
        trigger:
          r.type === "metadata.enrichment.cycle" ? "adaptive" : r.trigger_kind,
        createdAt: r.created_at.toISOString(),
        completedAt: r.completed_at?.toISOString() ?? null,
        durationMs: r.completed_at ? r.completed_at - r.created_at : null,
        control: r.control_state,
        configuration: publicConfiguration(r.configuration_snapshot),
        definition: publicConfiguration(r.definition_snapshot),
        children: r.children,
      })),
      nextCursor: rows.rows.length > q.limit ? rows.rows[q.limit - 1].id : null,
    };
  }
  async attempts(raw: unknown = {}) {
    const q = taskPageSchema.parse(raw);
    const rows = await this.db.$client.query(
      `SELECT a.*,j.type,j.correlation_id,extract(epoch FROM (a.finished_at-a.started_at))*1000 duration_ms FROM job_execution_attempts a JOIN job_runs j ON j.id=a.run_id WHERE ($1::uuid IS NULL OR (a.started_at,a.id)<(SELECT started_at,id FROM job_execution_attempts WHERE id=$1)) AND ($2::text IS NULL OR j.type=$2) AND ($3::bool=false OR a.outcome IS DISTINCT FROM 'success') AND ($5::uuid IS NULL OR a.run_id=$5) ORDER BY a.started_at DESC,a.id DESC LIMIT $4`,
      [
        q.cursor ?? null,
        q.task ?? null,
        q.failures === "true",
        q.limit + 1,
        q.run ?? null,
      ],
    );
    return {
      data: rows.rows.slice(0, q.limit).map((r) => ({
        id: r.id,
        runId: r.run_id,
        task: r.type,
        correlationId: r.correlation_id,
        workerId: r.worker_id,
        startedAt: r.started_at.toISOString(),
        finishedAt: r.finished_at?.toISOString() ?? null,
        durationMs: r.duration_ms === null ? null : Number(r.duration_ms),
        outcome: r.outcome,
        reason: safeReason(r.reason),
      })),
      nextCursor: rows.rows.length > q.limit ? rows.rows[q.limit - 1].id : null,
    };
  }
  async control(id: string, action: "pause" | "resume" | "stop" | "cancel") {
    const run = await this.jobs.getJob(id);
    if (!run) throw new NotFoundError("Execution not found");
    if (action === "cancel") {
      const def = this.jobs.execution.registry.find(run.type);
      if (run.status === "running" && def?.cancellation !== "cooperative")
        return { accepted: false, reason: "queued_cancellation_only" };
      await this.db.$client.query(
        "UPDATE job_runs SET control_state='stopped' WHERE id=$1",
        [id],
      );
      const cooperative = this.jobs.execution.registry
        .list()
        .filter((d) => d.cancellation === "cooperative")
        .map((d) => d.key);
      const cancelled = await this.db.$client.query(
        `WITH RECURSIVE descendants AS (SELECT id FROM job_runs WHERE parent_run_id=$1 UNION ALL SELECT c.id FROM job_runs c JOIN descendants p ON c.parent_run_id=p.id)
      UPDATE job_runs SET cancel_requested_at=now(),status=CASE WHEN status='queued' THEN 'cancelled'::job_status ELSE status END,outcome=CASE WHEN status='queued' THEN 'cancelled' ELSE outcome END,completed_at=CASE WHEN status='queued' THEN now() ELSE completed_at END
      WHERE id IN(SELECT id FROM descendants) AND (status='queued' OR (status='running' AND type=ANY($2))) RETURNING id`,
        [id, cooperative],
      );
      return {
        accepted: (await this.jobs.cancel(id)) || !!cancelled.rowCount,
        reason: "cancellation_requested",
      };
    }
    await this.db.$client.query(
      "UPDATE job_runs SET control_state=$2 WHERE id=$1",
      [
        id,
        action === "resume"
          ? "active"
          : action === "pause"
            ? "paused"
            : "stopped",
      ],
    );
    if (action === "stop")
      await this.db.$client.query(
        `WITH RECURSIVE descendants AS (SELECT id FROM job_runs WHERE parent_run_id=$1 UNION ALL SELECT c.id FROM job_runs c JOIN descendants p ON c.parent_run_id=p.id) UPDATE job_runs SET control_state='stopped',cancel_requested_at=now(),status='cancelled',outcome='cancelled',completed_at=now() WHERE (id=$1 OR id IN(SELECT id FROM descendants)) AND status='queued'`,
        [id],
      );
    return {
      accepted: true,
      reason:
        action === "resume"
          ? "admission_resumed"
          : action === "pause"
            ? "new_admission_paused"
            : "remaining_work_stopped",
    };
  }
  async preset(timezone?: string, hour = 3) {
    const stored = (
      await this.db.$client.query(
        "SELECT value FROM system_settings WHERE key='tasks.maintenance.preset.v1'",
      )
    ).rows[0]?.value;
    const preset = maintenancePresetSchema.parse(
      stored ?? {
        schemaVersion: 1,
        version: 1,
        revision: 0,
        timezone: timezone ?? (await this.settings()).timezone,
        rows: BALANCED_WEEK.map((entry) => ({
          day: entry.day,
          category: entry.category,
          task: entry.task,
          cron: `0 ${hour} * * ${entry.day}`,
          enabled: entry.category !== "backup_verification",
          payload: "payload" in entry ? entry.payload : {},
        })),
      },
    );
    return {
      ...preset,
      rows: await Promise.all(
        preset.rows.map(async (row) => {
          const reason = row.task
            ? await this.jobs.execution.eligibility(row.task, row.payload)
            : "task_unavailable";
          return {
            ...row,
            available: !reason,
            reason,
            nextRun: row.task
              ? nextOccurrence(
                  {
                    trigger: "cron",
                    cron: row.cron,
                    timezone: preset.timezone,
                  },
                  new Date(),
                ).toISOString()
              : null,
          };
        }),
      ),
    };
  }
  async savePreset(raw: unknown) {
    const input = maintenancePresetSchema.parse(raw),
      current = await this.preset();
    if (
      input.version !== current.version ||
      input.revision !== current.revision
    )
      throw new ConflictError("Preset changed; reload");
    for (const row of input.rows) {
      if (!row.task) {
        if (row.enabled)
          throw new ValidationError(
            "Unimplemented maintenance cannot be enabled",
          );
        continue;
      }
      validateSchedule(this.jobs.execution.registry, {
        name: row.category,
        task: row.task,
        trigger: "cron",
        cron: row.cron,
        timezone: input.timezone,
        payload: row.payload,
        enabled: row.enabled,
      });
    }
    const saved = {
      ...input,
      version: input.version + 1,
      revision: input.revision + 1,
    };
    const result = await this.db.$client.query(
      `INSERT INTO system_settings(key,value) VALUES('tasks.maintenance.preset.v1',$1) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now() WHERE (system_settings.value->>'revision')::int=$2 RETURNING value`,
      [saved, input.revision],
    );
    if (!result.rowCount) throw new ConflictError("Preset changed; reload");
    return saved;
  }
  async applyPreset(raw: unknown, actor: string) {
    const input = z
        .object({ version: z.number().int().positive() })
        .strict()
        .parse(raw),
      preset = await this.preset();
    if (input.version !== preset.version)
      throw new ConflictError("Preset changed; preview again");
    const client = await this.db.$client.connect();
    const applied = [];
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(1178949970)");
      const stored = (
        await client.query(
          "SELECT value FROM system_settings WHERE key='tasks.maintenance.preset.v1' FOR UPDATE",
        )
      ).rows[0]?.value;
      if (stored && stored.version !== input.version)
        throw new ConflictError("Preset changed; preview again");
      for (const row of preset.rows) {
        if (!row.task || !row.available) continue;
        const key = `balanced-weekly:${row.category}`,
          prior = (
            await client.query(
              "SELECT id,revision FROM task_schedules WHERE preset_key=$1 FOR UPDATE",
              [key],
            )
          ).rows[0];
        const saved = await this.saveSchedule(
          {
            name: `${row.category} maintenance`,
            task: row.task,
            trigger: "cron",
            cron: row.cron,
            timezone: preset.timezone,
            payload: row.payload,
            missed: "skip",
            enabled: row.enabled,
            revision: prior?.revision ?? 0,
          },
          actor,
          prior?.id,
          client,
        );
        await client.query(
          "UPDATE task_schedules SET preset_key=$2 WHERE id=$1",
          [saved.id, key],
        );
        applied.push(saved);
      }
      await client.query("COMMIT");
      return applied;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
