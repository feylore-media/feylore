import { z } from "zod";
import { slugStatusSchema } from "./media-identity.js";
import type {
  PodcastAlternateEnclosure,
  PodcastChapter,
  PodcastEpisodeType,
  PodcastFundingLink,
  PodcastInboxStatus,
  PodcastLiveStatus,
  PodcastMediaStorageKind,
  PodcastPerson,
  PodcastShowType,
  PodcastSoundbite,
  PodcastSubscriptionPreferences,
  PodcastTranscriptCue,
  PodcastTranscriptLink,
} from "./podcast-domain.js";

export const PODCAST_PREPARE_STATUSES = [
  "none",
  "pending",
  "ready",
  "failed",
] as const;

export type PodcastPrepareStatus = (typeof PODCAST_PREPARE_STATUSES)[number];

export const podcastImportSchema = z.object({
  targetLibraryId: z.uuid(),
  fileIds: z.array(z.uuid()).min(1).max(10),
});

export const subscribePodcastSchema = z.object({
  feedUrl: z.string().url(),
});

export const podcastListQuerySchema = z.object({
  q: z.string().optional(),
  view: z.enum(["subscribed", "new", "continue"]).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().min(1).max(100).default(50),
});

export type PodcastListQuery = z.infer<typeof podcastListQuerySchema>;

export const podcastEpisodeListQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().min(1).max(100).default(50),
  filter: z
    .enum([
      "all",
      "unplayed",
      "in_progress",
      "played",
      "saved",
      "downloaded",
      "archived",
    ])
    .optional(),
  sort: z.enum(["newest", "oldest"]).optional(),
});

export type PodcastEpisodeListQuery = z.infer<
  typeof podcastEpisodeListQuerySchema
>;

export interface PodcastShowListItem {
  local?: boolean;
  isPrivate?: boolean;
  isArchived?: boolean;
  id: string;
  slug: string;
  slugStatus: z.infer<typeof slugStatusSchema>;
  podcastGuid?: string | null;
  title: string;
  description?: string;
  author?: string;
  showType?: PodcastShowType;
  language?: string | null;
  explicit?: boolean;
  categories?: string[];
  coverFileId?: string;
  subscribed: boolean;
  favorite?: boolean;
  episodeCount?: number;
  unplayedCount?: number;
  latestEpisodeAt?: string;
  hasLiveEpisode?: boolean;
}

export interface PodcastFeedHealth {
  lastFetchedAt: string | null;
  lastError: string | null;
  lastHttpStatus: number | null;
  consecutiveFailures: number;
  nextFetchAt: string | null;
  refreshIntervalMinutes: number;
  authType: "none" | "basic" | "bearer";
  locked: boolean;
}

export interface PodcastShowDetail extends PodcastShowListItem {
  feedUrl?: string;
  websiteUrl?: string | null;
  funding?: PodcastFundingLink[];
  persons?: PodcastPerson[];
  feedHealth?: PodcastFeedHealth | null;
  subscriptionPreferences?: PodcastSubscriptionPreferences | null;
  recentEpisodes: PodcastEpisodeListItem[];
}

export interface PodcastEpisodeListItem {
  coverFileId?: string;
  id: string;
  showId?: string;
  showSlug?: string;
  showTitle?: string;
  slug: string;
  title: string;
  description?: string;
  publishedAt?: string;
  durationSeconds?: number;
  episodeNumber?: number;
  seasonNumber?: number;
  episodeType?: PodcastEpisodeType;
  mediaStorageKind?: PodcastMediaStorageKind;
  prepareStatus: PodcastPrepareStatus;
  representationId?: string;
  unavailable?: boolean;
  hasChapters?: boolean;
  hasTranscript?: boolean;
  liveStatus?: PodcastLiveStatus;
  inboxStatus?: PodcastInboxStatus;
  saved?: boolean;
  favorite?: boolean;
  positionSeconds?: number;
  playCount?: number;
}

export interface PodcastEpisodeDetail extends PodcastEpisodeListItem {
  showId: string;
  showSlug: string;
  showTitle: string;
  guid: string;
  prepareError?: string;
  enclosureUrl?: string | null;
  enclosureMime?: string | null;
  enclosureBytes?: number | null;
  chaptersUrl?: string | null;
  chapters?: PodcastChapter[];
  transcripts?: PodcastTranscriptLink[];
  transcriptCues?: PodcastTranscriptCue[];
  transcriptText?: string | null;
  persons?: PodcastPerson[];
  alternateEnclosures?: PodcastAlternateEnclosure[];
  funding?: PodcastFundingLink[];
  soundbites?: PodcastSoundbite[];
  liveStartAt?: string | null;
  liveEndAt?: string | null;
}

export interface PodcastPrepareResult {
  prepareStatus: PodcastPrepareStatus;
  representationId?: string;
  prepareError?: string;
}

export interface PodcastContinueListeningItem extends PodcastEpisodeListItem {
  showSlug: string;
  showTitle: string;
  positionSeconds?: number;
}
