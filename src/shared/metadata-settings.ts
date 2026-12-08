import { z } from "zod";
import { retrievalPolicySchema } from "./metadata-datasets.js";
import { CANONICAL_FIELD_IDS } from "./metadata-fields.js";
import { MEDIA_MODULE_IDS, type MediaModuleId } from "./media-modules.js";
import { metadataProviderPolicyPatchSchema } from "./metadata-provider-policy.js";

export {
  createCustomFieldSchema,
  updateCustomFieldSchema,
  reorderCustomFieldsSchema,
  setCustomFieldValuesSchema,
} from "./custom-metadata-fields.js";

/** API / internal value; UI label for `neither` is "Feylore only". */
export const METADATA_PERSISTENCE_VALUES = [
  "write_to_file",
  "write_to_sidecar",
  "neither",
] as const;

export type MetadataPersistence = (typeof METADATA_PERSISTENCE_VALUES)[number];

export const metadataPersistenceSchema = z.enum(METADATA_PERSISTENCE_VALUES);

export function isMetadataPersistence(
  value: unknown,
): value is MetadataPersistence {
  return (
    typeof value === "string" &&
    (METADATA_PERSISTENCE_VALUES as readonly string[]).includes(value)
  );
}

export const DEFAULT_METADATA_PERSISTENCE: Record<
  MediaModuleId,
  MetadataPersistence
> = Object.fromEntries(
  MEDIA_MODULE_IDS.map((id) => [id, "neither" as const]),
) as Record<MediaModuleId, MetadataPersistence>;

export const updateMetadataPersistenceSchema = z.object({
  persistence: metadataPersistenceSchema,
});

const metadataMatchingRuleFieldsSchema = z.object({
  updatePolicy: z.enum(["replace", "fill-missing", "preserve"]).optional(),
  fieldUpdatePolicies: z
    .partialRecord(
      z.enum(CANONICAL_FIELD_IDS),
      z.enum(["replace", "fill-missing", "preserve"]),
    )
    .optional(),
  preserveArtwork: z.boolean().optional(),
  fieldProviderWeights: z
    .partialRecord(
      z.enum(CANONICAL_FIELD_IDS),
      z.record(z.string(), z.number().finite().min(0).max(100)),
    )
    .optional(),
  strategy: z.enum(["priority", "consensus", "weighted"]).optional(),
  providerWeights: z
    .record(z.string(), z.number().finite().min(0).max(100))
    .optional(),
  fieldStrategies: z
    .partialRecord(
      z.enum(CANONICAL_FIELD_IDS),
      z.enum(["priority", "consensus", "weighted", "union"]),
    )
    .optional(),
  preferIsbnMatching: z.boolean(),
  fillMissingFromLowerPriority: z.boolean(),
  preferExactEditionMatch: z.boolean(),
});

export const metadataMatchingRulesSchema =
  metadataMatchingRuleFieldsSchema.extend({
    preferIsbnMatching: z.boolean().default(true),
    fillMissingFromLowerPriority: z.boolean().default(true),
    preferExactEditionMatch: z.boolean().default(true),
  });

export type MetadataMatchingRules = z.infer<typeof metadataMatchingRulesSchema>;

export const updateFieldPrioritiesSchema = z.object({
  priorities: z.array(
    z.object({
      fieldId: z.enum(CANONICAL_FIELD_IDS),
      providerSourceOrder: z.array(z.string()),
    }),
  ),
});

export const updateMatchingRulesSchema =
  metadataMatchingRuleFieldsSchema.partial();

export const providerConfigPatchSchema = z.object({
  retrievalPolicy: retrievalPolicySchema.optional(),
  infrastructure: metadataProviderPolicyPatchSchema.optional(),
  enabled: z.boolean().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});

export const providerConfigTestSchema = z.object({
  config: z.record(z.string(), z.unknown()).optional(),
});

export const reconciliationPreviewSchema = z
  .object({
    subjectType: z
      .enum(["book", "audiobook", "album", "movie"])
      .default("book"),
    subjectRef: z.string().min(1).max(100),
    manifestationId: z.uuid().optional(),
    remoteComparison: z.boolean().default(false),
  })
  .strict();

export type SourceAvailabilityStatus =
  | "available"
  | "configured"
  | "configuration_required"
  | "not_implemented"
  | "connection_error";

export type ConnectionStatus =
  "connected" | "disconnected" | "unknown" | "error";
