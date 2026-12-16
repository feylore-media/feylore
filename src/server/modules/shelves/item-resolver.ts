import type { BookListItem } from "../../../shared/books.js";
import type { MovieListItem } from "../../../shared/movies.js";
import type {
  ResolvedShelfItem,
  ShelfWorkSummary,
} from "../../../shared/shelves.js";
import type { BooksService } from "../books/service.js";
import type { MoviesService } from "../movies/service.js";
import type { LibraryMembershipService } from "../library-membership/service.js";
import type { AudiobooksService } from "../audiobooks/service.js";
import type { MusicService } from "../music/service.js";
import type { UnifiedShelfMember } from "./membership.js";

export class ShelfItemResolver {
  constructor(
    private readonly books: BooksService,
    private readonly movies: MoviesService,
    private readonly libraryMembership: LibraryMembershipService,
    private readonly audiobooks: AudiobooksService,
    private readonly music: MusicService,
  ) {}

  async accessibleIdsForUser(
    userId: string,
    subjectType: string,
    subjectIds: string[],
  ): Promise<Set<string>> {
    if (subjectType === "book") {
      return new Set(
        await this.books.accessibleBookIdsForUser(userId, subjectIds),
      );
    }
    if (["album", "track", "artist"].includes(subjectType)) {
      return this.music.accessibleShelfSubjectIdsForUser(
        userId,
        subjectType,
        subjectIds,
      );
    }
    return this.libraryMembership.accessibleIdsForUser(
      userId,
      subjectType,
      subjectIds,
    );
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

    return members.map((m) => {
      let work: BookListItem | MovieListItem | ShelfWorkSummary | null = null;
      if (m.subjectType === "book") {
        work = bookMap.get(m.subjectId) ?? null;
      } else if (m.subjectType === "movie") {
        work = movieMap.get(m.subjectId) ?? null;
      } else if (m.subjectType === "audiobook") {
        work = audiobookMap.get(m.subjectId) ?? null;
      } else if (m.subjectType === "album") {
        work = albumMap.get(m.subjectId) ?? null;
      } else {
        work = {
          subjectType: m.subjectType,
          subjectId: m.subjectId,
          title: m.subjectId,
        };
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
}
