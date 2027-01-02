import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";

export interface SnapshotCreator {
  role: string;
  name: string;
  peopleId?: string | null;
}

export interface SnapshotGenre {
  name: string;
  termId?: string | null;
}

export interface StatSnapshot {
  snapshotVersion: 1;
  title: string;
  subtitle?: string | null;
  href?: string | null;
  creators: SnapshotCreator[];
  genres: SnapshotGenre[];
  releaseYear?: number | null;
  pages?: number | null;
  durationSeconds?: number | null;
  coverFileId?: string | null;
}

export interface SnapshotSubject {
  subjectType: string;
  subjectId: string;
}

interface SnapshotRow {
  snapshot: Record<string, unknown>;
  mediaType: string;
}

export function normalizeSubjectType(subjectType: string): string {
  if (subjectType === "show") return "tv_show";
  if (subjectType === "episode") return "tv_episode";
  return subjectType;
}

/**
 * Resolves display snapshots for subjects from live canonical library tables.
 * Provides both single-subject and batched resolution so Stats never executes
 * N+1 per-item queries.
 */
export class SnapshotResolver {
  constructor(private readonly db: Database) {}

  async resolve(subjectType: string, subjectId: string): Promise<SnapshotRow> {
    const map = await this.resolveBatch([{ subjectType, subjectId }]);
    const canonicalType = normalizeSubjectType(subjectType);
    return (
      map.get(`${canonicalType}:${subjectId}`) ?? {
        snapshot: {
          snapshotVersion: 1,
          title: "",
          creators: [],
          genres: [],
        },
        mediaType: mediaTypeForSubjectType(canonicalType),
      }
    );
  }

  async resolveBatch(
    subjects: readonly SnapshotSubject[],
  ): Promise<Map<string, SnapshotRow>> {
    const result = new Map<string, SnapshotRow>();
    if (subjects.length === 0) return result;

    const bookIds = new Set<string>();
    const comicIds = new Set<string>();
    const audiobookIds = new Set<string>();
    const albumIds = new Set<string>();
    const trackIds = new Set<string>();
    const movieIds = new Set<string>();
    const tvShowIds = new Set<string>();
    const tvEpisodeIds = new Set<string>();
    const podcastEpisodeIds = new Set<string>();
    const podcastShowIds = new Set<string>();

    for (const s of subjects) {
      const t = normalizeSubjectType(s.subjectType);
      if (t === "book") bookIds.add(s.subjectId);
      else if (t === "comic") comicIds.add(s.subjectId);
      else if (t === "audiobook") audiobookIds.add(s.subjectId);
      else if (t === "album") albumIds.add(s.subjectId);
      else if (t === "track") trackIds.add(s.subjectId);
      else if (t === "movie") movieIds.add(s.subjectId);
      else if (t === "tv_show") tvShowIds.add(s.subjectId);
      else if (t === "tv_episode") tvEpisodeIds.add(s.subjectId);
      else if (t === "podcast_episode") podcastEpisodeIds.add(s.subjectId);
      else if (t === "podcast" || t === "podcast_show")
        podcastShowIds.add(s.subjectId);
    }

    const [
      booksRows,
      bookAuthorRows,
      bookGenreRows,
      bookMetaRows,
      bookOverrideRows,
      comicsRows,
      comicCreditRows,
      comicGenreRows,
      abRows,
      abAuthorRows,
      abNarratorRows,
      abGenreRows,
      abMetaRows,
      albumRows,
      trackRows,
      trackArtistRows,
      movieRows,
      movieCreditRows,
      movieGenreRows,
      epRows,
      podEpRows,
    ] = await Promise.all([
      bookIds.size > 0
        ? this.db
            .select()
            .from(schema.books)
            .where(inArray(schema.books.id, [...bookIds]))
        : Promise.resolve([]),
      bookIds.size > 0
        ? this.db
            .select({
              bookId: schema.bookAuthors.bookId,
              name: schema.bookAuthors.name,
              peopleId: schema.bookAuthors.peopleId,
            })
            .from(schema.bookAuthors)
            .where(inArray(schema.bookAuthors.bookId, [...bookIds]))
            .orderBy(schema.bookAuthors.sortOrder)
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
                ]),
              ),
            )
        : Promise.resolve([]),
      comicIds.size > 0
        ? this.db
            .select()
            .from(schema.comics)
            .where(inArray(schema.comics.id, [...comicIds]))
        : Promise.resolve([]),
      comicIds.size > 0
        ? this.db
            .select({
              targetId: schema.personCredits.targetId,
              role: schema.personCredits.role,
              name: schema.people.name,
              peopleId: schema.personCredits.peopleId,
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
            .orderBy(schema.personCredits.sortOrder)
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
      audiobookIds.size > 0
        ? this.db
            .select()
            .from(schema.audiobooks)
            .where(inArray(schema.audiobooks.id, [...audiobookIds]))
        : Promise.resolve([]),
      audiobookIds.size > 0
        ? this.db
            .select({
              audiobookId: schema.audiobookAuthors.audiobookId,
              name: schema.audiobookAuthors.name,
              peopleId: schema.audiobookAuthors.peopleId,
            })
            .from(schema.audiobookAuthors)
            .where(
              inArray(schema.audiobookAuthors.audiobookId, [...audiobookIds]),
            )
            .orderBy(schema.audiobookAuthors.sortOrder)
        : Promise.resolve([]),
      audiobookIds.size > 0
        ? this.db
            .select({
              audiobookId: schema.audiobookNarrators.audiobookId,
              name: schema.audiobookNarrators.name,
              peopleId: schema.audiobookNarrators.peopleId,
            })
            .from(schema.audiobookNarrators)
            .where(
              inArray(schema.audiobookNarrators.audiobookId, [...audiobookIds]),
            )
            .orderBy(schema.audiobookNarrators.sortOrder)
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
              subjectId: schema.metadataRecords.subjectId,
              payload: schema.metadataRecords.payload,
            })
            .from(schema.metadataRecords)
            .where(
              and(
                eq(schema.metadataRecords.subjectType, "audiobook"),
                inArray(schema.metadataRecords.subjectId, [...audiobookIds]),
              ),
            )
        : Promise.resolve([]),
      albumIds.size > 0
        ? this.db
            .select()
            .from(schema.albums)
            .where(inArray(schema.albums.id, [...albumIds]))
        : Promise.resolve([]),
      trackIds.size > 0
        ? this.db
            .select()
            .from(schema.musicTracks)
            .where(inArray(schema.musicTracks.id, [...trackIds]))
        : Promise.resolve([]),
      trackIds.size > 0
        ? this.db
            .select({
              trackId: schema.trackArtists.trackId,
              name: schema.musicArtists.name,
              peopleId: schema.musicArtists.peopleId,
            })
            .from(schema.trackArtists)
            .innerJoin(
              schema.musicArtists,
              eq(schema.trackArtists.artistId, schema.musicArtists.id),
            )
            .where(inArray(schema.trackArtists.trackId, [...trackIds]))
            .orderBy(schema.trackArtists.sortOrder)
        : Promise.resolve([]),
      movieIds.size > 0
        ? this.db
            .select()
            .from(schema.movies)
            .where(inArray(schema.movies.id, [...movieIds]))
        : Promise.resolve([]),
      movieIds.size > 0
        ? this.db
            .select({
              targetId: schema.personCredits.targetId,
              role: schema.personCredits.role,
              name: schema.people.name,
              peopleId: schema.personCredits.peopleId,
            })
            .from(schema.personCredits)
            .innerJoin(
              schema.people,
              eq(schema.personCredits.peopleId, schema.people.id),
            )
            .where(
              and(
                eq(schema.personCredits.targetType, "movie"),
                inArray(schema.personCredits.targetId, [...movieIds]),
              ),
            )
            .orderBy(schema.personCredits.sortOrder)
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
      tvEpisodeIds.size > 0
        ? this.db
            .select()
            .from(schema.tvEpisodes)
            .where(inArray(schema.tvEpisodes.id, [...tvEpisodeIds]))
        : Promise.resolve([]),
      podcastEpisodeIds.size > 0
        ? this.db
            .select()
            .from(schema.podcastEpisodes)
            .where(inArray(schema.podcastEpisodes.id, [...podcastEpisodeIds]))
        : Promise.resolve([]),
    ]);

    // Parent IDs for tracks -> albums, episodes -> shows, podcast episodes -> shows
    const allAlbumIds = new Set<string>(albumIds);
    for (const t of trackRows) {
      if (t.albumId) allAlbumIds.add(t.albumId);
    }
    const allTvShowIds = new Set<string>(tvShowIds);
    for (const ep of epRows) allTvShowIds.add(ep.showId);
    const allPodcastShowIds = new Set<string>(podcastShowIds);
    for (const pe of podEpRows) allPodcastShowIds.add(pe.showId);

    const [
      allAlbumRows,
      albumArtistRows,
      albumGenreRows,
      albumTrackDurationRows,
      tvShowRows,
      tvCreditRows,
      tvGenreRows,
      podShowRows,
    ] = await Promise.all([
      allAlbumIds.size > 0
        ? this.db
            .select()
            .from(schema.albums)
            .where(inArray(schema.albums.id, [...allAlbumIds]))
        : Promise.resolve([]),
      allAlbumIds.size > 0
        ? this.db
            .select({
              albumId: schema.albumArtists.albumId,
              name: schema.musicArtists.name,
              peopleId: schema.musicArtists.peopleId,
            })
            .from(schema.albumArtists)
            .innerJoin(
              schema.musicArtists,
              eq(schema.albumArtists.artistId, schema.musicArtists.id),
            )
            .where(inArray(schema.albumArtists.albumId, [...allAlbumIds]))
            .orderBy(schema.albumArtists.sortOrder)
        : Promise.resolve([]),
      allAlbumIds.size > 0
        ? this.db
            .select({
              albumId: schema.albumGenres.albumId,
              name: schema.albumGenres.name,
            })
            .from(schema.albumGenres)
            .where(inArray(schema.albumGenres.albumId, [...allAlbumIds]))
        : Promise.resolve([]),
      albumIds.size > 0
        ? this.db
            .select({
              albumId: schema.musicTracks.albumId,
              durationSeconds: schema.musicTracks.durationSeconds,
            })
            .from(schema.musicTracks)
            .where(inArray(schema.musicTracks.albumId, [...albumIds]))
        : Promise.resolve([]),
      allTvShowIds.size > 0
        ? this.db
            .select()
            .from(schema.tvShows)
            .where(inArray(schema.tvShows.id, [...allTvShowIds]))
        : Promise.resolve([]),
      allTvShowIds.size > 0
        ? this.db
            .select({
              targetId: schema.personCredits.targetId,
              role: schema.personCredits.role,
              name: schema.people.name,
              peopleId: schema.personCredits.peopleId,
            })
            .from(schema.personCredits)
            .innerJoin(
              schema.people,
              eq(schema.personCredits.peopleId, schema.people.id),
            )
            .where(
              and(
                eq(schema.personCredits.targetType, "tvShow"),
                inArray(schema.personCredits.targetId, [...allTvShowIds]),
              ),
            )
            .orderBy(schema.personCredits.sortOrder)
        : Promise.resolve([]),
      allTvShowIds.size > 0
        ? this.db
            .select({
              showId: schema.tvGenres.showId,
              name: schema.tvGenres.name,
            })
            .from(schema.tvGenres)
            .where(inArray(schema.tvGenres.showId, [...allTvShowIds]))
        : Promise.resolve([]),
      allPodcastShowIds.size > 0
        ? this.db
            .select()
            .from(schema.podcastShows)
            .where(inArray(schema.podcastShows.id, [...allPodcastShowIds]))
        : Promise.resolve([]),
    ]);

    // Group helpers
    const groupBy = <T>(rows: T[], keyFn: (r: T) => string) => {
      const m = new Map<string, T[]>();
      for (const r of rows) {
        const k = keyFn(r);
        const list = m.get(k) ?? [];
        list.push(r);
        m.set(k, list);
      }
      return m;
    };

    // Books
    const bAuthors = groupBy(bookAuthorRows, (r) => r.bookId);
    const bGenres = groupBy(bookGenreRows, (r) => r.bookId);
    const bMeta = groupBy(bookMetaRows, (r) => r.subjectId ?? "");
    const bOverrides = groupBy(bookOverrideRows, (r) => r.subjectId);
    for (const book of booksRows) {
      let releaseYear: number | null = null;
      let pages: number | null = null;
      for (const rec of bMeta.get(book.id) ?? []) {
        const p = rec.payload as Record<string, unknown> | null;
        if (!p) continue;
        if (
          pages === null &&
          typeof p.pageCount === "number" &&
          p.pageCount > 0
        ) {
          pages = Math.round(p.pageCount);
        }
        if (releaseYear === null) {
          releaseYear =
            parseYear(
              typeof p.originalPublicationDate === "string"
                ? p.originalPublicationDate
                : null,
            ) ??
            parseYear(
              typeof p.publicationDate === "string" ? p.publicationDate : null,
            );
        }
      }
      for (const ov of bOverrides.get(book.id) ?? []) {
        if (
          ov.field === "pageCount" &&
          typeof ov.value === "number" &&
          ov.value > 0
        ) {
          pages = Math.round(ov.value);
        } else if (
          (ov.field === "originalPublicationDate" ||
            ov.field === "publicationDate") &&
          typeof ov.value === "string"
        ) {
          releaseYear = parseYear(ov.value) ?? releaseYear;
        }
      }
      const snap: StatSnapshot = {
        snapshotVersion: 1,
        title: book.title,
        subtitle: book.subtitle,
        href: `/books/${book.slug}`,
        creators: (bAuthors.get(book.id) ?? []).map((a) => ({
          role: "author",
          name: a.name,
          peopleId: a.peopleId,
        })),
        genres: (bGenres.get(book.id) ?? []).map((g) => ({
          name: g.name,
          termId: null,
        })),
        releaseYear,
        pages,
        durationSeconds: null,
        coverFileId: book.coverFileId,
      };
      result.set(`book:${book.id}`, {
        snapshot: snap as unknown as Record<string, unknown>,
        mediaType: "books",
      });
    }

    // Comics
    const cCredits = groupBy(comicCreditRows, (r) => r.targetId);
    const cGenres = groupBy(comicGenreRows, (r) => r.comicId);
    for (const comic of comicsRows) {
      const releaseDate = comic.releaseDate ?? comic.coverDate;
      const snap: StatSnapshot = {
        snapshotVersion: 1,
        title: comic.title,
        subtitle: comic.issueNumberText,
        href: `/comics/${comic.slug}`,
        creators: (cCredits.get(comic.id) ?? []).map((c) => ({
          role: c.role,
          name: c.name,
          peopleId: c.peopleId ?? null,
        })),
        genres: (cGenres.get(comic.id) ?? []).map((g) => ({
          name: g.name,
          termId: null,
        })),
        releaseYear: parseYear(releaseDate),
        coverFileId: comic.coverFileId,
      };
      result.set(`comic:${comic.id}`, {
        snapshot: snap as unknown as Record<string, unknown>,
        mediaType: "comics",
      });
    }

    // Audiobooks
    const aAuthors = groupBy(abAuthorRows, (r) => r.audiobookId);
    const aNarrators = groupBy(abNarratorRows, (r) => r.audiobookId);
    const aGenres = groupBy(abGenreRows, (r) => r.audiobookId);
    const aMeta = groupBy(abMetaRows, (r) => r.subjectId ?? "");
    for (const row of abRows) {
      let releaseYear: number | null = null;
      let durationSeconds: number | null = null;
      for (const rec of aMeta.get(row.id) ?? []) {
        const p = rec.payload as Record<string, unknown> | null;
        if (!p) continue;
        if (releaseYear === null) {
          releaseYear = parseYear(
            typeof p.publicationDate === "string"
              ? p.publicationDate
              : typeof p.releaseDate === "string"
                ? p.releaseDate
                : null,
          );
        }
        if (durationSeconds === null) {
          if (typeof p.durationSeconds === "number" && p.durationSeconds > 0) {
            durationSeconds = Math.round(p.durationSeconds);
          } else if (typeof p.runtime === "number" && p.runtime > 0) {
            durationSeconds = Math.round(p.runtime * 60);
          }
        }
      }
      const snap: StatSnapshot = {
        snapshotVersion: 1,
        title: row.title,
        subtitle: row.subtitle,
        href: `/audiobooks/${row.slug}`,
        creators: [
          ...(aAuthors.get(row.id) ?? []).map((a) => ({
            role: "author",
            name: a.name,
            peopleId: a.peopleId,
          })),
          ...(aNarrators.get(row.id) ?? []).map((n) => ({
            role: "narrator",
            name: n.name,
            peopleId: n.peopleId,
          })),
        ],
        genres: (aGenres.get(row.id) ?? []).map((g) => ({
          name: g.name,
          termId: null,
        })),
        releaseYear,
        pages: null,
        durationSeconds,
        coverFileId: row.coverFileId,
      };
      result.set(`audiobook:${row.id}`, {
        snapshot: snap as unknown as Record<string, unknown>,
        mediaType: "audiobooks",
      });
    }

    // Music Albums & Tracks
    const albumById = new Map(allAlbumRows.map((a) => [a.id, a]));
    for (const a of albumRows) albumById.set(a.id, a);
    const alArtists = groupBy(albumArtistRows, (r) => r.albumId);
    const alGenres = groupBy(albumGenreRows, (r) => r.albumId);
    const alTrackDur = groupBy(albumTrackDurationRows, (r) => r.albumId);
    for (const row of albumRows) {
      const totalSeconds = (alTrackDur.get(row.id) ?? []).reduce(
        (sum, t) => sum + (t.durationSeconds ?? 0),
        0,
      );
      const snap: StatSnapshot = {
        snapshotVersion: 1,
        title: row.title,
        subtitle: row.subtitle,
        href: `/music/albums/${row.slug}`,
        creators: (alArtists.get(row.id) ?? []).map((a) => ({
          role: "artist",
          name: a.name,
          peopleId: a.peopleId,
        })),
        genres: (alGenres.get(row.id) ?? []).map((g) => ({
          name: g.name,
          termId: null,
        })),
        releaseYear: parseYear(row.releaseDate),
        pages: null,
        durationSeconds: totalSeconds > 0 ? totalSeconds : null,
        coverFileId: row.coverFileId,
      };
      result.set(`album:${row.id}`, {
        snapshot: snap as unknown as Record<string, unknown>,
        mediaType: "music",
      });
    }

    const trArtists = groupBy(trackArtistRows, (r) => r.trackId);
    for (const row of trackRows) {
      const album = row.albumId ? albumById.get(row.albumId) : undefined;
      const creators = (trArtists.get(row.id) ?? []).map((a) => ({
        role: "artist",
        name: a.name,
        peopleId: a.peopleId,
      }));
      const snap: StatSnapshot = {
        snapshotVersion: 1,
        title: row.title,
        subtitle: album?.title ?? row.slug,
        href: album ? `/music/albums/${album.slug}` : null,
        creators:
          creators.length > 0
            ? creators
            : (row.albumId ? (alArtists.get(row.albumId) ?? []) : []).map(
                (a) => ({
                  role: "artist",
                  name: a.name,
                  peopleId: a.peopleId,
                }),
              ),
        genres: (row.albumId ? (alGenres.get(row.albumId) ?? []) : []).map(
          (g) => ({
            name: g.name,
            termId: null,
          }),
        ),
        releaseYear: album ? parseYear(album.releaseDate) : null,
        pages: null,
        durationSeconds: row.durationSeconds,
        coverFileId: album?.coverFileId ?? null,
      };
      result.set(`track:${row.id}`, {
        snapshot: snap as unknown as Record<string, unknown>,
        mediaType: "music",
      });
    }

    // Movies
    const mCredits = groupBy(movieCreditRows, (r) => r.targetId);
    const mGenres = groupBy(movieGenreRows, (r) => r.movieId);
    for (const row of movieRows) {
      const snap: StatSnapshot = {
        snapshotVersion: 1,
        title: row.title,
        subtitle: row.subtitle,
        href: `/movies/${row.slug}`,
        creators: (mCredits.get(row.id) ?? []).map((c) => ({
          role: c.role,
          name: c.name,
          peopleId: c.peopleId,
        })),
        genres: (mGenres.get(row.id) ?? []).map((g) => ({
          name: g.name,
          termId: null,
        })),
        releaseYear: parseYear(row.releaseDate),
        pages: null,
        durationSeconds: row.runtimeSeconds,
        coverFileId: row.coverFileId,
      };
      result.set(`movie:${row.id}`, {
        snapshot: snap as unknown as Record<string, unknown>,
        mediaType: "movies",
      });
    }

    // TV Shows & Episodes
    const tvById = new Map(tvShowRows.map((s) => [s.id, s]));
    const tvCredits = groupBy(tvCreditRows, (r) => r.targetId);
    const tvGenres = groupBy(tvGenreRows, (r) => r.showId);
    for (const row of tvShowRows) {
      if (tvShowIds.has(row.id)) {
        const snap: StatSnapshot = {
          snapshotVersion: 1,
          title: row.title,
          subtitle: row.subtitle,
          href: `/tv/${row.slug}`,
          creators: (tvCredits.get(row.id) ?? []).map((c) => ({
            role: c.role,
            name: c.name,
            peopleId: c.peopleId,
          })),
          genres: (tvGenres.get(row.id) ?? []).map((g) => ({
            name: g.name,
            termId: null,
          })),
          releaseYear: parseYear(row.premiereDate),
          pages: null,
          durationSeconds: null,
          coverFileId: row.coverFileId,
        };
        result.set(`tv_show:${row.id}`, {
          snapshot: snap as unknown as Record<string, unknown>,
          mediaType: "tv",
        });
      }
    }
    for (const row of epRows) {
      const show = tvById.get(row.showId);
      const snap: StatSnapshot = {
        snapshotVersion: 1,
        title: row.title,
        subtitle: show?.title ?? row.showId,
        href: show ? `/tv/${show.slug}` : null,
        creators: (tvCredits.get(row.showId) ?? []).map((c) => ({
          role: c.role,
          name: c.name,
          peopleId: c.peopleId,
        })),
        genres: (tvGenres.get(row.showId) ?? []).map((g) => ({
          name: g.name,
          termId: null,
        })),
        releaseYear: parseYear(row.airDate) ?? parseYear(show?.premiereDate),
        pages: null,
        durationSeconds: row.runtimeSeconds,
        coverFileId: row.coverFileId ?? show?.coverFileId ?? null,
      };
      result.set(`tv_episode:${row.id}`, {
        snapshot: snap as unknown as Record<string, unknown>,
        mediaType: "tv",
      });
    }

    // Podcasts
    const podById = new Map(podShowRows.map((p) => [p.id, p]));
    for (const show of podShowRows) {
      if (podcastShowIds.has(show.id)) {
        const categories = Array.isArray(show.categoriesJson)
          ? show.categoriesJson
              .filter((c): c is string => typeof c === "string")
              .map((name) => ({ name, termId: null }))
          : [];
        const snap: StatSnapshot = {
          snapshotVersion: 1,
          title: show.title,
          subtitle: show.author ?? null,
          href: `/podcasts/${show.slug}`,
          creators: show.author
            ? [{ role: "author", name: show.author, peopleId: null }]
            : [],
          genres: categories,
          releaseYear: null,
          pages: null,
          durationSeconds: null,
          coverFileId: show.coverFileId,
        };
        result.set(`podcast:${show.id}`, {
          snapshot: snap as unknown as Record<string, unknown>,
          mediaType: "podcasts",
        });
        result.set(`podcast_show:${show.id}`, {
          snapshot: snap as unknown as Record<string, unknown>,
          mediaType: "podcasts",
        });
      }
    }
    for (const row of podEpRows) {
      const show = podById.get(row.showId);
      const categories = Array.isArray(show?.categoriesJson)
        ? show.categoriesJson
            .filter((c): c is string => typeof c === "string")
            .map((name) => ({ name, termId: null }))
        : [];
      const snap: StatSnapshot = {
        snapshotVersion: 1,
        title: row.title,
        subtitle: show?.title ?? row.showId,
        href: show ? `/podcasts/${show.slug}` : null,
        creators: show?.author
          ? [{ role: "author", name: show.author, peopleId: null }]
          : [],
        genres: categories,
        releaseYear: row.publishedAt ? row.publishedAt.getUTCFullYear() : null,
        pages: null,
        durationSeconds: row.durationSeconds,
        coverFileId: show?.coverFileId ?? null,
      };
      result.set(`podcast_episode:${row.id}`, {
        snapshot: snap as unknown as Record<string, unknown>,
        mediaType: "podcasts",
      });
    }

    return result;
  }
}

export function mediaTypeForSubjectType(subjectType: string): string {
  switch (normalizeSubjectType(subjectType)) {
    case "book":
      return "books";
    case "comic":
      return "comics";
    case "audiobook":
      return "audiobooks";
    case "album":
    case "track":
      return "music";
    case "movie":
      return "movies";
    case "tv_show":
    case "tv_episode":
      return "tv";
    case "podcast":
    case "podcast_show":
    case "podcast_episode":
      return "podcasts";
    case "feylore_channel":
    case "live_tv_channel":
    case "live_tv":
      return "live_tv";
    default:
      return "books";
  }
}

export function parseYear(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^(\d{4})/.exec(value.trim());
  return match ? Number(match[1]) : null;
}
