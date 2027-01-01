import { eq, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { GoalCandidate } from "../../../shared/goal-evaluation.js";
import type {
  GoalActivityBasis,
  GoalPeriod,
} from "../../../shared/goal-registry.js";
import { comicGoalProvider } from "../comics/goal-provider.js";

function inPeriod(value: Date, period: GoalPeriod): boolean {
  if (period.startsAt && value < new Date(period.startsAt)) return false;
  if (period.endsAt && value >= new Date(period.endsAt)) return false;
  return true;
}

function workDomainAlias(workType: string): string {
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
      return "live_tv";
    default:
      return workType;
  }
}

/**
 * Shared canonical measurement & candidate service for Goals and Challenges.
 *
 * Reads directly from canonical `consumption_occurrences`, `consumption_sessions`
 * (`dismissed_at IS NULL`, honoring `provenance = 'corrected'`), `comicGoalProvider`,
 * and `shelf_items`, with fallback to `representation_progress` only where no
 * canonical occurrence/session exists for a work.
 *
 * Never fabricates page counts, durations, or completion records.
 */
export class ConsumptionCandidateService {
  private readonly comicsProvider;

  constructor(private readonly db: Database) {
    this.comicsProvider = comicGoalProvider(db);
  }

  async getCandidates(input: {
    userId: string;
    domains: readonly string[];
    activity: GoalActivityBasis;
    period: GoalPeriod;
  }): Promise<GoalCandidate[]> {
    const { userId, domains, activity, period } = input;
    const includeAll = domains.length === 0 || domains.includes("global");
    const domainSet = new Set(domains);
    const wants = (d: string) => includeAll || domainSet.has(d);

    const [allOccurrences, allSessions, progressRows, shelfRows, universeRows] =
      await Promise.all([
        this.db
          .select()
          .from(schema.consumptionOccurrences)
          .where(eq(schema.consumptionOccurrences.userId, userId)),
        this.db
          .select()
          .from(schema.consumptionSessions)
          .where(eq(schema.consumptionSessions.userId, userId)),
        this.db
          .select()
          .from(schema.representationProgress)
          .where(eq(schema.representationProgress.userId, userId)),
        this.db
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
          .where(eq(schema.shelves.ownerUserId, userId)),
        this.db
          .select({ shelfId: schema.universeProfiles.shelfId })
          .from(schema.universeProfiles),
      ]);

    const occurrences = allOccurrences.filter((o) => o.dismissedAt === null);
    const sessions = allSessions.filter((s) => s.dismissedAt === null);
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

    const candidates: GoalCandidate[] = [];

    // 1. Comics (canonical coverage + publication occurrences)
    if (wants("comics") && activity === "completed") {
      const comicCandidates = await this.comicsProvider.getCandidates({
        userId,
        period,
      });
      for (const c of comicCandidates) {
        c.attributes.shelf = shelvesBySubject.get(`comic:${c.workId}`) ?? [];
        candidates.push(c);
      }
    }

    // Load metadata maps for non-comic works referenced by occurrences/sessions/progress
    const bookIds = new Set<string>();
    const audiobookIds = new Set<string>();
    const movieIds = new Set<string>();
    const episodeIds = new Set<string>();
    const podcastEpisodeIds = new Set<string>();
    const trackIds = new Set<string>();
    const albumIds = new Set<string>();

    const collectWork = (workType: string, workId: string) => {
      if (workType === "book") bookIds.add(workId);
      else if (workType === "audiobook") audiobookIds.add(workId);
      else if (workType === "movie") movieIds.add(workId);
      else if (workType === "tv_episode" || workType === "episode") episodeIds.add(workId);
      else if (workType === "podcast_episode") podcastEpisodeIds.add(workId);
      else if (workType === "track") trackIds.add(workId);
      else if (workType === "album") albumIds.add(workId);
    };

    for (const o of occurrences) collectWork(o.workType, o.workId);
    for (const s of sessions) collectWork(s.workType, s.workId);
    for (const p of progressRows) collectWork(p.workType, p.workId);

    const [
      booksRows,
      bookAuthorRows,
      bookGenreRows,
      abRows,
      movieRows,
      epRows,
      podEpRows,
      trackRows,
      albumRows,
    ] = await Promise.all([
      bookIds.size > 0
        ? this.db
            .select({
              id: schema.books.id,
              title: schema.books.title,
            })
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
      audiobookIds.size > 0
        ? this.db
            .select({ id: schema.audiobooks.id, title: schema.audiobooks.title })
            .from(schema.audiobooks)
            .where(inArray(schema.audiobooks.id, [...audiobookIds]))
        : Promise.resolve([]),
      movieIds.size > 0
        ? this.db
            .select({ id: schema.movies.id, title: schema.movies.title })
            .from(schema.movies)
            .where(inArray(schema.movies.id, [...movieIds]))
        : Promise.resolve([]),
      episodeIds.size > 0
        ? this.db
            .select({ id: schema.tvEpisodes.id, title: schema.tvEpisodes.title })
            .from(schema.tvEpisodes)
            .where(inArray(schema.tvEpisodes.id, [...episodeIds]))
        : Promise.resolve([]),
      podcastEpisodeIds.size > 0
        ? this.db
            .select({
              id: schema.podcastEpisodes.id,
              title: schema.podcastEpisodes.title,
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
            })
            .from(schema.musicTracks)
            .where(inArray(schema.musicTracks.id, [...trackIds]))
        : Promise.resolve([]),
      albumIds.size > 0
        ? this.db
            .select({ id: schema.albums.id, title: schema.albums.title })
            .from(schema.albums)
            .where(inArray(schema.albums.id, [...albumIds]))
        : Promise.resolve([]),
    ]);

    const titles = new Map<string, string>();
    for (const b of booksRows) titles.set(`book:${b.id}`, b.title);
    for (const a of abRows) titles.set(`audiobook:${a.id}`, a.title);
    for (const m of movieRows) titles.set(`movie:${m.id}`, m.title);
    for (const e of epRows) titles.set(`tv_episode:${e.id}`, e.title);
    for (const p of podEpRows) titles.set(`podcast_episode:${p.id}`, p.title);
    for (const t of trackRows) titles.set(`track:${t.id}`, t.title);
    for (const al of albumRows) titles.set(`album:${al.id}`, al.title);

    const bookAuthorsMap = new Map<string, string[]>();
    for (const ba of bookAuthorRows) {
      if (!ba.peopleId) continue;
      const list = bookAuthorsMap.get(ba.bookId) ?? [];
      list.push(ba.peopleId);
      bookAuthorsMap.set(ba.bookId, list);
    }
    const bookGenresMap = new Map<string, string[]>();
    for (const bg of bookGenreRows) {
      const list = bookGenresMap.get(bg.bookId) ?? [];
      list.push(bg.name);
      bookGenresMap.set(bg.bookId, list);
    }

    // Track works that have ANY canonical occurrence or session (including dismissed
    // ones) so legacy representationProgress fallback never duplicates canonical
    // history or resurrects dismissed/corrected consumption records.
    const worksWithOccurrences = new Set<string>();
    for (const occ of allOccurrences) {
      worksWithOccurrences.add(`${occ.workType}:${occ.workId}`);
    }
    const worksWithSessions = new Set<string>();
    for (const sess of allSessions) {
      worksWithSessions.add(`${sess.workType}:${sess.workId}`);
    }

    // Sum session durations per occurrenceId and per work for active non-dismissed sessions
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
          attributes: {
            mediaType: occ.workType,
            title:
              titles.get(`${occ.workType}:${occ.workId}`) ??
              snap?.title ??
              "Untitled work",
            finished: true,
            isRepeat: occ.isRepeat,
            genre:
              occ.workType === "book"
                ? (bookGenresMap.get(occ.workId) ?? [])
                : [],
            creatorPersonIds:
              occ.workType === "book"
                ? (bookAuthorsMap.get(occ.workId) ?? [])
                : [],
            shelf: shelvesBySubject.get(`${occ.workType}:${occ.workId}`) ?? [],
            universe: universesBySubject.get(`${occ.workType}:${occ.workId}`) ?? [],
            consumedDurationMinutes: mins && mins > 0 ? mins : null,
          },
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
          attributes: {
            mediaType: row.workType,
            title:
              titles.get(`${row.workType}:${row.workId}`) ?? "Untitled work",
            finished: true,
            genre:
              row.workType === "book"
                ? (bookGenresMap.get(row.workId) ?? [])
                : [],
            creatorPersonIds:
              row.workType === "book"
                ? (bookAuthorsMap.get(row.workId) ?? [])
                : [],
            shelf: shelvesBySubject.get(`${row.workType}:${row.workId}`) ?? [],
            universe: universesBySubject.get(`${row.workType}:${row.workId}`) ?? [],
            consumedDurationMinutes:
              durationSeconds && durationSeconds > 0
                ? durationSeconds / 60
                : null,
          },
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
      // Avoid duplicating completed occurrences when activity === "completed"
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
        attributes: {
          mediaType: sess.workType,
          title:
            titles.get(`${sess.workType}:${sess.workId}`) ??
            (domain === "live_tv" ? "Live TV session" : "Untitled work"),
          finished: sess.completedDuringSession,
          genre:
            sess.workType === "book"
              ? (bookGenresMap.get(sess.workId) ?? [])
              : [],
          creatorPersonIds:
            sess.workType === "book"
              ? (bookAuthorsMap.get(sess.workId) ?? [])
              : [],
          shelf: shelvesBySubject.get(`${sess.workType}:${sess.workId}`) ?? [],
          universe: universesBySubject.get(`${sess.workType}:${sess.workId}`) ?? [],
          consumedDurationMinutes: mins,
        },
      });
    }

    return candidates;
  }
}
