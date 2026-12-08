import { z } from "zod";
import {
  publicationReportingPolicy,
  type PublicationReportingPolicy,
} from "./ingestion-reporting.js";
import {
  ingestionStoragePolicySchema,
  type IngestionStoragePolicy,
} from "./storage-policy.js";
import { ctcPolicySchema, type CtcPolicy } from "./storyteller-ctc.js";
import type { MediaModuleId } from "./media-modules.js";
import {
  conversionPolicySchema,
  type ConversionPolicy,
} from "./publication-conversion.js";

export const PROCESSING_MODULE_IDS = [
  "books",
  "comics",
  "movies",
  "tv",
  "audiobooks",
  "podcasts",
  "music",
] as const;

export type ProcessingModuleId = (typeof PROCESSING_MODULE_IDS)[number];

export const PROCESSING_CONVERSION_TARGETS = ["epub-3.3"] as const;
export type ProcessingConversionTarget =
  (typeof PROCESSING_CONVERSION_TARGETS)[number];

export const ARCHIVE_DESTINATION_INTENTS = ["originals", "archive"] as const;
export type ArchiveDestinationIntent =
  (typeof ARCHIVE_DESTINATION_INTENTS)[number];

export const DESTINATION_RESOLUTION_STATUSES = [
  "matched",
  "mono-directory",
  "ambiguous",
  "unresolved",
] as const;
export type DestinationResolutionStatus =
  (typeof DESTINATION_RESOLUTION_STATUSES)[number];

export const operationSelectionSchema = z
  .object({
    primary: z.string().regex(/^[a-z][a-z0-9.-]+$/),
    before: z.array(z.string()).max(16).default([]),
    after: z.array(z.string()).max(16).default([]),
    configuration: z
      .record(z.string(), z.unknown())
      .refine(
        (value) => {
          const pending: unknown[] = [value];
          let visited = 0;
          while (pending.length) {
            if (++visited > 2048) return false;
            const next = pending.pop();
            if (next && typeof next === "object") {
              for (const [key, child] of Object.entries(next)) {
                if (
                  /password|secret|credential|authorization|api.?key/i.test(key)
                )
                  return false;
                pending.push(child);
              }
            }
          }
          return true;
        },
        { message: "Credentials belong in protected installation settings" },
      )
      .optional(),
  })
  .strict();
export const operationSelectionsSchema = z.record(
  z.string().regex(/^[a-z][a-z0-9.-]+$/),
  operationSelectionSchema,
);
export type OperationSelections = z.infer<typeof operationSelectionsSchema>;
export interface ModuleProcessingPolicy {
  operationSelections?: OperationSelections;
  reporting?: PublicationReportingPolicy;
  storage?: IngestionStoragePolicy;
  automaticGrouping?: boolean;
  metadataProcessingEnabled: boolean;
  titleTemplate: string;
  pathTemplate: string;
  fileOperations: {
    renameFiles: boolean;
    organizeIntoLibrary: boolean;
  };
  conversion: ConversionPolicy;
  readAlong?: {
    enabled: boolean;
    ctc?: CtcPolicy;
  };
  originalRetention: {
    enabled: boolean;
    archiveFormat: "tar.gz";
    archiveDestinationIntent: ArchiveDestinationIntent | null;
  };
  sourceRetirement?: "preserve" | "delete-after-publication";
  identityHashing?: "full" | "on-demand" | "disabled";
  duplicateHandling?: "reuse" | "review" | "keep";
}

export interface ProcessingModuleDefinition {
  id: ProcessingModuleId;
  name: string;
  i18nKey: string;
  destinationIntent: string;
  ingestAvailable: boolean;
}

export const PROCESSING_MODULES: ProcessingModuleDefinition[] = [
  {
    id: "books",
    name: "Books",
    i18nKey: "processing.modules.books",
    destinationIntent: "books",
    ingestAvailable: true,
  },
  {
    id: "comics",
    name: "Comics",
    i18nKey: "processing.modules.comics",
    destinationIntent: "books",
    ingestAvailable: true,
  },
  {
    id: "movies",
    name: "Movies",
    i18nKey: "processing.modules.movies",
    destinationIntent: "movies",
    ingestAvailable: true,
  },
  {
    id: "tv",
    name: "TV Shows",
    i18nKey: "processing.modules.tv",
    destinationIntent: "tv",
    ingestAvailable: true,
  },
  {
    id: "audiobooks",
    name: "Audiobooks",
    i18nKey: "processing.modules.audiobooks",
    destinationIntent: "audiobooks",
    ingestAvailable: true,
  },
  {
    id: "podcasts",
    name: "Podcasts",
    i18nKey: "processing.modules.podcasts",
    destinationIntent: "podcasts",
    ingestAvailable: true,
  },
  {
    id: "music",
    name: "Music",
    i18nKey: "processing.modules.music",
    destinationIntent: "music",
    ingestAvailable: true,
  },
];

export const PROCESSING_TEMPLATE_FIELDS: Record<
  ProcessingModuleId,
  readonly string[]
> = {
  books: [
    "Authors",
    "Title",
    "SeriesName",
    "SeriesNumber",
    "SeriesTotal",
    "Published",
  ],
  comics: [
    "SeriesName",
    "SeriesNumber",
    "SeriesTotal",
    "ChapterNumber",
    "Title",
    "Authors",
    "Published",
  ],
  tv: ["SeriesName", "SeasonNumber", "EpisodeNumber", "Title", "Published"],
  music: ["Authors", "SeriesName", "Title", "TrackNumber", "Published"],
  movies: ["Title", "Published", "Authors"],
  audiobooks: ["Authors", "Title", "SeriesName", "SeriesNumber", "Published"],
  podcasts: ["Authors", "Title", "SeriesName", "SeriesNumber", "Published"],
};

export const DEFAULT_PATH_TEMPLATES: Record<ProcessingModuleId, string> = {
  books: "{Authors}/{SeriesName}/{Title}",
  comics: "{SeriesName}/Volume {SeriesNumber}/{Title}",
  movies: "{Title}",
  tv: "{SeriesName}/Season {SeasonNumber}",
  audiobooks: "{Authors}/{SeriesName}/{Title}",
  podcasts: "{SeriesName}/{Title}",
  music: "{Authors}/{SeriesName}/{Title}",
};

export const DEFAULT_TITLE_TEMPLATES: Record<ProcessingModuleId, string> = {
  books: "{Authors} - {Title} ({Published:yyyy})",
  comics: "{SeriesName} - v{SeriesNumber}",
  movies: "{Title} ({Published:yyyy})",
  tv: "{SeriesName} - S{SeasonNumber}E{EpisodeNumber} - {Title}",
  audiobooks: "{Authors} - {Title}",
  podcasts: "{Title}",
  music: "{Title}",
};

export const COMMON_TITLE_PRESETS: Record<ProcessingModuleId, string[]> = {
  books: [
    "{Authors} - {Title}",
    "{Title} ({Published:yyyy})",
    "{Authors} - {Title} ({Published:yyyy})",
    "{SeriesName} - v{SeriesNumber}",
  ],
  comics: [
    "{SeriesName} - v{SeriesNumber} - {Title} - {Authors}",
    "{SeriesName} - v{SeriesNumber}",
    "{SeriesName} - c{ChapterNumber} - {Title}",
    "{Title}",
  ],
  movies: ["{Title}", "{Title} ({Published:yyyy})"],
  tv: [
    "{SeriesName} - S{SeasonNumber}E{EpisodeNumber} - {Title}",
    "{SeriesName} - S{SeasonNumber}E{EpisodeNumber}",
  ],
  audiobooks: ["{Authors} - {Title}", "{Title}"],
  podcasts: ["{Title}", "{SeriesName}/{Title}"],
  music: ["{Title}", "{Authors} - {Title}"],
};

export const COMMON_PATH_PRESETS: Record<ProcessingModuleId, string[]> = {
  books: ["{Authors}/{SeriesName}/{Title}", "{Authors}/{Title}"],
  comics: [
    "{SeriesName}/Volume {SeriesNumber}/{Title}",
    "{SeriesName}/{Title}",
  ],
  movies: ["{Title}"],
  tv: ["{SeriesName}/Season {SeasonNumber}"],
  audiobooks: ["{Authors}/{SeriesName}/{Title}", "{Authors}/{Title}"],
  podcasts: ["{SeriesName}/{Title}"],
  music: ["{Authors}/{SeriesName}/{Title}"],
};

export function isProcessingModuleId(
  value: string,
): value is ProcessingModuleId {
  return (PROCESSING_MODULE_IDS as readonly string[]).includes(value);
}

export function getProcessingModuleDefinition(
  id: ProcessingModuleId,
): ProcessingModuleDefinition {
  const def = PROCESSING_MODULES.find((m) => m.id === id);
  if (!def) throw new Error(`Unknown processing module: ${id}`);
  return def;
}

export function getDestinationIntent(moduleId: ProcessingModuleId): string {
  return getProcessingModuleDefinition(moduleId).destinationIntent;
}

/** Which processing modules are shown given enabled MediaModuleId values. */
export function resolveEnabledProcessingModules(
  enabledMediaModules: readonly MediaModuleId[],
): ProcessingModuleId[] {
  const enabled = new Set(enabledMediaModules);
  const result: ProcessingModuleId[] = [];
  if (enabled.has("books")) result.push("books");
  if (enabled.has("comics")) result.push("comics");
  if (enabled.has("video")) {
    result.push("movies", "tv");
  }
  if (enabled.has("audiobooks")) {
    result.push("audiobooks", "podcasts");
  }
  if (enabled.has("music")) result.push("music");
  return result;
}

export function createDefaultPolicy(
  moduleId: ProcessingModuleId,
): ModuleProcessingPolicy {
  const conversionEnabled = false;
  return {
    metadataProcessingEnabled: true,
    automaticGrouping: true,
    titleTemplate: DEFAULT_TITLE_TEMPLATES[moduleId],
    pathTemplate: DEFAULT_PATH_TEMPLATES[moduleId],
    fileOperations: {
      renameFiles: true,
      organizeIntoLibrary: true,
    },
    conversion: {
      enabled: conversionEnabled,
      target: conversionEnabled ? "epub-3.3" : null,
    },
    ...(moduleId === "books" ? { readAlong: { enabled: false } } : {}),
    originalRetention: {
      enabled: false,
      archiveFormat: "tar.gz",
      archiveDestinationIntent: null,
    },
    sourceRetirement: "preserve",
    identityHashing: "full",
    duplicateHandling: "reuse",
  };
}

const fileOperationsSchema = z.object({
  renameFiles: z.boolean(),
  organizeIntoLibrary: z.boolean(),
});

const conversionSchema = conversionPolicySchema;

const originalRetentionSchema = z.object({
  enabled: z.boolean(),
  archiveFormat: z.literal("tar.gz"),
  archiveDestinationIntent: z.enum(ARCHIVE_DESTINATION_INTENTS).nullable(),
});

const readAlongSchema = z.object({
  enabled: z.boolean(),
  ctc: ctcPolicySchema.optional(),
});

export const moduleProcessingPolicySchema = z
  .object({
    operationSelections: operationSelectionsSchema.optional(),
    reporting: publicationReportingPolicy.optional(),
    storage: ingestionStoragePolicySchema.optional(),
    automaticGrouping: z.boolean().optional(),
    sourceRetirement: z
      .enum(["preserve", "delete-after-publication"])
      .optional(),
    identityHashing: z.enum(["full", "on-demand", "disabled"]).optional(),
    duplicateHandling: z.enum(["reuse", "review", "keep"]).optional(),
    metadataProcessingEnabled: z.boolean(),
    titleTemplate: z.string().min(1),
    pathTemplate: z.string().min(1),
    fileOperations: fileOperationsSchema,
    conversion: conversionSchema,
    readAlong: readAlongSchema.optional(),
    originalRetention: originalRetentionSchema,
  })
  .strict();

export const patchProcessingPolicySchema = moduleProcessingPolicySchema
  .partial()
  .superRefine((body, ctx) => {
    if (body.readAlong !== undefined) {
      // readAlong validated per-module in service
    }
    if (body.conversion?.enabled === true && body.conversion.target === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "conversion.target required when conversion is enabled",
        path: ["conversion", "target"],
      });
    }
  });

export function normalizePolicy(
  moduleId: ProcessingModuleId,
  partial: Partial<ModuleProcessingPolicy> | undefined,
): ModuleProcessingPolicy {
  const defaults = createDefaultPolicy(moduleId);
  if (!partial) return defaults;
  const merged: ModuleProcessingPolicy = {
    ...defaults,
    ...partial,
    fileOperations: {
      ...defaults.fileOperations,
      ...partial.fileOperations,
    },
    conversion: {
      ...defaults.conversion,
      ...partial.conversion,
    },
    originalRetention: {
      ...defaults.originalRetention,
      ...partial.originalRetention,
    },
  };
  if (moduleId === "books") {
    merged.readAlong = {
      ...partial.readAlong,
      enabled:
        partial.readAlong?.enabled ?? defaults.readAlong?.enabled ?? false,
    };
  } else {
    delete merged.readAlong;
  }
  if (!merged.conversion.enabled) {
    merged.conversion.target = null;
  }
  return merged;
}
