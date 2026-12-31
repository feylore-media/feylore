import { z } from "zod";
import type { PlaybackManifest } from "./playback.js";

// --- Live TV Source & Guide Schemas ---

export const LIVE_TV_VISIBILITIES = ["instance", "personal"] as const;
export type LiveTvVisibility = (typeof LIVE_TV_VISIBILITIES)[number];

export const LIVE_TV_AUTH_TYPES = [
  "none",
  "basic",
  "bearer",
  "header",
] as const;
export type LiveTvAuthType = (typeof LIVE_TV_AUTH_TYPES)[number];

export const LIVE_TV_MEDIA_KINDS = ["video", "audio"] as const;
export type LiveTvMediaKind = (typeof LIVE_TV_MEDIA_KINDS)[number];

export const LIVE_TV_STREAM_FORMATS = [
  "hls",
  "mpegts",
  "audio",
  "unknown",
] as const;
export type LiveTvStreamFormat = (typeof LIVE_TV_STREAM_FORMATS)[number];

export const testLiveTvSourceSchema = z.object({
  sourceUrl: z.string().url().max(2048),
  epgUrl: z.string().url().max(2048).optional(),
  authType: z.enum(LIVE_TV_AUTH_TYPES).default("none"),
  authUsername: z.string().max(256).optional(),
  authSecret: z.string().max(2048).optional(),
  authHeaderName: z.string().max(128).optional(),
});

export const liveTvGuideQuerySchema = z.object({
  start: z.string().datetime().optional(),
  end: z.string().datetime().optional(),
  playlistId: z.string().uuid().optional(),
  group: z.string().max(200).optional(),
  mediaKind: z.enum(["all", "video", "audio"]).default("all"),
  favoritesOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(300).default(150),
});

export const liveTvSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(200),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export const logLiveConsumptionSchema = z.object({
  sourceType: z.enum(["live_tv_channel", "feylore_channel"]),
  sourceId: z.string().uuid(),
  underlyingWorkType: z.string().max(64).optional(),
  underlyingWorkId: z.string().max(128).optional(),
  actualSeconds: z.number().int().min(1).max(86400),
  mediaKind: z.enum(["video", "audio"]).default("video"),
  clientSessionId: z.string().trim().max(160).optional(),
});

export interface LiveTvSourceTestResult {
  ok: boolean;
  channelCount: number;
  videoCount: number;
  radioCount: number;
  groups: string[];
  autoDiscoveredEpgUrl: string | null;
  epgProgramCount: number;
  matchedEpgChannels: number;
}

export interface LiveTvGuideChannelEntry {
  id: string;
  playlistId: string;
  playlistName: string;
  playlistVisibility: LiveTvVisibility;
  name: string;
  channelNumber: number | null;
  groupTitle: string | null;
  logoUrl: string | null;
  mediaKind: LiveTvMediaKind;
  streamFormat: LiveTvStreamFormat;
  catchupDays: number | null;
  favorite: boolean;
  nowPlaying: {
    id: string;
    title: string;
    description: string | null;
    category: string | null;
    startsAt: string;
    endsAt: string;
  } | null;
  whatsNext: {
    id: string;
    title: string;
    startsAt: string;
    endsAt: string;
  } | null;
  programs: Array<{
    id: string;
    title: string;
    description: string | null;
    category: string | null;
    episodeNum: string | null;
    startsAt: string;
    endsAt: string;
    catchupAvailable: boolean;
  }>;
}

export interface LiveTvGuideResponse {
  windowStart: string;
  windowEnd: string;
  serverNow: string;
  groups: string[];
  channels: LiveTvGuideChannelEntry[];
}

// --- Feylore Channels (Programmed Linear Video, Audio/Radio & Mixed Channels) ---

export const FEYLORE_CHANNEL_VISIBILITIES = [
  "private",
  "shared",
  "club",
  "instance",
] as const;
export type FeyloreChannelVisibility =
  (typeof FEYLORE_CHANNEL_VISIBILITIES)[number];

export const FEYLORE_CHANNEL_KINDS = ["video", "audio", "mixed"] as const;
export type FeyloreChannelKind = (typeof FEYLORE_CHANNEL_KINDS)[number];

export const FEYLORE_BLOCK_KINDS = [
  "rotation",
  "fixed_event",
  "recurring_slot",
  "time_of_day",
  "filler",
] as const;
export type FeyloreBlockKind = (typeof FEYLORE_BLOCK_KINDS)[number];

export const FEYLORE_PLAYBACK_ORDERS = [
  "sequential",
  "seeded_shuffle",
  "weighted",
] as const;
export type FeylorePlaybackOrder = (typeof FEYLORE_PLAYBACK_ORDERS)[number];

export const FEYLORE_BLOCK_SOURCES = [
  "manual_items",
  "shelf",
  "order",
  "playlist",
  "show",
  "album",
] as const;
export type FeyloreBlockSourceKind = (typeof FEYLORE_BLOCK_SOURCES)[number];

export const FEYLORE_CHANNEL_WORK_TYPES = [
  "movie",
  "tv_episode",
  "track",
  "podcast_episode",
  "audiobook",
  "live_tv_channel",
] as const;
export type FeyloreChannelWorkType =
  (typeof FEYLORE_CHANNEL_WORK_TYPES)[number];

export const FEYLORE_ACCENT_PRESETS = [
  "default",
  "violet",
  "amber",
  "emerald",
  "rose",
  "sky",
] as const;
export type FeyloreAccentPreset = (typeof FEYLORE_ACCENT_PRESETS)[number];

export const FEYLORE_LAYOUT_PRESETS = [
  "standard",
  "compact",
  "immersive",
] as const;
export type FeyloreLayoutPreset = (typeof FEYLORE_LAYOUT_PRESETS)[number];

export const channelBrandingSchema = z.object({
  avatarUrl: z.string().max(1024).nullable().optional(),
  bannerUrl: z.string().max(1024).nullable().optional(),
  backgroundPreset: z
    .enum(["default", "slate", "midnight", "warm", "studio"])
    .default("default"),
  accentPreset: z.enum(FEYLORE_ACCENT_PRESETS).default("default"),
  layoutPreset: z.enum(FEYLORE_LAYOUT_PRESETS).default("standard"),
  watermarkEnabled: z.boolean().default(false),
  watermarkText: z.string().trim().max(40).nullable().optional(),
  showWhatsNext: z.boolean().default(true),
  tickerEnabled: z.boolean().default(false),
  tickerText: z.string().trim().max(240).nullable().optional(),
  offlineTitle: z.string().trim().max(120).nullable().optional(),
  offlineSubtitle: z.string().trim().max(240).nullable().optional(),
  intermissionTitle: z.string().trim().max(120).nullable().optional(),
  intermissionSubtitle: z.string().trim().max(240).nullable().optional(),
});
export type FeyloreChannelBranding = z.infer<typeof channelBrandingSchema>;

export const channelChatSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  slowModeSeconds: z.number().int().min(0).max(300).default(0),
  historyRetentionCount: z.number().int().min(10).max(500).default(100),
  followersOnly: z.boolean().default(false),
});
export type FeyloreChannelChatSettings = z.infer<
  typeof channelChatSettingsSchema
>;

export const channelManualItemSchema = z.object({
  workType: z.enum(FEYLORE_CHANNEL_WORK_TYPES),
  workId: z.string().min(1).max(128),
  weight: z.number().int().min(1).max(20).default(1),
  /** Required explicit slot cap in seconds when workType === 'live_tv_channel' or unknown duration */
  maxDurationSeconds: z.number().int().min(60).max(86400).optional(),
});
export type FeyloreChannelManualItemInput = z.infer<
  typeof channelManualItemSchema
>;

export const blockScheduleRuleSchema = z.object({
  fixedStartAt: z.string().datetime().optional(),
  fixedEndAt: z.string().datetime().optional(),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  /** HH:MM in channel's IANA timezone */
  startTimeLocal: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional(),
  /** End HH:MM for time_of_day blocks */
  endTimeLocal: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional(),
  durationMinutes: z.number().int().min(1).max(1440).optional(),
  maxLiveDurationMinutes: z.number().int().min(1).max(720).optional(),
});
export type FeyloreBlockScheduleRule = z.infer<typeof blockScheduleRuleSchema>;

export const upsertChannelBlockSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(120),
  blockKind: z.enum(FEYLORE_BLOCK_KINDS).default("rotation"),
  playbackOrder: z.enum(FEYLORE_PLAYBACK_ORDERS).default("sequential"),
  repeatAvoidanceWindow: z.number().int().min(0).max(20).default(2),
  sourceKind: z.enum(FEYLORE_BLOCK_SOURCES).default("manual_items"),
  sourceId: z.string().trim().max(128).nullable().optional(),
  manualItems: z.array(channelManualItemSchema).max(500).default([]),
  scheduleRule: blockScheduleRuleSchema.default({}),
  weight: z.number().int().min(1).max(20).default(1),
  isIntermission: z.boolean().default(false),
});
export type UpsertChannelBlockInput = z.infer<typeof upsertChannelBlockSchema>;

export const createFeyloreChannelSchema = z.object({
  name: z.string().trim().min(1).max(120),
  callsign: z.string().trim().max(16).optional(),
  channelNumber: z.number().int().min(1).max(9999).nullable().optional(),
  description: z.string().trim().max(2000).optional(),
  visibility: z.enum(FEYLORE_CHANNEL_VISIBILITIES).default("private"),
  clubId: z.string().uuid().nullable().optional(),
  channelKind: z.enum(FEYLORE_CHANNEL_KINDS).default("video"),
  timezone: z.string().trim().min(1).max(80).default("UTC"),
  branding: channelBrandingSchema.optional(),
  chatSettings: channelChatSettingsSchema.optional(),
  blocks: z.array(upsertChannelBlockSchema).max(50).optional(),
});

export const updateFeyloreChannelSchema = createFeyloreChannelSchema
  .omit({ blocks: true })
  .partial()
  .extend({
    enabled: z.boolean().optional(),
  });

export const replaceChannelBlocksSchema = z.object({
  blocks: z.array(upsertChannelBlockSchema).max(50),
  immediateEffective: z.boolean().default(false),
});

export const setChannelManualOverrideSchema = z.object({
  workType: z.enum(FEYLORE_CHANNEL_WORK_TYPES),
  workId: z.string().min(1).max(128),
  durationMinutes: z.number().int().min(1).max(720).optional(),
});

export const createChannelAnnouncementSchema = z.object({
  kind: z
    .enum(["pinned", "scheduled", "repeating", "ticker"])
    .default("pinned"),
  message: z.string().trim().min(1).max(500),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  repeatIntervalMinutes: z
    .number()
    .int()
    .min(1)
    .max(1440)
    .nullable()
    .optional(),
});

export const postChannelChatMessageSchema = z.object({
  body: z.string().trim().min(1).max(600),
});

export const upsertChannelMemberSchema = z.object({
  userId: z.string().uuid(),
  role: z.enum(["viewer", "moderator"]).default("viewer"),
});

export const muteChannelUserSchema = z.object({
  durationMinutes: z.number().int().min(0).max(43200),
});

export interface FeyloreChannelSlotPublic {
  slotId: string;
  blockId: string;
  blockName: string;
  startsAt: string;
  endsAt: string;
  durationSeconds: number;
  isIntermission: boolean;
  isOverride: boolean;
  /** False when the requesting viewer lacks underlying media permission for this item */
  authorized: boolean;
  /** Omitted / redacted when authorized === false! */
  workType: FeyloreChannelWorkType | null;
  workId: string | null;
  title: string;
  subtitle: string | null;
  mediaKind: "video" | "audio" | "intermission";
  artworkUrl: string | null;
}

export interface FeyloreChannelTuneInResponse {
  serverNow: string;
  serverNowMs: number;
  revisionNumber: number;
  viewerCount: number;
  nowPlaying:
    | (FeyloreChannelSlotPublic & {
        itemStartedAtMs: number;
        offsetSeconds: number;
        remainingSeconds: number;
        playbackManifest: PlaybackManifest | null;
      })
    | null;
  whatsNext: FeyloreChannelSlotPublic | null;
  upcoming: FeyloreChannelSlotPublic[];
  activeAnnouncements: Array<{
    id: string;
    kind: "pinned" | "scheduled" | "repeating" | "ticker";
    message: string;
    startsAt: string | null;
    endsAt: string | null;
  }>;
}

export interface FeyloreChannelPublic {
  id: string;
  slug: string;
  ownerUserId: string;
  ownerDisplayName?: string;
  clubId: string | null;
  name: string;
  callsign: string | null;
  channelNumber: number | null;
  description: string | null;
  visibility: FeyloreChannelVisibility;
  channelKind: FeyloreChannelKind;
  timezone: string;
  epochAt: string;
  currentRevision: number;
  enabled: boolean;
  branding: FeyloreChannelBranding;
  chatSettings: FeyloreChannelChatSettings;
  following: boolean;
  favorite: boolean;
  canEdit: boolean;
  canModerate: boolean;
  viewerCount: number;
  nowPlaying: FeyloreChannelSlotPublic | null;
  whatsNext: FeyloreChannelSlotPublic | null;
  createdAt: string;
  updatedAt: string;
}

export interface FeyloreChannelStudioDetail extends FeyloreChannelPublic {
  blocks: Array<{
    id: string;
    sortOrder: number;
    name: string;
    blockKind: FeyloreBlockKind;
    playbackOrder: FeylorePlaybackOrder;
    repeatAvoidanceWindow: number;
    sourceKind: FeyloreBlockSourceKind;
    sourceId: string | null;
    manualItems: FeyloreChannelManualItemInput[];
    scheduleRule: FeyloreBlockScheduleRule;
    weight: number;
    isIntermission: boolean;
  }>;
  accessibilityWarnings: string[];
  scheduleConflicts: string[];
  members: Array<{
    userId: string;
    displayName: string;
    discriminator?: string | null;
    profileHandle?: string | null;
    role: "viewer" | "moderator";
    mutedUntil: string | null;
  }>;
  announcements: Array<{
    id: string;
    kind: "pinned" | "scheduled" | "repeating" | "ticker";
    message: string;
    startsAt: string | null;
    endsAt: string | null;
    repeatIntervalMinutes: number | null;
    active: boolean;
  }>;
}

export interface FeyloreChannelChatMessagePublic {
  id: string;
  channelId: string;
  userId: string;
  displayName: string;
  discriminator?: string | null;
  profileHandle?: string | null;
  body: string;
  createdAt: string;
}
