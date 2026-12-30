import type { BookListItem } from "../../../shared/books.js";
import type { MovieListItem } from "../../../shared/movies.js";
import type {
  ResolvedShelfItem,
  ShelfWorkSummary,
} from "../../../shared/shelves.js";
import type { BooksService } from "../books/service.js";
import type { PhysicalHoldingService } from "../books/physical-holdings.js";
import type { ComicsService } from "../comics/service.js";
import type { MoviesService } from "../movies/service.js";
import type { LibraryMembershipService } from "../library-membership/service.js";
import type { AudiobooksService } from "../audiobooks/service.js";
import type { MusicService } from "../music/service.js";
import type { TvService } from "../tv/service.js";
import type { PodcastsService } from "../podcasts/service.js";
import type { UnifiedShelfMember } from "./membership.js";
import type { SystemSettingsService } from "../settings/system-service.js";
import type { MediaModuleId } from "../../../shared/media-modules.js";

const SUBJECT_MEDIA_MODULE: Partial<Record<string, MediaModuleId>> = {
  book: "books",
  comic: "comics",
  audiobook: "audiobooks",
  album: "music",
  track: "music",
  artist: "music",
  movie: "video",
  show: "video",
  tv_episode: "video",
};

export interface ShelfArtworkSummary {
  subjectType: string;
  subjectId: string;
  title: string;
  coverFileId: string | null;
}

export class ShelfItemResolver {
  constructor(
    private readonly books: BooksService,
    private readonly movies: MoviesService,
    private readonly libraryMembership: LibraryMembershipService,
    private readonly audiobooks: AudiobooksService,
    private readonly music: MusicService,
    private readonly tv: TvService,
    private readonly podcasts: PodcastsService,
    private readonly systemSettings: SystemSettingsService,
    private readonly comics?: ComicsService,
    private readonly physicalHoldings?: PhysicalHoldingService,
  ) {}

  async accessibleIdsForUser(
    userId: string,
    subjectType: string,
    subjectIds: string[],
  ): Promise<Set<string>> {
    const module = SUBJECT_MEDIA_MODULE[subjectType];
    if (
      module &&
      !(await this.systemSettings.getEnabledModules()).includes(module)
    ) {
      return new Set();
    }
    if (subjectType === "book") {
      return new Set(
        await this.books.accessibleBookIdsForUser(userId, subjectIds),
      );
    }
    if (subjectType === "comic") {
      if (this.comics) {
        return this.comics.visibleComicIds(userId, subjectIds);
      }
    }
    if (["album", "track", "artist"].includes(subjectType)) {
      const accessible = await this.music.accessibleShelfSubjectIdsForUser(
        userId,
        subjectType,
        subjectIds,
      );
      if (subjectType === "album" && this.physicalHoldings) {
        const physical = await this.physicalHoldings.workIdsForUser(
          userId,
          subjectIds,
          "album",
        );
        for (const id of physical) accessible.add(id);
      }
      return accessible;
    }
    if (subjectType === "show" || subjectType === "tv_episode") {
      const accessible = new Set(
        (
          await this.tv.listShelfSummariesForUser(
            userId,
            subjectType,
            subjectIds,
          )
        ).map((item) => item.subjectId),
      );
      if (subjectType === "show" && this.physicalHoldings) {
        const physical = await this.physicalHoldings.workIdsForUser(
          userId,
          subjectIds,
          "show",
        );
        for (const id of physical) accessible.add(id);
      }
      return accessible;
    }
    if (subjectType === "podcast" || subjectType === "podcast_episode") {
      return new Set(
        (
          await this.podcasts.listShelfSummariesForUser(
            userId,
            subjectType,
            subjectIds,
          )
        ).map((item) => item.subjectId),
      );
    }
    if (subjectType === "photo" || subjectType === "ttrpg") return new Set();
    const accessible = await this.libraryMembership.accessibleIdsForUser(
      userId,
      subjectType,
      subjectIds,
    );
    if (
      this.physicalHoldings &&
      ["audiobook", "movie", "comic"].includes(subjectType)
    ) {
      const physical = await this.physicalHoldings.workIdsForUser(
        userId,
        subjectIds,
        subjectType,
      );
      for (const id of physical) accessible.add(id);
    }
    return accessible;
  }

  async resolveMembers(
    userId: string,
    members: UnifiedShelfMember[],
  ): Promise<ResolvedShelfItem[]> {
    const byType = new Map<string, string[]>();
    for (const m of members) {
      const list = byType.get(m.subjectType) ?? [];
      list.push(m.subjectId);
      byType.set(m.subjectType, list);
    }

    const bookMap = new Map<string, BookListItem>();
    const bookIds = byType.get("book") ?? [];
    if (bookIds.length > 0) {
      const books = await this.books.listBooksByIdsForUser(userId, bookIds);
      for (const b of books) bookMap.set(b.id, b);
    }

    const movieMap = new Map<string, MovieListItem>();
    const movieIds = byType.get("movie") ?? [];
    if (movieIds.length > 0) {
      const movies = await this.movies.listMoviesByIdsForUser(userId, movieIds);
      for (const m of movies) movieMap.set(m.id, m);
    }

    const audiobookMap = new Map<string, ShelfWorkSummary>();
    const audiobookIds = byType.get("audiobook") ?? [];
    if (audiobookIds.length > 0) {
      const audiobooks = await this.audiobooks.listAudiobooksByIdsForUser(
        userId,
        audiobookIds,
      );
      for (const audiobook of audiobooks) {
        audiobookMap.set(audiobook.id, {
          subjectType: "audiobook",
          subjectId: audiobook.id,
          title: audiobook.title,
          coverFileId: audiobook.coverFileId,
          slug: audiobook.slug,
          creatorNames: audiobook.authors,
        });
      }
    }

    const albumMap = new Map<string, ShelfWorkSummary>();
    const albumIds = byType.get("album") ?? [];
    if (albumIds.length > 0) {
      const albums = await this.music.listAlbumsByIdsForUser(userId, albumIds);
      for (const album of albums) {
        albumMap.set(album.id, {
          subjectType: "album",
          subjectId: album.id,
          title: album.title,
          coverFileId: album.coverFileId,
          slug: album.slug,
          creatorNames: album.artists,
        });
      }
    }

    const musicSummaries = await this.music.listShelfSummariesForUser(userId, {
      trackIds: byType.get("track") ?? [],
      artistIds: byType.get("artist") ?? [],
    });
    const musicSummaryMap = new Map(
      musicSummaries.map((item) => [item.subjectId, item]),
    );
    const tvSummaries = (
      await Promise.all(
        (["show", "tv_episode"] as const).flatMap((subjectType) => {
          const ids = byType.get(subjectType) ?? [];
          return ids.length
            ? [this.tv.listShelfSummariesForUser(userId, subjectType, ids)]
            : [];
        }),
      )
    ).flat();
    const tvSummaryMap = new Map(
      tvSummaries.map((item) => [item.subjectId, item]),
    );
    const podcastSummaries = (
      await Promise.all(
        (["podcast", "podcast_episode"] as const).flatMap((subjectType) => {
          const ids = byType.get(subjectType) ?? [];
          return ids.length
            ? [
                this.podcasts.listShelfSummariesForUser(
                  userId,
                  subjectType,
                  ids,
                ),
              ]
            : [];
        }),
      )
    ).flat();
    const podcastSummaryMap = new Map(
      podcastSummaries.map((item) => [item.subjectId, item]),
    );
    const comicIds = byType.get("comic") ?? [];
    const comicSummaries =
      comicIds.length && this.comics
        ? await this.comics.listShelfSummariesForUser(userId, comicIds)
        : [];
    const comicSummaryMap = new Map(
      comicSummaries.map((item) => [item.subjectId, item]),
    );

    return members.map((m) => {
      let work: BookListItem | MovieListItem | ShelfWorkSummary | null = null;
      if (m.subjectType === "book") {
        work = bookMap.get(m.subjectId) ?? null;
      } else if (m.subjectType === "comic") {
        work = comicSummaryMap.get(m.subjectId) ?? null;
      } else if (m.subjectType === "movie") {
        work = movieMap.get(m.subjectId) ?? null;
      } else if (m.subjectType === "audiobook") {
        work = audiobookMap.get(m.subjectId) ?? null;
      } else if (m.subjectType === "album") {
        work = albumMap.get(m.subjectId) ?? null;
      } else if (["track", "artist"].includes(m.subjectType)) {
        work = musicSummaryMap.get(m.subjectId) ?? null;
      } else if (["show", "tv_episode"].includes(m.subjectType)) {
        work = tvSummaryMap.get(m.subjectId) ?? null;
      } else if (["podcast", "podcast_episode"].includes(m.subjectType)) {
        work = podcastSummaryMap.get(m.subjectId) ?? null;
      } else {
        work = null;
      }

      const book =
        m.subjectType === "book" ? (work as BookListItem | null) : null;

      return {
        subjectType: m.subjectType,
        subjectId: m.subjectId,
        sortOrder: m.sortOrder,
        addedAt: m.addedAt.toISOString(),
        membershipSources: m.membershipSources,
        work,
        book,
      };
    });
  }

  async resolveArtworkMembers(
    userId: string,
    members: Array<Pick<UnifiedShelfMember, "subjectType" | "subjectId">>,
  ): Promise<Array<ShelfArtworkSummary | null>> {
    if (members.length === 0) return [];
    const uniqueMembers = [
      ...new Map(
        members.map((member) => [
          `${member.subjectType}:${member.subjectId}`,
          member,
        ]),
      ).values(),
    ];
    const enabledModules = new Set(
      await this.systemSettings.getEnabledModules(),
    );
    const byType = new Map<string, string[]>();
    for (const member of uniqueMembers) {
      const module = SUBJECT_MEDIA_MODULE[member.subjectType];
      if (module && !enabledModules.has(module)) continue;
      const ids = byType.get(member.subjectType) ?? [];
      ids.push(member.subjectId);
      byType.set(member.subjectType, ids);
    }
    const summaries = [
      ...(await this.books.listShelfArtworkSummariesForUser(
        userId,
        byType.get("book") ?? [],
      )),
      ...(this.comics && (byType.get("comic")?.length ?? 0) > 0
        ? await this.comics.listShelfSummariesForUser(
            userId,
            byType.get("comic")!,
          )
        : []),
      ...(await this.movies.listShelfArtworkSummariesForUser(
        userId,
        byType.get("movie") ?? [],
      )),
      ...(await this.audiobooks.listShelfArtworkSummariesForUser(
        userId,
        byType.get("audiobook") ?? [],
      )),
      ...(await this.music.listShelfArtworkSummariesForUser(
        userId,
        byType.get("album") ?? [],
      )),
      ...(await this.music.listShelfSummariesForUser(userId, {
        trackIds: byType.get("track") ?? [],
        artistIds: byType.get("artist") ?? [],
      })),
      ...(
        await Promise.all(
          (["show", "tv_episode"] as const).map((subjectType) =>
            this.tv.listShelfSummariesForUser(
              userId,
              subjectType,
              byType.get(subjectType) ?? [],
            ),
          ),
        )
      ).flat(),
      ...(
        await Promise.all(
          (["podcast", "podcast_episode"] as const).map((subjectType) =>
            this.podcasts.listShelfSummariesForUser(
              userId,
              subjectType,
              byType.get(subjectType) ?? [],
            ),
          ),
        )
      ).flat(),
    ];
    const summaryByKey = new Map(
      summaries.map((summary) => [
        `${summary.subjectType}:${summary.subjectId}`,
        summary,
      ]),
    );
    return members.map(
      (member) =>
        summaryByKey.get(`${member.subjectType}:${member.subjectId}`) ?? null,
    );
  }
}
