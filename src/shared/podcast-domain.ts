import { z } from "zod";

export const PODCAST_SHOW_TYPES = ["episodic", "serial"] as const;
export type PodcastShowType = (typeof PODCAST_SHOW_TYPES)[number];

export const PODCAST_EPISODE_TYPES = ["full", "trailer", "bonus"] as const;
export type PodcastEpisodeType = (typeof PODCAST_EPISODE_TYPES)[number];

export const PODCAST_MEDIA_STORAGE_KINDS = [
  "remote",
  "cached",
  "managed",
  "local",
] as const;
export type PodcastMediaStorageKind =
  (typeof PODCAST_MEDIA_STORAGE_KINDS)[number];

export const PODCAST_INBOX_STATUSES = [
  "new",
  "in_progress",
  "played",
  "archived",
] as const;
export type PodcastInboxStatus = (typeof PODCAST_INBOX_STATUSES)[number];

export const PODCAST_AUTO_DOWNLOAD_MODES = [
  "off",
  "latest_n",
  "all_new",
] as const;
export type PodcastAutoDownloadMode =
  (typeof PODCAST_AUTO_DOWNLOAD_MODES)[number];

export const PODCAST_FEED_AUTH_TYPES = ["none", "basic", "bearer"] as const;
export type PodcastFeedAuthType = (typeof PODCAST_FEED_AUTH_TYPES)[number];

export const PODCAST_LIVE_STATUSES = [
  "none",
  "pending",
  "live",
  "ended",
] as const;
export type PodcastLiveStatus = (typeof PODCAST_LIVE_STATUSES)[number];

export interface PodcastChapter {
  startTime: number;
  endTime?: number;
  title: string;
  img?: string;
  url?: string;
  toc?: boolean;
}

export interface PodcastTranscriptLink {
  url: string;
  type: string;
  language?: string;
  rel?: string;
}

export interface PodcastTranscriptCue {
  startSeconds: number;
  endSeconds?: number;
  speaker?: string;
  text: string;
}

export interface PodcastPerson {
  name: string;
  role?: string;
  group?: string;
  img?: string;
  href?: string;
}

export interface PodcastAlternateEnclosure {
  type: string;
  url: string;
  length?: number;
  bitrate?: number;
  title?: string;
  isDefault?: boolean;
}

export interface PodcastFundingLink {
  url: string;
  label: string;
}

export interface PodcastSoundbite {
  startTime: number;
  duration: number;
  title?: string;
}

export interface PodcastBookmarkPublic {
  id: string;
  episodeId: string;
  positionSeconds: number;
  title: string | null;
  note: string | null;
  createdAt: string;
}

export interface PodcastSubscriptionPreferences {
  autoDownloadMode: PodcastAutoDownloadMode;
  keepLatestCount: number;
  deleteAfterPlayed: boolean;
  notifyReleases?: boolean;
  autoQueue: boolean;
  playbackSpeedOverride: number | null;
  customSortOrder: "newest" | "oldest" | null;
}

export interface PodcastDiscoveryResult {
  source: "apple" | "podcastindex" | "local";
  title: string;
  author: string | null;
  feedUrl: string | null;
  artworkUrl: string | null;
  categories: string[];
  description?: string | null;
  localShowSlug?: string | null;
  subscribed?: boolean;
}

export const subscribePrivateOrPublicFeedSchema = z.object({
  feedUrl: z.string().url().max(2048),
  isPrivate: z.boolean().default(false),
  authType: z.enum(PODCAST_FEED_AUTH_TYPES).default("none"),
  authUsername: z.string().max(256).optional(),
  authSecret: z.string().max(2048).optional(),
  refreshIntervalMinutes: z.number().int().min(30).max(10080).optional(),
});

export const updateSubscriptionPreferencesSchema = z.object({
  autoDownloadMode: z.enum(PODCAST_AUTO_DOWNLOAD_MODES).optional(),
  keepLatestCount: z.number().int().min(0).max(100).optional(),
  deleteAfterPlayed: z.boolean().optional(),
  notifyReleases: z.boolean().optional(),
  autoQueue: z.boolean().optional(),
  playbackSpeedOverride: z.number().min(0.5).max(3).nullable().optional(),
  customSortOrder: z.enum(["newest", "oldest"]).nullable().optional(),
});

export const updateEpisodeUserStateSchema = z.object({
  inboxStatus: z.enum(PODCAST_INBOX_STATUSES).optional(),
  saved: z.boolean().optional(),
  markCompleted: z.boolean().optional(),
});

export const logPodcastListenSchema = z.object({
  actualListenedSeconds: z.number().int().min(0).max(86400),
  mediaPositionSeconds: z.number().int().min(0).max(86400).default(0),
  completed: z.boolean().default(false),
  source: z.enum(["web", "gpodder", "manual"]).default("web"),
  actionType: z.enum(["play", "complete", "rewind"]).default("play"),
  clientActionId: z.string().max(200).optional(),
  playedAt: z.string().datetime().optional(),
});

export const createPodcastBookmarkSchema = z.object({
  positionSeconds: z.number().int().min(0).max(864000),
  title: z.string().trim().max(200).optional(),
  note: z.string().trim().max(2000).optional(),
});

export const createLocalPodcastShowSchema = z.object({
  title: z.string().trim().min(1).max(300),
  author: z.string().trim().max(200).optional(),
  description: z.string().trim().max(5000).optional(),
  showType: z.enum(PODCAST_SHOW_TYPES).default("episodic"),
  categories: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
});

export const opmlImportSchema = z.object({
  content: z
    .string()
    .min(1)
    .max(2 * 1024 * 1024),
  importAsPrivate: z.boolean().default(false),
});

export const podcastQueueReorderSchema = z.object({
  episodeIds: z.array(z.string().uuid()).min(0).max(500),
});
