import { and, eq, gte, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { GoalCandidate } from "../../../shared/goal-evaluation.js";
import type {
  GoalActivityBasis,
  GoalPeriod,
} from "../../../shared/goal-registry.js";
import { comicGoalProvider } from "../comics/goal-provider.js";
import { SubjectTaxonomyService } from "../metadata/taxonomy-service.js";

function inPeriod(value: Date, period: GoalPeriod): boolean {
  if (period.startsAt && value < new Date(period.startsAt)) return false;
  if (period.endsAt && value >= new Date(period.endsAt)) return false;
  return true;
}

function parseYear(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^(\d{4})/.exec(value.trim());
  return match ? Number(match[1]) : null;
}

export function workDomainAlias(workType: string): string {
  switch (workType) {
    case "book":
      return "books";
    case "comic":
      return "comics";
    case "audiobook":
      return "audiobooks";
    case "movie":
      return "movies";
    case "tv_episode":
    case "episode":
    case "tv_show":
    case "show":
      return "tv";
    case "podcast":
    case "podcast_episode":
      return "podcasts";
    case "album":
    case "track":
      return "music";
    case "live_tv":
    case "live_tv_channel":
    case "feylore_channel":
      return "live_tv";
    default:
      return workType;
  }
}

export type CandidateBatchCache = Map<string, Promise<GoalCandidate[]>>;

/**
 * Shared canonical measurement & candidate service for Goals, Challenges,
 * and Achievements.
 *
 * Reads directly from canonical `consumption_occurrences` (`dismissed_at IS NULL`),
 * `consumption_sessions` (`dismissed_at IS NULL AND merged_into_session_id IS NULL`),
 * `comicGoalProvider`, accessible `shelf_items`, and domain metadata tables,
 * with fallback to `representation_progress` only where no canonical
 * occurrence/session exists for a work.
 *
 * Uses SQL period/status pushdown and optional per-request batch caching to avoid
 * repeated full-history scans across multi-objective challenges and summaries.
 * Never fabricates page counts, durations, or completion records.
 */
export class ConsumptionCandidateService {
  private readonly comicsProvider;

  constructor(private readonly db: Database) {
    this.comicsProvider = comicGoalProvider(db);
  }

  createBatchCache(): CandidateBatchCache {
    return new Map();
  }

  async getCandidates(
    input: {
      userId: string;
      domains: readonly string[];
      activity: GoalActivityBasis;
      period: GoalPeriod;
    },
    batchCache?: CandidateBatchCache,
  ): Promise<GoalCandidate[]> {
    if (batchCache) {
      const cacheKey = `${input.userId}|${input.activity}|${input.period.startsAt ?? ""}|${input.period.endsAt ?? ""}`;
      let pending = batchCache.get(cacheKey);
      if (!pending) {
        pending = this.loadCandidates({
          userId: input.userId,
          domains: ["global"],
          activity: input.activity,
          period: input.period,
        });
        batchCache.set(cacheKey, pending);
      }
      const all = await pending;
      if (input.domains.length === 0 || input.domains.includes("global")) {
        return all;
      }
      const wanted = new Set(input.domains);
      return all.filter(
        (c) =>
          wanted.has(c.workType) || wanted.has(workDomainAlias(c.workType)),
      );
    }

    return this.loadCandidates(input);
  }

  private async loadCandidates(input: {
    userId: string;
    domains: readonly string[];
    activity: GoalActivityBasis;
    period: GoalPeriod;
  }): Promise<GoalCandidate[]> {
    const { userId, domains, activity, period } = input;
    const includeAll = domains.length === 0 || domains.includes("global");
    const domainSet = new Set(domains);
    const wants = (d: string) => includeAll || domainSet.has(d);

    const startsAtDate = period.startsAt ? new Date(period.startsAt) : null;
    const endsAtDate = period.endsAt ? new Date(period.endsAt) : null;

    // Build SQL-pushed occurrence filter
    const occWhere = [
      eq(schema.consumptionOccurrences.userId, userId),
      isNull(schema.consumptionOccurrences.dismissedAt),
      eq(schema.consumptionOccurrences.status, "completed"),
    ];
    if (startsAtDate) {
      occWhere.push(
        or(
          and(
            isNotNull(schema.consumptionOccurrences.completedAt),
            gte(schema.consumptionOccurrences.completedAt, startsAtDate),
          ),
          and(
            isNull(schema.consumptionOccurrences.completedAt),
            gte(schema.consumptionOccurrences.updatedAt, startsAtDate),
          ),
        )!,
      );
    }
    if (endsAtDate) {
      occWhere.push(
        or(
          and(
            isNotNull(schema.consumptionOccurrences.completedAt),
            lt(schema.consumptionOccurrences.completedAt, endsAtDate),
          ),
          and(
            isNull(schema.consumptionOccurrences.completedAt),
            lt(schema.consumptionOccurrences.updatedAt, endsAtDate),
          ),
        )!,
      );
    }

    // Build SQL-pushed session filter (excludes dismissed AND merged sessions)
    const sessWhere = [
      eq(schema.consumptionSessions.userId, userId),
      isNull(schema.consumptionSessions.dismissedAt),
      isNull(schema.consumptionSessions.mergedIntoSessionId),
    ];
    if (activity === "completed") {
      // Also need sessions linked to in-period completed occurrences for duration
      // summing, or sessions completed during the period.
      if (startsAtDate) {
        sessWhere.push(
          or(
            isNotNull(schema.consumptionSessions.occurrenceId),
            and(
              eq(schema.consumptionSessions.completedDuringSession, true),
              or(
                and(
                  isNotNull(schema.consumptionSessions.endedAt),
                  gte(schema.consumptionSessions.endedAt, startsAtDate),
                ),
                and(
                  isNull(schema.consumptionSessions.endedAt),
                  gte(schema.consumptionSessions.startedAt, startsAtDate),
                ),
              ),
            ),
          )!,
        );
      }
    } else {
      if (startsAtDate) {
        sessWhere.push(
          or(
            and(
              isNotNull(schema.consumptionSessions.endedAt),
              gte(schema.consumptionSessions.endedAt, startsAtDate),
            ),
            and(
              isNull(schema.consumptionSessions.endedAt),
              gte(schema.consumptionSessions.startedAt, startsAtDate),
            ),
          )!,
        );
      }
      if (endsAtDate) {
        sessWhere.push(
          or(
            and(
              isNotNull(schema.consumptionSessions.endedAt),
              lt(schema.consumptionSessions.endedAt, endsAtDate),
            ),
            and(
              isNull(schema.consumptionSessions.endedAt),
              lt(schema.consumptionSessions.startedAt, endsAtDate),
            ),
          )!,
        );
      }
    }

    const [
      occurrences,
      sessions,
      progressRows,
      allOccWorkKeys,
      allSessWorkKeys,
      clubMemberships,
      universeRows,
      holdingRows,
      membershipRows,
    ] = await Promise.all([
      activity === "completed"
        ? this.db
            .select()
            .from(schema.consumptionOccurrences)
            .where(and(...occWhere))
        : Promise.resolve([]),
      this.db
        .select()
        .from(schema.consumptionSessions)
        .where(and(...sessWhere)),
      activity === "completed"
        ? this.db
            .select()
            .from(schema.representationProgress)
            .where(eq(schema.representationProgress.userId, userId))
        : Promise.resolve([]),
      activity === "completed"
        ? this.db
            .selectDistinct({
              workType: schema.consumptionOccurrences.workType,
              workId: schema.consumptionOccurrences.workId,
            })
            .from(schema.consumptionOccurrences)
            .where(eq(schema.consumptionOccurrences.userId, userId))
        : Promise.resolve([]),
      activity === "completed"
        ? this.db
            .selectDistinct({
              workType: schema.consumptionSessions.workType,
              workId: schema.consumptionSessions.workId,
            })
            .from(schema.consumptionSessions)
            .where(eq(schema.consumptionSessions.userId, userId))
        : Promise.resolve([]),
      this.db
        .select({ clubId: schema.clubMembers.clubId })
        .from(schema.clubMembers)
        .where(eq(schema.clubMembers.userId, userId)),
      this.db
        .select({ shelfId: schema.universeProfiles.shelfId })
        .from(schema.universeProfiles),
      this.db
        .select({
          workType: schema.physicalHoldings.workType,
          workId: schema.physicalHoldings.workId,
        })
        .from(schema.physicalHoldings)
        .where(eq(schema.physicalHoldings.userId, userId)),
      this.db
        .select({
          targetType: schema.libraryMemberships.targetType,
          targetId: schema.libraryMemberships.targetId,
        })
        .from(schema.libraryMemberships)
        .where(eq(schema.libraryMemberships.userId, userId)),
    ]);

    const userClubIds = clubMemberships.map((m) => m.clubId);
    const shelfAccessCondition =
      userClubIds.length > 0
        ? or(
            eq(schema.shelves.ownerUserId, userId),
            eq(schema.shelves.visibility, "shared"),
            eq(schema.shelves.visibility, "collaborative"),
            inArray(schema.shelves.clubId, userClubIds),
          )!
        : or(
            eq(schema.shelves.ownerUserId, userId),
            eq(schema.shelves.visibility, "shared"),
            eq(schema.shelves.visibility, "collaborative"),
          )!;

    const shelfRows = await this.db
      .select({
        shelfId: schema.shelfItems.shelfId,
        subjectType: schema.shelfItems.subjectType,
        subjectId: schema.shelfItems.subjectId,
      })
      .from(schema.shelfItems)
      .innerJoin(
        schema.shelves,
        eq(schema.shelves.id, schema.shelfItems.shelfId),
      )
      .where(shelfAccessCondition);

    const universeSet = new Set(universeRows.map((u) => u.shelfId));
    const shelvesBySubject = new Map<string, string[]>();
    const universesBySubject = new Map<string, string[]>();
    for (const s of shelfRows) {
      const key = `${s.subjectType}:${s.subjectId}`;
      const list = shelvesBySubject.get(key) ?? [];
      list.push(s.shelfId);
      shelvesBySubject.set(key, list);
      if (universeSet.has(s.shelfId)) {
        const uList = universesBySubject.get(key) ?? [];
        uList.push(s.shelfId);
        universesBySubject.set(key, uList);
      }
    }

    const ownedWorks = new Set<string>();
    for (const h of holdingRows) ownedWorks.add(`${h.workType}:${h.workId}`);
    for (const m of membershipRows)
      ownedWorks.add(`${m.targetType}:${m.targetId}`);

    const candidates: GoalCandidate[] = [];

    // 1. Comics (canonical coverage + publication occurrences)
    const comicIdsForPages = new Set<string>();
    if (wants("comics") && activity === "completed") {
      const comicCandidates = await this.comicsProvider.getCandidates({
        userId,
        period,
      });
      for (const c of comicCandidates) {
        comicIdsForPages.add(c.workId);
        c.attributes.shelf = shelvesBySubject.get(`comic:${c.workId}`) ?? [];
        c.attributes.universe =
          universesBySubject.get(`comic:${c.workId}`) ?? [];
        c.attributes.owned = ownedWorks.has(`comic:${c.workId}`);
        candidates.push(c);
      }
    }

    // Collect distinct works actually referenced by in-period candidates
    const bookIds = new Set<string>();
    const comicIds = new Set<string>(comicIdsForPages);
    const audiobookIds = new Set<string>();
    const movieIds = new Set<string>();
    const episodeIds = new Set<string>();
    const showIds = new Set<string>();
    const podcastEpisodeIds = new Set<string>();
    const trackIds = new Set<string>();
    const albumIds = new Set<string>();
    const liveChannelIds = new Set<string>();
    const feyloreChannelIds = new Set<string>();

    const collectWork = (workType: string, workId: string) => {
      if (workType === "book") bookIds.add(workId);
      else if (workType === "comic") comicIds.add(workId);
      else if (workType === "audiobook") audiobookIds.add(workId);
      else if (workType === "movie") movieIds.add(workId);
      else if (workType === "tv_episode" || workType === "episode")
        episodeIds.add(workId);
      else if (workType === "tv_show" || workType === "show")
        showIds.add(workId);
      else if (workType === "podcast_episode") podcastEpisodeIds.add(workId);
      else if (workType === "track") trackIds.add(workId);
      else if (workType === "album") albumIds.add(workId);
      else if (workType === "live_tv_channel") liveChannelIds.add(workId);
      else if (workType === "feylore_channel") feyloreChannelIds.add(workId);
    };

    const worksWithOccurrences = new Set<string>();
    for (const row of allOccWorkKeys) {
      worksWithOccurrences.add(`${row.workType}:${row.workId}`);
    }
    const worksWithSessions = new Set<string>();
    for (const row of allSessWorkKeys) {
      worksWithSessions.add(`${row.workType}:${row.workId}`);
    }

    for (const o of occurrences) {
      if (o.workType !== "comic") collectWork(o.workType, o.workId);
    }
    for (const s of sessions) collectWork(s.workType, s.workId);
    for (const p of progressRows) {
      if (
        p.workType !== "comic" &&
        !worksWithOccurrences.has(`${p.workType}:${p.workId}`) &&
        !worksWithSessions.has(`${p.workType}:${p.workId}`)
      ) {
        collectWork(p.workType, p.workId);
      }
    }

    // Batch-load metadata across all referenced domains
    const [
      booksRows,
      bookAuthorRows,
      bookGenreRows,
      bookSeriesRows,
      bookMetaRows,
      bookOverrideRows,
      abRows,
      abAuthorRows,
      abNarratorRows,
      abGenreRows,
      abSeriesRows,
      comicRows,
      comicGenreRows,
      comicCreditRows,
      comicRepPagesRows,
      movieRows,
      movieGenreRows,
      movieCreditRows,
      epRows,
      podEpRows,
      trackRows,
      trackArtistRows,
      albumRows,
      liveChannelRows,
      feyloreChannelRows,
    ] = await Promise.all([
      bookIds.size > 0
        ? this.db
            .select({ id: schema.books.id, title: schema.books.title })
            .from(schema.books)
            .where(inArray(schema.books.id, [...bookIds]))
        : Promise.resolve([]),
      bookIds.size > 0
        ? this.db
            .select({
              bookId: schema.bookAuthors.bookId,
              peopleId: schema.bookAuthors.peopleId,
              name: schema.bookAuthors.name,
            })
            .from(schema.bookAuthors)
            .where(inArray(schema.bookAuthors.bookId, [...bookIds]))
        : Promise.resolve([]),
      bookIds.size > 0
        ? this.db
            .select({
              bookId: schema.bookGenres.bookId,
              name: schema.bookGenres.name,
            })
            .from(schema.bookGenres)
            .where(inArray(schema.bookGenres.bookId, [...bookIds]))
        : Promise.resolve([]),
      bookIds.size > 0
        ? this.db
            .select({
              bookId: schema.bookSeriesMembers.bookId,
              seriesId: schema.bookSeriesMembers.seriesId,
            })
            .from(schema.bookSeriesMembers)
            .where(inArray(schema.bookSeriesMembers.bookId, [...bookIds]))
        : Promise.resolve([]),
      bookIds.size > 0
        ? this.db
            .select({
              subjectId: schema.metadataRecords.subjectId,
              payload: schema.metadataRecords.payload,
            })
            .from(schema.metadataRecords)
            .where(
              and(
                eq(schema.metadataRecords.subjectType, "book"),
                inArray(schema.metadataRecords.subjectId, [...bookIds]),
              ),
            )
        : Promise.resolve([]),
      bookIds.size > 0
        ? this.db
            .select({
              subjectId: schema.fieldOverrides.subjectId,
              field: schema.fieldOverrides.field,
              value: schema.fieldOverrides.value,
            })
            .from(schema.fieldOverrides)
            .where(
              and(
                eq(schema.fieldOverrides.subjectType, "book"),
                inArray(schema.fieldOverrides.subjectId, [...bookIds]),
                inArray(schema.fieldOverrides.field, [
                  "pageCount",
                  "publicationDate",
                  "originalPublicationDate",
                  "publicationCountry",
                ]),
              ),
            )
        : Promise.resolve([]),
      audiobookIds.size > 0
        ? this.db
            .select({
              id: schema.audiobooks.id,
              title: schema.audiobooks.title,
            })
            .from(schema.audiobooks)
            .where(inArray(schema.audiobooks.id, [...audiobookIds]))
        : Promise.resolve([]),
      audiobookIds.size > 0
        ? this.db
            .select({
              audiobookId: schema.audiobookAuthors.audiobookId,
              peopleId: schema.audiobookAuthors.peopleId,
              name: schema.audiobookAuthors.name,
            })
            .from(schema.audiobookAuthors)
            .where(
              inArray(schema.audiobookAuthors.audiobookId, [...audiobookIds]),
            )
        : Promise.resolve([]),
      audiobookIds.size > 0
        ? this.db
            .select({
              audiobookId: schema.audiobookNarrators.audiobookId,
              peopleId: schema.audiobookNarrators.peopleId,
              name: schema.audiobookNarrators.name,
            })
            .from(schema.audiobookNarrators)
            .where(
              inArray(schema.audiobookNarrators.audiobookId, [...audiobookIds]),
            )
        : Promise.resolve([]),
      audiobookIds.size > 0
        ? this.db
            .select({
              audiobookId: schema.audiobookGenres.audiobookId,
              name: schema.audiobookGenres.name,
            })
            .from(schema.audiobookGenres)
            .where(
              inArray(schema.audiobookGenres.audiobookId, [...audiobookIds]),
            )
        : Promise.resolve([]),
      audiobookIds.size > 0
        ? this.db
            .select({
              audiobookId: schema.audiobookSeriesMembers.audiobookId,
              seriesId: schema.audiobookSeriesMembers.seriesId,
            })
            .from(schema.audiobookSeriesMembers)
            .where(
              inArray(schema.audiobookSeriesMembers.audiobookId, [
                ...audiobookIds,
              ]),
            )
        : Promise.resolve([]),
      comicIds.size > 0
        ? this.db
            .select({
              id: schema.comics.id,
              title: schema.comics.title,
              seriesId: schema.comics.seriesId,
              releaseDate: schema.comics.releaseDate,
              coverDate: schema.comics.coverDate,
            })
            .from(schema.comics)
            .where(inArray(schema.comics.id, [...comicIds]))
        : Promise.resolve([]),
      comicIds.size > 0
        ? this.db
            .select({
              comicId: schema.comicGenres.comicId,
              name: schema.comicGenres.name,
            })
            .from(schema.comicGenres)
            .where(inArray(schema.comicGenres.comicId, [...comicIds]))
        : Promise.resolve([]),
      comicIds.size > 0
        ? this.db
            .select({
              targetId: schema.personCredits.targetId,
              peopleId: schema.personCredits.peopleId,
              name: schema.people.name,
            })
            .from(schema.personCredits)
            .innerJoin(
              schema.people,
              eq(schema.people.id, schema.personCredits.peopleId),
            )
            .where(
              and(
                eq(schema.personCredits.targetType, "comic"),
                inArray(schema.personCredits.targetId, [...comicIds]),
              ),
            )
        : Promise.resolve([]),
      comicIds.size > 0
        ? this.db
            .select({
              comicId: schema.comics.id,
              pageCount: schema.comicRepresentationDetails.pageCount,
              excludedPageIndices:
                schema.comicRepresentationDetails.excludedPageIndices,
            })
            .from(schema.comics)
            .innerJoin(
              schema.creativeWorkExpressions,
              and(
                eq(schema.creativeWorkExpressions.workType, "comic"),
                eq(schema.creativeWorkExpressions.workId, schema.comics.id),
              ),
            )
            .innerJoin(
              schema.creativeWorkManifestations,
              eq(
                schema.creativeWorkManifestations.expressionId,
                schema.creativeWorkExpressions.id,
              ),
            )
            .innerJoin(
              schema.representations,
              eq(
                schema.representations.manifestationId,
                schema.creativeWorkManifestations.id,
              ),
            )
            .innerJoin(
              schema.comicRepresentationDetails,
              eq(
                schema.comicRepresentationDetails.representationId,
                schema.representations.id,
              ),
            )
            .where(inArray(schema.comics.id, [...comicIds]))
        : Promise.resolve([]),
      movieIds.size > 0
        ? this.db
            .select({
              id: schema.movies.id,
              title: schema.movies.title,
              releaseDate: schema.movies.releaseDate,
              runtimeSeconds: schema.movies.runtimeSeconds,
            })
            .from(schema.movies)
            .where(inArray(schema.movies.id, [...movieIds]))
        : Promise.resolve([]),
      movieIds.size > 0
        ? this.db
            .select({
              movieId: schema.movieGenres.movieId,
              name: schema.movieGenres.name,
            })
            .from(schema.movieGenres)
            .where(inArray(schema.movieGenres.movieId, [...movieIds]))
        : Promise.resolve([]),
      movieIds.size > 0
        ? this.db
            .select({
              targetId: schema.personCredits.targetId,
              peopleId: schema.personCredits.peopleId,
              name: schema.people.name,
            })
            .from(schema.personCredits)
            .innerJoin(
              schema.people,
              eq(schema.people.id, schema.personCredits.peopleId),
            )
            .where(
              and(
                eq(schema.personCredits.targetType, "movie"),
                inArray(schema.personCredits.targetId, [...movieIds]),
              ),
            )
        : Promise.resolve([]),
      episodeIds.size > 0
        ? this.db
            .select({
              id: schema.tvEpisodes.id,
              showId: schema.tvEpisodes.showId,
              title: schema.tvEpisodes.title,
              airDate: schema.tvEpisodes.airDate,
              runtimeSeconds: schema.tvEpisodes.runtimeSeconds,
            })
            .from(schema.tvEpisodes)
            .where(inArray(schema.tvEpisodes.id, [...episodeIds]))
        : Promise.resolve([]),
      podcastEpisodeIds.size > 0
        ? this.db
            .select({
              id: schema.podcastEpisodes.id,
              showId: schema.podcastEpisodes.showId,
              title: schema.podcastEpisodes.title,
              publishedAt: schema.podcastEpisodes.publishedAt,
              durationSeconds: schema.podcastEpisodes.durationSeconds,
            })
            .from(schema.podcastEpisodes)
            .where(inArray(schema.podcastEpisodes.id, [...podcastEpisodeIds]))
        : Promise.resolve([]),
      trackIds.size > 0
        ? this.db
            .select({
              id: schema.musicTracks.id,
              title: schema.musicTracks.title,
              albumId: schema.musicTracks.albumId,
              durationSeconds: schema.musicTracks.durationSeconds,
            })
            .from(schema.musicTracks)
            .where(inArray(schema.musicTracks.id, [...trackIds]))
        : Promise.resolve([]),
      trackIds.size > 0
        ? this.db
            .select({
              trackId: schema.trackArtists.trackId,
              peopleId: schema.musicArtists.peopleId,
              artistId: schema.musicArtists.id,
              name: schema.musicArtists.name,
              country: schema.musicArtists.country,
            })
            .from(schema.trackArtists)
            .innerJoin(
              schema.musicArtists,
              eq(schema.musicArtists.id, schema.trackArtists.artistId),
            )
            .where(inArray(schema.trackArtists.trackId, [...trackIds]))
        : Promise.resolve([]),
      albumIds.size > 0
        ? this.db
            .select({
              id: schema.albums.id,
              title: schema.albums.title,
              releaseDate: schema.albums.releaseDate,
              releaseCountry: schema.albums.releaseCountry,
            })
            .from(schema.albums)
            .where(inArray(schema.albums.id, [...albumIds]))
        : Promise.resolve([]),
      liveChannelIds.size > 0
        ? this.db
            .select({
              id: schema.liveTvChannels.id,
              name: schema.liveTvChannels.name,
            })
            .from(schema.liveTvChannels)
            .where(inArray(schema.liveTvChannels.id, [...liveChannelIds]))
        : Promise.resolve([]),
      feyloreChannelIds.size > 0
        ? this.db
            .select({
              id: schema.feyloreChannels.id,
              name: schema.feyloreChannels.name,
            })
            .from(schema.feyloreChannels)
            .where(inArray(schema.feyloreChannels.id, [...feyloreChannelIds]))
        : Promise.resolve([]),
    ]);

    // Secondary parent lookups (TV shows for episodes, albums for tracks, podcast shows)
    for (const ep of epRows) showIds.add(ep.showId);
    const parentAlbumIds = new Set<string>(albumIds);
    for (const t of trackRows) {
      if (t.albumId) parentAlbumIds.add(t.albumId);
    }
    const podcastShowIds = new Set<string>();
    for (const pe of podEpRows) podcastShowIds.add(pe.showId);

    const [
      tvShowRows,
      tvGenreRows,
      tvCreditRows,
      allAlbumRows,
      albumGenreRows,
      albumArtistRows,
      podcastShowRows,
    ] = await Promise.all([
      showIds.size > 0
        ? this.db
            .select({
              id: schema.tvShows.id,
              title: schema.tvShows.title,
              premiereDate: schema.tvShows.premiereDate,
            })
            .from(schema.tvShows)
            .where(inArray(schema.tvShows.id, [...showIds]))
        : Promise.resolve([]),
      showIds.size > 0
        ? this.db
            .select({
              showId: schema.tvGenres.showId,
              name: schema.tvGenres.name,
            })
            .from(schema.tvGenres)
            .where(inArray(schema.tvGenres.showId, [...showIds]))
        : Promise.resolve([]),
      showIds.size > 0
        ? this.db
            .select({
              targetId: schema.personCredits.targetId,
              peopleId: schema.personCredits.peopleId,
              name: schema.people.name,
            })
            .from(schema.personCredits)
            .innerJoin(
              schema.people,
              eq(schema.people.id, schema.personCredits.peopleId),
            )
            .where(
              and(
                eq(schema.personCredits.targetType, "tvShow"),
                inArray(schema.personCredits.targetId, [...showIds]),
              ),
            )
        : Promise.resolve([]),
      parentAlbumIds.size > 0
        ? this.db
            .select({
              id: schema.albums.id,
              title: schema.albums.title,
              releaseDate: schema.albums.releaseDate,
              releaseCountry: schema.albums.releaseCountry,
            })
            .from(schema.albums)
            .where(inArray(schema.albums.id, [...parentAlbumIds]))
        : Promise.resolve([]),
      parentAlbumIds.size > 0
        ? this.db
            .select({
              albumId: schema.albumGenres.albumId,
              name: schema.albumGenres.name,
            })
            .from(schema.albumGenres)
            .where(inArray(schema.albumGenres.albumId, [...parentAlbumIds]))
        : Promise.resolve([]),
      parentAlbumIds.size > 0
        ? this.db
            .select({
              albumId: schema.albumArtists.albumId,
              peopleId: schema.musicArtists.peopleId,
              artistId: schema.musicArtists.id,
              name: schema.musicArtists.name,
              country: schema.musicArtists.country,
            })
            .from(schema.albumArtists)
            .innerJoin(
              schema.musicArtists,
              eq(schema.musicArtists.id, schema.albumArtists.artistId),
            )
            .where(inArray(schema.albumArtists.albumId, [...parentAlbumIds]))
        : Promise.resolve([]),
      podcastShowIds.size > 0
        ? this.db
            .select({
              id: schema.podcastShows.id,
              title: schema.podcastShows.title,
              author: schema.podcastShows.author,
              categoriesJson: schema.podcastShows.categoriesJson,
            })
            .from(schema.podcastShows)
            .where(inArray(schema.podcastShows.id, [...podcastShowIds]))
        : Promise.resolve([]),
    ]);

    // Build attribute lookup maps per `${workType}:${workId}`
    const titles = new Map<string, string>();
    const genresMap = new Map<string, string[]>();
    const moodsMap = new Map<string, string[]>();
    const themesMap = new Map<string, string[]>();
    const creatorIdsMap = new Map<string, string[]>();
    const creatorNamesMap = new Map<string, string[]>();
    const seriesMap = new Map<string, string[]>();
    const releaseYearMap = new Map<string, number>();
    const runtimeMinutesMap = new Map<string, number>();
    const pagesMap = new Map<string, number>();
    const countryMap = new Map<string, string[]>();
    const countryCodeMap = new Map<string, string[]>();

    const allCollectedSubjectIds = [
      ...bookIds,
      ...comicIds,
      ...audiobookIds,
      ...movieIds,
      ...showIds,
      ...episodeIds,
      ...podcastShowIds,
      ...albumIds,
      ...trackIds,
    ];
    const sharedTaxonomy = await new SubjectTaxonomyService(
      this.db,
    ).getSubjectTaxonomyBatch(allCollectedSubjectIds);
    for (const [k, vals] of sharedTaxonomy.countries) {
      for (const v of vals) {
        const list = countryMap.get(k) ?? [];
        if (!list.includes(v)) list.push(v);
        countryMap.set(k, list);
      }
    }
    for (const [k, vals] of sharedTaxonomy.countryCodes) {
      for (const v of vals) {
        const list = countryCodeMap.get(k) ?? [];
        if (!list.includes(v)) list.push(v);
        countryCodeMap.set(k, list);
      }
    }
    for (const [k, vals] of sharedTaxonomy.moods) moodsMap.set(k, vals);
    for (const [k, vals] of sharedTaxonomy.themes) themesMap.set(k, vals);
    for (const [k, vals] of sharedTaxonomy.genres) {
      for (const v of vals) {
        const list = genresMap.get(k) ?? [];
        if (!list.includes(v)) list.push(v);
        genresMap.set(k, list);
      }
    }

    const pushUnique = (
      map: Map<string, string[]>,
      key: string,
      val: string,
    ) => {
      if (!val) return;
      const list = map.get(key) ?? [];
      if (!list.includes(val)) list.push(val);
      map.set(key, list);
    };

    // Books
    for (const b of booksRows) titles.set(`book:${b.id}`, b.title);
    for (const ba of bookAuthorRows) {
      if (ba.peopleId)
        pushUnique(creatorIdsMap, `book:${ba.bookId}`, ba.peopleId);
      pushUnique(creatorNamesMap, `book:${ba.bookId}`, ba.name);
    }
    for (const bg of bookGenreRows)
      pushUnique(genresMap, `book:${bg.bookId}`, bg.name);
    for (const bs of bookSeriesRows)
      pushUnique(seriesMap, `book:${bs.bookId}`, bs.seriesId);
    for (const bm of bookMetaRows) {
      const p = bm.payload as Record<string, unknown> | null;
      if (!p) continue;
      const key = `book:${bm.subjectId}`;
      if (
        !pagesMap.has(key) &&
        typeof p.pageCount === "number" &&
        p.pageCount > 0
      ) {
        pagesMap.set(key, Math.round(p.pageCount));
      }
      if (!releaseYearMap.has(key)) {
        const y =
          parseYear(
            typeof p.originalPublicationDate === "string"
              ? p.originalPublicationDate
              : null,
          ) ??
          parseYear(
            typeof p.publicationDate === "string" ? p.publicationDate : null,
          );
        if (y) releaseYearMap.set(key, y);
      }
      if (
        typeof p.publicationCountry === "string" &&
        p.publicationCountry.trim()
      ) {
        pushUnique(countryMap, key, p.publicationCountry.trim());
      }
    }
    for (const bo of bookOverrideRows) {
      const key = `book:${bo.subjectId}`;
      if (
        bo.field === "pageCount" &&
        typeof bo.value === "number" &&
        bo.value > 0
      ) {
        pagesMap.set(key, Math.round(bo.value));
      } else if (
        (bo.field === "originalPublicationDate" ||
          bo.field === "publicationDate") &&
        typeof bo.value === "string"
      ) {
        const y = parseYear(bo.value);
        if (y) releaseYearMap.set(key, y);
      } else if (
        bo.field === "publicationCountry" &&
        typeof bo.value === "string"
      ) {
        countryMap.set(key, [bo.value.trim()]);
      }
    }

    // Audiobooks
    for (const a of abRows) titles.set(`audiobook:${a.id}`, a.title);
    for (const aa of abAuthorRows) {
      if (aa.peopleId)
        pushUnique(creatorIdsMap, `audiobook:${aa.audiobookId}`, aa.peopleId);
      pushUnique(creatorNamesMap, `audiobook:${aa.audiobookId}`, aa.name);
    }
    for (const an of abNarratorRows) {
      if (an.peopleId)
        pushUnique(creatorIdsMap, `audiobook:${an.audiobookId}`, an.peopleId);
      pushUnique(creatorNamesMap, `audiobook:${an.audiobookId}`, an.name);
    }
    for (const ag of abGenreRows)
      pushUnique(genresMap, `audiobook:${ag.audiobookId}`, ag.name);
    for (const as of abSeriesRows)
      pushUnique(seriesMap, `audiobook:${as.audiobookId}`, as.seriesId);

    // Comics
    for (const c of comicRows) {
      const key = `comic:${c.id}`;
      titles.set(key, c.title);
      if (c.seriesId) pushUnique(seriesMap, key, c.seriesId);
      const y = parseYear(c.releaseDate ?? c.coverDate);
      if (y) releaseYearMap.set(key, y);
    }
    for (const cg of comicGenreRows)
      pushUnique(genresMap, `comic:${cg.comicId}`, cg.name);
    for (const cc of comicCreditRows) {
      pushUnique(creatorIdsMap, `comic:${cc.targetId}`, cc.peopleId);
      pushUnique(creatorNamesMap, `comic:${cc.targetId}`, cc.name);
    }
    for (const cr of comicRepPagesRows) {
      const key = `comic:${cr.comicId}`;
      if (cr.pageCount && cr.pageCount > 0) {
        const excluded = Array.isArray(cr.excludedPageIndices)
          ? cr.excludedPageIndices.length
          : 0;
        const effective = Math.max(0, cr.pageCount - excluded);
        if (effective > 0 && !pagesMap.has(key)) pagesMap.set(key, effective);
      }
    }
    // Enrich comic candidates already emitted by comicGoalProvider with pages & releaseYear
    for (const c of candidates) {
      if (c.workType === "comic") {
        const key = `comic:${c.workId}`;
        if (pagesMap.has(key)) c.attributes.consumedPages = pagesMap.get(key);
        if (releaseYearMap.has(key)) {
          c.attributes.releaseYear = releaseYearMap.get(key);
          c.attributes.publicationYear = releaseYearMap.get(key);
        }
        if (creatorNamesMap.has(key)) {
          c.attributes.creator = creatorNamesMap.get(key);
        }
        if (countryMap.has(key)) c.attributes.country = countryMap.get(key);
        if (countryCodeMap.has(key))
          c.attributes.countryCodes = countryCodeMap.get(key);
        if (moodsMap.has(key)) c.attributes.mood = moodsMap.get(key);
        if (themesMap.has(key)) c.attributes.theme = themesMap.get(key);
      }
    }

    // Movies
    for (const m of movieRows) {
      const key = `movie:${m.id}`;
      titles.set(key, m.title);
      const y = parseYear(m.releaseDate);
      if (y) releaseYearMap.set(key, y);
      if (m.runtimeSeconds && m.runtimeSeconds > 0) {
        runtimeMinutesMap.set(key, Math.round(m.runtimeSeconds / 60));
      }
    }
    for (const mg of movieGenreRows)
      pushUnique(genresMap, `movie:${mg.movieId}`, mg.name);
    for (const mc of movieCreditRows) {
      pushUnique(creatorIdsMap, `movie:${mc.targetId}`, mc.peopleId);
      pushUnique(creatorNamesMap, `movie:${mc.targetId}`, mc.name);
    }

    // TV Shows & Episodes
    const tvShowById = new Map(tvShowRows.map((s) => [s.id, s]));
    const tvGenresByShow = new Map<string, string[]>();
    for (const tg of tvGenreRows)
      pushUnique(tvGenresByShow, tg.showId, tg.name);
    const tvCreatorIdsByShow = new Map<string, string[]>();
    const tvCreatorNamesByShow = new Map<string, string[]>();
    for (const tc of tvCreditRows) {
      pushUnique(tvCreatorIdsByShow, tc.targetId, tc.peopleId);
      pushUnique(tvCreatorNamesByShow, tc.targetId, tc.name);
    }
    for (const show of tvShowRows) {
      const key = `tv_show:${show.id}`;
      titles.set(key, show.title);
      const y = parseYear(show.premiereDate);
      if (y) releaseYearMap.set(key, y);
      genresMap.set(key, tvGenresByShow.get(show.id) ?? []);
      creatorIdsMap.set(key, tvCreatorIdsByShow.get(show.id) ?? []);
      creatorNamesMap.set(key, tvCreatorNamesByShow.get(show.id) ?? []);
    }
    for (const ep of epRows) {
      const key = `tv_episode:${ep.id}`;
      titles.set(key, ep.title);
      pushUnique(seriesMap, key, ep.showId);
      const show = tvShowById.get(ep.showId);
      const y = parseYear(ep.airDate) ?? parseYear(show?.premiereDate);
      if (y) releaseYearMap.set(key, y);
      if (ep.runtimeSeconds && ep.runtimeSeconds > 0) {
        runtimeMinutesMap.set(key, Math.round(ep.runtimeSeconds / 60));
      }
      genresMap.set(key, tvGenresByShow.get(ep.showId) ?? []);
      creatorIdsMap.set(key, tvCreatorIdsByShow.get(ep.showId) ?? []);
      creatorNamesMap.set(key, tvCreatorNamesByShow.get(ep.showId) ?? []);
    }

    // Music Albums & Tracks
    const albumById = new Map(allAlbumRows.map((a) => [a.id, a]));
    const genresByAlbum = new Map<string, string[]>();
    for (const ag of albumGenreRows)
      pushUnique(genresByAlbum, ag.albumId, ag.name);
    const artistIdsByAlbum = new Map<string, string[]>();
    const artistNamesByAlbum = new Map<string, string[]>();
    const countriesByAlbum = new Map<string, string[]>();
    for (const aa of albumArtistRows) {
      pushUnique(artistIdsByAlbum, aa.albumId, aa.peopleId ?? aa.artistId);
      pushUnique(artistNamesByAlbum, aa.albumId, aa.name);
      if (aa.country) pushUnique(countriesByAlbum, aa.albumId, aa.country);
    }
    for (const al of allAlbumRows) {
      const key = `album:${al.id}`;
      titles.set(key, al.title);
      const y = parseYear(al.releaseDate);
      if (y) releaseYearMap.set(key, y);
      genresMap.set(key, genresByAlbum.get(al.id) ?? []);
      creatorIdsMap.set(key, artistIdsByAlbum.get(al.id) ?? []);
      creatorNamesMap.set(key, artistNamesByAlbum.get(al.id) ?? []);
      if (al.releaseCountry) pushUnique(countryMap, key, al.releaseCountry);
      for (const c of countriesByAlbum.get(al.id) ?? [])
        pushUnique(countryMap, key, c);
    }
    for (const al of albumRows) {
      if (!titles.has(`album:${al.id}`)) titles.set(`album:${al.id}`, al.title);
    }
    for (const ta of trackArtistRows) {
      const key = `track:${ta.trackId}`;
      pushUnique(creatorIdsMap, key, ta.peopleId ?? ta.artistId);
      pushUnique(creatorNamesMap, key, ta.name);
      if (ta.country) pushUnique(countryMap, key, ta.country);
    }
    for (const t of trackRows) {
      const key = `track:${t.id}`;
      titles.set(key, t.title);
      if (t.durationSeconds && t.durationSeconds > 0) {
        runtimeMinutesMap.set(key, Math.round(t.durationSeconds / 60));
      }
      if (t.albumId) {
        pushUnique(seriesMap, key, t.albumId);
        genresMap.set(key, genresByAlbum.get(t.albumId) ?? []);
        const al = albumById.get(t.albumId);
        const y = parseYear(al?.releaseDate);
        if (y) releaseYearMap.set(key, y);
        if (al?.releaseCountry) pushUnique(countryMap, key, al.releaseCountry);
        if (!creatorIdsMap.has(key)) {
          creatorIdsMap.set(key, artistIdsByAlbum.get(t.albumId) ?? []);
          creatorNamesMap.set(key, artistNamesByAlbum.get(t.albumId) ?? []);
        }
      }
    }

    // Podcasts
    const podShowById = new Map(podcastShowRows.map((p) => [p.id, p]));
    for (const pe of podEpRows) {
      const key = `podcast_episode:${pe.id}`;
      titles.set(key, pe.title);
      pushUnique(seriesMap, key, pe.showId);
      if (pe.publishedAt)
        releaseYearMap.set(key, pe.publishedAt.getUTCFullYear());
      if (pe.durationSeconds && pe.durationSeconds > 0) {
        runtimeMinutesMap.set(key, Math.round(pe.durationSeconds / 60));
      }
      const show = podShowById.get(pe.showId);
      if (show?.author) {
        pushUnique(creatorNamesMap, key, show.author);
        pushUnique(
          creatorIdsMap,
          key,
          `podcast_author:${show.author.toLowerCase()}`,
        );
      }
      if (Array.isArray(show?.categoriesJson)) {
        for (const cat of show.categoriesJson) {
          if (typeof cat === "string") pushUnique(genresMap, key, cat);
        }
      }
    }

    // Live TV & Feylore Channels
    for (const lc of liveChannelRows)
      titles.set(`live_tv_channel:${lc.id}`, lc.name);
    for (const fc of feyloreChannelRows)
      titles.set(`feylore_channel:${fc.id}`, fc.name);

    const buildAttributes = (
      workType: string,
      workId: string,
      fallbackTitle: string,
      extra: Record<string, unknown>,
    ): Record<string, unknown> => {
      const key = `${workType}:${workId}`;
      const year = releaseYearMap.get(key) ?? null;
      const countries = countryMap.get(key) ?? [];
      return {
        mediaType: workType,
        title: titles.get(key) ?? fallbackTitle,
        genre: genresMap.get(key) ?? [],
        creatorPersonIds: creatorIdsMap.get(key) ?? [],
        creator: creatorNamesMap.get(key) ?? [],
        seriesIds: seriesMap.get(key) ?? [],
        series: seriesMap.get(key) ?? [],
        releaseYear: year,
        publicationYear: year,
        runtimeMinutes: runtimeMinutesMap.get(key) ?? null,
        consumedPages: pagesMap.get(key) ?? null,
        creatorCountries: countries,
        country: countries,
        countryCodes: countryCodeMap.get(key) ?? [],
        mood: moodsMap.get(key) ?? [],
        theme: themesMap.get(key) ?? [],
        owned: ownedWorks.has(key),
        shelf: shelvesBySubject.get(key) ?? [],
        universe: universesBySubject.get(key) ?? [],
        ...extra,
      };
    };

    // Sum session durations per occurrenceId for non-dismissed, non-merged sessions
    const sessionMinutesByOccurrence = new Map<string, number>();
    for (const sess of sessions) {
      const secs =
        sess.activeDurationSeconds ?? sess.contentDurationConsumedSeconds ?? 0;
      if (secs > 0 && sess.occurrenceId) {
        sessionMinutesByOccurrence.set(
          sess.occurrenceId,
          (sessionMinutesByOccurrence.get(sess.occurrenceId) ?? 0) + secs / 60,
        );
      }
    }

    // 2. Canonical completed consumptionOccurrences (supports repeats & manual records)
    if (activity === "completed") {
      for (const occ of occurrences) {
        if (occ.workType === "comic") continue; // handled by comicGoalProvider
        if (occ.status !== "completed") continue;
        const domain = workDomainAlias(occ.workType);
        if (!wants(domain)) continue;
        const completedAt = occ.completedAt ?? occ.updatedAt;
        if (!inPeriod(completedAt, period)) continue;

        const mins = sessionMinutesByOccurrence.get(occ.id) ?? null;
        const snap = occ.workSnapshotJson as { title?: string } | null;
        candidates.push({
          workType: occ.workType,
          workId: occ.workId,
          occurredAt: completedAt,
          distinctKey: `occ:${occ.id}`,
          attributes: buildAttributes(
            occ.workType,
            occ.workId,
            snap?.title ?? "Untitled work",
            {
              finished: true,
              isRepeat: occ.isRepeat,
              consumedDurationMinutes: mins && mins > 0 ? mins : null,
            },
          ),
        });
      }

      // Legacy/direct representationProgress fallback when no canonical occurrence or session exists
      for (const row of progressRows) {
        if (row.workType === "comic") continue;
        if (
          worksWithOccurrences.has(`${row.workType}:${row.workId}`) ||
          worksWithSessions.has(`${row.workType}:${row.workId}`)
        ) {
          continue;
        }
        const domain = workDomainAlias(row.workType);
        if (!wants(domain)) continue;
        const prov = row.nativeProvenanceJson as {
          rawValue?: Record<string, unknown>;
        } | null;
        const locator = (prov?.rawValue ?? row.locatorJson ?? {}) as Record<
          string,
          unknown
        >;
        const isDone =
          row.completedAt !== null ||
          locator.completed === true ||
          (typeof locator.positionSeconds === "number" &&
            typeof locator.durationSeconds === "number" &&
            locator.durationSeconds > 0 &&
            locator.positionSeconds / locator.durationSeconds >= 0.97);
        if (!isDone) continue;
        const occurredAt = row.completedAt ?? row.updatedAt;
        if (!inPeriod(occurredAt, period)) continue;

        const durationSeconds =
          typeof locator.durationSeconds === "number"
            ? locator.durationSeconds
            : null;
        candidates.push({
          workType: row.workType,
          workId: row.workId,
          occurredAt,
          distinctKey: `prog:${row.workType}:${row.workId}`,
          attributes: buildAttributes(
            row.workType,
            row.workId,
            "Untitled work",
            {
              finished: true,
              consumedDurationMinutes:
                durationSeconds && durationSeconds > 0
                  ? durationSeconds / 60
                  : null,
            },
          ),
        });
      }
    }

    // 3. Canonical consumptionSessions (duration, active days, streaks, Live TV, podcasts, music)
    for (const sess of sessions) {
      const domain = workDomainAlias(sess.workType);
      if (!wants(domain)) continue;
      const playedAt = sess.endedAt ?? sess.startedAt;
      if (!inPeriod(playedAt, period)) continue;

      if (activity === "completed" && !sess.completedDuringSession) continue;
      if (
        activity === "completed" &&
        sess.occurrenceId &&
        worksWithOccurrences.has(`${sess.workType}:${sess.workId}`)
      ) {
        continue;
      }

      const secs =
        sess.activeDurationSeconds ?? sess.contentDurationConsumedSeconds ?? 0;
      const mins = secs > 0 ? secs / 60 : null;
      candidates.push({
        workType: sess.workType,
        workId: sess.workId,
        occurredAt: playedAt,
        distinctKey: `sess:${sess.id}`,
        attributes: buildAttributes(
          sess.workType,
          sess.workId,
          domain === "live_tv" ? "Live TV session" : "Untitled work",
          {
            finished: sess.completedDuringSession,
            consumedDurationMinutes: mins,
          },
        ),
      });
    }

    return candidates;
  }
}
