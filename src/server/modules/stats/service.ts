import {
  and,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  type SQL,
} from "drizzle-orm";
import {
  isAllTimeRange,
  isStatsMediaType,
  resolveAllTimeRange,
  resolveStatsRange,
  STATS_ALL_TIME_FROM,
  STATS_MEDIA_TYPES,
  type StatsFactKind,
  type StatsMediaType,
  type StatsRange,
  type StatsRatingScale,
  type StatsResponse,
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
import {
  mediaTypeForSubjectType,
  normalizeSubjectType,
  SnapshotResolver,
  type SnapshotSubject,
} from "./snapshot.js";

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

export function resolveStatsRequestRange(
  from: string | null,
  to: string | null,
  now: Date = new Date(),
): StatsRange {
  if (isAllTimeRange(from, to)) return resolveAllTimeRange();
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
  ): Promise<StatsResponse> {
    const resolved = await this.profiles.resolveProfileHandle(handle);
    const user =
      resolved?.user ??
      (await this.db.query.users.findFirst({
        where: eq(schema.users.profileHandle, handle.trim().toLowerCase()),
      }));
    if (!user) throw new NotFoundError("Profile not found");
    return this.getForUser(user.id, viewerId, from, to, mediaType);
  }

  async getForUser(
    userId: string,
    viewerId: string | null,
    from: string | null,
    to: string | null,
    mediaType?: string,
  ): Promise<StatsResponse> {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        userId,
      )
    ) {
      return this.getForHandle(userId, viewerId, from, to, mediaType);
    }
    const user = await this.profiles.findById(userId);
    if (!user) throw new NotFoundError("Profile not found");

    const canView = await this.profiles.canViewProfileAsync(user, viewerId);
    if (!canView) throw new NotFoundError("Profile not found");

    const isOwner = viewerId != null && user.id === viewerId;
    const range = resolveStatsRequestRange(from, to);

    const prefRow = await this.db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, user.id),
      columns: { timezone: true },
    });
    const timezone = prefRow?.timezone || "UTC";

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

      const { facts, uniqueElapsedSeconds } = await this.queryCanonicalFacts({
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

      // Filter highlights & non-owner rating facts by per-subject viewer disclosure
      const disclosedHighlights = [];
      const aggregated = aggregateFacts(
        facts,
        range,
        timezone,
        uniqueElapsedSeconds,
      );
      if (
        canSeeRatings &&
        viewerId != null &&
        aggregated.highlights.length > 0
      ) {
        const checks = await Promise.all(
          aggregated.highlights.map(async (h) => ({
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
        range,
        ...aggregated,
        highlights: disclosedHighlights,
      };
    }

    const { facts, uniqueElapsedSeconds } = await this.queryCanonicalFacts({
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

    return {
      profile: {
        id: user.id,
        displayName: user.displayName,
        discriminator: user.discriminator,
        profileHandle: user.profileHandle,
      },
      range,
      ...aggregateFacts(facts, range, timezone, uniqueElapsedSeconds),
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
  }): Promise<{ facts: FactRow[]; uniqueElapsedSeconds: number | null }> {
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

    const [occurrences, allOccWorkKeys, sessions, progressRows, ratingRows] =
      await Promise.all([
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
          .select()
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
    const enqueueSubject = (subjectType: string, subjectId: string) => {
      const norm = normalizeSubjectType(subjectType);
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
          (meta.mediaKind ?? sess.sourceApp) === "audio" ? "music" : "tv";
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

    return { facts, uniqueElapsedSeconds };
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
      bucket.sessions += 1;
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
  return sorted.slice(0, 8).map((fact) => {
    const s = snapshotOf(fact.snapshot);
    return {
      subjectType: fact.subjectType,
      subjectId: fact.subjectId,
      title: s.title ?? fact.subjectId,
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
  const windowStart = new Date(
    Date.UTC(toDate.getUTCFullYear(), toDate.getUTCMonth(), 1),
  );
  windowStart.setUTCFullYear(windowStart.getUTCFullYear() - 1);
  const windowStartKey = windowStart.toISOString().slice(0, 10);

  const days = new Map<string, number>();
  for (const row of rows) {
    const key = dayKeyInTz(row.occurredAt, timezone);
    if (key >= windowStartKey) {
      days.set(key, (days.get(key) ?? 0) + 1);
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
