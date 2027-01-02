import { and, desc, eq, isNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type {
  StatsExtendedMetrics,
  StatsMediaType,
  StatsResponse,
  StatsTimeOfDayCell,
} from "../../../shared/stats.js";

export interface ExtendedFactInput {
  kind: string;
  mediaType: StatsMediaType;
  subjectType: string;
  subjectId: string;
  occurredAt: Date;
  value: number;
  unit: string;
  canonicalScore?: number | null;
  occurrenceNumber?: number;
  sessionCount?: number;
  snapshot: Record<string, unknown>;
}

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export async function computeStatsExtendedMetrics(params: {
  db: Database;
  userId: string;
  isOwner: boolean;
  includeRatings: boolean;
  includeHistory: boolean;
  domainFilter: StatsMediaType | null;
  facts: ExtendedFactInput[];
  base: Omit<StatsResponse, "profile" | "range">;
  timeOfDay: StatsTimeOfDayCell[];
  uniqueElapsedSeconds: number | null;
  pagesRead: number | null;
}): Promise<StatsExtendedMetrics> {
  const {
    db,
    userId,
    isOwner,
    includeRatings,
    includeHistory,
    domainFilter,
    facts,
    base,
    timeOfDay,
    uniqueElapsedSeconds,
    pagesRead,
  } = params;

  const completed = facts.filter((f) => f.kind === "completed");
  const rated = includeRatings ? facts.filter((f) => f.kind === "rated") : [];
  const sessions = facts.filter((f) => f.kind === "session");
  const plays = facts.filter((f) => f.kind === "play");

  // 1. Hourly & Weekday activity from canonical timeOfDay grid
  const hourBuckets = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    count: 0,
    seconds: 0,
  }));
  const weekdayMap = new Map<number, { count: number; seconds: number }>();
  for (const cell of timeOfDay) {
    if (cell.count <= 0) continue;
    const hr = Math.max(0, Math.min(23, cell.hourBlock));
    hourBuckets[hr]!.count += cell.count;
    hourBuckets[hr]!.seconds += cell.seconds;
    const wd = weekdayMap.get(cell.dayOfWeek) ?? { count: 0, seconds: 0 };
    wd.count += cell.count;
    wd.seconds += cell.seconds;
    weekdayMap.set(cell.dayOfWeek, wd);
  }
  const weekdayOrder = [1, 2, 3, 4, 5, 6, 0];
  const weekdayActivity = weekdayOrder.map((dayIndex) => {
    const val = weekdayMap.get(dayIndex) ?? { count: 0, seconds: 0 };
    return {
      dayIndex,
      label: WEEKDAY_LABELS[dayIndex]!,
      count: val.count,
      seconds: val.seconds,
    };
  });

  // 2. Session duration histogram (only for unrolled individual session facts)
  const durBins = [
    { key: "lt15", label: "<15m", count: 0 },
    { key: "15_30", label: "15–30m", count: 0 },
    { key: "30_60", label: "30–60m", count: 0 },
    { key: "60_120", label: "1–2h", count: 0 },
    { key: "gt120", label: "2h+", count: 0 },
  ];
  for (const s of sessions) {
    if (s.sessionCount != null || s.value <= 0) continue;
    const mins = s.value / 60;
    if (mins < 15) durBins[0]!.count += 1;
    else if (mins < 30) durBins[1]!.count += 1;
    else if (mins < 60) durBins[2]!.count += 1;
    else if (mins < 120) durBins[3]!.count += 1;
    else durBins[4]!.count += 1;
  }
  const sessionDurationBins = durBins.some((b) => b.count > 0) ? durBins : [];

  // 3. Work length histogram & rating-vs-length scatter
  const ratedByKey = new Map<string, number>();
  for (const r of rated) {
    const score = r.canonicalScore ?? r.value * 20;
    ratedByKey.set(`${r.subjectType}:${r.subjectId}`, score / 20);
  }

  const pageBins = [
    { key: "lt200", label: "<200p", count: 0 },
    { key: "200_350", label: "200–350p", count: 0 },
    { key: "350_500", label: "350–500p", count: 0 },
    { key: "500p", label: "500p+", count: 0 },
  ];
  const runtimeBins = [
    { key: "lt30", label: "<30m", count: 0 },
    { key: "30_90", label: "30–90m", count: 0 },
    { key: "90_150", label: "90–150m", count: 0 },
    { key: "150p", label: "150m+", count: 0 },
  ];
  const scatterRatingVsLength: StatsExtendedMetrics["scatterRatingVsLength"] =
    [];

  const narratorCounts = new Map<
    string,
    { count: number; scoreSum: number; scoreN: number }
  >();
  const publisherCounts = new Map<string, number>();
  const languageCounts = new Map<string, number>();
  let fictionCount = 0;
  let nonfictionCount = 0;
  let longFormCount = 0;

  const seenSubjects = new Set<string>();
  const discoveries: StatsExtendedMetrics["discoveries"] = [];
  const seenCreators = new Set<string>();
  const topShowsMap = new Map<
    string,
    { key: string; title: string; count: number; href?: string | null }
  >();
  const topAlbumsMap = new Map<
    string,
    {
      key: string;
      title: string;
      subtitle?: string;
      count: number;
      coverFileId?: string | null;
      href?: string | null;
    }
  >();

  let longestWork: {
    title: string;
    value: number;
    unit: string;
    href?: string;
  } | null = null;

  for (const f of completed) {
    const key = `${f.subjectType}:${f.subjectId}`;
    const snap = f.snapshot;
    const title = typeof snap.title === "string" ? snap.title : f.subjectId;
    const href = typeof snap.href === "string" ? snap.href : undefined;
    const rating5 = ratedByKey.get(key) ?? null;

    if (!seenSubjects.has(key)) {
      seenSubjects.add(key);

      const pageCount =
        typeof snap.pageCount === "number" && snap.pageCount > 0
          ? snap.pageCount
          : null;
      const durationSec =
        typeof snap.durationSeconds === "number" && snap.durationSeconds > 0
          ? snap.durationSeconds
          : null;

      if (pageCount != null) {
        if (pageCount < 200) pageBins[0]!.count += 1;
        else if (pageCount < 350) pageBins[1]!.count += 1;
        else if (pageCount < 500) pageBins[2]!.count += 1;
        else pageBins[3]!.count += 1;
        if (pageCount >= 350) longFormCount += 1;
        if (rating5 != null && scatterRatingVsLength.length < 40) {
          scatterRatingVsLength.push({
            key,
            label: title,
            x: pageCount,
            y: Math.round(rating5 * 10) / 10,
          });
        }
        if (
          !longestWork ||
          (longestWork.unit === "p" && pageCount > longestWork.value)
        ) {
          longestWork = { title, value: pageCount, unit: "p", href };
        }
      } else if (durationSec != null) {
        const mins = Math.round(durationSec / 60);
        if (mins < 30) runtimeBins[0]!.count += 1;
        else if (mins < 90) runtimeBins[1]!.count += 1;
        else if (mins < 150) runtimeBins[2]!.count += 1;
        else runtimeBins[3]!.count += 1;
        if (mins >= 120) longFormCount += 1;
        if (rating5 != null && scatterRatingVsLength.length < 40) {
          scatterRatingVsLength.push({
            key,
            label: title,
            x: mins,
            y: Math.round(rating5 * 10) / 10,
          });
        }
      }

      if (typeof snap.narrator === "string" && snap.narrator.trim()) {
        const n = snap.narrator.trim();
        const cur = narratorCounts.get(n) ?? {
          count: 0,
          scoreSum: 0,
          scoreN: 0,
        };
        cur.count += 1;
        if (rating5 != null) {
          cur.scoreSum += rating5;
          cur.scoreN += 1;
        }
        narratorCounts.set(n, cur);
      }

      if (typeof snap.publisher === "string" && snap.publisher.trim()) {
        const p = snap.publisher.trim();
        publisherCounts.set(p, (publisherCounts.get(p) ?? 0) + 1);
      }
      if (typeof snap.language === "string" && snap.language.trim()) {
        const l = snap.language.trim();
        languageCounts.set(l, (languageCounts.get(l) ?? 0) + 1);
      }
      if (typeof snap.isFiction === "boolean") {
        if (snap.isFiction) fictionCount += 1;
        else nonfictionCount += 1;
      }

      const creators = Array.isArray(snap.creators)
        ? (snap.creators as Array<{ name?: string; role?: string }>)
        : [];
      for (const c of creators) {
        if (c.name && !seenCreators.has(c.name)) {
          seenCreators.add(c.name);
          if (discoveries.length < 12) {
            discoveries.push({
              key: `${key}:${c.name}`,
              dateLabel: f.occurredAt.toISOString().slice(0, 10),
              title: c.name,
              subtitle: title,
              kind: c.role ?? "creator",
            });
          }
        }
      }

      if (
        (f.mediaType === "tv" || f.mediaType === "podcasts") &&
        typeof snap.seriesTitle === "string" &&
        snap.seriesTitle.trim()
      ) {
        const sTitle = snap.seriesTitle.trim();
        const cur = topShowsMap.get(sTitle) ?? {
          key: sTitle,
          title: sTitle,
          count: 0,
          href,
        };
        cur.count += 1;
        topShowsMap.set(sTitle, cur);
      }

      if (
        f.mediaType === "music" &&
        typeof snap.albumTitle === "string" &&
        snap.albumTitle.trim()
      ) {
        const aTitle = snap.albumTitle.trim();
        const cur = topAlbumsMap.get(aTitle) ?? {
          key: aTitle,
          title: aTitle,
          subtitle: creators[0]?.name,
          count: 0,
          coverFileId:
            typeof snap.coverFileId === "string" ? snap.coverFileId : null,
          href,
        };
        cur.count += 1;
        topAlbumsMap.set(aTitle, cur);
      }
    }
  }

  const lengthBins = pageBins.some((b) => b.count > 0)
    ? pageBins
    : runtimeBins.some((b) => b.count > 0)
      ? runtimeBins
      : [];

  // 4. Ratings by Genre / Decade / Creator / Month
  const genreScoreMap = new Map<string, { sum: number; count: number }>();
  const decadeScoreMap = new Map<string, { sum: number; count: number }>();
  const creatorScoreMap = new Map<string, { sum: number; count: number }>();
  const monthScoreMap = new Map<string, { sum: number; count: number }>();

  for (const r of rated) {
    const score = (r.canonicalScore ?? r.value * 20) / 20;
    const snap = r.snapshot;
    const mKey = r.occurredAt.toISOString().slice(0, 7);
    const mc = monthScoreMap.get(mKey) ?? { sum: 0, count: 0 };
    mc.sum += score;
    mc.count += 1;
    monthScoreMap.set(mKey, mc);

    const genres = Array.isArray(snap.genres) ? (snap.genres as string[]) : [];
    for (const g of genres) {
      const cur = genreScoreMap.get(g) ?? { sum: 0, count: 0 };
      cur.sum += score;
      cur.count += 1;
      genreScoreMap.set(g, cur);
    }
    if (typeof snap.releaseYear === "number" && snap.releaseYear > 1000) {
      const dec = `${Math.floor(snap.releaseYear / 10) * 10}s`;
      const cur = decadeScoreMap.get(dec) ?? { sum: 0, count: 0 };
      cur.sum += score;
      cur.count += 1;
      decadeScoreMap.set(dec, cur);
    }
    const creators = Array.isArray(snap.creators)
      ? (snap.creators as Array<{ name?: string }>)
      : [];
    for (const c of creators) {
      if (!c.name) continue;
      const cur = creatorScoreMap.get(c.name) ?? { sum: 0, count: 0 };
      cur.sum += score;
      cur.count += 1;
      creatorScoreMap.set(c.name, cur);
    }
  }

  // 5. Music play metrics (strictly separating track plays vs sessions)
  const playTrackCounts = new Map<string, { title: string; count: number }>();
  for (const p of plays) {
    const tTitle =
      typeof p.snapshot.title === "string" && p.snapshot.title.trim()
        ? p.snapshot.title.trim()
        : p.subjectId;
    const cur = playTrackCounts.get(p.subjectId) ?? {
      title: tTitle,
      count: 0,
    };
    cur.count += 1;
    playTrackCounts.set(p.subjectId, cur);
  }
  const playMetrics =
    plays.length > 0
      ? {
          totalPlays: plays.length,
          uniqueTracks: playTrackCounts.size,
          repeatPlayCount: [...playTrackCounts.values()].filter(
            (v) => v.count > 1,
          ).length,
        }
      : null;

  const topTracks = [...playTrackCounts.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 12)
    .map(([id, v]) => ({
      key: id,
      title: v.title,
      count: v.count,
    }));

  const channelMap = new Map<
    string,
    {
      key: string;
      title: string;
      seconds: number;
      isUserCreated: boolean;
      mediaKind: "video" | "audio";
    }
  >();
  for (const s of sessions) {
    if (s.mediaType !== "live_tv") continue;
    const cTitle =
      typeof s.snapshot.title === "string" && s.snapshot.title.trim()
        ? s.snapshot.title.trim()
        : s.subjectId;
    const cur = channelMap.get(s.subjectId) ?? {
      key: s.subjectId,
      title: cTitle,
      seconds: 0,
      isUserCreated: s.subjectType === "feylore_channel",
      mediaKind: s.snapshot.mediaKind === "audio" ? "audio" : "video",
    };
    cur.seconds += s.value || 0;
    channelMap.set(s.subjectId, cur);
  }

  // 6. Personal records
  const records: StatsExtendedMetrics["records"] = [];
  const peakDay = base.heatmap.reduce<{ day: string; count: number } | null>(
    (best, d) => (d.count > (best?.count ?? 0) ? d : best),
    null,
  );
  if (peakDay && peakDay.count > 0) {
    records.push({
      key: "peak-day",
      label: "Most active day",
      value: `${peakDay.count} events`,
      detail: peakDay.day,
    });
  }
  if (longestWork) {
    records.push({
      key: "longest-work",
      label: "Longest completed work",
      value: `${longestWork.value}${longestWork.unit}`,
      detail: longestWork.title,
      href: longestWork.href,
    });
  }
  if (base.releaseYears.length > 0) {
    const oldest = [...base.releaseYears].sort((a, b) => a.year - b.year)[0];
    if (oldest) {
      records.push({
        key: "oldest-release",
        label: "Oldest release year",
        value: String(oldest.year),
        detail: `${oldest.count} work(s)`,
      });
    }
  }

  // 7. Explainable DNA traits (never arbitrary)
  const repeatCount = completed.filter(
    (f) => (f.occurrenceNumber ?? 1) > 1,
  ).length;
  const dnaTraits: StatsExtendedMetrics["dnaTraits"] = {
    sampleSize: completed.length,
    traits:
      completed.length >= 3
        ? [
            {
              key: "repeat-rate",
              label: "Revisit rate",
              valueLabel: `${Math.round((repeatCount / completed.length) * 100)}% repeats`,
              scorePct: Math.round((repeatCount / completed.length) * 100),
              formulaNote: `${repeatCount} repeat(s) across ${completed.length} completions (n=${completed.length})`,
            },
            {
              key: "creator-diversity",
              label: "Creator breadth",
              valueLabel: `${seenCreators.size} creators`,
              scorePct: Math.min(
                100,
                Math.round((seenCreators.size / completed.length) * 100),
              ),
              formulaNote: `${seenCreators.size} distinct creators across ${completed.length} works`,
            },
            ...(longFormCount > 0
              ? [
                  {
                    key: "long-form",
                    label: "Long-form focus",
                    valueLabel: `${Math.round((longFormCount / completed.length) * 100)}%`,
                    scorePct: Math.round(
                      (longFormCount / completed.length) * 100,
                    ),
                    formulaNote: `${longFormCount} works ≥350p or ≥120m (n=${completed.length})`,
                  },
                ]
              : []),
          ]
        : [],
  };

  // 8. Concurrent overlap summary
  const summedDomainSeconds = sessions.reduce((s, r) => s + (r.value || 0), 0);
  const concurrentOverlap =
    uniqueElapsedSeconds != null && summedDomainSeconds > uniqueElapsedSeconds
      ? {
          uniqueElapsedSeconds,
          summedDomainSeconds,
        }
      : null;

  const readingSpeedPagesPerHour =
    pagesRead != null && pagesRead > 0 && base.headline.readingSeconds > 0
      ? Math.round((pagesRead / (base.headline.readingSeconds / 3600)) * 10) /
        10
      : null;

  // 9. Single batched DB round-trip for goals, challenges, achievements, favorites, trajectories
  const [goalRows, challengeRows, achRows, favRows, trajRows, collRows] =
    await Promise.all([
      isOwner
        ? db
            .select({
              id: schema.goals.id,
              title: schema.goals.title,
              target: schema.goals.target,
            })
            .from(schema.goals)
            .where(
              and(
                eq(schema.goals.userId, userId),
                isNull(schema.goals.archivedAt),
              ),
            )
            .limit(6)
        : Promise.resolve([]),
      isOwner
        ? db
            .select({
              id: schema.challenges.id,
              title: schema.challenges.title,
            })
            .from(schema.challengeParticipants)
            .innerJoin(
              schema.challenges,
              eq(
                schema.challengeParticipants.challengeId,
                schema.challenges.id,
              ),
            )
            .where(eq(schema.challengeParticipants.userId, userId))
            .limit(6)
        : Promise.resolve([]),
      db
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
            eq(schema.userAchievements.userId, userId),
            eq(schema.userAchievements.status, "earned"),
            eq(schema.userAchievements.hiddenByUser, false),
          ),
        )
        .orderBy(desc(schema.userAchievements.earnedAt))
        .limit(8),
      isOwner || includeHistory
        ? db
            .select({
              subjectType: schema.userFavorites.subjectType,
              subjectId: schema.userFavorites.subjectId,
            })
            .from(schema.userFavorites)
            .where(eq(schema.userFavorites.userId, userId))
            .orderBy(desc(schema.userFavorites.createdAt))
            .limit(12)
        : Promise.resolve([]),
      isOwner || includeHistory
        ? db
            .select({
              id: schema.userReviews.id,
              trajectoryJson: schema.userReviews.trajectoryJson,
            })
            .from(schema.userReviews)
            .where(eq(schema.userReviews.userId, userId))
            .orderBy(desc(schema.userReviews.updatedAt))
            .limit(5)
        : Promise.resolve([]),
      isOwner
        ? db
            .select({
              status: schema.libraryMemberships.targetType,
            })
            .from(schema.libraryMemberships)
            .where(eq(schema.libraryMemberships.userId, userId))
            .limit(500)
        : Promise.resolve([]),
    ]);

  const trajectories: StatsExtendedMetrics["trajectories"] = [];
  for (const row of trajRows) {
    if (!Array.isArray(row.trajectoryJson)) continue;
    for (const [idx, pt] of row.trajectoryJson.entries()) {
      const score = Number(pt.rating ?? 0) - 3;
      trajectories.push({
        key: `${row.id}:${idx}`,
        progressLabel: `${Math.round(pt.progress ?? 0)}%`,
        sentimentScore: score,
        kind: score > 0.5 ? "high" : score < -0.5 ? "low" : "neutral",
      });
    }
  }

  const collCounts = new Map<string, number>();
  for (const c of collRows) {
    collCounts.set(c.status, (collCounts.get(c.status) ?? 0) + 1);
  }

  const snapshotByKey = new Map<string, Record<string, unknown>>();
  for (const f of completed) {
    snapshotByKey.set(`${f.subjectType}:${f.subjectId}`, f.snapshot);
  }

  const favorites = favRows
    .map((fav) => {
      const snap = snapshotByKey.get(`${fav.subjectType}:${fav.subjectId}`);
      if (
        domainFilter &&
        domainFilter !== "books" &&
        fav.subjectType === "book"
      ) {
        return null;
      }
      return {
        subjectType: fav.subjectType,
        subjectId: fav.subjectId,
        title: typeof snap?.title === "string" ? snap.title : fav.subjectId,
        coverFileId:
          typeof snap?.coverFileId === "string" ? snap.coverFileId : null,
        href: typeof snap?.href === "string" ? snap.href : null,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  return {
    hourlyActivity: hourBuckets,
    weekdayActivity,
    sessionDurationBins,
    daysToFinishBins: [],
    lengthBins,
    scatterRatingVsLength,
    ratingsByGenre: [...genreScoreMap.entries()]
      .map(([name, v]) => ({
        name,
        avgScore: Math.round((v.sum / v.count) * 10) / 10,
        count: v.count,
      }))
      .sort((a, b) => b.avgScore - a.avgScore)
      .slice(0, 10),
    ratingsByDecade: [...decadeScoreMap.entries()]
      .map(([decade, v]) => ({
        decade,
        avgScore: Math.round((v.sum / v.count) * 10) / 10,
        count: v.count,
      }))
      .sort((a, b) => a.decade.localeCompare(b.decade)),
    ratingsByCreator: [...creatorScoreMap.entries()]
      .map(([name, v]) => ({
        name,
        avgScore: Math.round((v.sum / v.count) * 10) / 10,
        count: v.count,
      }))
      .sort((a, b) => b.avgScore - a.avgScore)
      .slice(0, 10),
    ratingTrends: [...monthScoreMap.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([key, v]) => ({
        key,
        label: key,
        avgScore: Math.round((v.sum / v.count) * 10) / 10,
        count: v.count,
      })),
    narrators: [...narratorCounts.entries()]
      .map(([name, v]) => ({
        name,
        count: v.count,
        avgRating:
          v.scoreN > 0 ? Math.round((v.scoreSum / v.scoreN) * 10) / 10 : null,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10),
    publishers: [...publisherCounts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10),
    languages: [...languageCounts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10),
    fictionVsNonfiction:
      fictionCount + nonfictionCount > 0
        ? { fiction: fictionCount, nonfiction: nonfictionCount }
        : null,
    playbackSpeedBins: [],
    readingSpeedPagesPerHour,
    concurrentOverlap,
    discoveries,
    records,
    dnaTraits,
    trajectories,
    favorites,
    goalsSummary: goalRows.map((g) => ({
      id: g.id,
      title: g.title,
      current: 0,
      target: g.target,
    })),
    challengesSummary: challengeRows.map((c) => ({
      id: c.id,
      title: c.title,
      completed: 0,
      total: 1,
    })),
    achievementsSummary: achRows.map((a) => ({
      id: a.id,
      name: a.name,
      tier: a.tier,
      earnedAt: a.earnedAt.toISOString(),
    })),
    collectionStatus: [...collCounts.entries()].map(([status, count]) => ({
      status,
      count,
    })),
    sankeyFlow: null,
    topAlbums: [...topAlbumsMap.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 12),
    topTracks,
    topShows: [...topShowsMap.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 10),
    topChannels: [...channelMap.values()]
      .sort((a, b) => b.seconds - a.seconds)
      .slice(0, 12),
    playMetrics,
  };
}
