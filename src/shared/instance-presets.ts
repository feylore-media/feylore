import { z } from "zod";
import {
  ENRICHMENT_MODULES,
  enrichmentModeSchema,
} from "./metadata-enrichment.js";
import {
  DEFAULT_RESOURCE_POLICY,
  resourcePolicySchema,
} from "./resource-policy.js";

export const INSTANCE_PRESETS_KEY = "administration.presets.v1";
export const presetIds = [
  "low-resource",
  "balanced",
  "high-performance",
  "large-library-migration",
  "external-library",
  "offline-operation",
] as const;
export const instancePresetSchema = z
  .object({
    id: z.enum(presetIds),
    version: z.number().int().positive(),
    name: z.string().min(1).max(100),
    resources: resourcePolicySchema.omit({ revision: true }),
    metadataModes: z.partialRecord(
      z.enum(ENRICHMENT_MODULES),
      enrichmentModeSchema,
    ),
  })
  .strict();
export const instancePresetsDocumentSchema = z
  .object({
    schemaVersion: z.literal(1),
    revision: z.number().int().nonnegative(),
    presets: z.array(instancePresetSchema).length(6),
  })
  .strict();
export type InstancePreset = z.infer<typeof instancePresetSchema>;
export type InstancePresetsDocument = z.infer<
  typeof instancePresetsDocumentSchema
>;

const resource = (
  globalConcurrency: number,
  general: number,
  library: number,
  enrichment: number,
  conversion: number,
  maxGiB: number,
  minGiB: number,
) => ({
  version: DEFAULT_RESOURCE_POLICY.version,
  globalConcurrency,
  classes: {
    general,
    library,
    "metadata-enrichment": enrichment,
    "publication-conversion": conversion,
  },
  temporaryStorage: {
    maxBytes: maxGiB * 1024 ** 3,
    minimumFreeBytes: minGiB * 1024 ** 3,
  },
});
const allEmbedded = Object.fromEntries(
  ENRICHMENT_MODULES.map((module) => [module, "embedded-only"]),
) as InstancePreset["metadataModes"];
export const DEFAULT_INSTANCE_PRESETS: InstancePresetsDocument =
  instancePresetsDocumentSchema.parse({
    schemaVersion: 1,
    revision: 0,
    presets: [
      {
        id: "low-resource",
        version: 1,
        name: "Low resource",
        resources: resource(2, 1, 1, 1, 1, 4, 2),
        metadataModes: {},
      },
      {
        id: "balanced",
        version: 1,
        name: "Balanced",
        resources: resource(4, 2, 2, 1, 1, 8, 2),
        metadataModes: {},
      },
      {
        id: "high-performance",
        version: 1,
        name: "High performance",
        resources: resource(8, 4, 4, 2, 2, 24, 4),
        metadataModes: {},
      },
      {
        id: "large-library-migration",
        version: 1,
        name: "Large library migration",
        resources: resource(6, 2, 4, 1, 1, 32, 8),
        metadataModes: {},
      },
      {
        id: "external-library",
        version: 1,
        name: "External library",
        resources: resource(3, 1, 2, 1, 1, 4, 2),
        metadataModes: {},
      },
      {
        id: "offline-operation",
        version: 1,
        name: "Offline operation",
        resources: resource(2, 1, 1, 1, 1, 4, 2),
        metadataModes: allEmbedded,
      },
    ].map(({ resources, ...other }) => ({
      ...other,
      resources: resourcePolicySchema.omit({ revision: true }).parse(resources),
    })),
  });
