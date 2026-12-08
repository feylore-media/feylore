import { z } from "zod";

export const maintenancePolicySchema = z
  .object({
    version: z.literal(1).default(1),
    revision: z.number().int().nonnegative().default(0),
    recipients: z.array(z.uuid()).max(32).default([]),
    integrity: z
      .object({
        sampleEnabled: z.boolean().default(false),
        sampleSize: z.number().int().min(1).max(1000).default(32),
        comprehensiveEnabled: z.boolean().default(false),
      })
      .default({
        sampleEnabled: false,
        sampleSize: 32,
        comprehensiveEnabled: false,
      }),
    backup: z
      .object({
        enabled: z.boolean().default(false),
        storageLocationId: z.uuid().nullable().default(null),
        daily: z.boolean().default(false),
        cron: z.string().max(100).default("0 2 * * *"),
        retain: z.number().int().min(1).max(365).default(7),
        minimumFreeBytes: z
          .number()
          .int()
          .min(0)
          .max(1024 ** 4)
          .default(1024 ** 3),
        maxBytes: z
          .number()
          .int()
          .min(1024)
          .max(1024 ** 4)
          .default(20 * 1024 ** 3),
        timeoutMinutes: z.number().int().min(1).max(1440).default(120),
      })
      .default({
        enabled: false,
        storageLocationId: null,
        daily: false,
        cron: "0 2 * * *",
        retain: 7,
        minimumFreeBytes: 1024 ** 3,
        maxBytes: 20 * 1024 ** 3,
        timeoutMinutes: 120,
      }),
  })
  .strict();
export type MaintenancePolicy = z.infer<typeof maintenancePolicySchema>;
export const maintenanceScopeSchema = z
  .object({
    storageId: z.uuid().optional(),
    entityType: z
      .enum([
        "book",
        "audiobook",
        "album",
        "track",
        "artist",
        "movie",
        "show",
        "tv_episode",
        "podcast",
      ])
      .optional(),
    full: z.boolean().default(false),
    provider: z
      .string()
      .regex(/^[a-z][a-z0-9.-]{1,100}$/)
      .optional(),
    dataset: z
      .string()
      .regex(/^[a-z][a-z0-9.-]{1,100}$/)
      .optional(),
    userId: z.uuid().optional(),
  })
  .strict();
export type MaintenanceScope = z.infer<typeof maintenanceScopeSchema>;
export interface MaintenanceReport {
  runId: string;
  task: string;
  status: string;
  scope: Record<string, unknown>;
  examined: number;
  updated: number;
  skipped: number;
  unresolved: number;
  reasons: { reason: string; count: number }[];
  items: {
    id: string;
    reason: string;
    subjectType: string | null;
    subjectId: string | null;
  }[];
  nextCursor: string | null;
}
