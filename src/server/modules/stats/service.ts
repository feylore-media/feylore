import {
  and,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import {
  isAllTimeRange,
  isStatsMediaType,
  resolveAllTimeRange,
  resolveCurrentMonthRange,
  resolveStatsRange,
  STATS_ALL_TIME_FROM,
  STATS_MEDIA_TYPES,
  type StatsCawpileDimension,
  type StatsCollectionOverview,
  type StatsDomainDetails,
  type StatsDrilldownResponse,
  type StatsExperienceAttributeSummary,
  type StatsFactKind,
  type StatsFilterParams,
  type StatsInsight,
  type StatsMediaType,
  type StatsRange,
  type StatsRatingScale,
  type StatsRecapResponse,
  type StatsRepeatSummary,
  type StatsResponse,
  type StatsStreakSummary,
  type StatsTimeOfDayCell,
} from "../../../shared/stats.js";
import {
  localDayBoundsUtc,
  localDayKey,
  localMonthKey,
} from "../../../shared/timezone.js";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { NotFoundError } from "../../../shared/errors.js";
import type { ProfileService } from "../users/profile-service.js";
import type { LibraryMembershipService } from "../library-membership/service.js";
import type { SystemSettingsService } from "../settings/system-service.js";
import {
  canAccessAudience,
  getOwnerDisclosureSettings,
  isSubjectDisclosedToViewer,
} from "../profiles/disclosure.js";
import {
  computeOverlapSafeDuration,
  type SessionWithIntervals,
} from "../consumption-sessions/service.js";
import { computeStatsExtendedMetrics } from "./extended-metrics.js";
import {
  mediaTypeForSubjectType,
  normalizeSubjectType,
  SnapshotResolver,
  type SnapshotSubject,
} from "./snapshot.js";
import { SubjectTaxonomyService } from "../metadata/taxonomy-service.js";

export interface FactRow {
  kind: StatsFactKind;
  mediaType: StatsMediaType;
  subjectType: string;
  subjectId: string;
  occurredAt: Date;
  value: number;
  unit: string;
  ratingScale: number | null;
  canonicalScore?: number | null;
  occurrenceNumber?: number;
  sessionCount?: number;
  snapshot: Record<string, unknown>;
}

interface SnapshotData {
  title?: string;
  subtitle?: string | null;
  href?: string | null;
  releaseYear?: number | null;
  durationSeconds?: number | null;
  coverFileId?: string | null;
  creators?: Array<{ role?: string; name?: string; peopleId?: string | null }>;
  genres?: Array<{ name?: string }>;
}

function subjectTypesForStatsDomain(
  domain: StatsMediaType | null,
): string[] | null {
  if (!domain) return null;
  switch (domain) {
    case "books":
      return ["book"];
    case "comics":
      return ["comic"];
    case "audiobooks":
      return ["audiobook"];
    case "podcasts":
      return ["podcast", "podcast_show", "podcast_episode"];
    case "music":
      return ["album", "track"];
    case "movies":
      return ["movie"];
    case "tv":
      return ["tv_show", "tv_episode", "show", "episode"];
    case "live_tv":
      return ["feylore_channel", "live_tv_channel", "live_tv"];
    case "ttrpg":
      return ["ttrpg_module", "ttrpg"];
  }
}

export function resolveStatsRequestRange(
  from: string | null,
  to: string | null,
  timezoneOrNow: string | Date = "UTC",
  nowArg: Date = new Date(),
): StatsRange {
  const timezone = typeof timezoneOrNow === "string" ? timezoneOrNow : "UTC";
  const now = timezoneOrNow instanceof Date ? timezoneOrNow : nowArg;
  if (isAllTimeRange(from, to)) return resolveAllTimeRange();
  if (!from && !to && typeof timezoneOrNow === "string") {
    return resolveCurrentMonthRange(timezone, now);
  }
  return resolveStatsRange(from, to, now);
}

function canonicalToStatsMediaType(
  raw: string,
  subjectType?: string,
): StatsMediaType {
  if (subjectType) {
    const normalized = normalizeSubjectType(subjectType);
    if (normalized === "comic") return "comics";
    if (normalized === "book") return "books";
    if (normalized === "audiobook") return "audiobooks";
    if (normalized === "movie") return "movies";
    if (normalized === "tv_show" || normalized === "tv_episode") return "tv";
    if (normalized === "track" || normalized === "album") return "music";
    if (
      normalized === "podcast" ||
      normalized === "podcast_show" ||
      normalized === "podcast_episode"
    ) {
      return "podcasts";
    }
    if (
      normalized === "feylore_channel" ||
      normalized === "live_tv_channel" ||
      normalized === "live_tv"
    ) {
      return "live_tv";
    }
  }
  switch (raw) {
    case "book":
    case "books":
      return "books";
    case "comic":
    case "comics":
      return "comics";
    case "audiobook":
    case "audiobooks":
      return "audiobooks";
    case "podcast":
    case "podcasts":
      return "podcasts";
    case "music":
    case "album":
    case "track":
      return "music";
    case "movie":
    case "movies":
      return "movies";
    case "tv":
    case "show":
    case "tv_show":
    case "tv_episode":
      return "tv";
    case "live_tv":
    case "feylore_channel":
    case "live_tv_channel":
      return "live_tv";
    case "ttrpg":
      return "ttrpg";
    default:
      return "books";
  }
}

export class StatsService {
  private libraryMembership?: LibraryMembershipService;
  private systemSettings?: SystemSettingsService;
  private readonly snapshots: SnapshotResolver;

  constructor(
    private readonly db: Database,
    private readonly profiles: ProfileService,
  ) {
    this.snapshots = new SnapshotResolver(db);
  }

  setDisclosureDeps(
    libraryMembership: LibraryMembershipService,
    systemSettings: SystemSettingsService,
  ): void {
    this.libraryMembership = libraryMembership;
    this.systemSettings = systemSettings;
  }

  isStatsDomain(value: string): value is StatsMediaType {
    return isStatsMediaType(value);
  }

  async getForHandle(
    handle: string,
    viewerId: string | null,
    from: string | null,
    to: string | null,
    mediaType?: string,
    filters?: StatsFilterParams,
  ): Promise<StatsResponse> {
    const resolved = await this.profiles.resolveProfileHandle(handle);
    const user =
      resolved?.user ??
      (await this.db.query.users.findFirst({
        where: eq(schema.users.profileHandle, handle.trim().toLowerCase()),
      }));
    if (!user) throw new NotFoundError("Profile not found");
    return this.getForUser(user.id, viewerId, from, to, mediaType, filters);
  }

  async getForUser(
    userId: string,
    viewerId: string | null,
    from: string | null,
    to: string | null,
    mediaType?: string,
    filters?: StatsFilterParams,
  ): Promise<StatsResponse> {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        userId,
      )
    ) {
      return this.getForHandle(userId, viewerId, from, to, mediaType, filters);
    }
    const user = await this.profiles.findById(userId);
    if (!user) throw new NotFoundError("Profile not found");

    const canView = await this.profiles.canViewProfileAsync(user, viewerId);
    if (!canView) throw new NotFoundError("Profile not found");

    const isOwner = viewerId != null && user.id === viewerId;

    const prefRow = await this.db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, user.id),
      columns: { timezone: true },
    });
    const timezone = prefRow?.timezone || "UTC";
    const range = resolveStatsRequestRange(from, to, timezone);

    const domainFilter =
      mediaType && isStatsMediaType(mediaType) ? mediaType : null;

    if (!isOwner) {
      const disclosure = await getOwnerDisclosureSettings(this.db, user.id);
      const sharedClubCache = new Map<string, boolean>();
      const canSeeStats = await canAccessAudience(
        this.profiles,
        user.id,
        viewerId,
        disclosure.statsVisibility,
        sharedClubCache,
        this.db,
      );
      if (!canSeeStats) {
        return {
          profile: {
            id: user.id,
            displayName: user.displayName,
            discriminator: user.discriminator,
            profileHandle: user.profileHandle,
          },
          range,
          ...aggregateFacts([], range, timezone),
        };
      }

      const [canSeeFollowers, canSeeRatings, canSeeHistory] = await Promise.all(
        [
          canAccessAudience(
            this.profiles,
            user.id,
            viewerId,
            "followers",
            sharedClubCache,
            this.db,
          ),
          canAccessAudience(
            this.profiles,
            user.id,
            viewerId,
            disclosure.ratingsVisibility,
            sharedClubCache,
            this.db,
          ),
          canAccessAudience(
            this.profiles,
            user.id,
            viewerId,
            disclosure.historyVisibility,
            sharedClubCache,
            this.db,
          ),
        ],
      );

      const allowedVisibilities = canSeeFollowers
        ? ["app", "public", "followers"]
        : ["app", "public"];

      const { facts, uniqueElapsedSeconds, sqlTimeOfDay } =
        await this.queryCanonicalFacts({
          userId: user.id,
          isOwner: false,
          allowedVisibilities,
          includeRatings: canSeeRatings,
          includeHistory: canSeeHistory,
          mediaType: domainFilter,
          from: range.from ?? STATS_ALL_TIME_FROM,
          to: range.to,
          timezone,
        });

      const filtered = await this.applyStatsFilters(facts, user.id, filters);
      const aggregated = aggregateFacts(
        filtered,
        range,
        timezone,
        filters ? null : uniqueElapsedSeconds,
      );
      const enriched = await this.enrichAggregatedStats(
        user.id,
        filtered,
        aggregated,
        range,
        timezone,
        canSeeRatings,
        domainFilter,
        filters ? null : sqlTimeOfDay,
        false,
        canSeeHistory,
        filters ? null : uniqueElapsedSeconds,
      );
      const disclosedHighlights: StatsResponse["highlights"] = [];
      if (canSeeRatings && viewerId != null && enriched.highlights.length > 0) {
        const checks = await Promise.all(
          enriched.highlights.map(async (h) => ({
            highlight: h,
            allowed: await isSubjectDisclosedToViewer(
              this.db,
              viewerId,
              user.id,
              h.subjectType,
              h.subjectId,
              {
                libraryMembership: this.libraryMembership,
                systemSettings: this.systemSettings,
              },
            ),
          })),
        );
        for (const item of checks) {
          if (item.allowed) disclosedHighlights.push(item.highlight);
        }
      }

      return {
        profile: {
          id: user.id,
          displayName: user.displayName,
          discriminator: user.discriminator,
          profileHandle: user.profileHandle,
        },
        timezone,
        range,
        ...enriched,
        highlights: disclosedHighlights,
      };
    }

    const { facts, uniqueElapsedSeconds, sqlTimeOfDay } =
      await this.queryCanonicalFacts({
        userId: user.id,
        isOwner: true,
        allowedVisibilities: ["private", "followers", "app", "public"],
        includeRatings: true,
        includeHistory: true,
        mediaType: domainFilter,
        from: range.from ?? STATS_ALL_TIME_FROM,
        to: range.to,
        timezone,
      });

    const filtered = await this.applyStatsFilters(facts, user.id, filters);
    const aggregated = aggregateFacts(
      filtered,
      range,
      timezone,
      filters ? null : uniqueElapsedSeconds,
    );
    const enriched = await this.enrichAggregatedStats(
      user.id,
      filtered,
      aggregated,
      range,
      timezone,
      true,
      domainFilter,
      filters ? null : sqlTimeOfDay,
      true,
      true,
      filters ? null : uniqueElapsedSeconds,
    );

    return {
      profile: {
        id: user.id,
        displayName: user.displayName,
        discriminator: user.discriminator,
        profileHandle: user.profileHandle,
      },
      timezone,
      range,
      ...enriched,
    };
  }

  private async resolveTargetUser(handleOrId: string, viewerId: string | null) {
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        handleOrId,
      );
    const user = isUuid
      ? await this.profiles.findById(handleOrId)
      : ((await this.profiles.resolveProfileHandle(handleOrId))?.user ??
        (await this.db.query.users.findFirst({
          where: eq(
            schema.users.profileHandle,
            handleOrId.trim().toLowerCase(),
          ),
        })));
    if (!user) throw new NotFoundError("Profile not found");
    const canView = await this.profiles.canViewProfileAsync(user, viewerId);
    if (!canView) throw new NotFoundError("Profile not found");
    return user;
  }

  private async applyStatsFilters(
    facts: FactRow[],
    userId: string,
    filters?: StatsFilterParams,
  ): Promise<FactRow[]> {
    if (!filters) return facts;
    let out = facts;

    if (filters.consumptionKind === "original") {
      out = out.filter(
        (f) => f.kind !== "completed" || (f.occurrenceNumber ?? 1) === 1,
      );
    } else if (filters.consumptionKind === "repeat") {
      out = out.filter(
        (f) => f.kind === "completed" && (f.occurrenceNumber ?? 1) > 1,
      );
    }

    if (filters.shelfId || filters.universeId) {
      const targetShelfId = (filters.shelfId ?? filters.universeId)!;
      const shelfRows = await this.db
        .select({
          subjectType: schema.shelfItems.subjectType,
          subjectId: schema.shelfItems.subjectId,
        })
        .from(schema.shelfItems)
        .innerJoin(
          schema.shelves,
          eq(schema.shelfItems.shelfId, schema.shelves.id),
        )
        .where(
          and(
            eq(schema.shelfItems.shelfId, targetShelfId),
            eq(schema.shelves.ownerUserId, userId),
          ),
        );
      const allowed = new Set(
        shelfRows.map(
          (r) => `${normalizeSubjectType(r.subjectType)}:${r.subjectId}`,
        ),
      );
      out = out.filter((f) =>
        allowed.has(`${normalizeSubjectType(f.subjectType)}:${f.subjectId}`),
      );
    }

    if (filters.genre) {
      const gLower = filters.genre.trim().toLowerCase();
      out = out.filter((f) => {
        const genres = snapshotOf(f.snapshot).genres ?? [];
        return genres.some((g) => g.name?.trim().toLowerCase() === gLower);
      });
    }

    if (filters.creator) {
      const cLower = filters.creator.trim().toLowerCase();
      out = out.filter((f) => {
        const creators = snapshotOf(f.snapshot).creators ?? [];
        return creators.some((c) => c.name?.trim().toLowerCase() === cLower);
      });
    }

    if (filters.format) {
      const fmtLower = filters.format.trim().toLowerCase();
      out = out.filter((f) => {
        const fmt =
          typeof f.snapshot.format === "string"
            ? f.snapshot.format.trim().toLowerCase()
            : "";
        return fmt === fmtLower;
      });
    }

    if (filters.country || filters.mood || filters.theme) {
      const subjectIds = [...new Set(out.map((f) => f.subjectId))];
      if (subjectIds.length > 0) {
        const tax = new SubjectTaxonomyService(this.db);
        const batch = await tax.getSubjectTaxonomyBatch(subjectIds);
        if (filters.country) {
          const target = filters.country.trim().toLowerCase();
          out = out.filter((f) =>
            (batch.countries.get(`${f.subjectType}:${f.subjectId}`) ?? []).some(
              (c) => c.toLowerCase() === target,
            ),
          );
        }
        if (filters.mood) {
          const target = filters.mood.trim().toLowerCase();
          out = out.filter((f) =>
            (batch.moods.get(`${f.subjectType}:${f.subjectId}`) ?? []).some(
              (m) => m.toLowerCase() === target,
            ),
          );
        }
        if (filters.theme) {
          const target = filters.theme.trim().toLowerCase();
          out = out.filter((f) =>
            (batch.themes.get(`${f.subjectType}:${f.subjectId}`) ?? []).some(
              (t) => t.toLowerCase() === target,
            ),
          );
        }
      }
    }

    return out;
  }

  private async enrichAggregatedStats(
    userId: string,
    facts: FactRow[],
    base: Omit<StatsResponse, "profile" | "range">,
    range: StatsRange,
    timezone: string,
    includeRatings: boolean,
    domainFilter: StatsMediaType | null = null,
    sqlTimeOfDay: StatsTimeOfDayCell[] | null = null,
    isOwner = false,
    includeHistory = false,
    uniqueElapsedSeconds: number | null = null,
  ): Promise<Omit<StatsResponse, "profile" | "range">> {
    const completed = facts.filter((f) => f.kind === "completed");
    const sessions = facts.filter((f) => f.kind === "session");

    const streaks = computeStreaks(facts, range, timezone);
    const timeOfDay = computeTimeOfDay(
      sqlTimeOfDay
        ? facts.filter((f) => !(f.kind === "session" && f.sessionCount != null))
        : facts,
      timezone,
      sqlTimeOfDay,
    );
    const repeatSummary: StatsRepeatSummary = {
      originalCount: completed.filter((f) => (f.occurrenceNumber ?? 1) === 1)
        .length,
      repeatCount: completed.filter((f) => (f.occurrenceNumber ?? 1) > 1)
        .length,
    };

    const formatCounts = new Map<string, number>();
    for (const f of completed) {
      const fmt =
        typeof f.snapshot.format === "string" && f.snapshot.format.trim()
          ? f.snapshot.format.trim()
          : null;
      if (fmt) formatCounts.set(fmt, (formatCounts.get(fmt) ?? 0) + 1);
    }

    const subjectIds = [...new Set(completed.map((f) => f.subjectId))].slice(
      0,
      500,
    );
    const countryCounts = new Map<string, number>();
    const moodCounts = new Map<string, number>();
    const themeCounts = new Map<string, number>();
    if (subjectIds.length > 0) {
      const tax = new SubjectTaxonomyService(this.db);
      const batch = await tax.getSubjectTaxonomyBatch(subjectIds);
      const seenSubjects = new Set<string>();
      for (const f of completed) {
        const key = `${f.subjectType}:${f.subjectId}`;
        if (seenSubjects.has(key)) continue;
        seenSubjects.add(key);
        for (const c of batch.countries.get(key) ?? []) {
          countryCounts.set(c, (countryCounts.get(c) ?? 0) + 1);
        }
        for (const m of batch.moods.get(key) ?? []) {
          moodCounts.set(m, (moodCounts.get(m) ?? 0) + 1);
        }
        for (const t of batch.themes.get(key) ?? []) {
          themeCounts.set(t, (themeCounts.get(t) ?? 0) + 1);
        }
      }
    }

    const liveTvSeconds = sessions
      .filter((s) => s.mediaType === "live_tv")
      .reduce((sum, s) => sum + (s.value || 0), 0);

    const domainDetails: StatsDomainDetails = {
      pagesRead: null,
      contentDurationSeconds: base.duration?.totalSeconds ?? null,
      avgPlaybackSpeed: null,
      liveTvSeconds: liveTvSeconds > 0 ? liveTvSeconds : null,
      formats: [...formatCounts.entries()]
        .map(([format, count]) => ({ format, count }))
        .sort((a, b) => b.count - a.count),
      countries: [...countryCounts.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 15),
      moods: [...moodCounts.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 15),
      themes: [...themeCounts.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 15),
    };

    const cawpileDimensions: StatsCawpileDimension[] = [];
    const experienceAttributes: StatsExperienceAttributeSummary[] = [];
    if (includeRatings) {
      const allowedSubjectTypes = subjectTypesForStatsDomain(domainFilter);
      const fromDate =
        range.from && range.from !== STATS_ALL_TIME_FROM
          ? localDayBoundsUtc(range.from, timezone).start
          : null;
      const toDate =
        range.to !== null ? localDayBoundsUtc(range.to, timezone).end : null;

      const advWhere: SQL[] = [eq(schema.userAdvancedRatings.userId, userId)];
      if (allowedSubjectTypes) {
        advWhere.push(
          inArray(schema.userAdvancedRatings.subjectType, allowedSubjectTypes),
        );
      }
      if (fromDate) {
        advWhere.push(gte(schema.userAdvancedRatings.updatedAt, fromDate));
      }
      if (toDate) {
        advWhere.push(lte(schema.userAdvancedRatings.updatedAt, toDate));
      }

      const advRows = await this.db
        .select({
          criteriaScoresJson: schema.userAdvancedRatings.criteriaScoresJson,
          criteriaJson: schema.ratingTemplateRevisions.criteriaJson,
        })
        .from(schema.userAdvancedRatings)
        .innerJoin(
          schema.ratingTemplateRevisions,
          eq(
            schema.userAdvancedRatings.templateRevisionId,
            schema.ratingTemplateRevisions.id,
          ),
        )
        .where(and(...advWhere))
        .limit(500);
      const dimAgg = new Map<
        string,
        { name: string; sum: number; count: number }
      >();
      for (const row of advRows) {
        for (const criterion of row.criteriaJson ?? []) {
          const score = row.criteriaScoresJson?.[criterion.key];
          if (typeof score === "number" && Number.isFinite(score)) {
            const cur = dimAgg.get(criterion.key) ?? {
              name: criterion.name,
              sum: 0,
              count: 0,
            };
            cur.sum += score;
            cur.count += 1;
            dimAgg.set(criterion.key, cur);
          }
        }
      }
      for (const [key, val] of dimAgg.entries()) {
        cawpileDimensions.push({
          key,
          name: val.name,
          avgScore: Math.round((val.sum / val.count) * 100) / 100,
          count: val.count,
        });
      }

      const expWhere: SQL[] = [
        eq(schema.userExperienceAttributes.userId, userId),
      ];
      if (allowedSubjectTypes) {
        expWhere.push(
          inArray(
            schema.userExperienceAttributes.subjectType,
            allowedSubjectTypes,
          ),
        );
      }
      if (fromDate) {
        expWhere.push(gte(schema.userExperienceAttributes.updatedAt, fromDate));
      }
      if (toDate) {
        expWhere.push(lte(schema.userExperienceAttributes.updatedAt, toDate));
      }

      const expRows = await this.db
        .select()
        .from(schema.userExperienceAttributes)
        .where(and(...expWhere))
        .limit(500);
      const expAgg = new Map<
        string,
        { label: string; sum: number; count: number; scaleMax: number | null }
      >();
      for (const row of expRows) {
        if (row.valueNumber == null || !Number.isFinite(row.valueNumber)) {
          continue;
        }
        const cur = expAgg.get(row.attributeKey) ?? {
          label: row.attributeLabel,
          sum: 0,
          count: 0,
          scaleMax: row.scaleMax ?? null,
        };
        cur.sum += row.valueNumber;
        cur.count += 1;
        expAgg.set(row.attributeKey, cur);
      }
      for (const [key, val] of expAgg.entries()) {
        experienceAttributes.push({
          key,
          label: val.label,
          avgValue: Math.round((val.sum / val.count) * 100) / 100,
          scaleMax: val.scaleMax,
          count: val.count,
        });
      }
    }

    const insights = buildGroundedInsights(
      base,
      streaks,
      cawpileDimensions,
      repeatSummary,
    );

    const extended = await computeStatsExtendedMetrics({
      db: this.db,
      userId,
      isOwner,
      includeRatings,
      includeHistory,
      domainFilter,
      facts,
      base,
      timeOfDay,
      uniqueElapsedSeconds,
      pagesRead: domainDetails.pagesRead,
    });

    return {
      ...base,
      streaks,
      timeOfDay,
      repeatSummary,
      domainDetails,
      cawpileDimensions,
      experienceAttributes,
      insights,
      extended,
    };
  }

  async getContributingWorks(
    handleOrId: string,
    viewerId: string | null,
    options: {
      from: string | null;
      to: string | null;
      mediaType?: string;
      filters?: StatsFilterParams;
      year?: number | null;
      day?: string | null;
      ratingValue?: number | null;
      limit?: number;
    },
  ): Promise<StatsDrilldownResponse> {
    const user = await this.resolveTargetUser(handleOrId, viewerId);
    const isOwner = viewerId != null && user.id === viewerId;
    const prefRow = await this.db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, user.id),
      columns: { timezone: true },
    });
    const timezone = prefRow?.timezone || "UTC";
    const range = resolveStatsRequestRange(options.from, options.to, timezone);

    let allowedVisibilities = ["private", "followers", "app", "public"];
    let includeRatings = true;
    let includeHistory = true;
    if (!isOwner) {
      const disclosure = await getOwnerDisclosureSettings(this.db, user.id);
      const sharedClubCache = new Map<string, boolean>();
      const canSeeStats = await canAccessAudience(
        this.profiles,
        user.id,
        viewerId,
        disclosure.statsVisibility,
        sharedClubCache,
        this.db,
      );
      if (!canSeeStats) return { total: 0, items: [] };
      const [canSeeFollowers, canSeeRatings, canSeeHistory] = await Promise.all(
        [
          canAccessAudience(
            this.profiles,
            user.id,
            viewerId,
            "followers",
            sharedClubCache,
            this.db,
          ),
          canAccessAudience(
            this.profiles,
            user.id,
            viewerId,
            disclosure.ratingsVisibility,
            sharedClubCache,
            this.db,
          ),
          canAccessAudience(
            this.profiles,
            user.id,
            viewerId,
            disclosure.historyVisibility,
            sharedClubCache,
            this.db,
          ),
        ],
      );
      allowedVisibilities = canSeeFollowers
        ? ["app", "public", "followers"]
        : ["app", "public"];
      includeRatings = canSeeRatings;
      includeHistory = canSeeHistory;
    }

    const domainFilter =
      options.mediaType && isStatsMediaType(options.mediaType)
        ? options.mediaType
        : null;
    const { facts } = await this.queryCanonicalFacts({
      userId: user.id,
      isOwner,
      allowedVisibilities,
      includeRatings,
      includeHistory,
      mediaType: domainFilter,
      from: range.from ?? STATS_ALL_TIME_FROM,
      to: range.to,
      timezone,
    });
    let filtered = await this.applyStatsFilters(
      facts,
      user.id,
      options.filters,
    );
    filtered = filtered.filter((f) => f.kind === "completed");
    if (options.year != null) {
      filtered = filtered.filter(
        (f) => snapshotOf(f.snapshot).releaseYear === options.year,
      );
    }
    if (options.day) {
      filtered = filtered.filter(
        (f) => dayKeyInTz(f.occurredAt, timezone) === options.day,
      );
    }

    const ratingMap = new Map<string, number>();
    for (const f of facts) {
      if (f.kind === "rated") {
        ratingMap.set(`${f.subjectType}:${f.subjectId}`, f.value);
      }
    }
    if (options.ratingValue != null) {
      filtered = filtered.filter((f) => {
        const r = ratingMap.get(`${f.subjectType}:${f.subjectId}`);
        return r != null && Math.round(r) === Math.round(options.ratingValue!);
      });
    }

    const limit = Math.min(options.limit ?? 50, 100);
    const sorted = [...filtered].sort(
      (a, b) => b.occurredAt.getTime() - a.occurredAt.getTime(),
    );
    const items = [];
    for (const f of sorted.slice(0, limit)) {
      if (!isOwner && viewerId != null) {
        const allowed = await isSubjectDisclosedToViewer(
          this.db,
          viewerId,
          user.id,
          f.subjectType,
          f.subjectId,
          {
            libraryMembership: this.libraryMembership,
            systemSettings: this.systemSettings,
          },
        );
        if (!allowed) continue;
      }
      const s = snapshotOf(f.snapshot);
      items.push({
        subjectType: f.subjectType,
        subjectId: f.subjectId,
        title: s.title ?? f.subjectId,
        subtitle: s.subtitle ?? null,
        href: s.href ?? null,
        coverFileId: s.coverFileId ?? null,
        occurredAt: f.occurredAt.toISOString(),
        rating: ratingMap.get(`${f.subjectType}:${f.subjectId}`) ?? null,
        isRepeat: (f.occurrenceNumber ?? 1) > 1,
      });
    }
    return { total: sorted.length, items };
  }

  async getCollectionOverview(
    handleOrId: string,
    viewerId: string | null,
  ): Promise<StatsCollectionOverview> {
    const user = await this.resolveTargetUser(handleOrId, viewerId);
    const isOwner = viewerId != null && user.id === viewerId;
    if (!isOwner) {
      const disclosure = await getOwnerDisclosureSettings(this.db, user.id);
      const canSee = await canAccessAudience(
        this.profiles,
        user.id,
        viewerId,
        disclosure.statsVisibility,
        new Map<string, boolean>(),
        this.db,
      );
      if (!canSee) return { totalWorks: 0, byDomain: [] };
    }

    const memberships = await this.db
      .select({
        targetType: schema.libraryMemberships.targetType,
        targetId: schema.libraryMemberships.targetId,
      })
      .from(schema.libraryMemberships)
      .where(eq(schema.libraryMemberships.userId, user.id));

    const completedRows = await this.db
      .select({
        workType: schema.consumptionOccurrences.workType,
        workId: schema.consumptionOccurrences.workId,
      })
      .from(schema.consumptionOccurrences)
      .where(
        and(
          eq(schema.consumptionOccurrences.userId, user.id),
          eq(schema.consumptionOccurrences.status, "completed"),
          isNull(schema.consumptionOccurrences.dismissedAt),
        ),
      );
    const completedSet = new Set(
      completedRows.map(
        (r) => `${normalizeSubjectType(r.workType)}:${r.workId}`,
      ),
    );

    const counts = new Map<
      StatsMediaType,
      { ownedCount: number; unconsumedCount: number }
    >();
    for (const m of memberships) {
      const mt = canonicalToStatsMediaType(m.targetType, m.targetType);
      const cur = counts.get(mt) ?? { ownedCount: 0, unconsumedCount: 0 };
      cur.ownedCount += 1;
      if (
        !completedSet.has(`${normalizeSubjectType(m.targetType)}:${m.targetId}`)
      ) {
        cur.unconsumedCount += 1;
      }
      counts.set(mt, cur);
    }

    return {
      totalWorks: memberships.length,
      byDomain: [...counts.entries()].map(([mediaType, c]) => ({
        mediaType,
        ownedCount: c.ownedCount,
        unconsumedCount: c.unconsumedCount,
      })),
    };
  }

  async getRecap(
    handleOrId: string,
    viewerId: string | null,
    from: string | null,
    to: string | null,
  ): Promise<StatsRecapResponse> {
    const current = await this.getForHandle(handleOrId, viewerId, from, to);
    const user = await this.resolveTargetUser(handleOrId, viewerId);
    const isOwner = viewerId != null && user.id === viewerId;

    let previousPeriod: StatsRecapResponse["previousPeriod"] = null;
    if (
      current.range.from &&
      current.range.to &&
      current.range.from !== STATS_ALL_TIME_FROM
    ) {
      const fromMs = new Date(`${current.range.from}T00:00:00Z`).getTime();
      const toMs = new Date(`${current.range.to}T00:00:00Z`).getTime();
      const spanDays = Math.max(
        1,
        Math.round((toMs - fromMs) / 86_400_000) + 1,
      );
      const prevTo = new Date(fromMs - 86_400_000).toISOString().slice(0, 10);
      const prevFrom = new Date(fromMs - spanDays * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const prev = await this.getForUser(user.id, viewerId, prevFrom, prevTo);
      previousPeriod = {
        totalCompleted: prev.headline.totalCompleted,
        activeDays: prev.headline.activeDays,
        readingSeconds: prev.headline.readingSeconds,
      };
    }

    const fromDate = current.range.from
      ? new Date(`${current.range.from}T00:00:00Z`)
      : new Date("1970-01-01T00:00:00Z");
    const toDate = current.range.to
      ? new Date(`${current.range.to}T23:59:59.999Z`)
      : new Date();

    const completedChallengesRows = isOwner
      ? await this.db
          .select({
            id: schema.challenges.id,
            title: schema.challenges.title,
          })
          .from(schema.challengeParticipants)
          .innerJoin(
            schema.challenges,
            eq(schema.challengeParticipants.challengeId, schema.challenges.id),
          )
          .where(
            and(
              eq(schema.challengeParticipants.userId, user.id),
              eq(schema.challengeParticipants.state, "completed"),
              gte(schema.challengeParticipants.completedAt, fromDate),
              lte(schema.challengeParticipants.completedAt, toDate),
            ),
          )
      : [];

    const earnedAchRows = isOwner
      ? await this.db
          .select({
            id: schema.userAchievements.id,
            name: schema.achievementDefinitions.name,
            tier: schema.userAchievements.tier,
            earnedAt: schema.userAchievements.earnedAt,
          })
          .from(schema.userAchievements)
          .innerJoin(
            schema.achievementDefinitions,
            eq(
              schema.userAchievements.achievementDefinitionId,
              schema.achievementDefinitions.id,
            ),
          )
          .where(
            and(
              eq(schema.userAchievements.userId, user.id),
              eq(schema.userAchievements.status, "earned"),
              gte(schema.userAchievements.earnedAt, fromDate),
              lte(schema.userAchievements.earnedAt, toDate),
            ),
          )
      : [];

    return {
      range: current.range,
      totalCompleted: current.headline.totalCompleted,
      activeDays: current.headline.activeDays,
      readingSeconds: current.headline.readingSeconds,
      previousPeriod,
      mosaic: current.highlights.slice(0, 12),
      topGenres: current.genres.slice(0, 5),
      topCreators: current.creators.slice(0, 5),
      streaks: current.streaks ?? {
        currentOverallStreak: 0,
        longestStreakInRange: 0,
        domainStreaks: [],
      },
      completedChallenges: completedChallengesRows,
      earnedAchievements: earnedAchRows.map((a) => ({
        id: a.id,
        name: a.name,
        tier: a.tier,
        earnedAt: a.earnedAt.toISOString(),
      })),
      insights: current.insights ?? [],
    };
  }

  private async queryCanonicalFacts(params: {
    userId: string;
    isOwner: boolean;
    allowedVisibilities: string[];
    includeRatings: boolean;
    includeHistory: boolean;
    mediaType: StatsMediaType | null;
    from: string;
    to: string | null;
    timezone: string;
  }): Promise<{
    facts: FactRow[];
    uniqueElapsedSeconds: number | null;
    sqlTimeOfDay: StatsTimeOfDayCell[] | null;
  }> {
    const {
      userId,
      isOwner,
      allowedVisibilities,
      includeRatings,
      includeHistory,
      mediaType,
      from,
      to,
      timezone,
    } = params;

    const fromDate =
      from === STATS_ALL_TIME_FROM
        ? new Date("1970-01-01T00:00:00.000Z")
        : localDayBoundsUtc(from, timezone).start;
    const toDate = to === null ? null : localDayBoundsUtc(to, timezone).end;

    // 1. Canonical completed occurrences
    const occWhere: SQL[] = [
      eq(schema.consumptionOccurrences.userId, userId),
      eq(schema.consumptionOccurrences.status, "completed"),
      isNull(schema.consumptionOccurrences.dismissedAt),
      or(
        and(
          isNotNull(schema.consumptionOccurrences.completedAt),
          gte(schema.consumptionOccurrences.completedAt, fromDate),
        ),
        and(
          isNull(schema.consumptionOccurrences.completedAt),
          gte(schema.consumptionOccurrences.updatedAt, fromDate),
        ),
      )!,
    ];
    if (toDate !== null) {
      occWhere.push(
        or(
          and(
            isNotNull(schema.consumptionOccurrences.completedAt),
            lte(schema.consumptionOccurrences.completedAt, toDate),
          ),
          and(
            isNull(schema.consumptionOccurrences.completedAt),
            lte(schema.consumptionOccurrences.updatedAt, toDate),
          ),
        )!,
      );
    }

    // 2. Canonical sessions (strictly excluding dismissed & merged; visibility-filtered for non-owners)
    const sessWhere: SQL[] = [
      eq(schema.consumptionSessions.userId, userId),
      isNull(schema.consumptionSessions.dismissedAt),
      isNull(schema.consumptionSessions.mergedIntoSessionId),
      gte(schema.consumptionSessions.startedAt, fromDate),
    ];
    if (toDate !== null) {
      sessWhere.push(lte(schema.consumptionSessions.startedAt, toDate));
    }
    if (!isOwner) {
      sessWhere.push(
        inArray(schema.consumptionSessions.visibility, allowedVisibilities),
      );
    }

    // 3. Canonical ratings (visibility-filtered for non-owners)
    const ratingWhere: SQL[] = [
      eq(schema.userRatings.userId, userId),
      gte(schema.userRatings.updatedAt, fromDate),
    ];
    if (toDate !== null) {
      ratingWhere.push(lte(schema.userRatings.updatedAt, toDate));
    }
    if (!isOwner) {
      ratingWhere.push(
        inArray(schema.userRatings.visibility, allowedVisibilities),
      );
    }

    const [
      occurrences,
      allOccWorkKeys,
      sessCountRows,
      progressRows,
      ratingRows,
    ] = await Promise.all([
      includeHistory
        ? this.db
            .select()
            .from(schema.consumptionOccurrences)
            .where(and(...occWhere))
        : Promise.resolve([]),
      includeHistory
        ? this.db
            .selectDistinct({
              workType: schema.consumptionOccurrences.workType,
              workId: schema.consumptionOccurrences.workId,
            })
            .from(schema.consumptionOccurrences)
            .where(eq(schema.consumptionOccurrences.userId, userId))
        : Promise.resolve([]),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.consumptionSessions)
        .where(and(...sessWhere)),
      includeHistory
        ? this.db
            .select()
            .from(schema.representationProgress)
            .where(
              and(
                eq(schema.representationProgress.userId, userId),
                isNotNull(schema.representationProgress.completedAt),
                gte(schema.representationProgress.completedAt, fromDate),
                ...(toDate !== null
                  ? [lte(schema.representationProgress.completedAt, toDate)]
                  : []),
              ),
            )
        : Promise.resolve([]),
      includeRatings
        ? this.db
            .select()
            .from(schema.userRatings)
            .where(and(...ratingWhere))
        : Promise.resolve([]),
    ]);

    const totalSessCount = sessCountRows[0]?.count ?? 0;
    const useSqlSessionRollup = totalSessCount > 2000;
    const sessions = useSqlSessionRollup
      ? []
      : await this.db
          .select()
          .from(schema.consumptionSessions)
          .where(and(...sessWhere));
    const [groupedSessions, sqlTimeOfDayRows, topSessionWorks] =
      useSqlSessionRollup
        ? await Promise.all([
            this.db.$client
              .query<{
                mediaType: string;
                workType: string;
                dayKey: string;
                sessionCount: number;
                totalSeconds: number;
              }>(
                `SELECT
                   CASE
                     WHEN media_type = 'live_tv' AND coalesce(domain_metadata_json->>'mediaKind', original_values_json->>'mediaKind', source_app) = 'audio' THEN 'music'
                     ELSE media_type
                   END AS "mediaType",
                   work_type AS "workType",
                   to_char(started_at AT TIME ZONE $1, 'YYYY-MM-DD') AS "dayKey",
                   count(*)::int AS "sessionCount",
                   coalesce(sum(active_duration_seconds), 0)::double precision AS "totalSeconds"
                 FROM consumption_sessions
                 WHERE user_id = $2
                   AND dismissed_at IS NULL
                   AND merged_into_session_id IS NULL
                   AND started_at >= $3
                   AND ($4::timestamptz IS NULL OR started_at <= $4)
                   AND ($5::boolean OR visibility = ANY($6::text[]))
                   AND NOT (media_type = 'live_tv' AND (NOT $5::boolean OR coalesce(domain_metadata_json->>'underlyingWorkId', original_values_json->>'underlyingWorkId') IS NOT NULL))
                 GROUP BY 1, 2, 3`,
                [
                  timezone || "UTC",
                  userId,
                  fromDate,
                  toDate,
                  isOwner,
                  allowedVisibilities,
                ],
              )
              .then((r) => r.rows),
            this.db.$client
              .query<{
                mediaType: string;
                workType: string;
                dayOfWeek: number;
                hourBlock: number;
                count: number;
                seconds: number;
              }>(
                `SELECT
                   CASE
                     WHEN media_type = 'live_tv' AND coalesce(domain_metadata_json->>'mediaKind', original_values_json->>'mediaKind', source_app) = 'audio' THEN 'music'
                     ELSE media_type
                   END AS "mediaType",
                   work_type AS "workType",
                   EXTRACT(DOW FROM started_at AT TIME ZONE $1)::int AS "dayOfWeek",
                   (FLOOR(EXTRACT(HOUR FROM started_at AT TIME ZONE $1) / 4) * 4)::int AS "hourBlock",
                   count(*)::int AS "count",
                   coalesce(sum(active_duration_seconds), 0)::double precision AS "seconds"
                 FROM consumption_sessions
                 WHERE user_id = $2
                   AND dismissed_at IS NULL
                   AND merged_into_session_id IS NULL
                   AND started_at >= $3
                   AND ($4::timestamptz IS NULL OR started_at <= $4)
                   AND ($5::boolean OR visibility = ANY($6::text[]))
                   AND NOT (media_type = 'live_tv' AND (NOT $5::boolean OR coalesce(domain_metadata_json->>'underlyingWorkId', original_values_json->>'underlyingWorkId') IS NOT NULL))
                   AND coalesce(active_duration_seconds, 0) > 0
                 GROUP BY 1, 2, 3, 4`,
                [
                  timezone || "UTC",
                  userId,
                  fromDate,
                  toDate,
                  isOwner,
                  allowedVisibilities,
                ],
              )
              .then((r) => r.rows),
            this.db.$client
              .query<{
                workType: string;
                workId: string;
              }>(
                `SELECT work_type AS "workType", work_id AS "workId"
                 FROM consumption_sessions
                 WHERE user_id = $1
                   AND dismissed_at IS NULL
                   AND merged_into_session_id IS NULL
                   AND started_at >= $2
                   AND ($3::timestamptz IS NULL OR started_at <= $3)
                   AND ($4::boolean OR visibility = ANY($5::text[]))
                   AND NOT (media_type = 'live_tv' AND (NOT $4::boolean OR coalesce(domain_metadata_json->>'underlyingWorkId', original_values_json->>'underlyingWorkId') IS NOT NULL))
                 GROUP BY work_type, work_id
                 ORDER BY count(*) DESC
                 LIMIT 50`,
                [userId, fromDate, toDate, isOwner, allowedVisibilities],
              )
              .then((r) => r.rows),
          ])
        : [[], [], []];

    // Fetch intervals only for sessions that actually carry interval rows,
    // and run interval lookup, snapshot resolution, and derived comic coverage in parallel.
    const intervalSessionIds = sessions
      .filter(
        (s) =>
          s.intervalPrecision !== "aggregate_only" &&
          s.intervalPrecision !== "unknown",
      )
      .map((s) => s.id);

    // Collect distinct subjects needing snapshot resolution in one batch
    const subjectsToResolve: SnapshotSubject[] = [];
    const seenSubject = new Set<string>();
    const UUID_RE =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const enqueueSubject = (subjectType: string, subjectId: string) => {
      const norm = normalizeSubjectType(subjectType);
      if (
        norm !== "book" &&
        norm !== "audiobook" &&
        norm !== "movie" &&
        !UUID_RE.test(subjectId)
      ) {
        return;
      }
      const mt = canonicalToStatsMediaType(mediaTypeForSubjectType(norm), norm);
      if (mediaType !== null && mt !== mediaType) return;
      const key = `${norm}:${subjectId}`;
      if (seenSubject.has(key)) return;
      seenSubject.add(key);
      subjectsToResolve.push({ subjectType: norm, subjectId });
    };

    const occWorkSet = new Set(
      allOccWorkKeys.map(
        (r) => `${normalizeSubjectType(r.workType)}:${r.workId}`,
      ),
    );

    for (const occ of occurrences) enqueueSubject(occ.workType, occ.workId);
    for (const pr of progressRows) {
      const key = `${normalizeSubjectType(pr.workType)}:${pr.workId}`;
      if (!occWorkSet.has(key)) enqueueSubject(pr.workType, pr.workId);
    }
    for (const r of ratingRows) enqueueSubject(r.subjectType, r.subjectId);
    for (const sw of topSessionWorks) enqueueSubject(sw.workType, sw.workId);

    const [intervals, snapshotMap, coveredComics] = await Promise.all([
      intervalSessionIds.length > 0
        ? this.db
            .select()
            .from(schema.consumptionSessionIntervals)
            .where(
              inArray(
                schema.consumptionSessionIntervals.sessionId,
                intervalSessionIds,
              ),
            )
        : Promise.resolve([]),
      subjectsToResolve.length > 0
        ? this.snapshots.resolveBatch(subjectsToResolve)
        : Promise.resolve(
            new Map() as Awaited<ReturnType<SnapshotResolver["resolveBatch"]>>,
          ),
      isOwner && (mediaType === null || mediaType === "comics")
        ? this.db.$client
            .query<{
              id: string;
              title: string;
              slug: string;
              completedAt: Date;
            }>(
              `SELECT DISTINCT ON (c.id) c.id, c.title, c.slug,
                 source.completed_at AS "completedAt"
               FROM comics c
               JOIN library_memberships target_lm ON target_lm.user_id = $1
                 AND target_lm.target_type = 'comic' AND target_lm.target_id = c.id
               JOIN comic_collection_entries ce ON ce.coverage_type = 'full'
                 AND (
                   ce.collected_comic_id = c.id OR (
                     ce.collected_comic_id IS NULL AND ce.issue_number_text = c.issue_number_text
                     AND EXISTS (SELECT 1 FROM comic_series s WHERE s.id = c.series_id
                       AND lower(trim(s.title)) = lower(trim(ce.series_title)))
                   )
                 )
               JOIN library_memberships source_lm ON source_lm.user_id = $1
                 AND source_lm.target_type = 'comic' AND source_lm.target_id = ce.collection_comic_id
               JOIN LATERAL (
                 SELECT ro.completed_at FROM consumption_occurrences ro
                 WHERE ro.user_id = $1 AND ro.work_type = 'comic'
                   AND ro.work_id = ce.collection_comic_id AND ro.status = 'completed'
                   AND ro.dismissed_at IS NULL
                 UNION ALL
                 SELECT wrr.updated_at FROM work_consumption_records wrr
                 WHERE wrr.user_id = $1 AND wrr.work_type = 'comic'
                   AND wrr.work_id = ce.collection_comic_id AND wrr.status = 'completed'
                   AND NOT EXISTS (SELECT 1 FROM consumption_occurrences ro
                     WHERE ro.user_id = $1 AND ro.work_type = 'comic'
                       AND ro.work_id = wrr.work_id AND ro.status = 'completed'
                       AND ro.dismissed_at IS NULL)
               ) source ON ($2::timestamptz IS NULL OR source.completed_at >= $2)
                 AND ($3::timestamptz IS NULL OR source.completed_at <= $3)
               WHERE NOT EXISTS (
                 SELECT 1 FROM consumption_occurrences ro WHERE ro.user_id = $1
                   AND ro.work_type = 'comic' AND ro.work_id = c.id AND ro.status = 'completed'
                   AND ro.dismissed_at IS NULL
               ) AND NOT EXISTS (
                 SELECT 1 FROM work_consumption_records wrr WHERE wrr.user_id = $1
                   AND wrr.work_type = 'comic' AND wrr.work_id = c.id AND wrr.status = 'completed'
               )
               ORDER BY c.id, source.completed_at DESC, ce.collection_comic_id`,
              [userId, fromDate, toDate],
            )
            .then((r) => r.rows)
        : Promise.resolve([]),
    ]);

    const intervalsBySession = new Map<
      string,
      Array<typeof schema.consumptionSessionIntervals.$inferSelect>
    >();
    for (const iv of intervals) {
      const list = intervalsBySession.get(iv.sessionId) ?? [];
      list.push(iv);
      intervalsBySession.set(iv.sessionId, list);
    }

    const facts: FactRow[] = [];

    // Emit occurrence completions
    for (const occ of occurrences) {
      const normType = normalizeSubjectType(occ.workType);
      const mt = canonicalToStatsMediaType(
        mediaTypeForSubjectType(normType),
        normType,
      );
      if (mediaType !== null && mt !== mediaType) continue;
      const resolved = snapshotMap.get(`${normType}:${occ.workId}`);
      facts.push({
        kind: "completed",
        mediaType: mt,
        subjectType: normType,
        subjectId: occ.workId,
        occurredAt: occ.completedAt ?? occ.updatedAt,
        value: 1,
        unit: "count",
        ratingScale: null,
        occurrenceNumber: occ.occurrenceNumber ?? 1,
        snapshot:
          resolved?.snapshot ??
          (occ.workSnapshotJson as Record<string, unknown> | null) ??
          {},
      });
    }

    // Emit representationProgress completion fallback (only where no occurrence exists)
    for (const pr of progressRows) {
      const normType = normalizeSubjectType(pr.workType);
      if (occWorkSet.has(`${normType}:${pr.workId}`)) continue;
      const mt = canonicalToStatsMediaType(
        mediaTypeForSubjectType(normType),
        normType,
      );
      if (mediaType !== null && mt !== mediaType) continue;
      const resolved = snapshotMap.get(`${normType}:${pr.workId}`);
      facts.push({
        kind: "completed",
        mediaType: mt,
        subjectType: normType,
        subjectId: pr.workId,
        occurredAt: pr.completedAt ?? pr.updatedAt,
        value: 1,
        unit: "count",
        ratingScale: null,
        snapshot:
          resolved?.snapshot ??
          (pr.workSnapshotJson as Record<string, unknown> | null) ??
          {},
      });
    }

    // Emit session facts + gather intervals for overlap-safe duration calculation
    const overlapSessions: SessionWithIntervals[] = [];

    for (const gs of groupedSessions) {
      const normType = normalizeSubjectType(gs.workType);
      const mt = canonicalToStatsMediaType(gs.mediaType, normType);
      if (mediaType !== null && mt !== mediaType) continue;
      facts.push({
        kind: "session",
        mediaType: mt,
        subjectType: normType,
        subjectId: `${mt}:${gs.dayKey}`,
        occurredAt: new Date(`${gs.dayKey}T12:00:00.000Z`),
        value: gs.totalSeconds,
        unit: "seconds",
        ratingScale: null,
        sessionCount: gs.sessionCount,
        snapshot: {},
      });
    }

    for (const sess of sessions) {
      const normType = normalizeSubjectType(sess.workType);
      if (sess.mediaType === "live_tv") {
        if (!isOwner) continue;
        const meta = (sess.domainMetadataJson ??
          sess.originalValuesJson ??
          {}) as {
          mediaKind?: string;
          underlyingWorkId?: string | null;
        };
        if (meta.underlyingWorkId != null) continue;
        const mapped: StatsMediaType =
          (meta.mediaKind ?? sess.sourceApp) === "audio" ? "music" : "live_tv";
        if (mediaType !== null && mapped !== mediaType) continue;
        facts.push({
          kind: "session",
          mediaType: mapped,
          subjectType: normType,
          subjectId: sess.workId,
          occurredAt: sess.endedAt ?? sess.startedAt,
          value: sess.activeDurationSeconds ?? 0,
          unit: "seconds",
          ratingScale: null,
          snapshot: {},
        });
        overlapSessions.push({
          session: sess,
          intervals: intervalsBySession.get(sess.id) ?? [],
        });
        continue;
      }

      const mt = canonicalToStatsMediaType(sess.mediaType, normType);
      if (mediaType !== null && mt !== mediaType) continue;

      const activeSec = sess.activeDurationSeconds ?? 0;
      if (activeSec > 0) {
        facts.push({
          kind: "session",
          mediaType: mt,
          subjectType: normType,
          subjectId: sess.workId,
          occurredAt: sess.startedAt,
          value: activeSec,
          unit: "seconds",
          ratingScale: null,
          snapshot: {},
        });
        overlapSessions.push({
          session: sess,
          intervals: intervalsBySession.get(sess.id) ?? [],
        });
      } else if (sess.completedDuringSession) {
        facts.push({
          kind: "play",
          mediaType: mt,
          subjectType: normType,
          subjectId: sess.workId,
          occurredAt: sess.endedAt ?? sess.startedAt,
          value: 1,
          unit: "plays",
          ratingScale: null,
          snapshot: {},
        });
      }
    }

    // Emit canonical rating facts
    for (const r of ratingRows) {
      const normType = normalizeSubjectType(r.subjectType);
      const mt = canonicalToStatsMediaType(
        mediaTypeForSubjectType(normType),
        normType,
      );
      if (mediaType !== null && mt !== mediaType) continue;
      const resolved = snapshotMap.get(`${normType}:${r.subjectId}`);
      const is10Scale = r.sourceScale === "10_point";
      const canonicalScore = r.canonicalScore ?? r.rating * 20;
      const displayVal = is10Scale
        ? (r.sourceValue ?? Math.round((canonicalScore / 10) * 10) / 10)
        : r.rating;

      facts.push({
        kind: "rated",
        mediaType: mt,
        subjectType: normType,
        subjectId: r.subjectId,
        occurredAt: r.updatedAt,
        value: displayVal,
        unit: is10Scale ? "points" : "stars",
        ratingScale: is10Scale ? 10 : 5,
        canonicalScore,
        snapshot:
          resolved?.snapshot ??
          (r.workSnapshotJson as Record<string, unknown> | null) ??
          {},
      });
    }

    // Owner-only derived full collected-edition comics coverage (<= upper bound)
    if (coveredComics.length > 0) {
      for (const covered of coveredComics) {
        facts.push({
          kind: "completed",
          mediaType: "comics",
          subjectType: "comic",
          subjectId: covered.id,
          occurredAt: covered.completedAt,
          value: 1,
          unit: "count",
          ratingScale: null,
          snapshot: {
            title: covered.title,
            href: `/comics/${covered.slug}`,
            derivedCoverage: true,
          },
        });
      }
    }

    const overlapSummary =
      overlapSessions.length > 0
        ? computeOverlapSafeDuration(overlapSessions)
        : null;
    const uniqueElapsedSeconds =
      overlapSummary != null ? overlapSummary.uniqueActiveSecondsMin : null;

    let sqlTimeOfDay: StatsTimeOfDayCell[] | null = null;
    if (useSqlSessionRollup) {
      const cellMap = new Map<string, { count: number; seconds: number }>();
      for (const row of sqlTimeOfDayRows) {
        const normType = normalizeSubjectType(row.workType);
        const mt = canonicalToStatsMediaType(row.mediaType, normType);
        if (mediaType !== null && mt !== mediaType) continue;
        const key = `${row.dayOfWeek}:${row.hourBlock}`;
        const cur = cellMap.get(key) ?? { count: 0, seconds: 0 };
        cur.count += row.count;
        cur.seconds += row.seconds;
        cellMap.set(key, cur);
      }
      sqlTimeOfDay = [];
      for (let d = 0; d < 7; d++) {
        for (let h = 0; h < 24; h += 4) {
          const val = cellMap.get(`${d}:${h}`) ?? { count: 0, seconds: 0 };
          sqlTimeOfDay.push({
            dayOfWeek: d,
            hourBlock: h,
            count: val.count,
            seconds: val.seconds,
          });
        }
      }
    }

    return { facts, uniqueElapsedSeconds, sqlTimeOfDay };
  }
}

function snapshotOf(snapshot: Record<string, unknown>): SnapshotData {
  return snapshot as SnapshotData;
}

function dayKeyInTz(date: Date, timezone: string): string {
  return timezone === "UTC"
    ? date.toISOString().slice(0, 10)
    : localDayKey(date, timezone);
}

function monthKeyInTz(date: Date, timezone: string): string {
  return timezone === "UTC"
    ? date.toISOString().slice(0, 7)
    : localMonthKey(date, timezone);
}

export function aggregateFacts(
  rows: FactRow[],
  range: { from: string | null; to: string | null },
  timezone = "UTC",
  uniqueElapsedSeconds: number | null = null,
): Omit<StatsResponse, "profile" | "range"> {
  const completed = rows.filter((r) => r.kind === "completed");
  const rated = rows.filter((r) => r.kind === "rated");
  const sessions = rows.filter((r) => r.kind === "session");

  const domainCounts = STATS_MEDIA_TYPES.map((mediaType) => {
    const domainCompletions = completed.filter(
      (fact) => fact.mediaType === mediaType,
    );
    return {
      mediaType,
      count: domainCompletions.length,
      ...(mediaType === "comics"
        ? {
            uniqueCount: new Set(
              domainCompletions.map((fact) => fact.subjectId),
            ).size,
          }
        : {}),
    };
  }).filter((domain) => domain.count > 0);

  const totalCompleted = completed.length;
  const rawSessionSeconds = sessions.reduce(
    (sum, r) => sum + (r.value || 0),
    0,
  );
  const readingSeconds =
    uniqueElapsedSeconds !== null ? uniqueElapsedSeconds : rawSessionSeconds;

  const activeDays = new Set(
    rows.map((r) => dayKeyInTz(r.occurredAt, timezone)),
  ).size;

  const media = STATS_MEDIA_TYPES.filter((mt) =>
    rows.some((r) => r.mediaType === mt),
  ).map((mediaType) => ({
    mediaType,
    label: mediaType,
  }));

  const { ticks, buckets } = buildTimeSeries(
    rows,
    range.from,
    range.to,
    timezone,
  );

  const rating = buildRating(rated);
  const genres = buildGenres(completed);
  const creators = buildCreators(completed);
  const releaseYears = buildReleaseYears(completed);
  const duration = buildDuration(completed);
  const highlights = buildHighlights(rated);
  const heatmap = buildHeatmap(rows, range, timezone);

  return {
    headline: {
      domainCounts,
      totalCompleted,
      activeDays,
      readingSeconds,
    },
    media,
    timeSeries: { ticks, buckets },
    rating,
    genres,
    creators,
    releaseYears,
    duration,
    highlights,
    heatmap,
  };
}

function buildTimeSeries(
  rows: FactRow[],
  from: string | null,
  to: string | null,
  timezone: string,
): {
  ticks: { key: string; label: string }[];
  buckets: {
    key: string;
    completed: number;
    sessions: number;
    plays: number;
    readingSeconds: number;
  }[];
} {
  const byMonth = new Map<
    string,
    {
      completed: number;
      sessions: number;
      plays: number;
      readingSeconds: number;
    }
  >();

  let earliest: Date | null = null;
  let latest: Date | null = null;

  for (const row of rows) {
    if (!earliest || row.occurredAt < earliest) earliest = row.occurredAt;
    if (!latest || row.occurredAt > latest) latest = row.occurredAt;
    const key = monthKeyInTz(row.occurredAt, timezone);
    let bucket = byMonth.get(key);
    if (!bucket) {
      bucket = { completed: 0, sessions: 0, plays: 0, readingSeconds: 0 };
      byMonth.set(key, bucket);
    }
    if (row.kind === "completed") bucket.completed += 1;
    else if (row.kind === "session") {
      bucket.sessions += row.sessionCount ?? 1;
      bucket.readingSeconds += row.value || 0;
    } else if (row.kind === "play") bucket.plays += 1;
  }

  // Clamp All-Time series to the user's actual first/last activity instead of
  // generating 670+ empty monthly buckets back to 1970-01-01.
  const isAllTime =
    (from === null || from === STATS_ALL_TIME_FROM) && to === null;
  if (isAllTime && !earliest) {
    return { ticks: [], buckets: [] };
  }

  const start = isAllTime
    ? earliest!
    : new Date(`${from ?? STATS_ALL_TIME_FROM}T00:00:00.000Z`);
  const endDate =
    to === null
      ? latest && latest > new Date()
        ? latest
        : new Date()
      : new Date(`${to}T00:00:00.000Z`);

  const stream = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1),
  );
  const end = new Date(
    Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), 1),
  );

  const ticks: { key: string; label: string }[] = [];
  const buckets = [];

  while (stream.getTime() <= end.getTime()) {
    const key = stream.toISOString().slice(0, 7);
    const label = `${MONTHS[stream.getUTCMonth()]} ${String(
      stream.getUTCFullYear(),
    ).slice(2)}`;
    ticks.push({ key, label });
    buckets.push({
      key,
      completed: 0,
      sessions: 0,
      plays: 0,
      readingSeconds: 0,
      ...(byMonth.get(key) ?? {}),
    });
    stream.setUTCMonth(stream.getUTCMonth() + 1);
  }

  return { ticks, buckets };
}

const MONTHS = [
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
];

function normalizedRatingForScale(
  fact: FactRow,
  targetScale: StatsRatingScale,
): number {
  const canonical =
    fact.canonicalScore != null
      ? fact.canonicalScore
      : fact.ratingScale === 10
        ? fact.value * 10
        : fact.value * 20;
  return targetScale === 10
    ? Math.round((canonical / 10) * 100) / 100
    : Math.round((canonical / 20) * 100) / 100;
}

function buildRating(facts: FactRow[]): StatsResponse["rating"] {
  if (facts.length === 0) {
    return { bucketSize: 5, avg: null, count: 0, distribution: [] };
  }
  const bucketSize = pickBucketSize(facts);
  const hasMixedScales =
    new Set(facts.map((f) => (f.ratingScale === 10 ? 10 : 5))).size > 1;
  const distribution = new Map<number, number>();
  let sum = 0;

  for (const fact of facts) {
    const val = hasMixedScales
      ? normalizedRatingForScale(fact, bucketSize)
      : fact.value;
    sum += val;
    const bucket = Math.round(val * 2) / 2;
    distribution.set(bucket, (distribution.get(bucket) ?? 0) + 1);
  }

  return {
    bucketSize,
    avg: Math.round((sum / facts.length) * 100) / 100,
    count: facts.length,
    distribution: Array.from(distribution.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([value, count]) => ({ value, count })),
  };
}

function pickBucketSize(facts: FactRow[]): StatsRatingScale {
  const scales = facts
    .map((f) => f.ratingScale)
    .filter((s): s is StatsRatingScale => s === 5 || s === 10);
  if (scales.length === 0) return 5;
  const min = Math.min(...scales);
  return min === 10 ? 10 : 5;
}

function buildGenres(completed: FactRow[]): StatsResponse["genres"] {
  const counts = new Map<string, number>();
  for (const fact of completed) {
    for (const genre of snapshotOf(fact.snapshot).genres ?? []) {
      if (!genre.name) continue;
      counts.set(genre.name, (counts.get(genre.name) ?? 0) + 1);
    }
  }
  const total = completed.length || 1;
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([name, count]) => ({
      name,
      count,
      share: Math.round((count / total) * 1000) / 10,
    }));
}

function buildCreators(completed: FactRow[]): StatsResponse["creators"] {
  const counts = new Map<
    string,
    { role: string; name: string; peopleId: string | null; count: number }
  >();
  for (const fact of completed) {
    for (const creator of snapshotOf(fact.snapshot).creators ?? []) {
      if (!creator.name) continue;
      const key = `${creator.role ?? "creator"}\u0000${creator.name}`;
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(key, {
          role: creator.role ?? "creator",
          name: creator.name,
          peopleId: creator.peopleId ?? null,
          count: 1,
        });
      }
    }
  }
  return Array.from(counts.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 12)
    .map(({ role, name, peopleId, count }) => ({
      role,
      name,
      peopleId,
      count,
    }));
}

function buildReleaseYears(
  completed: FactRow[],
): StatsResponse["releaseYears"] {
  const counts = new Map<number, number>();
  for (const fact of completed) {
    const year = snapshotOf(fact.snapshot).releaseYear;
    if (!year) continue;
    counts.set(year, (counts.get(year) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([year, count]) => ({ year, count }));
}

function buildDuration(completed: FactRow[]): StatsResponse["duration"] {
  if (completed.length === 0) return null;
  const durations = completed
    .map((fact) => snapshotOf(fact.snapshot).durationSeconds)
    .filter((d): d is number => typeof d === "number" && d > 0);
  if (durations.length === 0) return null;
  const total = durations.reduce((sum, d) => sum + d, 0);
  return {
    completedCount: durations.length,
    avgSeconds: Math.round(total / durations.length),
    totalSeconds: total,
  };
}

function buildHighlights(facts: FactRow[]): StatsResponse["highlights"] {
  const sorted = [...facts]
    .filter((fact) => fact.value > 0)
    .sort((a, b) => {
      const aNorm = normalizedRatingForScale(a, 5);
      const bNorm = normalizedRatingForScale(b, 5);
      return bNorm - aNorm || b.occurredAt.getTime() - a.occurredAt.getTime();
    });
  return sorted
    .filter((fact) => {
      const title = snapshotOf(fact.snapshot).title;
      return typeof title === "string" && title.trim().length > 0;
    })
    .slice(0, 12)
    .map((fact) => {
      const s = snapshotOf(fact.snapshot);
      return {
        subjectType: fact.subjectType,
        subjectId: fact.subjectId,
        title: s.title!.trim(),
        subtitle: s.subtitle ?? null,
        href: s.href ?? null,
        rating: fact.value,
        ratingScale: fact.ratingScale === 10 ? 10 : 5,
        coverFileId: s.coverFileId ?? null,
      };
    });
}

function buildHeatmap(
  rows: FactRow[],
  range: { from: string | null; to: string | null },
  timezone: string,
): StatsResponse["heatmap"] {
  const toDate =
    range.to === null ? new Date() : new Date(`${range.to}T23:59:59.999Z`);
  let windowStart: Date;
  if (range.from && range.from !== STATS_ALL_TIME_FROM) {
    const parsedFrom = new Date(`${range.from}T00:00:00.000Z`);
    const spanDays = Math.round(
      (toDate.getTime() - parsedFrom.getTime()) / 86_400_000,
    );
    if (spanDays <= 45) {
      windowStart = parsedFrom;
    } else {
      windowStart = new Date(
        Date.UTC(toDate.getUTCFullYear(), toDate.getUTCMonth(), 1),
      );
      windowStart.setUTCFullYear(windowStart.getUTCFullYear() - 1);
    }
  } else {
    windowStart = new Date(
      Date.UTC(toDate.getUTCFullYear(), toDate.getUTCMonth(), 1),
    );
    windowStart.setUTCFullYear(windowStart.getUTCFullYear() - 1);
  }
  const windowStartKey = windowStart.toISOString().slice(0, 10);

  const days = new Map<string, number>();
  for (const row of rows) {
    const key = dayKeyInTz(row.occurredAt, timezone);
    if (key >= windowStartKey) {
      days.set(key, (days.get(key) ?? 0) + (row.sessionCount ?? 1));
    }
  }

  const result: { day: string; count: number }[] = [];
  const cursor = new Date(windowStart);
  while (cursor.getTime() <= toDate.getTime()) {
    const key = cursor.toISOString().slice(0, 10);
    result.push({ day: key, count: days.get(key) ?? 0 });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return result;
}

function computeStreaks(
  facts: FactRow[],
  _range: StatsRange,
  timezone: string,
): StatsStreakSummary {
  const computeForDays = (daySet: Set<string>) => {
    if (daySet.size === 0) return { currentStreak: 0, longestStreak: 0 };
    const sorted = [...daySet].sort();
    let longest = 1;
    let run = 1;
    for (let i = 1; i < sorted.length; i++) {
      const prev = new Date(`${sorted[i - 1]}T00:00:00Z`).getTime();
      const curr = new Date(`${sorted[i]}T00:00:00Z`).getTime();
      if (Math.round((curr - prev) / 86_400_000) === 1) {
        run += 1;
        if (run > longest) longest = run;
      } else {
        run = 1;
      }
    }
    const todayKey = dayKeyInTz(new Date(), timezone);
    const yesterdayKey = dayKeyInTz(
      new Date(Date.now() - 86_400_000),
      timezone,
    );
    let anchor = daySet.has(todayKey)
      ? todayKey
      : daySet.has(yesterdayKey)
        ? yesterdayKey
        : null;
    let current = 0;
    while (anchor && daySet.has(anchor)) {
      current += 1;
      anchor = new Date(new Date(`${anchor}T00:00:00Z`).getTime() - 86_400_000)
        .toISOString()
        .slice(0, 10);
    }
    return { currentStreak: current, longestStreak: longest };
  };

  const allDays = new Set(facts.map((f) => dayKeyInTz(f.occurredAt, timezone)));
  const overall = computeForDays(allDays);
  const domainStreaks = STATS_MEDIA_TYPES.map((mediaType) => {
    const days = new Set(
      facts
        .filter((f) => f.mediaType === mediaType)
        .map((f) => dayKeyInTz(f.occurredAt, timezone)),
    );
    if (days.size === 0) return null;
    const res = computeForDays(days);
    return {
      mediaType,
      currentStreak: res.currentStreak,
      longestStreak: res.longestStreak,
    };
  }).filter((d): d is NonNullable<typeof d> => d !== null);

  return {
    currentOverallStreak: overall.currentStreak,
    longestStreakInRange: overall.longestStreak,
    domainStreaks,
  };
}

function computeTimeOfDay(
  facts: FactRow[],
  timezone: string,
  sqlTimeOfDay: StatsTimeOfDayCell[] | null = null,
): StatsTimeOfDayCell[] {
  const grid = new Map<string, { count: number; seconds: number }>();
  if (sqlTimeOfDay) {
    for (const cell of sqlTimeOfDay) {
      grid.set(`${cell.dayOfWeek}:${cell.hourBlock}`, {
        count: cell.count,
        seconds: cell.seconds,
      });
    }
  }
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone || "UTC",
    weekday: "short",
    hour: "2-digit",
    hour12: false,
  });
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  for (const f of facts) {
    const parts = fmt.formatToParts(f.occurredAt);
    const wd = parts.find((p) => p.type === "weekday")?.value ?? "Sun";
    const hr = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
    const dayOfWeek = weekdayMap[wd] ?? 0;
    const hourBlock = Math.floor((hr % 24) / 4) * 4;
    const key = `${dayOfWeek}:${hourBlock}`;
    const cur = grid.get(key) ?? { count: 0, seconds: 0 };
    cur.count += 1;
    if (f.unit === "seconds") cur.seconds += f.value;
    grid.set(key, cur);
  }
  const out: StatsTimeOfDayCell[] = [];
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h += 4) {
      const val = grid.get(`${d}:${h}`) ?? { count: 0, seconds: 0 };
      out.push({
        dayOfWeek: d,
        hourBlock: h,
        count: val.count,
        seconds: val.seconds,
      });
    }
  }
  return out;
}

function buildGroundedInsights(
  base: Omit<StatsResponse, "profile" | "range">,
  streaks: StatsStreakSummary,
  cawpile: StatsCawpileDimension[],
  repeatSummary: StatsRepeatSummary,
): StatsInsight[] {
  const insights: StatsInsight[] = [];
  if (base.genres.length > 0) {
    insights.push({
      id: "top-genre",
      text: `${base.genres[0].name} was your most-explored genre (${base.genres[0].count} completed).`,
      tone: "discovery",
    });
  }
  if (base.creators.length > 0) {
    insights.push({
      id: "top-creator",
      text: `${base.creators[0].name} led your creators with ${base.creators[0].count} completed works.`,
      tone: "neutral",
    });
  }
  if (streaks.currentOverallStreak >= 2) {
    insights.push({
      id: "streak",
      text: `You are on a ${streaks.currentOverallStreak}-day consumption streak.`,
      tone: "positive",
    });
  }
  if (cawpile.length > 0) {
    const topDim = [...cawpile].sort((a, b) => b.avgScore - a.avgScore)[0];
    insights.push({
      id: "cawpile-top",
      text: `${topDim.name} is your highest-rated dimension (${topDim.avgScore}/10, n=${topDim.count}).`,
      tone: "positive",
    });
  }
  if (repeatSummary.repeatCount > 0) {
    insights.push({
      id: "repeats",
      text: `${repeatSummary.repeatCount} repeat completion${repeatSummary.repeatCount === 1 ? "" : "s"} alongside ${repeatSummary.originalCount} first-time completion${repeatSummary.originalCount === 1 ? "" : "s"}.`,
      tone: "neutral",
    });
  }
  return insights;
}
