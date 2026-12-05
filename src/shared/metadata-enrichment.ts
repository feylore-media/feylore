import { z } from "zod";
import { CANONICAL_FIELD_IDS } from "./metadata-fields.js";
import type { MediaModuleId } from "./media-modules.js";

export const ENRICHMENT_MODULES = [
  "books",
  "comics",
  "audiobooks",
  "music",
  "movies",
  "tv",
  "podcasts",
  "ttrpg",
] as const;
export type EnrichmentModule = (typeof ENRICHMENT_MODULES)[number];
export const enrichmentModeSchema = z.enum([
  "embedded-only",
  "local-only",
  "local-cache",
  "remote",
  "deferred-remote",
]);
export type EnrichmentMode = z.infer<typeof enrichmentModeSchema>;
const thresholds = {
  books: 500,
  comics: 500,
  audiobooks: 250,
  music: 2000,
  movies: 100,
  tv: 250,
  podcasts: 500,
  ttrpg: 500,
};
export const moduleEnrichmentSchema = z
  .object({
    mode: enrichmentModeSchema.default("embedded-only"),
    bulkThreshold: z.number().int().min(1).max(1_000_000),
    bulkMode: enrichmentModeSchema.default("deferred-remote"),
    requiredIdentity: z
      .array(z.enum(CANONICAL_FIELD_IDS))
      .min(1)
      .max(10)
      .default(["title"]),
    desiredFields: z
      .array(z.enum(CANONICAL_FIELD_IDS))
      .max(20)
      .default(["description"]),
  })
  .strict();
export type ModuleEnrichmentPolicy = z.infer<typeof moduleEnrichmentSchema>;
export const enrichmentSettingsSchema = z
  .object({
    enabled: z.boolean().default(false),
    paused: z.boolean().default(false),
    modules: z
      .object(
        Object.fromEntries(
          ENRICHMENT_MODULES.map((module) => [
            module,
            moduleEnrichmentSchema.default({
              mode: "embedded-only",
              bulkThreshold: thresholds[module],
              bulkMode: "deferred-remote",
              requiredIdentity: ["title"],
              desiredFields: ["description"],
            }),
          ]),
        ) as Record<
          EnrichmentModule,
          z.ZodDefault<typeof moduleEnrichmentSchema>
        >,
      )
      .prefault({} as never),
  })
  .strict();
export type EnrichmentSettings = z.infer<typeof enrichmentSettingsSchema>;
export const ENRICHMENT_STATES = [
  "not_required",
  "pending",
  "processing",
  "completed",
  "failed",
  "disabled",
] as const;
export function metadataModule(module: EnrichmentModule): MediaModuleId {
  return module === "movies" || module === "tv"
    ? "video"
    : module === "podcasts"
      ? "audiobooks"
      : module === "ttrpg"
        ? "books"
        : module;
}
export interface EffectiveEnrichmentPolicy extends ModuleEnrichmentPolicy {
  version: 1;
  module: EnrichmentModule;
  bulk: boolean;
  observedCount: number;
  effectiveMode: EnrichmentMode;
}
