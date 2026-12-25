import { and, eq, isNotNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { GoalCandidate } from "../../../shared/goal-evaluation.js";
import type {
  GoalCandidateProvider,
  GoalPeriod,
} from "../../../shared/goal-registry.js";

function inPeriod(value: Date, period: GoalPeriod): boolean {
  if (period.startsAt && value < new Date(period.startsAt)) return false;
  if (period.endsAt && value >= new Date(period.endsAt)) return false;
  return true;
}

function playbackCompleted(locator: Record<string, unknown>): boolean {
  if (locator.completed === true) return true;
  const position = locator.positionSeconds;
  const duration = locator.durationSeconds;
  return (
    typeof position === "number" &&
    typeof duration === "number" &&
    duration > 0 &&
    position / duration >= 0.97
  );
}

export function createCompletedReadingProvider(
  db: Database,
): GoalCandidateProvider {
  return {
    id: "completed-reading",
    domains: ["books", "audiobooks"],
    activities: ["completed"],
    async getCandidates({ userId, period }) {
      const [readingRows, playbackRows] = await Promise.all([
        db
          .select()
          .from(schema.readingProgress)
          .where(
            and(
              eq(schema.readingProgress.userId, userId),
              isNotNull(schema.readingProgress.completedAt),
            ),
          ),
        db
          .select()
          .from(schema.userProgress)
          .where(eq(schema.userProgress.userId, userId)),
      ]);

      const bookIds = readingRows
        .filter((row) => row.workType === "book")
        .map((row) => row.workId);
      const authors = bookIds.length
        ? await db
            .select({ bookId: schema.bookAuthors.bookId, peopleId: schema.bookAuthors.peopleId })
            .from(schema.bookAuthors)
        : [];
      const genres = bookIds.length
        ? await db
            .select({ bookId: schema.bookGenres.bookId, name: schema.bookGenres.name })
            .from(schema.bookGenres)
        : [];
      const audiobookIds = playbackRows
        .filter((row) => row.subjectType === "audiobook")
        .map((row) => row.subjectId);
      const audiobookAuthors = audiobookIds.length
        ? await db
            .select({ audiobookId: schema.audiobookAuthors.audiobookId, peopleId: schema.audiobookAuthors.peopleId })
            .from(schema.audiobookAuthors)
        : [];
      const audiobookGenres = audiobookIds.length
        ? await db
            .select({ audiobookId: schema.audiobookGenres.audiobookId, name: schema.audiobookGenres.name })
            .from(schema.audiobookGenres)
        : [];
      const books = bookIds.length
        ? await db.select({ id: schema.books.id, title: schema.books.title }).from(schema.books)
        : [];
      const audiobooks = audiobookIds.length
        ? await db.select({ id: schema.audiobooks.id, title: schema.audiobooks.title }).from(schema.audiobooks)
        : [];
      const titles = new Map([
        ...books.map((book) => [`book:${book.id}`, book.title] as const),
        ...audiobooks.map((book) => [`audiobook:${book.id}`, book.title] as const),
      ]);
      const authorsByBook = new Map<string, string[]>();
      for (const author of authors) {
        if (!bookIds.includes(author.bookId) || !author.peopleId) continue;
        const values = authorsByBook.get(author.bookId) ?? [];
        values.push(author.peopleId);
        authorsByBook.set(author.bookId, values);
      }
      const authorsByAudiobook = new Map<string, string[]>();
      for (const author of audiobookAuthors) {
        if (!author.peopleId) continue;
        const values = authorsByAudiobook.get(author.audiobookId) ?? [];
        values.push(author.peopleId);
        authorsByAudiobook.set(author.audiobookId, values);
      }
      const genresByWork = new Map<string, string[]>();
      for (const genre of genres) {
        const values = genresByWork.get(`book:${genre.bookId}`) ?? [];
        values.push(genre.name);
        genresByWork.set(`book:${genre.bookId}`, values);
      }
      for (const genre of audiobookGenres) {
        const values = genresByWork.get(`audiobook:${genre.audiobookId}`) ?? [];
        values.push(genre.name);
        genresByWork.set(`audiobook:${genre.audiobookId}`, values);
      }

      const readingCandidates: GoalCandidate[] = readingRows
        .filter((row) => row.completedAt && inPeriod(row.completedAt, period))
        .map((row) => ({
          workType: row.workType,
          workId: row.workId,
          occurredAt: row.completedAt!,
          distinctKey: `${row.workType}:${row.workId}`,
          attributes: {
            mediaType: row.workType,
            title: titles.get(`book:${row.workId}`) ?? "Untitled work",
            finished: true,
            genre: genresByWork.get(`book:${row.workId}`) ?? [],
            creatorPersonIds: authorsByBook.get(row.workId) ?? [],
          },
        }));

      const playbackCandidates: GoalCandidate[] = playbackRows
        .filter((row) => row.subjectType === "audiobook")
        .filter((row) => {
          const locator = row.locatorJson as Record<string, unknown>;
          return playbackCompleted(locator) && inPeriod(row.updatedAt, period);
        })
        .map((row) => {
          const locator = row.locatorJson as Record<string, unknown>;
          const durationSeconds =
            typeof locator.durationSeconds === "number"
              ? locator.durationSeconds
              : null;
          return {
            workType: row.subjectType,
            workId: row.subjectId,
            occurredAt: row.updatedAt,
            distinctKey: `${row.subjectType}:${row.subjectId}`,
            attributes: {
              mediaType: row.subjectType,
              title: titles.get(`audiobook:${row.subjectId}`) ?? "Untitled work",
              finished: true,
              genre: genresByWork.get(`audiobook:${row.subjectId}`) ?? [],
              creatorPersonIds: authorsByAudiobook.get(row.subjectId) ?? [],
              consumedDurationMinutes:
                durationSeconds == null ? null : durationSeconds / 60,
            },
          };
        });

      return [...readingCandidates, ...playbackCandidates];
    },
  };
}

type CompletedPlaybackDomain = {
  id: string;
  domains: readonly ["movies" | "tv" | "podcasts" | "music"];
  subjectType: string;
  title: string;
};

export function createPodcastListeningProvider(
  db: Database,
): GoalCandidateProvider {
  return {
    id: "podcast-listening",
    domains: ["podcasts"],
    activities: ["completed", "consumed"],
    async getCandidates({ userId, period }) {
      const [events, episodes, shows] = await Promise.all([
        db
          .select()
          .from(schema.podcastListeningEvents)
          .where(eq(schema.podcastListeningEvents.userId, userId)),
        db.select().from(schema.podcastEpisodes),
        db.select().from(schema.podcastShows),
      ]);

      const epMap = new Map(episodes.map((e) => [e.id, e]));
      const showMap = new Map(shows.map((s) => [s.id, s]));
      const candidates: GoalCandidate[] = [];

      for (const ev of events) {
        if (!inPeriod(ev.playedAt, period)) continue;
        const ep = epMap.get(ev.episodeId);
        const show = showMap.get(ev.showId);
        const actualMinutes = ev.actualListenedSeconds / 60;

        candidates.push({
          workType: "podcast_episode",
          workId: ev.episodeId,
          occurredAt: ev.playedAt,
          distinctKey: ev.completed
            ? `podcast_episode:${ev.episodeId}`
            : `podcast_listen:${ev.id}`,
          attributes: {
            mediaType: "podcast_episode",
            finished: ev.completed,
            title: ep?.title ?? "Untitled episode",
            genre: show?.categoriesJson ?? [],
            creator: show?.author ? [show.author] : show ? [show.title] : [],
            consumedDurationMinutes: actualMinutes > 0 ? actualMinutes : null,
          },
        });
      }

      return candidates;
    },
  };
}

export function createMusicListeningProvider(
  db: Database,
): GoalCandidateProvider {
  return {
    id: "completed-music",
    domains: ["music"],
    activities: ["completed"],
    async getCandidates({ userId, period }) {
      const [events, progressRows, allTracks, allAlbums, allGenres, allAlbumArtists, allArtists] =
        await Promise.all([
          db
            .select()
            .from(schema.musicListeningEvents)
            .where(eq(schema.musicListeningEvents.userId, userId)),
          db
            .select()
            .from(schema.userProgress)
            .where(eq(schema.userProgress.userId, userId)),
          db.select().from(schema.musicTracks),
          db.select().from(schema.albums),
          db.select().from(schema.albumGenres),
          db.select().from(schema.albumArtists),
          db.select().from(schema.musicArtists),
        ]);

      const trackById = new Map(allTracks.map((t) => [t.id, t]));
      const albumById = new Map(allAlbums.map((a) => [a.id, a]));
      const artistById = new Map(allArtists.map((a) => [a.id, a]));

      const genresByAlbum = new Map<string, string[]>();
      for (const g of allGenres) {
        const list = genresByAlbum.get(g.albumId) ?? [];
        list.push(g.name);
        genresByAlbum.set(g.albumId, list);
      }

      const peopleByAlbum = new Map<string, string[]>();
      for (const aa of allAlbumArtists) {
        const artist = artistById.get(aa.artistId);
        if (!artist?.peopleId) continue;
        const list = peopleByAlbum.get(aa.albumId) ?? [];
        if (!list.includes(artist.peopleId)) list.push(artist.peopleId);
        peopleByAlbum.set(aa.albumId, list);
      }

      const tracksByAlbum = new Map<string, string[]>();
      for (const t of allTracks) {
        const list = tracksByAlbum.get(t.albumId) ?? [];
        list.push(t.id);
        tracksByAlbum.set(t.albumId, list);
      }

      const candidates: GoalCandidate[] = [];
      const playedTracksByAlbum = new Map<string, { trackIds: Set<string>; latestAt: Date; totalMinutes: number }>();

      // 1. Qualifying listening events
      const manualCompletedAlbumIds = new Set<string>();
      for (const ev of events) {
        if (!ev.qualifying || !inPeriod(ev.playedAt, period)) continue;
        const track = ev.trackId ? trackById.get(ev.trackId) : undefined;
        const albumId = ev.albumId ?? track?.albumId ?? null;
        const album = albumId ? albumById.get(albumId) : undefined;
        const minutes = ev.listenedSeconds / 60;

        if (!ev.trackId && albumId) {
          manualCompletedAlbumIds.add(albumId);
          candidates.push({
            workType: "album",
            workId: albumId,
            occurredAt: ev.playedAt,
            distinctKey: `album:${albumId}`,
            attributes: {
              mediaType: "album",
              finished: true,
              title: album?.title ?? "Untitled album",
              genre: genresByAlbum.get(albumId) ?? [],
              creatorPersonIds: peopleByAlbum.get(albumId) ?? [],
              consumedDurationMinutes: minutes > 0 ? minutes : null,
            },
          });
          continue;
        }

        candidates.push({
          workType: "track",
          workId: ev.trackId ?? ev.id,
          occurredAt: ev.playedAt,
          distinctKey: ev.recordingId
            ? `recording:${ev.recordingId}`
            : `track:${ev.trackId ?? ev.id}`,
          attributes: {
            mediaType: "track",
            finished: true,
            title: track?.title ?? album?.title ?? "Untitled track",
            genre: albumId ? (genresByAlbum.get(albumId) ?? []) : [],
            creatorPersonIds: albumId ? (peopleByAlbum.get(albumId) ?? []) : [],
            consumedDurationMinutes: minutes,
          },
        });

        if (albumId && ev.trackId) {
          const entry = playedTracksByAlbum.get(albumId) ?? {
            trackIds: new Set<string>(),
            latestAt: ev.playedAt,
            totalMinutes: 0,
          };
          entry.trackIds.add(ev.trackId);
          if (ev.playedAt > entry.latestAt) entry.latestAt = ev.playedAt;
          entry.totalMinutes += minutes;
          playedTracksByAlbum.set(albumId, entry);
        }
      }

      // 2. Completed track progress rows (when not already covered by listening events)
      const coveredTrackIds = new Set(
        events
          .filter((e) => e.qualifying && inPeriod(e.playedAt, period) && e.trackId)
          .map((e) => e.trackId!),
      );
      for (const row of progressRows) {
        if (row.subjectType !== "track" || !inPeriod(row.updatedAt, period)) continue;
        const locator = row.locatorJson as Record<string, unknown>;
        if (!playbackCompleted(locator)) continue;
        const track = trackById.get(row.subjectId);
        if (!track) continue;
        const durationSec =
          typeof locator.durationSeconds === "number"
            ? locator.durationSeconds
            : (track.durationSeconds ?? 0);
        const minutes = durationSec > 0 ? durationSec / 60 : null;

        if (!coveredTrackIds.has(track.id)) {
          candidates.push({
            workType: "track",
            workId: track.id,
            occurredAt: row.updatedAt,
            distinctKey: track.recordingId
              ? `recording:${track.recordingId}`
              : `track:${track.id}`,
            attributes: {
              mediaType: "track",
              finished: true,
              title: track.title,
              genre: genresByAlbum.get(track.albumId) ?? [],
              creatorPersonIds: peopleByAlbum.get(track.albumId) ?? [],
              consumedDurationMinutes: minutes,
            },
          });
        }

        const entry = playedTracksByAlbum.get(track.albumId) ?? {
          trackIds: new Set<string>(),
          latestAt: row.updatedAt,
          totalMinutes: 0,
        };
        entry.trackIds.add(track.id);
        if (row.updatedAt > entry.latestAt) entry.latestAt = row.updatedAt;
        if (minutes) entry.totalMinutes += minutes;
        playedTracksByAlbum.set(track.albumId, entry);
      }

      // 3. Completed albums (>= 80% of album tracks played in period, or explicit album progress)
      const completedAlbumIds = new Set<string>();
      for (const [albumId, stats] of playedTracksByAlbum.entries()) {
        const albumTrackList = tracksByAlbum.get(albumId) ?? [];
        if (albumTrackList.length === 0) continue;
        const ratio = stats.trackIds.size / albumTrackList.length;
        if (ratio >= 0.8) {
          completedAlbumIds.add(albumId);
          const album = albumById.get(albumId);
          candidates.push({
            workType: "album",
            workId: albumId,
            occurredAt: stats.latestAt,
            distinctKey: `album:${albumId}`,
            attributes: {
              mediaType: "album",
              finished: true,
              title: album?.title ?? "Untitled album",
              genre: genresByAlbum.get(albumId) ?? [],
              creatorPersonIds: peopleByAlbum.get(albumId) ?? [],
            },
          });
        }
      }

      for (const row of progressRows) {
        if (
          row.subjectType !== "album" ||
          completedAlbumIds.has(row.subjectId) ||
          !inPeriod(row.updatedAt, period)
        ) {
          continue;
        }
        const locator = row.locatorJson as Record<string, unknown>;
        if (!playbackCompleted(locator)) continue;
        const album = albumById.get(row.subjectId);
        candidates.push({
          workType: "album",
          workId: row.subjectId,
          occurredAt: row.updatedAt,
          distinctKey: `album:${row.subjectId}`,
          attributes: {
            mediaType: "album",
            finished: true,
            title: album?.title ?? "Untitled album",
            genre: genresByAlbum.get(row.subjectId) ?? [],
            creatorPersonIds: peopleByAlbum.get(row.subjectId) ?? [],
          },
        });
      }

      return candidates;
    },
  };
}

export function createCompletedPlaybackProvider(
  db: Database,
  config: CompletedPlaybackDomain,
): GoalCandidateProvider {
  return {
    id: `completed-${config.id}`,
    domains: config.domains,
    activities: ["completed"],
    async getCandidates({ userId, period }) {
      const rows = await db
        .select()
        .from(schema.userProgress)
        .where(
          and(
            eq(schema.userProgress.userId, userId),
            eq(schema.userProgress.subjectType, config.subjectType),
          ),
        );
      const candidates = rows.filter((row) => {
        const locator = row.locatorJson as Record<string, unknown>;
        return playbackCompleted(locator) && inPeriod(row.updatedAt, period);
      });
      if (candidates.length === 0) return [];

      const ids = candidates.map((row) => row.subjectId);
      const attributes = await loadCandidateAttributes(db, config.subjectType, ids);
      return candidates.map((row) => {
        const value = attributes.get(row.subjectId) ?? {};
        return {
          workType: config.subjectType,
          workId: row.subjectId,
          occurredAt: row.updatedAt,
          distinctKey: `${config.subjectType}:${row.subjectId}`,
          attributes: {
            mediaType: config.subjectType,
            finished: true,
            title: value.title ?? "Untitled work",
            ...value,
          },
        };
      });
    },
  };
}

async function loadCandidateAttributes(
  db: Database,
  subjectType: string,
  ids: string[],
): Promise<Map<string, Record<string, unknown>>> {
  const result = new Map<string, Record<string, unknown>>();
  if (subjectType === "movie") {
    const rows = await db.select().from(schema.movies);
    const genres = await db.select().from(schema.movieGenres);
    for (const row of rows.filter((item) => ids.includes(item.id))) {
      result.set(row.id, {
        title: row.title,
        genre: genres.filter((genre) => genre.movieId === row.id).map((genre) => genre.name),
        releaseYear: row.releaseDate ? Number(row.releaseDate.slice(0, 4)) : undefined,
      });
    }
  } else if (subjectType === "tv_episode") {
    const rows = await db.select().from(schema.tvEpisodes);
    const genres = await db.select().from(schema.tvGenres);
    for (const row of rows.filter((item) => ids.includes(item.id))) {
      result.set(row.id, {
        title: row.title,
        genre: genres.filter((genre) => genre.showId === row.showId).map((genre) => genre.name),
        releaseYear: row.airDate ? Number(row.airDate.slice(0, 4)) : undefined,
      });
    }
  } else if (subjectType === "podcast_episode") {
    const rows = await db.select().from(schema.podcastEpisodes);
    for (const row of rows.filter((item) => ids.includes(item.id))) {
      result.set(row.id, {
        title: row.title,
        releaseYear: row.publishedAt?.getUTCFullYear(),
      });
    }
  } else if (subjectType === "album") {
    const rows = await db.select().from(schema.albums);
    const genres = await db.select().from(schema.albumGenres);
    const artists = await db.select().from(schema.albumArtists);
    const people = await db.select().from(schema.musicArtists);
    for (const row of rows.filter((item) => ids.includes(item.id))) {
      const artistIds = artists.filter((artist) => artist.albumId === row.id).map((artist) => artist.artistId);
      result.set(row.id, {
        title: row.title,
        genre: genres.filter((genre) => genre.albumId === row.id).map((genre) => genre.name),
        creatorPersonIds: people
          .filter((artist) => artistIds.includes(artist.id) && artist.peopleId)
          .map((artist) => artist.peopleId!),
      });
    }
  }
  return result;
}
