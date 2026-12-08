import { z } from "zod";

export const RESOURCE_POLICY_KEY = "administration.resources.v1";

export const resourcePolicySchema = z
  .object({
    version: z.literal(1),
    revision: z.number().int().nonnegative(),
    globalConcurrency: z.number().int().min(1).max(16),
    processors: z
      .record(
        z.string().regex(/^[a-z][a-z0-9.-]{1,100}$/),
        z.number().int().min(0).max(16),
      )
      .refine((v) => Object.keys(v).length <= 128)
      .default({}),
    classes: z
      .object({
        maintenance: z.number().int().min(0).max(8).default(2),
        "database-backup": z.number().int().min(0).max(2).default(1),
        general: z.number().int().min(1).max(16),
        library: z.number().int().min(1).max(16),
        "metadata-enrichment": z.number().int().min(0).max(8),
        "publication-conversion": z.number().int().min(0).max(4),
        "publication-alignment": z.number().int().min(0).max(4).default(1),
      })
      .strict(),
    temporaryStorage: z
      .object({
        maxBytes: z
          .number()
          .int()
          .min(1024 ** 3)
          .max(1024 ** 4),
        minimumFreeBytes: z
          .number()
          .int()
          .min(512 * 1024 ** 2)
          .max(1024 ** 4),
      })
      .strict(),
  })
  .strict();

export type ResourcePolicy = z.infer<typeof resourcePolicySchema>;

export const DEFAULT_RESOURCE_POLICY: ResourcePolicy = {
  version: 1,
  revision: 0,
  globalConcurrency: 4,
  processors: {},
  classes: {
    maintenance: 2,
    "database-backup": 1,
    general: 2,
    library: 2,
    "metadata-enrichment": 1,
    "publication-conversion": 1,
    "publication-alignment": 1,
  },
  temporaryStorage: {
    maxBytes: 8 * 1024 ** 3,
    minimumFreeBytes: 2 * 1024 ** 3,
  },
};
