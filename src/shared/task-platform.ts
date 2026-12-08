import { z } from "zod";
export const TASK_TRIGGERS = [
  "manual",
  "event",
  "cron",
  "interval",
  "adaptive",
] as const;
export const TASK_PRIORITIES = [
  "interactive",
  "normal",
  "bulk",
  "maintenance",
] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export const taskTimezoneSchema = z
  .string()
  .max(100)
  .refine((v) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: v });
      return true;
    } catch {
      return false;
    }
  }, "Invalid time zone");
export const taskScheduleSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    task: z.string().regex(/^[a-z][a-z0-9.-]{1,100}$/),
    definitionVersion: z.literal(1).default(1),
    enabled: z.boolean().default(true),
    trigger: z.enum(["cron", "interval"]),
    cron: z.string().max(100).optional(),
    intervalMinutes: z.number().int().min(1).max(525600).optional(),
    timezone: taskTimezoneSchema.default("UTC"),
    missed: z.enum(["skip", "run_once"]).default("skip"),
    payload: z.record(z.string(), z.unknown()).default({}),
    configuration: z.record(z.string(), z.unknown()).default({}),
    revision: z.number().int().nonnegative().default(0),
  })
  .strict()
  .superRefine((v, c) => {
    if (
      v.trigger === "cron"
        ? !v.cron || v.intervalMinutes !== undefined
        : !v.intervalMinutes || v.cron !== undefined
    )
      c.addIssue({
        code: "custom",
        message: "Supply cron or interval for the chosen trigger",
      });
  });
export type TaskScheduleInput = z.infer<typeof taskScheduleSchema>;
export const taskPageSchema = z.object({
  run: z.uuid().optional(),
  parent: z.uuid().optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  task: z.string().max(100).optional(),
  status: z
    .enum(["queued", "running", "completed", "failed", "cancelled"])
    .optional(),
  failures: z.enum(["true", "false"]).optional(),
});
export const taskPlatformSettingsSchema = z
  .object({
    version: z.literal(1).default(1),
    revision: z.number().int().nonnegative().default(0),
    timezone: taskTimezoneSchema.default("UTC"),
    paused: z.boolean().default(false),
    historyDays: z.number().int().min(1).max(3650).default(30),
  })
  .strict();
export interface TaskDefinitionPublic {
  key: string;
  version: number;
  owner: string;
  capability: string | null;
  triggers: string[];
  cancellation: string;
  resource: string;
  available: boolean;
  reason: string | null;
  manual: boolean;
  configuration: Record<string, unknown>;
  lastRun: string | null;
  nextRun: string | null;
}
export interface TaskSchedulePublic extends TaskScheduleInput {
  available?: boolean;
  availabilityReason?: string | null;
  overlap?: string;
  previousOutcome?: string | null;
  previousDurationMs?: number | null;
  previousRunId?: string | null;
  id: string;
  nextRun: string;
  lastRun: string | null;
  reason: string | null;
}
export interface TaskRunPublic {
  retryEligible: boolean;
  bossJobId: string | null;
  eligibleAt: string;
  attemptCount: number;
  definition: Record<string, unknown>;
  ingestionBatchId: string | null;
  id: string;
  type: string;
  status: string;
  progress: number | null;
  outcome: string | null;
  reason: string | null;
  priority: string;
  resource: string;
  parentId: string | null;
  correlationId: string;
  trigger: string;
  createdAt: string;
  completedAt: string | null;
  durationMs: number | null;
  control: string;
  configuration: Record<string, unknown>;
  children: number;
}
export interface TaskAttemptPublic {
  id: string;
  runId: string;
  workerId: string;
  startedAt: string;
  finishedAt: string | null;
  outcome: string | null;
  reason: string | null;
  durationMs: number | null;
}
export const maintenancePresetSchema = z
  .object({
    schemaVersion: z.literal(1),
    version: z.number().int().positive(),
    revision: z.number().int().nonnegative(),
    timezone: taskTimezoneSchema,
    rows: z
      .array(
        z
          .object({
            category: z.string().regex(/^[a-z_]{1,50}$/),
            day: z.number().int().min(0).max(6),
            task: z.string().nullable(),
            cron: z.string().max(100),
            enabled: z.boolean(),
            payload: z.record(z.string(), z.unknown()).default({}),
          })
          .strict(),
      )
      .length(7),
  })
  .strict()
  .refine(
    (v) => new Set(v.rows.map((r) => r.category)).size === 7,
    "Preset categories must be unique",
  );
type MaintenancePresetDocument = z.infer<typeof maintenancePresetSchema>;
export type MaintenancePreset = Omit<MaintenancePresetDocument, "rows"> & {
  rows: Array<
    MaintenancePresetDocument["rows"][number] & {
      available?: boolean;
      reason?: string | null;
      nextRun?: string | null;
    }
  >;
};
