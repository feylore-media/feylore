import { z } from "zod";

export const VIDEO_PLAYBACK_METHODS = [
  "direct",
  "remux",
  "audio-transcode",
  "transcode",
  "unsupported",
] as const;
export type VideoPlaybackMethod = (typeof VIDEO_PLAYBACK_METHODS)[number];

export const VIDEO_QUALITY_PRESETS = [
  "original",
  "1080p",
  "720p",
  "480p",
] as const;
export type VideoQualityPreset = (typeof VIDEO_QUALITY_PRESETS)[number];

export const VIDEO_HW_ACCELS = [
  "none",
  "vaapi",
  "nvenc",
  "qsv",
  "videotoolbox",
] as const;
export type VideoHwAccel = (typeof VIDEO_HW_ACCELS)[number];

export const VIDEO_SETTINGS_KEY = "video.playback.v1";

export const videoStreamInfoSchema = z.object({
  index: z.number().int().min(0),
  codec: z.string(),
  profile: z.string().nullable().default(null),
  width: z.number().int().positive().nullable().default(null),
  height: z.number().int().positive().nullable().default(null),
  fps: z.number().positive().nullable().default(null),
  pixelFormat: z.string().nullable().default(null),
  bitDepth: z.number().int().positive().nullable().default(null),
  colorTransfer: z.string().nullable().default(null),
  colorPrimaries: z.string().nullable().default(null),
  hdrFormat: z.enum(["none", "hdr10", "hlg", "dovi"]).default("none"),
  bitrateBps: z.number().int().nonnegative().nullable().default(null),
  isDefault: z.boolean().default(false),
});
export type VideoStreamInfo = z.infer<typeof videoStreamInfoSchema>;

export const audioStreamInfoSchema = z.object({
  index: z.number().int().min(0),
  codec: z.string(),
  channels: z.number().int().positive().nullable().default(null),
  channelLayout: z.string().nullable().default(null),
  sampleRateHz: z.number().int().positive().nullable().default(null),
  language: z.string().nullable().default(null),
  title: z.string().nullable().default(null),
  bitrateBps: z.number().int().nonnegative().nullable().default(null),
  isDefault: z.boolean().default(false),
});
export type AudioStreamInfo = z.infer<typeof audioStreamInfoSchema>;

export const subtitleStreamInfoSchema = z.object({
  index: z.number().int().min(0),
  codec: z.string(),
  language: z.string().nullable().default(null),
  title: z.string().nullable().default(null),
  isDefault: z.boolean().default(false),
  isForced: z.boolean().default(false),
  isTextBased: z.boolean().default(true),
});
export type SubtitleStreamInfo = z.infer<typeof subtitleStreamInfoSchema>;

export const videoChapterInfoSchema = z.object({
  id: z.number().int().min(0),
  startSeconds: z.number().min(0),
  endSeconds: z.number().min(0),
  title: z.string(),
});
export type VideoChapterInfo = z.infer<typeof videoChapterInfoSchema>;

export const videoTechnicalProfileSchema = z.object({
  container: z.string(),
  durationSeconds: z.number().nonnegative().nullable().default(null),
  sizeBytes: z.number().int().nonnegative().nullable().default(null),
  bitrateBps: z.number().int().nonnegative().nullable().default(null),
  videoStreams: z.array(videoStreamInfoSchema).default([]),
  audioStreams: z.array(audioStreamInfoSchema).default([]),
  subtitleStreams: z.array(subtitleStreamInfoSchema).default([]),
  chapters: z.array(videoChapterInfoSchema).default([]),
  hasHdr: z.boolean().default(false),
  hdrFormat: z.enum(["none", "hdr10", "hlg", "dovi"]).default("none"),
  probedBy: z.enum(["ffprobe", "header"]).default("header"),
  probedAt: z.string(),
});
export type VideoTechnicalProfile = z.infer<typeof videoTechnicalProfileSchema>;

export const videoClientCapabilitiesSchema = z.object({
  containers: z.array(z.string()).default(["mp4", "webm", "mov"]),
  videoCodecs: z.array(z.string()).default(["h264", "vp8", "vp9", "av1"]),
  audioCodecs: z
    .array(z.string())
    .default(["aac", "opus", "mp3", "flac", "vorbis"]),
  maxHeight: z.number().int().positive().optional(),
  supportsHdr: z.boolean().default(false),
  supportsHls: z.boolean().default(true),
  preferDirectPlay: z.boolean().default(true),
});
export type VideoClientCapabilities = z.infer<
  typeof videoClientCapabilitiesSchema
>;

export const videoTranscodeSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  hwAccel: z.enum(VIDEO_HW_ACCELS).default("none"),
  maxConcurrentSessions: z.number().int().min(1).max(32).default(4),
  maxConcurrentPerUser: z.number().int().min(1).max(8).default(2),
  defaultQuality: z.enum(VIDEO_QUALITY_PRESETS).default("original"),
  toneMapHdr: z.boolean().default(true),
  idleTimeoutSeconds: z.number().int().min(30).max(3600).default(180),
  tempQuotaBytes: z
    .number()
    .int()
    .min(128 * 1024 * 1024)
    .max(100 * 1024 ** 3)
    .default(4 * 1024 ** 3),
});
export type VideoTranscodeSettings = z.infer<
  typeof videoTranscodeSettingsSchema
>;

export const DEFAULT_VIDEO_TRANSCODE_SETTINGS: VideoTranscodeSettings =
  videoTranscodeSettingsSchema.parse({});

export const videoPlaybackPlanRequestSchema = z.object({
  fileId: z.string().uuid(),
  quality: z.enum(VIDEO_QUALITY_PRESETS).default("original"),
  audioStreamIndex: z.number().int().min(0).optional(),
  subtitleStreamIndex: z.number().int().min(0).nullable().optional(),
  startSeconds: z.number().min(0).default(0),
  startSession: z.boolean().default(false),
  capabilities: videoClientCapabilitiesSchema.optional(),
});
export type VideoPlaybackPlanRequest = z.infer<
  typeof videoPlaybackPlanRequestSchema
>;

export interface VideoPlaybackPlan {
  fileId: string;
  method: VideoPlaybackMethod;
  reason: string;
  directUrl: string;
  hlsPlaylistUrl: string | null;
  sessionId: string | null;
  quality: VideoQualityPreset;
  hwAccel: VideoHwAccel;
  audioStreamIndex: number | null;
  subtitleStreamIndex: number | null;
  embeddedSubtitleUrls: Array<{
    index: number;
    language: string | null;
    title: string | null;
    codec: string;
    isDefault: boolean;
    isForced: boolean;
    isTextBased: boolean;
    url: string | null;
  }>;
  profile: VideoTechnicalProfile;
  warnings: string[];
  ffmpegAvailable: boolean;
}

export interface VideoDiagnostics {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  ffmpegPath: string | null;
  ffprobePath: string | null;
  activeSessions: Array<{
    sessionId: string;
    fileId: string;
    method: VideoPlaybackMethod;
    quality: VideoQualityPreset;
    startedAt: string;
    lastAccessedAt: string;
  }>;
  settings: VideoTranscodeSettings;
}
