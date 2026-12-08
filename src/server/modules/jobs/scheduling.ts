import { randomUUID, createHash } from "node:crypto";
import cronParser from "cron-parser";
import type pg from "pg";
import type { TaskRegistry, TaskDefinition } from "./registry.js";
import {
  taskScheduleSchema,
  type TaskScheduleInput,
} from "../../../shared/task-platform.js";
import { ValidationError } from "../../../shared/errors.js";

export function localOccurrence(date: Date, timezone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}
/** Match local minute/hour fields too: cron-parser advances missing DST times to 03:xx. */
export function nextOccurrence(
  input: Pick<
    TaskScheduleInput,
    "trigger" | "cron" | "timezone" | "intervalMinutes"
  >,
  after: Date,
): Date {
  if (input.trigger === "interval")
    return new Date(after.getTime() + input.intervalMinutes! * 60000);
  if (input.cron?.trim().split(/\s+/).length !== 5)
    throw new ValidationError("Use a five-field cron expression");
  try {
    const expression = cronParser.parseExpression(input.cron!, {
      currentDate: after,
      tz: input.timezone,
    });
    for (let n = 0; n < 400; n++) {
      const candidate = expression.next().toDate();
      const parts = new Intl.DateTimeFormat("en", {
        timeZone: input.timezone,
        hour: "numeric",
        minute: "numeric",
        hourCycle: "h23",
      }).formatToParts(candidate);
      const hour = Number(parts.find((p) => p.type === "hour")!.value),
        minute = Number(parts.find((p) => p.type === "minute")!.value);
      if (
        expression.fields.hour.includes(hour as never) &&
        expression.fields.minute.includes(minute as never) &&
        localOccurrence(candidate, input.timezone) !==
          localOccurrence(after, input.timezone)
      )
        return candidate;
    }
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new ValidationError("Invalid or unreachable cron expression");
  }
  throw new ValidationError("No eligible local cron occurrence");
}
export function validateSchedule(registry: TaskRegistry, raw: unknown) {
  const input = taskScheduleSchema.parse(raw),
    definition = registry.find(input.task);
  if (
    !definition ||
    definition.version !== input.definitionVersion ||
    !definition.triggers?.includes(input.trigger) ||
    !definition.unattended
  )
    throw new ValidationError("Task cannot be scheduled unattended");
  const payload = definition.input.parse(input.payload),
    configuration = configurationSnapshot(definition, input.configuration);
  nextOccurrence(input, new Date());
  return { ...input, payload, configuration };
}
export function configurationSnapshot(
  definition: TaskDefinition,
  raw: Record<string, unknown>,
) {
  const value = definition.configuration!.parse(raw);
  if (Buffer.byteLength(JSON.stringify(value)) > 16384)
    throw new ValidationError("Task configuration exceeds its size limit");
  let fields = 0;
  const inspect = (v: unknown, depth: number) => {
    if (depth > 8 || ++fields > 512)
      throw new ValidationError(
        "Task configuration exceeds its structure limit",
      );
    if (v && typeof v === "object")
      for (const [key, child] of Object.entries(v)) {
        if (/password|secret|token|credential|cookie|authorization/i.test(key))
          throw new ValidationError(
            "Use credential references owned by the domain, not task configuration secrets",
          );
        inspect(child, depth + 1);
      }
  };
  inspect(value, 0);
  return value;
}
export function definitionSnapshot(d: TaskDefinition) {
  return {
    version: d.version,
    owner: d.owner,
    implementation: d.implementation ?? {
      id: d.owner ?? "feylore.core",
      version: "1.0.0",
      contractVersion: 1,
    },
    capability: d.capability ?? null,
    resource: d.resource,
    cancellation: d.cancellation,
    maxAttempts: d.maxAttempts,
  };
}
export function taskOverlapKey(task: string, payload: Record<string, unknown>) {
  const stable = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(stable)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, v]) => [k, stable(v)]),
          )
        : value;
  return (
    "task-scope:" +
    task +
    ":" +
    createHash("sha256")
      .update(JSON.stringify(stable(payload)))
      .digest("hex")
  );
}
export const TASK_ADMISSION_OPEN = `NOT EXISTS(SELECT 1 FROM system_settings WHERE key='tasks.platform.v1' AND value->>'paused'='true')`;

/** The caller holds the runner's admission lock and transaction. pg-boss remains the dispatcher. */
export async function reconcileSchedules(
  client: pg.PoolClient,
  registry: TaskRegistry,
  eligible: (
    key: string,
    payload: Record<string, unknown>,
    actor?: string | null,
  ) => Promise<string | null>,
  now = new Date(),
) {
  if (!(await client.query(`SELECT ${TASK_ADMISSION_OPEN} open`)).rows[0].open)
    return;
  const rows = await client.query(
    "SELECT * FROM task_schedules WHERE enabled AND next_run<=$1 ORDER BY next_run,id LIMIT 32 FOR UPDATE SKIP LOCKED",
    [now],
  );
  for (const row of rows.rows) {
    const def = registry.find(row.task),
      input = {
        trigger: row.trigger_kind,
        cron: row.cron,
        intervalMinutes: row.interval_minutes,
        timezone: row.timezone,
      } as TaskScheduleInput;
    let reason =
      !def || def.version !== row.definition_version
        ? "definition_unavailable"
        : !def.unattended || !def.triggers?.includes(row.trigger_kind)
          ? "trigger_unavailable"
          : await eligible(row.task, row.payload, row.actor_user_id);
    const next = nextOccurrence(input, now),
      missed =
        row.missed === "skip" && now.getTime() - row.next_run.getTime() > 60000;
    let runId: string | null = null;
    if (!reason && missed) reason = "missed_skipped";
    if (!reason) {
      if (
        !def!.input.safeParse(row.payload).success ||
        !def!.configuration!.safeParse(row.configuration).success
      )
        reason = "configuration_invalid";
      else {
        const overlap = taskOverlapKey(
          row.task,
          def!.overlapScope === "instance" ? {} : row.payload,
        );
        const active = await client.query(
          "SELECT id FROM job_runs WHERE type=$1 AND singleton_key=$2 AND status IN ('queued','running')",
          [row.task, overlap],
        );
        if (active.rowCount) reason = "overlap_skipped";
        else {
          runId = randomUUID();
          const inserted = await client.query(
            `INSERT INTO job_runs(id,type,task_key,operation_key,singleton_key,correlation_id,resource,priority,payload,definition_version,configuration_snapshot,definition_snapshot,actor_user_id,trigger_kind)
            VALUES($1,$2,$3,$3,$4,$1,$5,'maintenance',$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING RETURNING id`,
            [
              runId,
              row.task,
              `schedule:${row.id}:${row.next_run.toISOString()}`,
              overlap,
              def!.resource,
              row.payload,
              def!.version,
              row.configuration,
              definitionSnapshot(def!),
              row.actor_user_id,
              row.trigger_kind,
            ],
          );
          if (!inserted.rowCount) {
            runId = null;
            reason = "overlap_skipped";
          } else reason = "dispatched";
        }
      }
    }
    await client.query(
      "INSERT INTO task_schedule_occurrences(schedule_id,scheduled_at,run_id,reason) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
      [row.id, row.next_run, runId, reason],
    );
    await client.query(
      "UPDATE task_schedules SET next_run=$2,last_run=CASE WHEN $3::uuid IS NOT NULL THEN $4 ELSE last_run END,reason=$5,updated_at=now() WHERE id=$1",
      [row.id, next, runId, now, reason],
    );
  }
}

/** Only implemented tasks appear as applicable; absent maintenance is described, never dispatched. */
export const BALANCED_WEEK = [
  { day: 1, category: "storage", task: "maintenance.filesystem" },
  { day: 2, category: "metadata", task: "maintenance.metadata" },
  { day: 3, category: "search_artwork", task: "maintenance.search" },
  { day: 4, category: "integrity_orphans", task: "maintenance.library" },
  { day: 5, category: "statistics", task: "maintenance.users" },
  {
    day: 6,
    category: "backup_verification",
    task: "maintenance.backup-verify",
  },
  { day: 0, category: "temporary_history", task: "maintenance.cleanup" },
] as const;
