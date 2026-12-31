import type { ContentVisibility, WorkSnapshot } from "@shared/consumption";
import type { CanonicalLocator } from "@shared/locator/index";

export type JournalProjectionKind =
  | "note"
  | "quote"
  | "highlight"
  | "annotation"
  | "bookmark"
  | "rating"
  | "review";

export interface JournalProjectionItem {
  id: string;
  kind: JournalProjectionKind;
  userId: string;
  workType: string | null;
  workId: string | null;
  title: string | null;
  content: string | null;
  note: string | null;
  locator: Record<string, unknown> | null;
  visibility: ContentVisibility;
  federateEnabled: boolean;
  spoilerProtected: boolean;
  sourceType: string;
  representationId: string | null;
  occurrenceId: string | null;
  isEquivalentWork: boolean;
  workSnapshot?: WorkSnapshot | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConsumptionSessionItem {
  session: {
    id: string;
    userId: string;
    mediaType: string;
    workType: string;
    workId: string;
    occurrenceId: string | null;
    manifestationId: string | null;
    representationId: string | null;
    editionId: string | null;
    status: string;
    startedAt: string;
    endedAt: string | null;
    elapsedSeconds: number | null;
    activeDurationSeconds: number | null;
    contentDurationConsumedSeconds: number | null;
    uniqueContentSeconds: number | null;
    intervalPrecision: string;
    startingLocatorJson: Record<string, unknown> | null;
    endingLocatorJson: Record<string, unknown> | null;
    startingProgress: number | null;
    endingProgress: number | null;
    progressDelta: number | null;
    completedDuringSession: boolean;
    sourceType: string;
    sourceApp: string | null;
    deviceId: string | null;
    clientId: string | null;
    provenance: string;
    notes: string | null;
    visibility: ContentVisibility;
    dismissedAt: string | null;
    dismissedReason: string | null;
    workSnapshotJson: WorkSnapshot | null;
  };
  intervals: Array<{
    id: string;
    startedAt: string;
    endedAt: string;
    activeSeconds: number;
    playbackSpeed: number;
    contentSeconds: number;
    intervalKind: string;
  }>;
}

export interface OverlapSafeDurationSummary {
  rawActiveSeconds: number;
  overlapSafeActiveSeconds: number;
  minTotalActiveSeconds: number;
  maxTotalActiveSeconds: number;
  hasUncertainOverlap: boolean;
  unknownDurationSessionCount: number;
}

export interface SessionSummaryResponse {
  year: number;
  month: number;
  timezone: string;
  dailyHeatmap: Array<{
    date: string;
    activeSeconds: number;
    sessionCount: number;
    completedCount: number;
  }>;
  monthSummary: {
    month: number;
    totalActiveSeconds: number;
    activeDays: number;
    uniqueWorks: number;
    completedCount: number;
    journalEntriesCount: number;
    longestDayDate: string | null;
    longestDaySeconds: number;
    byMediaType: Record<string, number>;
    bySourceApp: Record<string, number>;
  };
}

export interface JournalPreferences {
  timezone: string;
  sessionRecordingEnabled: boolean;
  defaultVisibility: {
    note: ContentVisibility;
    bookmark: ContentVisibility;
    highlight: ContentVisibility;
    annotation: ContentVisibility;
    quote: ContentVisibility;
    rating: ContentVisibility;
    review: ContentVisibility;
    history: ContentVisibility;
  };
}

export interface JournalComposerContext {
  workType?: string | null;
  workId?: string | null;
  workTitle?: string | null;
  editionLabel?: string | null;
  representationId?: string | null;
  occurrenceId?: string | null;
  locator?: CanonicalLocator | null;
  locatorSummary?: string | null;
}

export function formatDurationShort(
  totalSeconds: number | null | undefined,
): string {
  if (totalSeconds == null || totalSeconds < 0) return "Unknown";
  const mins = Math.round(totalSeconds / 60);
  if (mins < 1) return `${Math.max(0, Math.round(totalSeconds))}s`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function formatClockTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function formatPercentRange(
  start: number | null | undefined,
  end: number | null | undefined,
): string {
  const fmt = (v: number) => `${Math.round(v <= 1 ? v * 100 : v)}%`;
  if (start != null && end != null) {
    if (Math.round(start * 100) === Math.round(end * 100)) {
      return `At ${fmt(end)}`;
    }
    return `${fmt(start)} to ${fmt(end)}`;
  }
  if (end != null) return `At ${fmt(end)}`;
  if (start != null) return `From ${fmt(start)}`;
  return "Progress recorded";
}

export function formatMediaLabel(mediaType: string): string {
  switch (mediaType) {
    case "books":
    case "book":
      return "Book";
    case "audiobooks":
    case "audiobook":
      return "Audiobook";
    case "comics":
    case "comic":
      return "Comic";
    case "movies":
    case "movie":
      return "Movie";
    case "tv":
    case "tv_episode":
    case "show":
      return "TV";
    case "music":
    case "album":
    case "track":
      return "Music";
    case "podcasts":
    case "podcast":
    case "podcast_episode":
      return "Podcast";
    case "live_tv":
      return "Live TV";
    default:
      return mediaType;
  }
}

export function formatSourceLabel(
  sourceType: string,
  sourceApp?: string | null,
): string {
  const raw = sourceApp || sourceType;
  switch (raw) {
    case "feylore":
    case "feylore_web":
    case "feylore_reader":
    case "web":
      return "Web";
    case "kosync":
    case "koreader":
      return "KOReader";
    case "opds":
    case "opds_progression":
      return "OPDS";
    case "gpodder":
      return "gPodder";
    case "trakt":
      return "Trakt";
    case "manual":
      return "By hand";
    case "goodreads":
      return "Goodreads";
    case "letterboxd":
      return "Letterboxd";
    default:
      return raw;
  }
}
