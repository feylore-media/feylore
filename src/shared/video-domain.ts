import { z } from "zod";

export const VIDEO_EDITION_KINDS = [
  "theatrical",
  "directors_cut",
  "extended",
  "unrated",
  "special",
  "imax",
  "black_and_white",
  "alternate",
  "custom",
] as const;

export type VideoEditionKind = (typeof VIDEO_EDITION_KINDS)[number];

export const VIDEO_EXTRA_KINDS = [
  "trailer",
  "teaser",
  "deleted_scene",
  "behind_the_scenes",
  "featurette",
  "commentary",
  "interview",
  "bloopers",
  "short",
  "other",
] as const;

export type VideoExtraKind = (typeof VIDEO_EXTRA_KINDS)[number];

export const VIDEO_MARKER_TYPES = [
  "intro",
  "recap",
  "credits",
  "post_credits",
  "chapter",
] as const;

export type VideoMarkerType = (typeof VIDEO_MARKER_TYPES)[number];

export const PLANNED_INTENTS = ["planned", "acquisition_wishlist"] as const;
export type PlannedIntent = (typeof PLANNED_INTENTS)[number];

export const VIDEO_PHYSICAL_FORMATS = [
  "4k_uhd",
  "blu_ray",
  "dvd",
  "steelbook",
  "box_set",
  "laserdisc",
  "vhs",
  "other",
] as const;

export type VideoPhysicalFormat = (typeof VIDEO_PHYSICAL_FORMATS)[number];

export const createVideoEditionSchema = z.object({
  editionKind: z.enum(VIDEO_EDITION_KINDS).default("theatrical"),
  title: z.string().trim().min(1).max(200),
  runtimeSeconds: z.number().int().min(1).nullable().optional(),
  releaseYear: z.number().int().min(1888).max(2100).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  isDefault: z.boolean().optional(),
  sortOrder: z.number().int().min(0).optional(),
});

export const updateVideoEditionSchema = createVideoEditionSchema.partial();

export const createVideoExtraSchema = z.object({
  editionId: z.string().uuid().nullable().optional(),
  extraKind: z.enum(VIDEO_EXTRA_KINDS).default("featurette"),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(2000).nullable().optional(),
  runtimeSeconds: z.number().int().min(1).nullable().optional(),
  fileId: z.string().uuid().nullable().optional(),
  externalUrl: z.string().url().max(1000).nullable().optional(),
  sortOrder: z.number().int().min(0).optional(),
});

export const createVideoPhysicalCopySchema = z.object({
  format: z.enum(VIDEO_PHYSICAL_FORMATS).default("blu_ray"),
  edition: z.string().trim().max(200).nullable().optional(),
  location: z.string().trim().max(200).nullable().optional(),
  condition: z.string().trim().max(100).nullable().optional(),
  regionCode: z.string().trim().max(32).nullable().optional(),
  upcEan: z.string().trim().max(64).nullable().optional(),
  boxSetTitle: z.string().trim().max(200).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
});

export const upsertTvEpisodeOrderSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9][a-z0-9-_]*$/),
  name: z.string().trim().min(1).max(160),
  orderKind: z.string().trim().min(1).max(60).default("custom"),
  provider: z.string().trim().max(60).nullable().optional(),
  externalOrderId: z.string().trim().max(120).nullable().optional(),
  description: z.string().max(1000).nullable().optional(),
  isDefault: z.boolean().optional(),
  entries: z
    .array(
      z.object({
        episodeId: z.string().min(1).max(6),
        groupNumber: z.number().int().min(0).default(1),
        groupTitle: z.string().trim().max(200).nullable().optional(),
        position: z.number().int().min(1),
        absolutePosition: z.number().int().min(1).nullable().optional(),
      }),
    )
    .default([]),
});

export const upsertPlannedItemSchema = z.object({
  intent: z.enum(PLANNED_INTENTS).default("planned"),
  priority: z.number().int().min(1).max(5).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

export const logWatchOccurrenceSchema = z.object({
  editionId: z.string().uuid().nullable().optional(),
  watchedAt: z.string().datetime().optional(),
  isRewatch: z.boolean().optional(),
  source: z.enum(["playback", "manual", "import", "sync"]).default("manual"),
  notes: z.string().max(2000).nullable().optional(),
  markCompleted: z.boolean().default(true),
});

export const bulkMarkWatchedSchema = z.object({
  watchedAt: z.string().datetime().optional(),
  unwatched: z.boolean().default(false),
  notes: z.string().max(1000).nullable().optional(),
});

export const createVideoMarkerSchema = z
  .object({
    representationId: z.string().uuid().nullable().optional(),
    markerType: z.enum(VIDEO_MARKER_TYPES),
    label: z.string().trim().max(160).nullable().optional(),
    startSeconds: z.number().min(0),
    endSeconds: z.number().positive(),
    source: z
      .enum(["manual", "chapter", "provider", "detected"])
      .default("manual"),
  })
  .refine((v) => v.endSeconds > v.startSeconds, {
    message: "endSeconds must be greater than startSeconds",
  });

export interface VideoEditionPublic {
  id: string;
  workType: "movie" | "tv_episode";
  workId: string;
  expressionId: string;
  editionKind: string;
  title: string;
  runtimeSeconds: number | null;
  releaseYear: number | null;
  notes: string | null;
  isDefault: boolean;
  sortOrder: number;
  representationCount: number;
  createdAt: string;
}

export interface VideoExtraPublic {
  id: string;
  workType: "movie" | "show" | "tv_season" | "tv_episode";
  workId: string;
  editionId: string | null;
  extraKind: string;
  title: string;
  description: string | null;
  runtimeSeconds: number | null;
  fileId: string | null;
  externalUrl: string | null;
  sortOrder: number;
  createdAt: string;
}

export interface VideoPhysicalCopyPublic {
  id: string;
  holdingId: string;
  format: string | null;
  edition: string | null;
  location: string | null;
  condition: string | null;
  regionCode: string | null;
  upcEan: string | null;
  boxSetTitle: string | null;
  notes: string | null;
  createdAt: string;
}

export interface TvEpisodeOrderPublic {
  id: string;
  showId: string;
  slug: string;
  name: string;
  orderKind: string;
  provider: string | null;
  externalOrderId: string | null;
  description: string | null;
  isDefault: boolean;
  entryCount: number;
}

export interface TvEpisodeOrderEntryPublic {
  episodeId: string;
  groupNumber: number;
  groupTitle: string | null;
  position: number;
  absolutePosition: number | null;
  episodeTitle: string;
  originalSeasonNumber: number;
  originalEpisodeNumber: number;
  airDate: string | null;
  runtimeSeconds: number | null;
  episodeType: string;
}

export interface PlannedItemPublic {
  id: string;
  subjectType: string;
  subjectId: string;
  intent: PlannedIntent;
  priority: number | null;
  notes: string | null;
  addedAt: string;
}

export interface WatchOccurrencePublic {
  id: string;
  subjectType: "movie" | "tv_episode";
  subjectId: string;
  editionId: string | null;
  watchedAt: string;
  isRewatch: boolean;
  source: string;
  notes: string | null;
}

export interface VideoMarkerPublic {
  id: string;
  subjectType: "movie" | "tv_episode";
  subjectId: string;
  representationId: string | null;
  markerType: VideoMarkerType;
  label: string | null;
  startSeconds: number;
  endSeconds: number;
  source: string;
}
