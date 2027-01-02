export const STATS_MEDIA_TYPES = [
  "books",
  "comics",
  "audiobooks",
  "podcasts",
  "music",
  "movies",
  "tv",
  "live_tv",
  "ttrpg",
] as const;

export type StatsMediaType = (typeof STATS_MEDIA_TYPES)[number];

export const STATS_FACT_KINDS = [
  "completed",
  "rated",
  "progress",
  "session",
  "play",
  "page_read",
] as const;

export type StatsFactKind = (typeof STATS_FACT_KINDS)[number];

export type StatsFactUnit = "count" | "stars" | "seconds" | "pages" | "plays";

export interface StatsRange {
  from: string | null;
  to: string | null;
  label: string;
}

export const STATS_RATING_SCALES = [5, 10] as const;
export type StatsRatingScale = (typeof STATS_RATING_SCALES)[number];

export interface StatsDomainCount {
  mediaType: StatsMediaType;
  count: number;
  uniqueCount?: number;
}

export interface StatsTimeSeriesTick {
  key: string;
  label: string;
}

export interface StatsTimeSeriesBucket {
  key: string;
  completed: number;
  sessions: number;
  plays: number;
  readingSeconds: number;
}

export interface StatsRating {
  bucketSize: StatsRatingScale;
  avg: number | null;
  count: number;
  distribution: { value: number; count: number }[];
}

export interface StatsGenre {
  name: string;
  count: number;
  share: number;
}

export interface StatsCreator {
  role: string;
  name: string;
  peopleId: string | null;
  count: number;
}

export interface StatsReleaseYear {
  year: number;
  count: number;
}

export interface StatsDuration {
  completedCount: number;
  avgSeconds: number | null;
  totalSeconds: number | null;
}

export interface StatsHighlight {
  subjectType: string;
  subjectId: string;
  title: string;
  subtitle?: string | null;
  href?: string | null;
  rating: number;
  ratingScale: StatsRatingScale;
  coverFileId?: string | null;
}

export interface StatsHeatDay {
  day: string;
  count: number;
}

export interface StatsFilterParams {
  shelfId?: string | null;
  universeId?: string | null;
  genre?: string | null;
  mood?: string | null;
  theme?: string | null;
  country?: string | null;
  creator?: string | null;
  format?: string | null;
  consumptionKind?: "all" | "original" | "repeat";
}

export interface StatsDomainStreak {
  mediaType: StatsMediaType;
  currentStreak: number;
  longestStreak: number;
}

export interface StatsStreakSummary {
  currentOverallStreak: number;
  longestStreakInRange: number;
  domainStreaks: StatsDomainStreak[];
}

export interface StatsTimeOfDayCell {
  dayOfWeek: number; // 0 = Sun .. 6 = Sat
  hourBlock: number; // 0, 4, 8, 12, 16, 20
  count: number;
  seconds: number;
}

export interface StatsFormatSlice {
  format: string;
  count: number;
}

export interface StatsRepeatSummary {
  originalCount: number;
  repeatCount: number;
}

export interface StatsTaxonomyItem {
  name: string;
  count: number;
  code?: string;
}

export interface StatsInsight {
  id: string;
  text: string;
  tone: "neutral" | "positive" | "discovery";
}

export interface StatsCawpileDimension {
  key: string;
  name: string;
  avgScore: number;
  count: number;
}

export interface StatsExperienceAttributeSummary {
  key: string;
  label: string;
  avgValue: number;
  scaleMax: number | null;
  count: number;
}

export interface StatsDomainDetails {
  pagesRead: number | null;
  contentDurationSeconds: number | null;
  avgPlaybackSpeed: number | null;
  liveTvSeconds: number | null;
  formats: StatsFormatSlice[];
  countries: StatsTaxonomyItem[];
  moods: StatsTaxonomyItem[];
  themes: StatsTaxonomyItem[];
}

export interface StatsDrilldownWork {
  subjectType: string;
  subjectId: string;
  title: string;
  subtitle: string | null;
  href: string | null;
  coverFileId: string | null;
  occurredAt: string;
  rating: number | null;
  isRepeat: boolean;
}

export interface StatsDrilldownResponse {
  total: number;
  items: StatsDrilldownWork[];
}

export interface StatsCollectionOverview {
  totalWorks: number;
  byDomain: Array<{
    mediaType: StatsMediaType;
    ownedCount: number;
    unconsumedCount: number;
  }>;
}

export interface StatsRecapResponse {
  range: StatsRange;
  totalCompleted: number;
  activeDays: number;
  readingSeconds: number;
  previousPeriod: {
    totalCompleted: number;
    activeDays: number;
    readingSeconds: number;
  } | null;
  mosaic: StatsHighlight[];
  topGenres: StatsGenre[];
  topCreators: StatsCreator[];
  streaks: StatsStreakSummary;
  completedChallenges: Array<{ id: string; title: string }>;
  earnedAchievements: Array<{
    id: string;
    name: string;
    tier: number;
    earnedAt: string;
  }>;
  insights: StatsInsight[];
}

export interface StatsExtendedMetrics {
  hourlyActivity: Array<{ hour: number; count: number; seconds: number }>;
  weekdayActivity: Array<{
    dayIndex: number;
    label: string;
    count: number;
    seconds: number;
  }>;
  sessionDurationBins: Array<{ key: string; label: string; count: number }>;
  daysToFinishBins: Array<{ key: string; label: string; count: number }>;
  lengthBins: Array<{ key: string; label: string; count: number }>;
  scatterRatingVsLength: Array<{
    key: string;
    label: string;
    x: number;
    y: number;
  }>;
  ratingsByGenre: Array<{ name: string; avgScore: number; count: number }>;
  ratingsByDecade: Array<{ decade: string; avgScore: number; count: number }>;
  ratingsByCreator: Array<{ name: string; avgScore: number; count: number }>;
  ratingTrends: Array<{
    key: string;
    label: string;
    avgScore: number;
    count: number;
  }>;
  narrators: Array<{ name: string; count: number; avgRating: number | null }>;
  publishers: Array<{ name: string; count: number }>;
  languages: Array<{ name: string; count: number }>;
  fictionVsNonfiction: { fiction: number; nonfiction: number } | null;
  playbackSpeedBins: Array<{ key: string; label: string; count: number }>;
  readingSpeedPagesPerHour: number | null;
  concurrentOverlap: {
    uniqueElapsedSeconds: number;
    summedDomainSeconds: number;
  } | null;
  discoveries: Array<{
    key: string;
    dateLabel: string;
    title: string;
    subtitle?: string;
    kind: string;
  }>;
  records: Array<{
    key: string;
    label: string;
    value: string;
    detail?: string;
    href?: string;
  }>;
  dnaTraits: {
    sampleSize: number;
    traits: Array<{
      key: string;
      label: string;
      valueLabel: string;
      scorePct: number;
      formulaNote: string;
    }>;
  };
  trajectories: Array<{
    key: string;
    progressLabel: string;
    sentimentScore: number;
    note?: string | null;
    kind: "high" | "low" | "neutral";
  }>;
  favorites: Array<{
    subjectType: string;
    subjectId: string;
    title: string;
    coverFileId?: string | null;
    href?: string | null;
  }>;
  goalsSummary: Array<{
    id: string;
    title: string;
    current: number;
    target: number;
  }>;
  challengesSummary: Array<{
    id: string;
    title: string;
    completed: number;
    total: number;
  }>;
  achievementsSummary: Array<{
    id: string;
    name: string;
    tier: number;
    earnedAt: string;
  }>;
  collectionStatus: Array<{ status: string; count: number }>;
  sankeyFlow: {
    nodes: Array<{ id: string; label: string; column: number }>;
    links: Array<{ source: string; target: string; value: number }>;
  } | null;
  topAlbums: Array<{
    key: string;
    title: string;
    subtitle?: string;
    count: number;
    coverFileId?: string | null;
    href?: string | null;
  }>;
  topTracks: Array<{
    key: string;
    title: string;
    subtitle?: string;
    count: number;
  }>;
  topShows: Array<{
    key: string;
    title: string;
    count: number;
    href?: string | null;
  }>;
  topChannels: Array<{
    key: string;
    title: string;
    seconds: number;
    isUserCreated: boolean;
    mediaKind: "video" | "audio";
  }>;
  playMetrics: {
    totalPlays: number;
    uniqueTracks: number;
    repeatPlayCount: number;
  } | null;
}

export interface StatsResponse {
  profile: {
    id: string;
    displayName: string;
    discriminator: string;
    profileHandle: string;
  };
  timezone?: string;
  range: StatsRange;
  headline: {
    domainCounts: StatsDomainCount[];
    totalCompleted: number;
    activeDays: number;
    readingSeconds: number;
  };
  media: { mediaType: StatsMediaType; label: string }[];
  timeSeries: {
    ticks: StatsTimeSeriesTick[];
    buckets: StatsTimeSeriesBucket[];
  };
  rating: StatsRating;
  genres: StatsGenre[];
  creators: StatsCreator[];
  releaseYears: StatsReleaseYear[];
  duration: StatsDuration | null;
  highlights: StatsHighlight[];
  heatmap: StatsHeatDay[];
  streaks?: StatsStreakSummary;
  timeOfDay?: StatsTimeOfDayCell[];
  repeatSummary?: StatsRepeatSummary;
  domainDetails?: StatsDomainDetails;
  cawpileDimensions?: StatsCawpileDimension[];
  experienceAttributes?: StatsExperienceAttributeSummary[];
  insights?: StatsInsight[];
  extended?: StatsExtendedMetrics;
}

/**
 * Strictly parse an ISO calendar date (`YYYY-MM-DD`) with no time component.
 * Returns null for any malformed input.
 */
export function parseStatsDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

export function toStatsDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function startOfMonth(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

export function startOfYear(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
}

export function endOfYear(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear() + 1, 0, 0));
}

export function endOfMonth(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

const MONTH_ABBREVIATIONS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/**
 * Resolve the current calendar month range in a given IANA timezone.
 */
export function resolveCurrentMonthRange(
  timezone: string,
  now: Date = new Date(),
): StatsRange {
  let dayStr: string;
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const y = parts.find((p) => p.type === "year")?.value ?? "1970";
    const m = parts.find((p) => p.type === "month")?.value ?? "01";
    const d = parts.find((p) => p.type === "day")?.value ?? "01";
    dayStr = `${y}-${m}-${d}`;
  } catch {
    dayStr = toStatsDate(now);
  }
  const parsed = parseStatsDate(dayStr) ?? now;
  const from = toStatsDate(startOfMonth(parsed));
  const to = toStatsDate(endOfMonth(parsed));
  return {
    from,
    to,
    label: formatStatsRangeLabel(from, to, parsed),
  };
}

/**
 * Resolve a (possibly absent) from/to pair into a canonical, server-safe
 * range. Absent values default to the current calendar year.
 */
export function resolveStatsRange(
  from: string | null | undefined,
  to: string | null | undefined,
  now: Date = new Date(),
): StatsRange {
  const fromDate = parseStatsDate(from);
  const toDate = parseStatsDate(to);

  const canonicalFrom =
    fromDate && (!toDate || fromDate <= toDate)
      ? toStatsDate(fromDate)
      : toStatsDate(startOfYear(now));
  const canonicalTo = toDate
    ? toStatsDate(toDate)
    : toStatsDate(endOfYear(now));

  return {
    from: canonicalFrom,
    to: canonicalTo,
    label: formatStatsRangeLabel(canonicalFrom, canonicalTo, now),
  };
}

/**
 * All-time range: from the earliest representable day.
 */
export const STATS_ALL_TIME_FROM = "1970-01-01";

export function resolveAllTimeRange(): StatsRange {
  return {
    from: STATS_ALL_TIME_FROM,
    to: null,
    label: formatStatsRangeLabel(STATS_ALL_TIME_FROM, null),
  };
}

export function isAllTimeRange(
  from: string | null,
  to: string | null,
): boolean {
  return from === STATS_ALL_TIME_FROM && to === null;
}

/**
 * Heading label for a range, e.g. "2026", "Sep '26",
 * "Jun 15 – Sep 20 '26", "Dec '25 – Feb '26", "All Time".
 */
export function formatStatsRangeLabel(
  from: string,
  to: string | null,
  _now: Date = new Date(),
): string {
  if (from === STATS_ALL_TIME_FROM && to === null) return "All Time";
  const fromDate = parseStatsDate(from);
  const toDate = to === null ? null : parseStatsDate(to);
  if (!fromDate) return from;
  if (!toDate) return formatYearOrMonth(fromDate);

  if (sameDay(fromDate, toDate)) return formatYearOrMonth(fromDate);

  const sameYear = fromDate.getUTCFullYear() === toDate.getUTCFullYear();

  if (
    startOfYear(fromDate).getTime() === fromDate.getTime() &&
    endOfYear(fromDate).getTime() === toDate.getTime()
  ) {
    return String(fromDate.getUTCFullYear());
  }

  if (
    sameDay(startOfMonth(fromDate), fromDate) &&
    sameDay(endOfMonth(toDate), toDate) &&
    startOfMonth(fromDate).getTime() === startOfMonth(toDate).getTime()
  ) {
    return formatMonthYear(fromDate);
  }

  if (sameYear) {
    return `${monthDay(fromDate)} – ${monthDay(toDate)} '${String(
      fromDate.getUTCFullYear(),
    ).slice(2)}`;
  }

  return `${formatMonthYear(fromDate)} – ${formatMonthYear(toDate)}`;
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getUTCFullYear() === b.getUTCFullYear() &&
    a.getUTCMonth() === b.getUTCMonth() &&
    a.getUTCDate() === b.getUTCDate()
  );
}

function formatYearOrMonth(date: Date): string {
  const year = date.getUTCFullYear();
  if (date.getUTCDate() === 1 && date.getUTCMonth() === 0) return String(year);
  if (date.getUTCDate() === 1) return formatMonthYear(date);
  return formatShortDate(date);
}

function formatShortDate(date: Date): string {
  const month = MONTH_ABBREVIATIONS[date.getUTCMonth()];
  return `${month} ${date.getUTCDate()} '${String(date.getUTCFullYear()).slice(2)}`;
}

function formatMonthYear(date: Date): string {
  return `${MONTH_ABBREVIATIONS[date.getUTCMonth()]} '${String(
    date.getUTCFullYear(),
  ).slice(2)}`;
}

function monthDay(date: Date): string {
  return `${MONTH_ABBREVIATIONS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

/**
 * Per-domain display metadata used by the UI and the API envelope.
 */
export const STATS_DOMAIN_META: Record<
  StatsMediaType,
  {
    plural: string;
    singular: string;
    unit: string;
    hasDuration: boolean;
    hrefBase: string;
  }
> = {
  books: {
    plural: "Books",
    singular: "Book",
    unit: "books read",
    hasDuration: false,
    hrefBase: "/books",
  },
  comics: {
    plural: "Comics",
    singular: "Comic",
    unit: "publication completions",
    hasDuration: true,
    hrefBase: "/comics/library",
  },
  audiobooks: {
    plural: "Audiobooks",
    singular: "Audiobook",
    unit: "audiobooks finished",
    hasDuration: true,
    hrefBase: "/audiobooks",
  },
  podcasts: {
    plural: "Podcasts",
    singular: "Episode",
    unit: "episodes finished",
    hasDuration: true,
    hrefBase: "/podcasts",
  },
  music: {
    plural: "Music",
    singular: "Album",
    unit: "albums listened",
    hasDuration: true,
    hrefBase: "/music/albums",
  },
  movies: {
    plural: "Movies",
    singular: "Movie",
    unit: "movies watched",
    hasDuration: true,
    hrefBase: "/movies",
  },
  tv: {
    plural: "TV",
    singular: "Episode",
    unit: "episodes watched",
    hasDuration: true,
    hrefBase: "/tv",
  },
  ttrpg: {
    plural: "TTRPG",
    singular: "Module",
    unit: "items finished",
    hasDuration: false,
    hrefBase: "/ttrpg",
  },
  live_tv: {
    plural: "Live TV & Channels",
    singular: "Channel",
    unit: "viewing sessions",
    hasDuration: true,
    hrefBase: "/tv/live",
  },
};

export function isStatsMediaType(value: string): value is StatsMediaType {
  return (STATS_MEDIA_TYPES as readonly string[]).includes(value);
}

export function statsMediaTypeFromWorkType(
  workType: string,
): StatsMediaType | null {
  switch (workType) {
    case "book":
      return "books";
    case "comic":
      return "comics";
    case "audiobook":
      return "audiobooks";
    case "podcast_episode":
      return "podcasts";
    case "album":
    case "track":
      return "music";
    case "movie":
      return "movies";
    case "tv_episode":
      return "tv";
    case "ttrpg_module":
      return "ttrpg";
    default:
      return null;
  }
}

export const STATS_DURATION_FORMATTER = new Intl.NumberFormat("en", {
  maximumFractionDigits: 0,
});

export function formatStatsDuration(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.round((totalSeconds % 3600) / 60);
  if (hours <= 0) return `${minutes}m`;
  if (minutes <= 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

export function formatAvgRuntime(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  if (hours <= 0) return `${minutes}m`;
  return `${hours}h ${pad2(minutes)}m`;
}
