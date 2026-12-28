import { eq, and, desc, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { ValidationError } from "../../../shared/errors.js";
import type { BooksService } from "../books/service.js";
import type { ComicsService } from "../comics/service.js";
import type { AudiobooksService } from "../audiobooks/service.js";
import type { MusicService } from "../music/service.js";
import type { MoviesService } from "../movies/service.js";
import type { TvService } from "../tv/service.js";
import type { ActivityService } from "../activity/service.js";
import type { ShelfService } from "../shelves/service.js";
import type { LibraryMembershipService } from "../library-membership/service.js";
import type { AuthUser } from "../authorization/service.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import { ACTIVITY_TYPES } from "../../../shared/activity.js";
import {
  HOME_LIMITS,
  type HomeContinueReadingItem,
  type HomeContinueWatchingItem,
  type HomeLibraryItem,
  type HomeResponse,
  type HomeSections,
  type HomeShelfPreview,
  type HomeShortcut,
} from "../../../shared/home.js";
import {
  HOME_LAYOUT_PREFERENCES_KEY,
  cloneDefaultHomeLayoutDto,
  parseHomeLayoutDto,
  type FeyloreSurfaceLayoutDto,
  type HomeLayoutSource,
  type HomeLayoutStorageState,
} from "../../../shared/home-layout.js";
import {
  createOnlyUserPreferenceJsonKey,
  deleteUserPreferenceJsonKey,
  readUserPreferenceJsonKey,
  setUserPreferenceJsonKey,
  userPreferenceJsonKeyExists,
} from "../settings/user-preference-json.js";
import type { BookListItem } from "../../../shared/books.js";
import type { ComicListItem } from "../../../shared/comics.js";
import type { AudiobookListItem } from "../../../shared/audiobooks.js";
import type { AlbumListItem, TrackListItem } from "../../../shared/music.js";
import type { MovieListItem } from "../../../shared/movies.js";
import type { TvShowListItem } from "../../../shared/tv.js";
import type { BookListQuery } from "../../../shared/books.js";
import type { AudiobookListQuery } from "../../../shared/audiobooks.js";
import type { AlbumListQuery } from "../../../shared/music.js";
import type { MovieListQuery } from "../../../shared/movies.js";

const FINISHED_ACTIVITY_TYPES = [
  ACTIVITY_TYPES.BOOK_READING_FINISHED,
  ACTIVITY_TYPES.LISTENING_FINISHED,
  ACTIVITY_TYPES.WATCHING_FINISHED,
] as const;

const LOW_VALUE_ACTIVITY_TYPES = new Set<string>([
  ACTIVITY_TYPES.BOOK_PROGRESS_UPDATED,
  ACTIVITY_TYPES.LISTENING_PROGRESS_UPDATED,
  ACTIVITY_TYPES.WATCHING_PROGRESS_UPDATED,
]);

type OrderedSubjectRef = {
  domain: "book" | "audiobook" | "movie" | "show" | "comic";
  id: string;
};

export class HomeService {
  constructor(
    private readonly db: Database,
    private readonly books: BooksService,
    private readonly comics: ComicsService,
    private readonly audiobooks: AudiobooksService,
    private readonly music: MusicService,
    private readonly movies: MoviesService,
    private readonly activity: ActivityService,
    private readonly shelves: ShelfService,
    private readonly libraryMembership: LibraryMembershipService,
    private readonly tv?: TvService,
  ) {}

  async getHome(
    user: AuthUser,
    enabledModules?: readonly string[],
  ): Promise<HomeResponse> {
    const enabled = enabledModules ? new Set(enabledModules) : null;
    const isEnabled = (moduleId: string) =>
      enabled === null || enabled.has(moduleId);

    const [
      continueReading,
      continueListening,
      continueWatching,
      recentlyPlayedMusic,
      recentlyAddedAlbums,
      recentlyAdded,
      recentlyFinished,
      favorites,
      recentActivity,
      shelves,
      shortcuts,
    ] = await Promise.all([
      isEnabled("books")
        ? this.loadContinueReading(user.id)
        : Promise.resolve([]),
      isEnabled("audiobooks")
        ? this.loadContinueListening(user.id)
        : Promise.resolve([]),
      isEnabled("video")
        ? this.loadContinueWatching(user.id)
        : Promise.resolve([]),
      isEnabled("music")
        ? this.loadRecentlyPlayedMusic(user.id)
        : Promise.resolve([]),
      isEnabled("music")
        ? this.loadRecentlyAddedAlbums(user.id)
        : Promise.resolve([]),
      this.loadRecentlyAdded(user.id),
      this.loadRecentlyFinished(user.id),
      this.loadFavorites(user.id),
      this.loadRecentActivity(user.id),
      this.loadShelfPreviews(user),
      this.loadShortcuts(user.id),
    ]);

    const itemAllowed = (entry: HomeLibraryItem) => {
      if (enabled === null) return true;
      if (entry.domain === "book") return enabled.has("books");
      if (entry.domain === "audiobook") return enabled.has("audiobooks");
      if (entry.domain === "movie" || entry.domain === "show") {
        return enabled.has("video");
      }
      if (entry.domain === "comic") {
        return (
          enabled.has("comics") && user.permissions.has(PERMISSIONS.COMICS_READ)
        );
      }
      return true;
    };

    const filteredRecentlyAdded = recentlyAdded.filter(itemAllowed);
    const filteredRecentlyFinished = recentlyFinished.filter(itemAllowed);
    const filteredFavorites = favorites.filter(itemAllowed);
    const filteredShortcuts = shortcuts.filter((shortcut) => {
      if (enabled === null) return true;
      if (shortcut.href.startsWith("/books")) return enabled.has("books");
      if (shortcut.href.startsWith("/audiobooks"))
        return enabled.has("audiobooks");
      if (shortcut.href.startsWith("/music")) return enabled.has("music");
      if (shortcut.href.startsWith("/comics"))
        return (
          enabled.has("comics") && user.permissions.has(PERMISSIONS.COMICS_READ)
        );
      if (
        shortcut.href.startsWith("/movies") ||
        shortcut.href.startsWith("/tv")
      ) {
        return enabled.has("video");
      }
      return true;
    });
    const filteredRecentActivity = recentActivity.filter(
      (event) =>
        event.subjectType !== "comic" ||
        (isEnabled("comics") && user.permissions.has(PERMISSIONS.COMICS_READ)),
    );

    const sections: HomeSections = {
      continueReading,
      continueListening,
      continueWatching,
      recentlyPlayedMusic,
      recentlyAddedAlbums,
      recentlyAdded: filteredRecentlyAdded,
      recentlyFinished: filteredRecentlyFinished,
      favorites: filteredFavorites,
      recentActivity: filteredRecentActivity,
      shelves,
      shortcuts: filteredShortcuts,
      recommendations: [],
    };

    const isEmpty =
      continueReading.length === 0 &&
      continueListening.length === 0 &&
      continueWatching.length === 0 &&
      recentlyPlayedMusic.length === 0 &&
      recentlyAddedAlbums.length === 0 &&
      filteredRecentlyAdded.length === 0 &&
      filteredRecentlyFinished.length === 0 &&
      filteredFavorites.length === 0 &&
      filteredRecentActivity.length === 0 &&
      shelves.filter((s) => s.shelf.ownerUserId === user.id).length === 0;

    return { sections, isEmpty };
  }

  /**
   * Returns a usable Home layout plus storage classification.
   * Absent and incompatible keys both yield the application default for
   * rendering, but only `absent` is eligible for create-only migration.
   */
  async getHomeLayout(userId: string): Promise<{
    layout: FeyloreSurfaceLayoutDto;
    source: HomeLayoutSource;
    storage: HomeLayoutStorageState;
  }> {
    const exists = await userPreferenceJsonKeyExists(
      this.db,
      userId,
      HOME_LAYOUT_PREFERENCES_KEY,
    );
    if (!exists) {
      return {
        layout: cloneDefaultHomeLayoutDto(),
        source: "default",
        storage: "absent",
      };
    }
    const raw = await readUserPreferenceJsonKey(
      this.db,
      userId,
      HOME_LAYOUT_PREFERENCES_KEY,
    );
    const parsed = parseHomeLayoutDto(raw);
    if (!parsed) {
      return {
        layout: cloneDefaultHomeLayoutDto(),
        source: "incompatible",
        storage: "incompatible",
      };
    }
    return { layout: parsed, source: "server", storage: "valid" };
  }

  async saveHomeLayout(
    userId: string,
    layout: FeyloreSurfaceLayoutDto,
  ): Promise<FeyloreSurfaceLayoutDto> {
    const validated = parseHomeLayoutDto(layout);
    if (!validated) {
      throw new ValidationError("Invalid home layout");
    }
    await setUserPreferenceJsonKey(
      this.db,
      userId,
      HOME_LAYOUT_PREFERENCES_KEY,
      validated,
    );
    return validated;
  }

  /**
   * Create-only migration write. Never overwrites an existing (valid or
   * incompatible) stored layout. On conflict, returns the current layout
   * classification from storage.
   */
  async createHomeLayoutIfAbsent(
    userId: string,
    layout: FeyloreSurfaceLayoutDto,
  ): Promise<{
    layout: FeyloreSurfaceLayoutDto;
    source: HomeLayoutSource;
    storage: HomeLayoutStorageState;
    created: boolean;
  }> {
    const validated = parseHomeLayoutDto(layout);
    if (!validated) {
      throw new ValidationError("Invalid home layout");
    }
    const result = await createOnlyUserPreferenceJsonKey(
      this.db,
      userId,
      HOME_LAYOUT_PREFERENCES_KEY,
      validated,
    );
    if (result.status === "created") {
      return {
        layout: validated,
        source: "server",
        storage: "valid",
        created: true,
      };
    }
    const current = await this.getHomeLayout(userId);
    return { ...current, created: false };
  }

  async resetHomeLayout(userId: string): Promise<FeyloreSurfaceLayoutDto> {
    await deleteUserPreferenceJsonKey(
      this.db,
      userId,
      HOME_LAYOUT_PREFERENCES_KEY,
    );
    return cloneDefaultHomeLayoutDto();
  }

  private async loadContinueReading(
    userId: string,
  ): Promise<HomeContinueReadingItem[]> {
    const [books, comics] = await Promise.all([
      this.books.listBooksForUser(userId, {
        view: "continue",
        limit: HOME_LIMITS.continue,
      } as BookListQuery),
      this.comics.listForUser(
        userId,
        {
          readingStatus: "all",
          page: 1,
          limit: HOME_LIMITS.continue,
        },
        { view: "continue" },
      ),
    ]);
    const entries: HomeContinueReadingItem[] = [
      ...books.items.map((item) => ({ kind: "book" as const, item })),
      ...comics.items.map((item) => ({ kind: "comic" as const, item })),
    ];
    if (entries.length <= 1) return entries;
    const { rows: progress } = await this.db.$client.query<{
      workType: string;
      workId: string;
      updatedAt: Date;
    }>(
      `SELECT work_type AS "workType", work_id AS "workId", max(updated_at) AS "updatedAt"
       FROM reading_progress
       WHERE user_id = $1 AND completed_at IS NULL
         AND ((work_type = 'comic' AND work_id = ANY($2::text[]))
           OR (work_type = 'book' AND work_id = ANY($3::text[])))
       GROUP BY work_type, work_id`,
      [
        userId,
        comics.items.map((item) => item.id),
        books.items.map((item) => item.id),
      ],
    );
    const times = new Map(
      progress.map((row) => [
        `${row.workType}:${row.workId}`,
        row.updatedAt.getTime(),
      ]),
    );
    return entries
      .sort((a, b) => {
        const time = (entry: HomeContinueReadingItem) =>
          times.get(`${entry.kind}:${entry.item.id}`) ?? 0;
        return time(b) - time(a);
      })
      .slice(0, HOME_LIMITS.continue);
  }

  private async loadContinueListening(
    userId: string,
  ): Promise<AudiobookListItem[]> {
    const { items } = await this.audiobooks.listAudiobooksForUser(userId, {
      view: "continue",
      limit: HOME_LIMITS.continue,
    } as AudiobookListQuery);
    return items;
  }

  private async loadContinueWatching(
    userId: string,
  ): Promise<HomeContinueWatchingItem[]> {
    const limit = HOME_LIMITS.continue;
    const fetchLimit = 500;

    const [movieResult, tvItems] = await Promise.all([
      this.movies.listMoviesForUser(userId, {
        view: "continue",
        limit: fetchLimit,
      } as MovieListQuery),
      this.tv?.listContinueEpisodesForUser(userId, fetchLimit) ?? [],
    ]);

    const movieIds = movieResult.items.map((movie) => movie.id);
    const movieProgressMap = new Map<string, Date>();

    if (movieIds.length > 0) {
      const progressRows = await this.db
        .select({
          subjectId: schema.userProgress.subjectId,
          updatedAt: schema.userProgress.updatedAt,
        })
        .from(schema.userProgress)
        .where(
          and(
            eq(schema.userProgress.userId, userId),
            eq(schema.userProgress.subjectType, "movie"),
            inArray(schema.userProgress.subjectId, movieIds),
          ),
        );

      for (const row of progressRows) {
        movieProgressMap.set(row.subjectId, row.updatedAt);
      }
    }

    type MergeEntry = {
      updatedAt: Date;
      item:
        | { kind: "movie"; movie: MovieListItem }
        | {
            kind: "tv_episode";
            showSlug: string;
            showTitle: string;
            showId: string;
            episode: (typeof tvItems)[number]["continueEpisode"];
          };
    };

    const merged: MergeEntry[] = [];

    for (const movie of movieResult.items) {
      merged.push({
        updatedAt: movieProgressMap.get(movie.id) ?? new Date(0),
        item: { kind: "movie", movie },
      });
    }

    for (const tv of tvItems) {
      merged.push({
        updatedAt: tv.updatedAt,
        item: {
          kind: "tv_episode",
          showSlug: tv.showSlug,
          showTitle: tv.showTitle,
          showId: tv.showId,
          episode: tv.continueEpisode,
        },
      });
    }

    merged.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());

    const result: HomeContinueWatchingItem[] = [];

    for (const entry of merged.slice(0, limit)) {
      if (entry.item.kind === "movie") {
        result.push({ kind: "movie", item: entry.item.movie });
        continue;
      }

      const { showSlug, showTitle, showId, episode } = entry.item;
      const coverFileId = this.tv
        ? await this.resolveTvEpisodeCoverFileId(episode.episodeId, showId)
        : null;

      result.push({
        kind: "tv_episode",
        item: {
          showSlug,
          showTitle,
          episodeId: episode.episodeId,
          seasonNumber: episode.seasonNumber,
          episodeNumber: episode.episodeNumber,
          episodeTitle: episode.title,
          coverFileId,
          progress: episode.progress,
          href: `/tv/shows/${showSlug}/s/${episode.seasonNumber}/e/${episode.episodeNumber}`,
        },
      });
    }

    return result;
  }

  private async resolveTvEpisodeCoverFileId(
    episodeId: string,
    showId: string,
  ): Promise<string | null> {
    if (!this.tv) return null;

    const episode = await this.tv.getEpisodeById(episodeId);
    const show = await this.tv.getShow(showId);
    const season = await this.db.query.tvSeasons.findFirst({
      where: eq(schema.tvSeasons.id, episode.seasonId),
    });
    if (!season) return show.coverFileId;

    return this.tv.resolveCoverFileId(episode, season, show);
  }

  private async loadRecentlyPlayedMusic(
    userId: string,
  ): Promise<TrackListItem[]> {
    return this.music.listRecentlyPlayedTracksForUser(
      userId,
      HOME_LIMITS.continue,
    );
  }

  private async loadRecentlyAddedAlbums(
    userId: string,
  ): Promise<AlbumListItem[]> {
    const { items } = await this.music.listAlbumsForUser(userId, {
      view: "recent",
      limit: HOME_LIMITS.recentlyAdded,
    } as AlbumListQuery);
    return items;
  }

  private async loadRecentlyAdded(userId: string): Promise<HomeLibraryItem[]> {
    const memberships = await this.libraryMembership.listForUser(userId);
    const relevant = memberships
      .filter(
        (m) =>
          m.targetType === "book" ||
          m.targetType === "audiobook" ||
          m.targetType === "movie" ||
          m.targetType === "show" ||
          m.targetType === "comic",
      )
      .sort((a, b) => b.addedAt.getTime() - a.addedAt.getTime())
      .slice(0, HOME_LIMITS.recentlyAdded);

    if (relevant.length === 0) return [];

    const orderedRefs: OrderedSubjectRef[] = relevant.map((m) => ({
      domain: m.targetType as OrderedSubjectRef["domain"],
      id: m.targetId,
    }));

    return this.resolveOrderedLibraryItems(userId, orderedRefs);
  }

  private async loadRecentlyFinished(
    userId: string,
  ): Promise<HomeLibraryItem[]> {
    const { events } = await this.activity.listForUser(userId, {
      types: [...FINISHED_ACTIVITY_TYPES],
      limit: HOME_LIMITS.recentlyFinished * 4,
    });

    const seen = new Set<string>();
    const orderedRefs: OrderedSubjectRef[] = [];

    for (const event of events) {
      if (!event.subjectId || !event.subjectType) continue;
      if (
        event.subjectType !== "book" &&
        event.subjectType !== "audiobook" &&
        event.subjectType !== "movie" &&
        event.subjectType !== "show" &&
        event.subjectType !== "comic"
      ) {
        continue;
      }
      const key = `${event.subjectType}:${event.subjectId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      orderedRefs.push({
        domain: event.subjectType,
        id: event.subjectId,
      });
      if (orderedRefs.length >= HOME_LIMITS.recentlyFinished) break;
    }

    if (orderedRefs.length === 0) return [];

    return this.resolveOrderedLibraryItems(userId, orderedRefs);
  }

  private async loadFavorites(userId: string): Promise<HomeLibraryItem[]> {
    const favRows = await this.db
      .select()
      .from(schema.userFavorites)
      .where(
        and(
          eq(schema.userFavorites.userId, userId),
          inArray(schema.userFavorites.subjectType, [
            "book",
            "audiobook",
            "movie",
            "show",
            "comic",
          ]),
        ),
      )
      .orderBy(desc(schema.userFavorites.createdAt))
      .limit(HOME_LIMITS.favorites);

    if (favRows.length === 0) return [];

    const orderedRefs: OrderedSubjectRef[] = favRows.map((row) => ({
      domain: row.subjectType as OrderedSubjectRef["domain"],
      id: row.subjectId,
    }));

    return this.resolveOrderedLibraryItems(userId, orderedRefs);
  }

  private async resolveOrderedLibraryItems(
    userId: string,
    orderedRefs: OrderedSubjectRef[],
  ): Promise<HomeLibraryItem[]> {
    const bookIds = orderedRefs
      .filter((r) => r.domain === "book")
      .map((r) => r.id);
    const audiobookIds = orderedRefs
      .filter((r) => r.domain === "audiobook")
      .map((r) => r.id);
    const movieIds = orderedRefs
      .filter((r) => r.domain === "movie")
      .map((r) => r.id);
    const showIds = orderedRefs
      .filter((r) => r.domain === "show")
      .map((r) => r.id);
    const comicIds = orderedRefs
      .filter((r) => r.domain === "comic")
      .map((r) => r.id);

    const [books, comics, audiobooks, movies, shows] = await Promise.all([
      this.books.listBooksByIdsForUser(userId, bookIds),
      this.comics.listComicsByIdsForUser(userId, comicIds),
      this.audiobooks.listAudiobooksByIdsForUser(userId, audiobookIds),
      this.movies.listMoviesByIdsForUser(userId, movieIds),
      this.tv
        ? this.tv.listShowsByIdsForUser(userId, showIds)
        : Promise.resolve([] as TvShowListItem[]),
    ]);

    return this.orderLibraryItems(
      orderedRefs,
      books,
      comics,
      audiobooks,
      movies,
      shows,
    );
  }

  private async loadRecentActivity(userId: string) {
    const { events } = await this.activity.listForUser(userId, {
      limit: HOME_LIMITS.activity * 3,
    });

    return events
      .filter((e) => !LOW_VALUE_ACTIVITY_TYPES.has(e.type))
      .slice(0, HOME_LIMITS.activity);
  }

  private async loadShelfPreviews(user: AuthUser): Promise<HomeShelfPreview[]> {
    if (!user.permissions.has(PERMISSIONS.SHELVES_READ)) {
      return [];
    }

    const accessible = await this.shelves.listAccessible(user, "global");
    const globalOnly = accessible.filter((s) => s.scope === "global");
    const top = globalOnly.slice(0, HOME_LIMITS.shelves);
    let publicShelves: ReturnType<ShelfService["toPublic"]>[];
    try {
      publicShelves = await this.shelves.toPublicMany(user, top);
    } catch {
      publicShelves = top.map((shelf) => this.shelves.toPublic(shelf, user.id));
    }
    const publicShelfById = new Map(
      publicShelves.map((shelf) => [shelf.id, shelf]),
    );

    const previews = await Promise.all(
      top.map(async (shelf) => {
        try {
          const detail = await this.shelves.getShelfDetailForUser(
            user,
            shelf.id,
          );
          const books = detail.items
            .map((i) => i.book)
            .filter((b): b is BookListItem => b != null);
          return {
            shelf: publicShelfById.get(shelf.id)!,
            coverFileIds: books.slice(0, 4).map((b) => b.coverFileId),
            itemCount: detail.items.length,
          };
        } catch {
          return {
            shelf: publicShelfById.get(shelf.id)!,
            coverFileIds: [],
            itemCount: 0,
          };
        }
      }),
    );

    return previews;
  }

  private async loadShortcuts(userId: string): Promise<HomeShortcut[]> {
    const [memberships, podcastSub, localPodcast, visibleChannel] =
      await Promise.all([
        this.libraryMembership.listForUser(userId),
        this.db.query.podcastSubscriptions.findFirst({
          where: eq(schema.podcastSubscriptions.userId, userId),
          columns: { showId: true },
        }),
        this.db.query.podcastShows.findFirst({
          where: eq(schema.podcastShows.localOwnerId, userId),
          columns: { id: true },
        }),
        this.db.query.feyloreChannels.findFirst({
          where: and(
            eq(schema.feyloreChannels.enabled, true),
            inArray(schema.feyloreChannels.visibility, ["instance"]),
          ),
          columns: { id: true },
        }),
      ]);
    const ownChannel = visibleChannel
      ? visibleChannel
      : await this.db.query.feyloreChannels.findFirst({
          where: eq(schema.feyloreChannels.ownerUserId, userId),
          columns: { id: true },
        });
    const hasBooks = memberships.some((m) => m.targetType === "book");
    const hasAudiobooks = memberships.some((m) => m.targetType === "audiobook");
    const hasPodcasts = Boolean(podcastSub || localPodcast);
    const hasMusic = memberships.some((m) => m.targetType === "album");
    const hasMovies = memberships.some((m) => m.targetType === "movie");
    const hasShows = memberships.some((m) => m.targetType === "show");
    const hasComics = memberships.some((m) => m.targetType === "comic");
    const hasChannels = Boolean(ownChannel);

    const shortcuts: HomeShortcut[] = [{ key: "search", href: "/search" }];
    if (hasBooks) shortcuts.push({ key: "books", href: "/books" });
    if (hasAudiobooks)
      shortcuts.push({ key: "audiobooks", href: "/audiobooks" });
    if (hasPodcasts) shortcuts.push({ key: "podcasts", href: "/podcasts" });
    if (hasMusic) shortcuts.push({ key: "music", href: "/music" });
    if (hasMovies) shortcuts.push({ key: "movies", href: "/movies" });
    if (hasShows) shortcuts.push({ key: "tv", href: "/tv" });
    if (hasComics) shortcuts.push({ key: "comics", href: "/comics" });
    if (hasChannels) shortcuts.push({ key: "channels", href: "/channels" });
    shortcuts.push({ key: "shelves", href: "/shelves" });
    return shortcuts;
  }

  private orderLibraryItems(
    orderedRefs: OrderedSubjectRef[],
    books: BookListItem[],
    comics: ComicListItem[],
    audiobooks: AudiobookListItem[],
    movies: MovieListItem[] = [],
    shows: TvShowListItem[] = [],
  ): HomeLibraryItem[] {
    const bookMap = new Map(books.map((b) => [b.id, b]));
    const comicMap = new Map(comics.map((comic) => [comic.id, comic]));
    const audiobookMap = new Map(audiobooks.map((a) => [a.id, a]));
    const movieMap = new Map(movies.map((m) => [m.id, m]));
    const showMap = new Map(shows.map((s) => [s.id, s]));
    const items: HomeLibraryItem[] = [];

    for (const ref of orderedRefs) {
      if (ref.domain === "book") {
        const item = bookMap.get(ref.id);
        if (item) items.push({ domain: "book", item });
      } else if (ref.domain === "comic") {
        const item = comicMap.get(ref.id);
        if (item) items.push({ domain: "comic", item });
      } else if (ref.domain === "audiobook") {
        const item = audiobookMap.get(ref.id);
        if (item) items.push({ domain: "audiobook", item });
      } else if (ref.domain === "movie") {
        const item = movieMap.get(ref.id);
        if (item) items.push({ domain: "movie", item });
      } else if (ref.domain === "show") {
        const item = showMap.get(ref.id);
        if (item) items.push({ domain: "show", item });
      }
    }

    return items;
  }
}
