import { z } from "zod";

export const PRESENCE_KINDS = ["reading", "listening", "watching"] as const;
export type PresenceKind = (typeof PRESENCE_KINDS)[number];

export const PRESENCE_SOURCES = [
  "feylore-reader",
  "feylore-player",
  "integration",
] as const;
export type PresenceSource = (typeof PRESENCE_SOURCES)[number];

export const PRESENCE_VISIBILITY = ["private", "friends", "public"] as const;
export type PresenceVisibility = (typeof PRESENCE_VISIBILITY)[number];

export const PRESENCE_AVAILABILITY_MODES = [
  "auto",
  "online",
  "idle",
  "dnd",
  "invisible",
] as const;
export type PresenceAvailabilityMode =
  (typeof PRESENCE_AVAILABILITY_MODES)[number];

export const PRESENCE_EFFECTIVE_AVAILABILITY = [
  "online",
  "idle",
  "dnd",
  "offline",
] as const;
export type EffectiveAvailability =
  (typeof PRESENCE_EFFECTIVE_AVAILABILITY)[number];

export const presenceMetadataSchema = z
  .object({
    progressPercent: z.number().min(0).max(100).optional(),
    chapterTitle: z.string().max(300).optional(),
    locator: z.record(z.string(), z.unknown()).optional(),
    remainingSeconds: z.number().min(0).optional(),
    episodeWorkId: z.string().min(1).optional(),
    paused: z.boolean().optional(),
  })
  .passthrough();

export type PresenceMetadata = z.infer<typeof presenceMetadataSchema>;

export const presenceStartSchema = z.object({
  kind: z.enum(PRESENCE_KINDS),
  workType: z.string().min(1).max(64),
  workId: z.string().min(1).max(64),
  expressionId: z.string().uuid().optional(),
  manifestationId: z.string().uuid().optional(),
  representationId: z.string().uuid().optional(),
  source: z.enum(PRESENCE_SOURCES),
  sourceInstance: z.string().max(256).optional(),
  metadata: presenceMetadataSchema.optional(),
});

export type PresenceStartInput = z.infer<typeof presenceStartSchema>;

export const presenceTouchSchema = z.object({
  sessionId: z.string().uuid(),
  metadata: presenceMetadataSchema.optional(),
});

export const presenceHeartbeatSchema = z.object({
  sessionId: z.string().uuid(),
  metadata: presenceMetadataSchema.optional(),
});

export const presenceEndSchema = z.object({
  sessionId: z.string().uuid(),
});

export const presenceSessionSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(PRESENCE_KINDS),
  workType: z.string(),
  workId: z.string(),
  expressionId: z.string().nullable().optional(),
  manifestationId: z.string().nullable().optional(),
  representationId: z.string().nullable().optional(),
  source: z.enum(PRESENCE_SOURCES),
  sourceInstance: z.string().nullable().optional(),
  startedAt: z.string(),
  lastEngagedAt: z.string(),
  lastHeartbeatAt: z.string().nullable().optional(),
  expiresAt: z.string().nullable().optional(),
  endedAt: z.string().nullable().optional(),
  metadata: presenceMetadataSchema.optional(),
});

export type PresenceSession = z.infer<typeof presenceSessionSchema>;

/** Resolved display presence. Work title/cover resolved server-side from library. */
export const presenceViewSchema = z.object({
  kind: z.enum(PRESENCE_KINDS),
  sessionId: z.string().uuid(),
  workType: z.string(),
  workId: z.string(),
  title: z.string(),
  subtitle: z.string().nullable().optional(),
  href: z.string().nullable().optional(),
  coverUrl: z.string().nullable().optional(),
  /** "live" while reader open / media playing; "recent" for aged reading. */
  liveness: z.enum(["live", "recent"]),
  paused: z.boolean().optional(),
  lastEngagedAt: z.string(),
  metadata: presenceMetadataSchema.optional(),
});

export type PresenceView = z.infer<typeof presenceViewSchema>;

export const presenceCustomStatusSchema = z.object({
  text: z.string().max(120),
  emoji: z.string().max(16).nullable().optional(),
  expiresAt: z.string().nullable().optional(),
});

export type PresenceCustomStatus = z.infer<typeof presenceCustomStatusSchema>;

export const presenceStatusUpdateSchema = z.object({
  availabilityMode: z.enum(PRESENCE_AVAILABILITY_MODES).optional(),
  customStatus: z
    .object({
      text: z.string().trim().min(1).max(120),
      emoji: z.string().trim().max(16).nullable().optional(),
      expiresInMinutes: z
        .number()
        .int()
        .min(1)
        .max(10080)
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
});

export type PresenceStatusUpdateInput = z.infer<
  typeof presenceStatusUpdateSchema
>;

export const presenceSnapshotSchema = z.object({
  username: z.string(),
  availability: z.enum(PRESENCE_EFFECTIVE_AVAILABILITY),
  availabilityMode: z.enum(PRESENCE_AVAILABILITY_MODES).optional(),
  customStatus: presenceCustomStatusSchema.nullable(),
  primary: presenceViewSchema.nullable(),
  activities: z.array(presenceViewSchema),
});

export type PresenceSnapshot = z.infer<typeof presenceSnapshotSchema>;

export const presencePolicySchema = z.object({
  enabled: z.boolean(),
  readingRecencyHours: z
    .number()
    .min(1)
    .max(24 * 30),
  readingDisconnectMinutes: z.number().min(1).max(30).optional(),
  readingActiveLeaseMinutes: z.number().min(1).max(120).optional(),
  playbackDisconnectMinutes: z.number().min(1).max(60),
  pausedPlaybackGraceMinutes: z.number().min(1).max(120),
  idleThresholdMinutes: z.number().min(1).max(60).optional(),
});

export type PresencePolicy = z.infer<typeof presencePolicySchema> & {
  readingDisconnectMinutes: number;
  idleThresholdMinutes: number;
};

export const DEFAULT_PRESENCE_POLICY: PresencePolicy = {
  enabled: true,
  readingRecencyHours: 48,
  readingDisconnectMinutes: 3,
  playbackDisconnectMinutes: 2,
  pausedPlaybackGraceMinutes: 5,
  idleThresholdMinutes: 5,
};

export const presencePolicyUpdateSchema = presencePolicySchema.partial();

export const presencePreferencesSchema = z.object({
  enabled: z.boolean(),
  visibility: z.enum(PRESENCE_VISIBILITY),
  readerEnabled: z.boolean(),
  playerEnabled: z.boolean(),
  clubEnabled: z.boolean().optional(),
  showMediaTitle: z.boolean().optional(),
  showArtwork: z.boolean().optional(),
  showProgress: z.boolean().optional(),
  showChapterDetail: z.boolean().optional(),
  externalBroadcastEnabled: z.boolean().optional(),
});

export type PresencePreferences = z.infer<typeof presencePreferencesSchema> & {
  clubEnabled: boolean;
  showMediaTitle: boolean;
  showArtwork: boolean;
  showProgress: boolean;
  showChapterDetail: boolean;
  externalBroadcastEnabled: boolean;
};

export const DEFAULT_PRESENCE_PREFERENCES: PresencePreferences = {
  enabled: true,
  visibility: "private",
  readerEnabled: true,
  playerEnabled: true,
  clubEnabled: true,
  showMediaTitle: true,
  showArtwork: true,
  showProgress: true,
  showChapterDetail: true,
  externalBroadcastEnabled: false,
};

export const presencePreferencesUpdateSchema =
  presencePreferencesSchema.partial();

/** Transport-independent realtime presence event contract. */
export type PresenceRealtimeEvent =
  | {
      type: "presence.snapshot";
      username: string;
      snapshot: PresenceSnapshot;
    }
  | {
      type: "presence.updated";
      username: string;
      snapshot: PresenceSnapshot;
    }
  | {
      type: "presence.removed";
      username: string;
      reason:
        | "ended"
        | "expired"
        | "privacy"
        | "access_revoked"
        | "module_disabled"
        | "invisible"
        | "session_revoked";
    };

/**
 * Redacted outbound snapshot contract for V2 adapters (Discord Rich Presence,
 * federated presence). Never includes internal file URLs, session IDs, or private works.
 */
export interface SanitizedPresenceSnapshot {
  userId: string;
  availability: EffectiveAvailability;
  customStatus: PresenceCustomStatus | null;
  primary: {
    kind: PresenceKind;
    workType: string;
    title: string;
    subtitle: string | null;
    liveness: "live" | "recent";
    paused: boolean;
    progressPercent?: number;
    remainingSeconds?: number;
  } | null;
}

export interface PresenceOutboundAdapter {
  readonly key: string;
  publish(snapshot: SanitizedPresenceSnapshot): Promise<void>;
  clear(userId: string): Promise<void>;
}
