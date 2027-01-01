import { z } from "zod";

export const themePreferenceSchema = z.enum(["light", "dark", "system"]);
export type ThemePreference = z.infer<typeof themePreferenceSchema>;
export const themeIdentitySchema = z
  .string()
  .regex(/^[a-z0-9-]+:[a-z0-9-]+$/)
  .max(100);

export const animationPreferenceSchema = z.enum(["follow-instance", "reduced"]);
export type AnimationPreference = z.infer<typeof animationPreferenceSchema>;

export const motionProfileSchema = z.enum(["full", "reduced", "off"]);
export type MotionProfileSetting = z.infer<typeof motionProfileSchema>;

export const activityVisibilitySchema = z.enum([
  "private",
  "friends",
  "public",
]);
export type ActivityVisibilitySetting = z.infer<
  typeof activityVisibilitySchema
>;

export const appearanceSettingsSchema = z.object({
  theme: themePreferenceSchema,
  themeId: themeIdentitySchema.nullable(),
  darkThemeId: themeIdentitySchema.nullable().default(null),
  lightThemeId: themeIdentitySchema.nullable().default(null),
  animationPreference: animationPreferenceSchema,
  motionProfile: motionProfileSchema.nullable().default(null),
  /** UUID of the user's chosen application font family, or null for the default. */
  applicationFontFamilyId: z.string().uuid().nullable(),
});

export type AppearanceSettings = z.infer<typeof appearanceSettingsSchema>;

export const appearanceSettingsUpdateSchema = z.object({
  theme: themePreferenceSchema.optional(),
  themeId: themeIdentitySchema.nullable().optional(),
  darkThemeId: themeIdentitySchema.nullable().optional(),
  lightThemeId: themeIdentitySchema.nullable().optional(),
  animationPreference: animationPreferenceSchema.optional(),
  motionProfile: motionProfileSchema.nullable().optional(),
  applicationFontFamilyId: z.string().uuid().nullable().optional(),
});

export type AppearanceSettingsUpdate = z.infer<
  typeof appearanceSettingsUpdateSchema
>;

export const audienceVisibilitySchema = z.enum(["app", "followers", "private"]);
export type AudienceVisibility = z.infer<typeof audienceVisibilitySchema>;

export const privacySettingsSchema = z.object({
  activityVisibility: activityVisibilitySchema,
  profileVisibility: audienceVisibilitySchema,
  ratingsVisibility: audienceVisibilitySchema.default("private"),
  historyVisibility: audienceVisibilitySchema.default("private"),
  statsVisibility: audienceVisibilitySchema.default("private"),
});

export type PrivacySettings = z.infer<typeof privacySettingsSchema>;

export const privacySettingsUpdateSchema = z.object({
  activityVisibility: activityVisibilitySchema.optional(),
  profileVisibility: audienceVisibilitySchema.optional(),
  ratingsVisibility: audienceVisibilitySchema.optional(),
  historyVisibility: audienceVisibilitySchema.optional(),
  statsVisibility: audienceVisibilitySchema.optional(),
});

export type PrivacySettingsUpdate = z.infer<typeof privacySettingsUpdateSchema>;

export const readerSettingsSchema = z.object({
  progressSyncEnabled: z.boolean(),
});

export type ReaderSettings = z.infer<typeof readerSettingsSchema>;

export const readerSettingsUpdateSchema = z.object({
  progressSyncEnabled: z.boolean().optional(),
});

export type ReaderSettingsUpdate = z.infer<typeof readerSettingsUpdateSchema>;

export const playbackSettingsSchema = z.object({
  progressSyncEnabled: z.boolean(),
  defaultSpokenSpeed: z.number().min(0.5).max(3).default(1),
  skipBackwardSeconds: z.number().int().min(5).max(60).default(15),
  skipForwardSeconds: z.number().int().min(5).max(120).default(30),
  silenceSkippingEnabled: z.boolean().default(false),
  defaultVolume: z.number().min(0).max(1).default(1),
  gaplessPlayback: z.boolean().default(true),
  replayGainMode: z.enum(["off", "track", "album"]).default("off"),
  replayGainPreampDb: z.number().min(-12).max(12).default(0),
  crossfadeSeconds: z.number().min(0).max(12).default(0),
  autoplayNextEpisode: z.boolean().default(true),
  captionsEnabledByDefault: z.boolean().default(false),
  preferredCaptionLanguage: z.string().trim().max(16).nullable().default(null),
});

export type PlaybackSettings = z.infer<typeof playbackSettingsSchema>;

export const playbackSettingsUpdateSchema = z.object({
  progressSyncEnabled: z.boolean().optional(),
  defaultSpokenSpeed: z.number().min(0.5).max(3).optional(),
  skipBackwardSeconds: z.number().int().min(5).max(60).optional(),
  skipForwardSeconds: z.number().int().min(5).max(120).optional(),
  silenceSkippingEnabled: z.boolean().optional(),
  defaultVolume: z.number().min(0).max(1).optional(),
  gaplessPlayback: z.boolean().optional(),
  replayGainMode: z.enum(["off", "track", "album"]).optional(),
  replayGainPreampDb: z.number().min(-12).max(12).optional(),
  crossfadeSeconds: z.number().min(0).max(12).optional(),
  autoplayNextEpisode: z.boolean().optional(),
  captionsEnabledByDefault: z.boolean().optional(),
  preferredCaptionLanguage: z.string().trim().max(16).nullable().optional(),
});

export type PlaybackSettingsUpdate = z.infer<
  typeof playbackSettingsUpdateSchema
>;

export const supportedLocaleSchema = z.enum(["en", "en-GB", "fr", "de"]);
export type SupportedLocale = z.infer<typeof supportedLocaleSchema>;

export const languageSettingsSchema = z.object({
  /** Chosen personal locale, or null to inherit the instance default locale. */
  locale: supportedLocaleSchema.nullable(),
  effectiveLocale: supportedLocaleSchema,
  instanceDefaultLocale: supportedLocaleSchema,
});

export type LanguageSettings = z.infer<typeof languageSettingsSchema>;

export const languageSettingsUpdateSchema = z.object({
  locale: supportedLocaleSchema.nullable(),
});

export type LanguageSettingsUpdate = z.infer<
  typeof languageSettingsUpdateSchema
>;

export const mediaAvailabilitySchema = z.enum([
  "accessible-digital",
  "accessible-digital-and-physical",
  "physical-only",
  "all",
]);

export type MediaAvailability = z.infer<typeof mediaAvailabilitySchema>;

export const librarySettingsSchema = z.object({
  physicalMediaManagementEnabled: z.boolean(),
  defaultMediaAvailability: mediaAvailabilitySchema,
  libraryLayout: z.enum(["grid", "list"]),
  librarySort: z.enum(["title", "addedAt", "updatedAt"]),
});

export type LibrarySettings = z.infer<typeof librarySettingsSchema>;

export const librarySettingsUpdateSchema = z.object({
  physicalMediaManagementEnabled: z.boolean().optional(),
  defaultMediaAvailability: mediaAvailabilitySchema.optional(),
  libraryLayout: z.enum(["grid", "list"]).optional(),
  librarySort: z.enum(["title", "addedAt", "updatedAt"]).optional(),
});

export type LibrarySettingsUpdate = z.infer<typeof librarySettingsUpdateSchema>;
