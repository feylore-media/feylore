import { z } from "zod";

// ---------------------------------------------------------------------------
// Font formats
// ---------------------------------------------------------------------------

export const fontFormatSchema = z.enum(["woff2", "woff", "ttf", "otf"]);
export type FontFormat = z.infer<typeof fontFormatSchema>;

export const FONT_FORMATS: readonly FontFormat[] = [
  "woff2",
  "woff",
  "ttf",
  "otf",
];

// ---------------------------------------------------------------------------
// Font source / status enums
// ---------------------------------------------------------------------------

export const fontFamilySourceSchema = z.enum(["built_in", "uploaded"]);
export type FontFamilySource = z.infer<typeof fontFamilySourceSchema>;

export const fontFamilyStatusSchema = z.enum(["active", "disabled"]);
export type FontFamilyStatus = z.infer<typeof fontFamilyStatusSchema>;

export const fontCategorySchema = z.enum([
  "serif",
  "sans-serif",
  "monospace",
  "display",
  "handwriting",
  "other",
]);
export type FontCategory = z.infer<typeof fontCategorySchema>;

// ---------------------------------------------------------------------------
// Response types — font family, face, contribution
// ---------------------------------------------------------------------------

export const fontFaceResponseSchema = z.object({
  id: z.string().uuid(),
  familyId: z.string().uuid(),
  fontFileId: z.string().uuid(),
  weightMin: z.number().int().min(1).max(1000),
  weightMax: z.number().int().min(1).max(1000),
  style: z.enum(["normal", "italic", "oblique"]),
  stretch: z.number().int().default(100),
  isVariable: z.boolean(),
  axes: z.record(z.string(), z.unknown()).nullable(),
  postscriptName: z.string().nullable(),
  /** Relative API path used to load the face (builtin or authenticated). */
  url: z.string(),
  format: fontFormatSchema,
  checksum: z.string(),
  byteSize: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
});
export type FontFaceResponse = z.infer<typeof fontFaceResponseSchema>;

export const fontContributionResponseSchema = z.object({
  id: z.string().uuid(),
  faceId: z.string().uuid(),
  contributorUserId: z.string().uuid().nullable(),
  /** Live display name, or "Deleted account" when the user is gone. */
  contributorLabel: z.string(),
  kind: z.enum(["administrator", "user"]),
  batchId: z.string().uuid(),
  createdAt: z.string().datetime(),
});
export type FontContributionResponse = z.infer<
  typeof fontContributionResponseSchema
>;

export const fontFamilyGroupSchema = z.enum([
  "personal",
  "built_in",
  "instance",
]);
export type FontFamilyGroup = z.infer<typeof fontFamilyGroupSchema>;

export const fontFamilyResponseSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  internalName: z.string(),
  displayLabel: z.string(),
  category: fontCategorySchema,
  source: fontFamilySourceSchema,
  status: fontFamilyStatusSchema,
  cssFamily: z.string(),
  group: fontFamilyGroupSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  faces: z.array(fontFaceResponseSchema).optional(),
  contributedByViewer: z.boolean().optional(),
});
export type FontFamilyResponse = z.infer<typeof fontFamilyResponseSchema>;

// ---------------------------------------------------------------------------
// Font policy
// ---------------------------------------------------------------------------

export const fontPolicySchema = z.object({
  userUploadsEnabled: z.boolean().default(false),
  /** Maximum bytes per uploaded font file. Default: 10 MiB. */
  maxFileBytes: z
    .number()
    .int()
    .positive()
    .default(10 * 1024 * 1024),
  /** Maximum number of files per upload batch. */
  maxFilesPerUpload: z.number().int().positive().default(20),
  /** Maximum total uploaded font bytes per user. Default: 100 MiB. */
  perUserBytes: z
    .number()
    .int()
    .positive()
    .default(100 * 1024 * 1024),
  /** Maximum total uploaded font bytes for the instance. Default: 1 GiB. */
  instanceBytes: z
    .number()
    .int()
    .positive()
    .default(1024 * 1024 * 1024),
  /** Default application font family UUID, or null for the system default. */
  defaultApplicationFontFamilyId: z.string().uuid().nullable().default(null),
});
export type FontPolicy = z.infer<typeof fontPolicySchema>;

export const DEFAULT_FONT_POLICY: FontPolicy = fontPolicySchema.parse({});

export const fontPolicyUpdateSchema = fontPolicySchema.partial();
export type FontPolicyUpdate = z.infer<typeof fontPolicyUpdateSchema>;

// ---------------------------------------------------------------------------
// Upload result codes
// ---------------------------------------------------------------------------

export const fontUploadResultCodeSchema = z.enum([
  "added",
  "duplicate",
  "rejected",
  "quota_exceeded",
]);
export type FontUploadResultCode = z.infer<typeof fontUploadResultCodeSchema>;

export const fontUploadFileResultSchema = z.object({
  originalName: z.string(),
  code: fontUploadResultCodeSchema,
  familyId: z.string().uuid().nullable(),
  faceId: z.string().uuid().nullable(),
  rejectionReason: z.string().nullable(),
});
export type FontUploadFileResult = z.infer<typeof fontUploadFileResultSchema>;

export const fontUploadBatchResultSchema = z.object({
  batchId: z.string().uuid(),
  results: z.array(fontUploadFileResultSchema),
});
export type FontUploadBatchResult = z.infer<typeof fontUploadBatchResultSchema>;

// ---------------------------------------------------------------------------
// Reader typography preferences (versioned)
// ---------------------------------------------------------------------------

/**
 * Per-user reader typography preferences, stored in
 * `user_reader_preferences.typography` as JSONB.
 *
 * The `revision` field is stored separately in the row and is not part of
 * this schema (it is used for optimistic concurrency).
 *
 * Version 1 fields are intentionally minimal; additional fields (line height,
 * letter spacing, text align) are added in later versions.
 */
/**
 * Reader font mode.
 *
 * - `default`: use Georgia, serif (existing reader default) or the selected family.
 * - `publisher`: clear user font overrides; use publication typography.
 * - `family`: use `fontFamilyId` from the registry.
 */
export const readerFontModeSchema = z.enum(["default", "publisher", "family"]);
export type ReaderFontMode = z.infer<typeof readerFontModeSchema>;

export const comicReaderPreferencesSchema = z.object({
  comicBackground: z.enum(["black", "dark", "sepia", "light"]).optional(),
  comicLayout: z
    .enum([
      "single",
      "spread",
      "continuous_horizontal",
      "continuous_vertical",
      "webtoon",
    ])
    .optional(),
  comicDirection: z.enum(["ltr", "rtl"]).optional(),
  comicFit: z
    .enum(["contain", "width", "height", "original", "custom_zoom"])
    .optional(),
  comicZoom: z.number().int().min(50).max(300).optional(),
  comicSplitWidePages: z.boolean().optional(),
  comicCrop: z.enum(["none", "auto", "manual"]).optional(),
  comicCropPercent: z.number().int().min(0).max(20).optional(),
  comicBrightness: z.number().int().min(50).max(150).optional(),
  comicContrast: z.number().int().min(50).max(150).optional(),
  comicGrayscale: z.boolean().optional(),
  comicPageGap: z.number().int().min(0).max(64).optional(),
  comicTapZones: z.boolean().optional(),
  comicGestureNavigation: z.boolean().optional(),
  comicScrollSensitivity: z.number().int().min(50).max(200).optional(),
  comicShowPageNumbers: z.boolean().optional(),
  comicControlsAutoHideSeconds: z.number().int().min(0).max(30).optional(),
  comicPrefetchPages: z.number().int().min(0).max(3).optional(),
  comicDataSaver: z.boolean().optional(),
  comicCompletionThreshold: z.number().int().min(80).max(100).optional(),
  comicContinueBehavior: z.enum(["off", "button", "automatic"]).optional(),
});
export type ComicReaderPreferences = z.infer<
  typeof comicReaderPreferencesSchema
>;

export const readerTypographyPreferencesV1Schema = z.object({
  /** Schema version. Must be 1 for this schema. */
  v: z.literal(1),
  fontMode: readerFontModeSchema.default("default"),
  /** UUID of the font family when fontMode is "family". */
  fontFamilyId: z.string().uuid().nullable().default(null),
  /** Font size percentage relative to publication default (matches existing reader UI). */
  fontSize: z.number().int().min(80).max(200).default(100),
  /** Line height multiplier. */
  lineHeight: z.number().positive().default(1.5),
  theme: z.enum(["light", "dark", "sepia"]).default("light"),
  margins: z.number().int().min(0).max(100).default(20),
  comicDefaults: comicReaderPreferencesSchema.optional(),
});
export type ReaderTypographyPreferencesV1 = z.infer<
  typeof readerTypographyPreferencesV1Schema
>;

export const DEFAULT_READER_TYPOGRAPHY_V1: ReaderTypographyPreferencesV1 =
  readerTypographyPreferencesV1Schema.parse({ v: 1 });

export const readerTypographyResponseSchema = z.object({
  typography: readerTypographyPreferencesV1Schema,
  revision: z.number().int().positive(),
  updatedAt: z.string().datetime(),
});
export type ReaderTypographyResponse = z.infer<
  typeof readerTypographyResponseSchema
>;

export const readerTypographyUpdateSchema = z.object({
  typography: readerTypographyPreferencesV1Schema,
  /** Expected revision for optimistic concurrency; omit on first write. */
  expectedRevision: z.number().int().positive().optional(),
});
export type ReaderTypographyUpdate = z.infer<
  typeof readerTypographyUpdateSchema
>;

// ---------------------------------------------------------------------------
// Per-work reader preferences (extensible versioned object)
// ---------------------------------------------------------------------------

/**
 * Per-work reader preference blob, stored in
 * `user_work_reader_preferences.preferences` as JSONB.
 *
 * Unknown keys are rejected (strict). Future versions add fields under a new `v`.
 */
export const workReaderPreferencesV1Schema = z
  .object({
    /** Schema version. Must be 1 for this schema. */
    v: z.literal(1),
    fontMode: readerFontModeSchema.default("default"),
    /** UUID of the font family when fontMode is "family". */
    fontFamilyId: z.string().uuid().nullable().default(null),
    ...comicReaderPreferencesSchema.shape,
  })
  .strict();
export type WorkReaderPreferencesV1 = z.infer<
  typeof workReaderPreferencesV1Schema
>;

export const DEFAULT_WORK_READER_PREFERENCES_V1: WorkReaderPreferencesV1 =
  workReaderPreferencesV1Schema.parse({ v: 1 });

export const workReaderPreferencesResponseSchema = z.object({
  preferences: workReaderPreferencesV1Schema.nullable(),
  revision: z.number().int().positive().nullable(),
  updatedAt: z.string().datetime().nullable(),
});
export type WorkReaderPreferencesResponse = z.infer<
  typeof workReaderPreferencesResponseSchema
>;

export const workReaderPreferencesUpdateSchema = z.object({
  preferences: workReaderPreferencesV1Schema,
  expectedRevision: z.number().int().positive().optional(),
});
export type WorkReaderPreferencesUpdate = z.infer<
  typeof workReaderPreferencesUpdateSchema
>;
