import { z } from "zod";

export const INTAKE_STAGING_DIRECTORIES = [
  ".feylore-uploads",
  ".feylore-tmp",
  ".ingest-uploads",
  ".ingest-extract",
] as const;

export const intakeModuleSchema = z.enum([
  "books",
  "comics",
  "audiobooks",
  "music",
  "movies",
  "tv",
  "podcasts",
  "ttrpg",
]);
export type IntakeModule = z.infer<typeof intakeModuleSchema>;

export const intakeSourceKindSchema = z.enum([
  "upload",
  "scan",
  "watch",
  "indexed",
]);
export type IntakeSourceKind = z.infer<typeof intakeSourceKindSchema>;

export const intakeStorageModeSchema = z.enum(["managed", "reference"]);
export type IntakeStorageMode = z.infer<typeof intakeStorageModeSchema>;

export const intakeDuplicateHandlingSchema = z.enum(["skip", "keep", "review"]);
export type IntakeDuplicateHandling = z.infer<
  typeof intakeDuplicateHandlingSchema
>;

export const intakeMetadataModeSchema = z.enum([
  "embedded-only",
  "local-enrichment",
  "missing-only",
  "provider-priority",
  "provider-consensus",
]);
export type IntakeMetadataMode = z.infer<typeof intakeMetadataModeSchema>;

export const intakeOptionsSchema = z.object({
  storageMode: intakeStorageModeSchema.default("managed"),
  duplicateHandling: intakeDuplicateHandlingSchema.default("skip"),
  metadataMode: intakeMetadataModeSchema.default("embedded-only"),
  verifyManagedCopy: z.boolean().default(false),
  preConvertTo: z.enum(["epub"]).optional(),
  organizeAfterRegister: z.boolean().default(false),
  destinationTemplate: z.string().max(256).optional(),
  alignWithBookId: z.string().min(1).max(32).optional(),
  ttrpgMetadata: z
    .object({
      resourceType: z.string().max(64).default("publication"),
      system: z.string().max(128).optional(),
      publisher: z.string().max(128).optional(),
      edition: z.string().max(64).optional(),
      tags: z.array(z.string().max(64)).max(32).default([]),
    })
    .optional(),
});
export type IntakeOptions = z.infer<typeof intakeOptionsSchema>;

export const intakePresetSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9_-]*$/),
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  module: intakeModuleSchema.optional(),
  builtIn: z.boolean().default(false),
  options: intakeOptionsSchema,
});
export type IntakePreset = z.infer<typeof intakePresetSchema>;

export const DEFAULT_INTAKE_PRESETS: IntakePreset[] = [
  {
    id: "quick-register",
    name: "Quick Registration",
    description:
      "Fast lightweight registration using embedded metadata and duplicate detection.",
    builtIn: true,
    options: intakeOptionsSchema.parse({}),
  },
  {
    id: "existing-collection",
    name: "Existing Collection (Reference)",
    description:
      "Register files in place without moving or modifying your existing directory layout.",
    builtIn: true,
    options: intakeOptionsSchema.parse({
      storageMode: "reference",
      duplicateHandling: "skip",
      metadataMode: "embedded-only",
    }),
  },
  {
    id: "enrich-missing",
    name: "Register & Enrich Missing Metadata",
    description:
      "Register immediately, then asynchronously fill missing metadata fields via configured providers.",
    builtIn: true,
    options: intakeOptionsSchema.parse({
      storageMode: "managed",
      duplicateHandling: "skip",
      metadataMode: "missing-only",
    }),
  },
];

export const intakeOutcomeSchema = z.enum([
  "registered",
  "duplicate",
  "skipped",
  "attention",
  "failed",
]);
export type IntakeOutcome = z.infer<typeof intakeOutcomeSchema>;

export const importActivityEntrySchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid().nullable(),
  sourceKind: intakeSourceKindSchema,
  filename: z.string(),
  module: intakeModuleSchema.nullable(),
  outcome: intakeOutcomeSchema,
  workType: z.string().nullable(),
  workId: z.string().nullable(),
  representationId: z.string().uuid().nullable(),
  title: z.string().nullable(),
  reason: z.string().nullable(),
  processingStatus: z
    .enum(["none", "queued", "running", "completed", "failed"])
    .default("none"),
  createdAt: z.string(),
});
export type ImportActivityEntry = z.infer<typeof importActivityEntrySchema>;

export const libraryWatchRootSchema = z.object({
  id: z.string().uuid(),
  ownerUserId: z.string().uuid(),
  storageLocationId: z.string().uuid(),
  targetLibraryId: z.string().uuid(),
  relativePath: z.string(),
  mode: z.enum(["scan", "watch"]),
  enabled: z.boolean(),
  presetId: z.string().nullable(),
  options: intakeOptionsSchema.optional(),
  lastScannedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type LibraryWatchRoot = z.infer<typeof libraryWatchRootSchema>;

export const createWatchRootSchema = z.object({
  storageLocationId: z.string().uuid(),
  targetLibraryId: z.string().uuid(),
  relativePath: z.string().default(""),
  mode: z.enum(["scan", "watch"]).default("watch"),
  enabled: z.boolean().default(true),
  presetId: z.string().max(64).optional(),
  options: intakeOptionsSchema.partial().optional(),
});

export const updateWatchRootSchema = z.object({
  relativePath: z.string().optional(),
  mode: z.enum(["scan", "watch"]).optional(),
  enabled: z.boolean().optional(),
  presetId: z.string().max(64).nullable().optional(),
  options: intakeOptionsSchema.partial().nullable().optional(),
});

export const scanFolderRequestSchema = z.object({
  storageLocationId: z.string().uuid(),
  targetLibraryId: z.string().uuid(),
  relativePath: z.string().default(""),
  presetId: z.string().max(64).optional(),
  options: intakeOptionsSchema.partial().optional(),
  async: z.boolean().default(false),
});

export const indexedImportRequestSchema = z.object({
  storageLocationId: z.string().uuid(),
  targetLibraryId: z.string().uuid(),
  relativePaths: z.array(z.string().min(1)).min(1).max(500),
  presetId: z.string().max(64).optional(),
  options: intakeOptionsSchema.partial().optional(),
});
