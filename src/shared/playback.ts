import { z } from "zod";
import { SUBJECT_TYPES, type SubjectRef } from "./subject.js";

export const PLAYBACK_MEDIA_KINDS = ["audio", "video"] as const;
export type PlaybackMediaKind = (typeof PLAYBACK_MEDIA_KINDS)[number];

export const subjectRefSchema = z.object({
  type: z.enum(SUBJECT_TYPES),
  id: z.string().min(1),
}) satisfies z.ZodType<SubjectRef>;

export const PLAYBACK_STATUSES = [
  "idle",
  "loading",
  "playing",
  "paused",
  "ended",
  "error",
] as const;
export type PlaybackStatus = (typeof PLAYBACK_STATUSES)[number];

/** Temporal position stored in user_progress for listening/watching. */
export const playbackLocatorSchema = z.object({
  kind: z.literal("playback"),
  positionSeconds: z.number().min(0),
  durationSeconds: z.number().min(0).optional(),
  trackIndex: z.number().int().min(0).optional(),
  chapterId: z.string().optional(),
  completed: z.boolean().optional(),
});

export type PlaybackLocator = z.infer<typeof playbackLocatorSchema>;

export const PLAYBACK_COMPLETION_THRESHOLD = 0.97;

export function isPlaybackComplete(
  positionSeconds: number,
  durationSeconds?: number | null,
): boolean {
  if (!durationSeconds || durationSeconds <= 0) return false;
  return positionSeconds / durationSeconds >= PLAYBACK_COMPLETION_THRESHOLD;
}

/** Resume position; returns 0 when item was completed. */
export function resolvePlaybackResumePosition(
  locator: PlaybackLocator | null | undefined,
): number {
  if (!locator) return 0;
  if (locator.completed) return 0;
  if (
    locator.durationSeconds &&
    isPlaybackComplete(locator.positionSeconds, locator.durationSeconds)
  ) {
    return 0;
  }
  return locator.positionSeconds;
}

export const playbackChapterSchema = z.object({
  title: z.string(),
  startSeconds: z.number().finite().min(0),
  endSeconds: z.number().finite().min(0).optional(),
});
export const playbackChaptersSchema = z.array(playbackChapterSchema).max(10000);
export const replayGainSchema = z.object({
  trackGainDb: z.number().finite().min(-40).max(40).optional(),
  trackPeak: z.number().finite().positive().max(4).optional(),
  albumGainDb: z.number().finite().min(-40).max(40).optional(),
  albumPeak: z.number().finite().positive().max(4).optional(),
});

export type ReplayGainData = z.infer<typeof replayGainSchema>;
export type ReplayGainMode = "off" | "track" | "album";

/**
 * Computes linear gain multiplier (0..2) from ReplayGain dB + preamp with
 * peak clipping prevention (`linear * peak <= 1.0`).
 */
export function computeReplayGainLinear(
  rg: ReplayGainData | null | undefined,
  mode: ReplayGainMode,
  preampDb = 0,
): number {
  if (mode === "off" || !rg) return 1;
  const gainDb =
    mode === "album"
      ? (rg.albumGainDb ?? rg.trackGainDb)
      : (rg.trackGainDb ?? rg.albumGainDb);
  if (typeof gainDb !== "number" || !Number.isFinite(gainDb)) return 1;
  const peak =
    mode === "album"
      ? (rg.albumPeak ?? rg.trackPeak)
      : (rg.trackPeak ?? rg.albumPeak);
  let linear = Math.pow(10, (gainDb + preampDb) / 20);
  if (typeof peak === "number" && Number.isFinite(peak) && peak > 0) {
    linear = Math.min(linear, 1 / peak);
  }
  return Math.max(0.05, Math.min(2, linear));
}

export const playbackSourceSchema = z.object({
  fileId: z.string().min(1),
  url: z.union([z.string().startsWith("/api/v1/"), z.string().url()]),
  mimeType: z.string().optional(),
  durationSeconds: z.number().min(0).optional(),
  chapters: playbackChaptersSchema.optional(),
  replaygain: replayGainSchema.optional(),
});

export type PlaybackSource = z.infer<typeof playbackSourceSchema>;

export const PLAYBACK_SESSION_MODES = ["ephemeral", "persistent"] as const;
export type PlaybackSessionMode = (typeof PLAYBACK_SESSION_MODES)[number];

export const playbackArtworkPath =
  /^\/api\/v1\/files\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\/content$/i;

export const playbackManifestSchema = z.object({
  subject: subjectRefSchema,
  representationId: z.string().uuid(),
  title: z.string(),
  subtitle: z.string().optional(),
  creators: z.array(z.string()).max(100).optional(),
  narrators: z.array(z.string()).max(100).optional(),
  artworkUrl: z
    .union([z.string().url(), z.string().regex(playbackArtworkPath)])
    .optional(),
  mediaKind: z.enum(PLAYBACK_MEDIA_KINDS),
  sources: z.array(playbackSourceSchema).min(1),
  companions: z
    .array(
      z.object({
        fileId: z.string().uuid(),
        role: z.enum(["subtitle", "artwork", "metadata"]),
        url: z.string().startsWith("/api/v1/"),
        mimeType: z.string().optional(),
      }),
    )
    .max(128)
    .optional(),
  sessionMode: z.enum(PLAYBACK_SESSION_MODES).default("ephemeral"),
});

export type PlaybackManifest = z.infer<typeof playbackManifestSchema>;

/** Client queue item — extends manifest with a client-generated queue id. */
export const playbackItemSchema = playbackManifestSchema.extend({
  id: z.string().min(1),
});

export type PlaybackItem = z.infer<typeof playbackItemSchema>;

export const playbackProgressQuerySchema = z.object({
  subjectType: z.string().min(1),
  subjectId: z.string().min(1),
});

export const playbackProgressUpdateSchema = z.object({
  reconcile: z
    .object({
      downloadId: z.string().uuid(),
      expectedRevision: z
        .string()
        .regex(/^[a-f0-9]{32}$/)
        .nullable(),
    })
    .optional(),
  subjectType: z.string().min(1),
  subjectId: z.string().min(1),
  locator: playbackLocatorSchema,
  representationId: z.string().uuid().optional(),
});

export type PlaybackProgressUpdate = z.infer<
  typeof playbackProgressUpdateSchema
>;

export const playbackHistoryQuerySchema = z.object({
  limit: z.coerce.number().min(1).max(100).default(50),
  cursor: z.string().optional(),
});

export const PLAYBACK_HISTORY_EVENT_TYPES = {
  LISTENING_STARTED: "listening_started",
  LISTENING_PROGRESS_UPDATED: "listening_progress_updated",
  LISTENING_FINISHED: "listening_finished",
} as const;

export type PlaybackHistoryEventType =
  (typeof PLAYBACK_HISTORY_EVENT_TYPES)[keyof typeof PLAYBACK_HISTORY_EVENT_TYPES];

export const playbackRecentQuery = z.object({
  domain: z.enum(["audiobooks", "podcasts", "music", "movies", "tv"]),
  offset: z.coerce.number().int().min(0).max(1000000).default(0),
});
export type PlaybackDomain = z.infer<typeof playbackRecentQuery>["domain"];
export interface RecentPlayback {
  title: string;
  subtitle: string | null;
  representationId: string;
  updatedAt: string;
  locator: PlaybackLocator;
}
