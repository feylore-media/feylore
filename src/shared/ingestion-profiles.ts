import { z } from "zod";
import {
  PROCESSING_MODULE_IDS,
  moduleProcessingPolicySchema,
  patchProcessingPolicySchema,
} from "./processing-policy.js";
import { moduleEnrichmentSchema } from "./metadata-enrichment.js";

export const INGESTION_PROFILES_KEY = "ingestion.profiles.v1";
export const authorizedBatchOverrideSchema = z
  .object({
    processing: patchProcessingPolicySchema.optional(),
    enrichment: moduleEnrichmentSchema.partial().strict().optional(),
  })
  .strict();
export type AuthorizedBatchOverride = z.infer<
  typeof authorizedBatchOverrideSchema
>;
export const profileIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const formatSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,15}$/);

export const ingestionProfileSchema = z
  .object({
    id: profileIdSchema,
    version: z.number().int().positive(),
    name: z.string().trim().min(1).max(100),
    enabled: z.boolean(),
    priority: z.number().int().min(0).max(10000),
    formats: z.array(formatSchema).min(1).max(32),
    modules: z
      .array(z.enum(PROCESSING_MODULE_IDS))
      .max(PROCESSING_MODULE_IDS.length),
    mountIds: z.array(z.uuid()).max(64),
    overrides: moduleProcessingPolicySchema.partial().strict(),
    enrichment: moduleEnrichmentSchema.partial().strict().optional(),
  })
  .strict();

export const ingestionProfilesDocumentSchema = z
  .object({
    schemaVersion: z.literal(1),
    revision: z.number().int().nonnegative(),
    profiles: z.array(ingestionProfileSchema).max(256),
  })
  .strict();

export type IngestionProfile = z.infer<typeof ingestionProfileSchema>;
export type IngestionProfilesDocument = z.infer<
  typeof ingestionProfilesDocumentSchema
>;

export const EMPTY_INGESTION_PROFILES: IngestionProfilesDocument = {
  schemaVersion: 1,
  revision: 0,
  profiles: [],
};

export function profileMatches(
  profile: IngestionProfile,
  module: string,
  format: string,
  mountId?: string,
): boolean {
  return (
    profile.enabled &&
    profile.formats.includes(format.toLowerCase()) &&
    (profile.modules.length === 0 ||
      profile.modules.includes(module as never)) &&
    (profile.mountIds.length === 0 ||
      (mountId !== undefined && profile.mountIds.includes(mountId)))
  );
}

export function selectIngestionProfile(
  profiles: readonly IngestionProfile[],
  module: string,
  format: string,
  mountId?: string,
): IngestionProfile | null {
  return (
    [...profiles]
      .filter((profile) => profileMatches(profile, module, format, mountId))
      .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id))[0] ??
    null
  );
}
