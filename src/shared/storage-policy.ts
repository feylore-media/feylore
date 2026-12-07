import { z } from "zod";

export const mountOperationsSchema = z
  .object({
    write: z.boolean().default(true),
    move: z.boolean().default(true),
    delete: z.boolean().default(true),
    hardlink: z.boolean().default(false),
  })
  .strict();
export type MountOperations = z.infer<typeof mountOperationsSchema>;

export const ingestionStoragePolicySchema = z
  .object({
    operation: z
      .enum(["copy", "move", "reference", "hardlink"])
      .default("copy"),
    destinationStorageLocationId: z.uuid().optional(),
    retention: z
      .object({
        mode: z
          .enum(["preserve", "archive", "retire", "period"])
          .default("preserve"),
        days: z.number().int().min(1).max(3650).optional(),
        archiveStorageLocationId: z.uuid().optional(),
      })
      .strict()
      .default({ mode: "preserve" }),
  })
  .strict()
  .superRefine((policy, context) => {
    if (policy.retention.mode === "period" && !policy.retention.days)
      context.addIssue({
        code: "custom",
        message: "Retention period requires days",
        path: ["retention", "days"],
      });
    if (
      policy.operation === "reference" &&
      policy.retention.mode !== "preserve"
    )
      context.addIssue({
        code: "custom",
        message: "Reference sources must be preserved",
        path: ["retention"],
      });
    if (policy.operation === "move" && policy.retention.mode !== "retire")
      context.addIssue({
        code: "custom",
        message: "Move requires retirement after verified publication",
        path: ["retention"],
      });
  });
export type IngestionStoragePolicy = z.infer<
  typeof ingestionStoragePolicySchema
>;

export const STORAGE_POLICY_PRESETS = [
  {
    id: "managed",
    i18nKey: "storagePresetManaged",
    policy: { operation: "copy", retention: { mode: "preserve" } },
  },
  {
    id: "external",
    i18nKey: "storagePresetExternal",
    policy: { operation: "reference", retention: { mode: "preserve" } },
  },
  {
    id: "retention",
    i18nKey: "storagePresetRetention",
    policy: { operation: "copy", retention: { mode: "period", days: 30 } },
  },
] as const satisfies readonly {
  id: string;
  i18nKey: string;
  policy: IngestionStoragePolicy;
}[];
